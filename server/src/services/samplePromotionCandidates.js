'use strict';

/** 卖样品时的候选：组模式下取整组（按具体 productRecordId 归属）。 */
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { SAMPLE_PROMOTION } = require('../config/samplePromotion');
const { textValue } = require('./v1BitableGateway');
const { parseStockKey } = require('./liveInventoryIndex');

const isPromotable = (state) => state === SAMPLE_PROMOTION.texts.tagDoorbox || state === '';

const groupSampleCandidates = async ({ groupService, groupId, currentProductId }) => {
  const cfg = SAMPLE_PROMOTION.candidates || {};
  if (String(cfg.scope) !== 'group' || !groupId) return null;
  const group = await groupService.get(String(groupId));
  if (!group || !Array.isArray(group.members)) return null;
  if (currentProductId && !group.members.some((m) => String(m.recordId) === String(currentProductId))) return null;
  const fields = V1_BITABLE_SCHEMA.tables.liveInventory.fields;
  const out = [];
  const seen = new Set();
  for (const member of group.members) {
    if (!cfg.includeCurrent && String(member.recordId) === String(currentProductId)) continue;
    const counts = new Map();
    for (const row of member.rows || []) {
      const state = textValue(row?.fields?.[fields.state]).trim();
      if (!isPromotable(state)) continue;
      const size = textValue(row?.fields?.[fields.size]).trim()
        || String(parseStockKey(textValue(row?.fields?.[fields.stockKey]))?.size || '').trim();
      if (!size) continue;
      counts.set(size, (counts.get(size) || 0) + 1);
    }
    for (const size of counts.keys()) {
      const key = cfg.dedupe ? size : member.recordId + ':' + size;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ productRecordId: member.recordId, size, itemNo: member.itemNo || member.number || '', color: member.color || '' });
    }
  }
  const sizeNum = (s) => (Number.isFinite(Number(s)) ? Number(s) : Infinity);
  out.sort((a, b) => String(a.itemNo).localeCompare(String(b.itemNo), 'zh-CN') || sizeNum(a.size) - sizeNum(b.size));
  return out;
};

module.exports = { groupSampleCandidates };