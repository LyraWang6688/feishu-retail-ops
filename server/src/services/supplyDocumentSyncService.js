'use strict';

/**
 * 供应单据自动同步（2026-11-18 业务负责人）：
 *   · 报货 + 已到货：我方单据 → 供应单据/我方；对方单据 → 供应单据/对方；
 *   · 退货：我方单据 → 供应单据/我方；
 *   · 成功后勾选采购主表「单据同步」。
 *
 * 纯后端；云盘访问只经 gateway.drive（与样例图同步同一层）。
 * 同步失败**不勾选**，由调用方记录；下次触发会重试。
 */
const { textValue } = require('./v1BitableGateway');
const { extraOfAttachment } = require('./driveApi');
const { createDriveFileSyncService } = require('./driveFileSyncService');
const { safeSupplierName } = require('./supplierSplitService');
const { logInfo, logWarn } = require('../utils/logger');
const CONFIG = require('../config/supplyDocumentSync');

const attachmentList = (cell) => (Array.isArray(cell) ? cell : [])
  .map((item) => ({
    fileToken: String(item?.file_token || item?.fileToken || '').trim(),
    name: String(item?.name || '').trim(),
    extra: extraOfAttachment(item),
  }))
  .filter((item) => item.fileToken);

const dayKeyOfBatchNo = (batchNo) => {
  // 新格式：供应商名-YYYYMMDD-0001；日期取最后一个 `-YYYYMMDD-` 段。
  const match = String(batchNo || '').match(/-(\d{4})(\d{2})(\d{2})-/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
};

const safePart = (value) => String(value || '')
  .replace(/[\\/:*?"<>|\r\n]/g, '_')
  .replace(/\s+/g, ' ')
  .trim();

const createSupplyDocumentSyncService = ({ gateway, config = CONFIG } = {}) => {
  if (!gateway) throw new Error('SupplyDocumentSyncService requires gateway');
  const driveFiles = createDriveFileSyncService({
    gateway, operations: config.operations, overwrite: config.overwrite || 'replace',
  });

  const syncFile = async ({ attachment, folderToken, prefix, correlation }) => {
    const baseName = safePart(attachment.name) || attachment.fileToken;
    const fileName = safePart(`${prefix}_${baseName}`).slice(0, 180);
    const result = await driveFiles.syncAttachment({
      attachment: { ...attachment, name: fileName },
      folderToken,
      fileName,
      operations: config.operations,
      overwrite: config.overwrite || 'replace',
    });
    logInfo('supply.document.sync.file', {
      batch_no: correlation?.batch_no || '', folder: folderToken,
      file_name: fileName, file_token: result.fileToken, overwritten: result.overwritten,
    });
    return { fileName, fileToken: result.fileToken, overwritten: result.overwritten };
  };

  const syncBatch = async ({ batchNo = '', batchRecordId = '', supplierName = '', supplierNames = [] } = {}) => {
    const wantedNo = String(batchNo || '').trim();
    const wantedId = String(batchRecordId || '').trim();
    if (!wantedId && !wantedNo) throw new Error('同步供应单据缺少批次身份');
    const record = wantedId
      ? await gateway.get('purchaseOrderBatch', wantedId)
      : (await gateway.listAll('purchaseOrderBatch')).find((row) => (
        textValue(row.fields?.[config.fields.batchNo]).trim() === wantedNo
      ));
    if (!record) return { ok: true, skipped: 'no_batch_record', batch_no: wantedNo };
    const fields = record.fields || {};
    if (fields[config.fields.documentSync] === true) {
      return { ok: true, skipped: 'already_synced', batch_no: wantedNo };
    }
    const behavior = textValue(fields[config.fields.behavior]).trim();
    const myDocs = attachmentList(fields[config.fields.myDocuments]);
    const otherDocs = attachmentList(fields[config.fields.counterpartyDocuments]);
    const isReturn = behavior === config.behavior.return;
    const isInbound = behavior === config.behavior.inbound;
    if (!isReturn && !isInbound) {
      return { ok: true, skipped: 'not_ready', batch_no: wantedNo, behavior };
    }
    if (!myDocs.length && !otherDocs.length) {
      return { ok: true, skipped: 'no_documents', batch_no: wantedNo, behavior };
    }
    const dateKey = dayKeyOfBatchNo(wantedNo) || config.texts.unknownDate;
    // 供应商名必须与 documentFileNameOf 用同一套清洗（斜杠等去掉，而不是换成下划线），
    // 否则附件名匹配不上，会回退成「未标注供应商」。
    const baseSupplier = safeSupplierName(supplierName || textValue(fields[config.fields.supplier]).trim())
      || config.texts.unknownSupplier;
    const knownSuppliers = [...new Set((Array.isArray(supplierNames) ? supplierNames : [])
      .map((name) => safeSupplierName(name)).filter(Boolean))];
    // 多供应商退货：附件名以「供应商名-」开头；逐个匹配，不再统一用主表空供应商。
    const supplierFor = (doc) => knownSuppliers.find((name) => String(doc.name || '').startsWith(`${name}-`))
      || baseSupplier;
    const prefixFor = (doc) => `${dateKey}_${supplierFor(doc)}_${behavior || config.texts.unknownBehavior}`;
    const correlation = { batch_no: wantedNo };
    const synced = [];
    for (const doc of myDocs) {
      synced.push(await syncFile({
        attachment: doc, folderToken: config.folders.our, prefix: prefixFor(doc), correlation,
      }));
    }
    if (isInbound) {
      for (const doc of otherDocs) {
        synced.push(await syncFile({
          attachment: doc, folderToken: config.folders.counterparty, prefix: prefixFor(doc), correlation,
        }));
      }
    }
    await gateway.update('purchaseOrderBatch', record.record_id, { documentSync: true }, { correlation });
    logInfo('supply.document.sync.done', {
      batch_no: wantedNo, batch_record_id: record.record_id, behavior,
      my_count: myDocs.length, counterparty_count: isInbound ? otherDocs.length : 0,
      synced_count: synced.length,
    });
    return {
      ok: true, batch_no: wantedNo, batch_record_id: record.record_id,
      behavior, my_count: myDocs.length,
      counterparty_count: isInbound ? otherDocs.length : 0,
      synced,
    };
  };

  /** 是否属于「待补同步」：入库/退货 + 有单据 + 未勾单据同步；报货不参加。 */
  const isPending = (record) => {
    const fields = record?.fields || {};
    if (fields[config.fields.documentSync] === true) return false;
    const behavior = textValue(fields[config.fields.behavior]).trim();
    if (behavior !== config.behavior.inbound && behavior !== config.behavior.return) return false;
    const myDocs = attachmentList(fields[config.fields.myDocuments]);
    const otherDocs = attachmentList(fields[config.fields.counterpartyDocuments]);
    return myDocs.length > 0 || (behavior === config.behavior.inbound && otherDocs.length > 0);
  };

  /** 给统一「同步云盘」按钮的适配器：返回 {status: synced|skipped|failed}。 */
  const syncRecord = async (recordId) => {
    try {
      const result = await syncBatch({ batchRecordId: recordId });
      if (result?.skipped) return { status: 'skipped', ...result };
      return { status: 'synced', ...result };
    } catch (error) {
      logWarn('supply.document.sync.failed', { chain: 'backfill', batch_record_id: recordId, error: String(error?.message || error).slice(0, 200) });
      return { status: 'failed', error: String(error?.message || error) };
    }
  };

  return { syncBatch, isPending, syncRecord };
};

module.exports = { createSupplyDocumentSyncService };