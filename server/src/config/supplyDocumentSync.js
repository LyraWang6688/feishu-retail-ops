/**
 * 供应单据自动同步配置（2026-11-18 业务负责人定稿）。
 *
 * 报货 + 已到货：我方单据 → 供应单据/我方；对方单据 → 供应单据/对方
 * 退货：        我方单据 → 供应单据/我方
 * 同步成功后由后端勾选采购主表「单据同步」。
 */
const { DRIVE_SYNC } = require('./driveSync');
const { V1_BITABLE_SCHEMA } = require('./v1BitableSchema');
const { sourceOf } = require('./cloudDriveSync');

const SOURCE = sourceOf('purchaseOrderBatch');
const DESTINATION = DRIVE_SYNC.destinations[SOURCE.destination];
const TABLE_FIELDS = V1_BITABLE_SCHEMA.tables.purchaseOrderBatch.fields;
const [OUR_DOC, COUNTERPARTY_DOC] = SOURCE.attachmentFields;

module.exports = Object.freeze({
  rootFolderToken: DESTINATION.rootFolderToken,
  folders: Object.freeze({
    our: DESTINATION.our.folderToken,
    counterparty: DESTINATION.counterparty.folderToken,
  }),
  fields: Object.freeze({
    behavior: TABLE_FIELDS.behavior,
    myDocuments: TABLE_FIELDS[OUR_DOC],
    counterpartyDocuments: TABLE_FIELDS[COUNTERPARTY_DOC],
    documentSync: TABLE_FIELDS[SOURCE.syncedField],
    supplier: TABLE_FIELDS.supplier,
    batchNo: TABLE_FIELDS.batchNo,
  }),
  behavior: Object.freeze({ purchase: '报货', inbound: '入库', return: '退货' }),
  texts: Object.freeze({
    unknownDate: '未标日期',
    unknownSupplier: '未标注供应商',
    unknownBehavior: '未标行为',
  }),
  operations: DESTINATION.operations,
});
