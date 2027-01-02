'use strict';

const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { PERSON_FIELDS } = require('../config/personFields');
const {
  personPatch, normalizeOpenId, isPersonOpenId, isBlockedOperator,
} = require('./personFieldService');
const { isEventOperatorWritable, currentAppSource } = require('./personOpenIdMap');
const { person } = require('./v1ReferenceResolver');
const { logWarn } = require('../utils/logger');

const LEGACY_PERSON_FIELDS = Object.freeze({
  // 产品上新员不在本次 7 个字段内；保留既有事件补写，不影响本次统一范围。
  product: Object.freeze({ newStaff: Object.freeze({ field: 'newStaff', mode: 'set' }) }),
});



const operatorOf = (action) => normalizeOpenId(
  action?.operator_id || action?.operatorId || action?.operator,
);

/** 表单/事件创建记录时，把飞书事件里的实际操作人写到人员字段。 */
const createRecordPersonStampService = ({ gateway } = {}) => {
  const handle = async (tableKey, actionList = []) => {
    const fields = PERSON_FIELDS[tableKey] || LEGACY_PERSON_FIELDS[tableKey];
    if (!fields) return [];
    const table = V1_BITABLE_SCHEMA.tables?.[tableKey];
    if (!gateway || !table) return [];
    const written = [];
    for (const action of Array.isArray(actionList) ? actionList : []) {
      if (action?.action !== 'record_added' || !action?.record_id) continue;
      const operatorOpenId = operatorOf(action);
      if (!operatorOpenId) continue;
      const isLegacy = !PERSON_FIELDS[tableKey];
      for (const [fieldKey, policy] of Object.entries(fields)) {
        if (isLegacy && (!isPersonOpenId(operatorOpenId) || isBlockedOperator(operatorOpenId))) continue;
        const patch = isLegacy
          ? { [fieldKey]: person(operatorOpenId) }
          : personPatch({ tableKey, fieldKey, operatorOpenId });
        if (!Object.keys(patch).length) continue;
        if (policy.onlyWhenEmpty && typeof gateway.get === 'function') {
          // 系统打印建记录时已用 job 的真实操作人写过「打印者」；record_added 事件拿到的
          // operator_id（应用身份）不是人员字段能识别的用户，再写一次会 UserFieldConvFail。
          // 已有值 ⇒ 不重复回填；只给表单来源这种真正空着的记录补写。
          const record = await gateway.get(tableKey, action.record_id);
          const existing = record?.fields?.[table.fields?.[policy.field] || policy.field];
          if (Array.isArray(existing) ? existing.length > 0 : Boolean(existing)) continue;
        }
        if (!isEventOperatorWritable(operatorOpenId)) {
          logWarn('person_stamp.skipped', {
            table_key: tableKey,
            record_id: action.record_id,
            field: fieldKey,
            app_source: currentAppSource(),
            reason: 'operator_open_id_not_resolvable_for_current_app',
          });
          continue;
        }
        await gateway.update(tableKey, action.record_id, patch);
        written.push({
          tableKey,
          recordId: action.record_id,
          field: table.fields?.[policy.field] || policy.field,
          operatorOpenId,
        });
      }
    }
    return written;
  };
  return { handle };
};

module.exports = { createRecordPersonStampService, operatorOf };
