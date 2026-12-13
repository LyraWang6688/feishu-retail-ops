'use strict';

/**
 * 镜像同步调度：启动时若镜像为空则尝试建一次；之后每 24 小时全量校对一次。
 * 失败只记 warn，绝不挡服务启动（额度用尽时这里的全量读必然失败）。
 */
const { getMirror } = require('./index');
const { createMirrorSync } = require('./sync');
const { logWarn } = require('../../utils/logger');

const DAY_MS = 24 * 60 * 60 * 1000;

const startMirrorSyncScheduler = (options = {}) => {
  const mirror = options.mirror || getMirror();
  if (!mirror) return null;
  if (!options.readGateway) throw new Error('startMirrorSyncScheduler 需要 readGateway（镜像关闭的网关）');
  const sync = createMirrorSync({ mirror, readGateway: options.readGateway });
  const run = async () => {
    try {
      await sync.fullSync();
    } catch (error) {
      logWarn('mirror.full_sync.failed', { error: String(error?.message || error).slice(0, 200) });
    }
  };
  const empty = mirror.tables.every((tableKey) => mirror.count(tableKey) === 0);
  if (options.startupDelayMs !== 0) {
    const startup = setTimeout(run, Number(options.startupDelayMs) || 60 * 1000);
    startup.unref?.();
  }
  const timer = setInterval(run, DAY_MS);
  timer.unref?.();
  return { sync, run, timer, empty };
};

module.exports = { startMirrorSyncScheduler };