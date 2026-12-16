'use strict';

/**
 * 云盘同步统一事件分发（2026-12-16）。
 *
 * 只认 config/cloudDriveSync.js 的 sources：
 *   · 表 id → 来源（从 v1BitableSchema 取，不写死表 ID）
 *   · 动作 → 是否命中 source.triggers
 *   · source.handler → 业务 strategy（现有 sampleImageDrive / accessorySampleImageDrive …）
 *
 * 这里只做分派：不发上传、不做命名；业务口径留在各自的 service 里。
 */
const { CLOUD_DRIVE_SYNC } = require('../config/cloudDriveSync');
const { V1_BITABLE_SCHEMA } = require('../config/v1BitableSchema');
const { logError, logWarn } = require('../utils/logger');

const createCloudDriveSyncDispatcher = (service = {}) => {
  const sourceByTableId = new Map();
  for (const source of CLOUD_DRIVE_SYNC.sources) {
    const tableId = V1_BITABLE_SCHEMA.tables[source.key]?.tableId;
    if (tableId) sourceByTableId.set(String(tableId), source);
  }

  const handleTableChanges = async (tableId, actionList = []) => {
    const source = sourceByTableId.get(String(tableId || ''));
    if (!source) return { handled: false, reason: 'not_cloud_drive_sync' };

    const triggers = new Set(source.triggers || []);
    const matched = (Array.isArray(actionList) ? actionList : [])
      .filter((item) => item?.record_id && triggers.has(item.action));
    if (!matched.length) return { handled: false, reason: 'no_trigger_action' };

    const handler = service?.[source.handler];
    if (!handler || typeof handler.handleTableChanges !== 'function') {
      if (source.events?.notWired) {
        logWarn(source.events.notWired, { table_id: tableId, action_count: matched.length });
      }
      return { handled: false, reason: 'handler_not_wired' };
    }
    try {
      return await handler.handleTableChanges(matched);
    } catch (error) {
      if (source.events?.dispatchFailed) {
        logError(source.events.dispatchFailed, { table_id: tableId, error: error?.message || String(error) });
      }
      return { handled: true, failed: true, error: error?.message || String(error) };
    }
  };

  return { handleTableChanges };
};

module.exports = { createCloudDriveSyncDispatcher };
