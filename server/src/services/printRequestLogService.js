'use strict';

/**
 * 打印请求 → 飞书打印记录表 的通用写入器（标签打印、凭证打印共用）。
 *
 * · 一次新建打印任务一行；不查历史、不合并、不累加次数；
 * · best-effort：写失败只 warn，不阻塞/回滚打印；
 * · 只通过 profile.prepare 生成要写字段；没有记录 ID / 字段映射缺失 → 跳过不半写。
 */
const { logInfo, logWarn } = require('../utils/logger');

const createPrintRequestLogService = ({ gateway, config, logger = { logInfo, logWarn } } = {}) => {
  if (!gateway) throw new Error('PrintRequestLogService requires gateway');
  if (!config || !config.tableKey) throw new Error('PrintRequestLogService requires config.tableKey');
  const log = {
    info: typeof logger.logInfo === 'function' ? logger.logInfo : logInfo,
    warn: typeof logger.logWarn === 'function' ? logger.logWarn : logWarn,
  };
  const events = config.events || {};
  const record = async (job) => {
    if (!config.enabled) return { ok: false, skipped: true, reason: 'disabled' };
    if (!job || !job.job_id) return { ok: false, skipped: true, reason: 'missing_job' };
    let prepared;
    try {
      prepared = await config.prepare(job);
    } catch (error) {
      log.warn(events.failed, { job_id: job.job_id, action: 'prepare', error: error.message });
      return { ok: false, reason: 'prepare_failed', error: error.message };
    }
    if (prepared?.result) return prepared.result;
    if (!prepared || !prepared.values) return { ok: false, skipped: true, reason: 'missing_values' };
    try {
      const created = await gateway.create(config.tableKey, prepared.values);
      const recordId = String(created?.recordId || '').trim();
      if (events.created) log.info(events.created, { job_id: job.job_id, ...(prepared.log || {}), feishu_record_id: recordId });
      return { ok: true, action: 'created', record_id: recordId };
    } catch (error) {
      log.warn(events.failed, { job_id: job.job_id, ...(prepared.log || {}), action: 'create', error: error.message });
      return { ok: false, reason: 'create_failed', error: error.message };
    }
  };
  return { record };
};

module.exports = { createPrintRequestLogService };
