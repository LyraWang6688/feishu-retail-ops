'use strict';

/**
 * 2026-12-14：配置表读取统一到本地镜像（替代 configTableCache / readConfigTable）。
 * 镜像层按 TTL 懒刷新；fresh 强制刷新；同一张表 single-flight；普通读失败保留旧镜像，
 * fresh 失败必须抛错（不拿旧配置写库）。
 */
const { configTableTtlMs } = require('../../config/configTables');
const { logWarn } = require('../../utils/logger');
const staleKeys = new Set();

const createConfigReader = (options = {}) => {
  const getMirrorStore = options.getMirror || (() => require('./index').getMirror());
  const gateway = options.gateway || null;
  const now = options.now || (() => Date.now());
  const ttlOf = options.ttlOf || configTableTtlMs;
  let loader = options.loader || null;
  const lastAt = new Map();
  const localRows = new Map();
  const inflight = new Map();

  const rawGateway = () => {
    if (gateway) {
      if (/V1BitableGateway/.test(gateway.constructor?.name || '')) {
        return new gateway.constructor({
          schema: gateway.schema, client: gateway._fixedClient, appRouter: gateway.appRouter,
          writeScheduler: null, mirrorBypass: true,
        });
      }
      return gateway;
    }
    // eslint-disable-next-line global-require
    const { V1BitableGateway } = require('../v1BitableGateway');
    return new V1BitableGateway({ mirrorBypass: true });
  };

  const refreshTable = async (tableKey, loaderOverride) => {
    const useLoader = loaderOverride || loader;
    const key = String(tableKey || '').trim();
    if (inflight.has(key)) return inflight.get(key);
    const run = (async () => {
      const rows = useLoader ? await useLoader() : await rawGateway().listAll(key);
      const mirror = getMirrorStore();
      if (mirror) {
        mirror.upsertMany(key, rows || []);
        mirror.flush();
      }
      lastAt.set(key, now());
      staleKeys.delete(key);
      localRows.set(key, rows || []);
      return rows || [];
    })();
    inflight.set(key, run);
    try { return await run; } finally { inflight.delete(key); }
  };

  const markStale = (tableKey) => { const key = String(tableKey || ''); lastAt.delete(key); staleKeys.add(key); };

  const peekTable = (tableKey) => {
    const key = String(tableKey || '').trim();
    if (staleKeys.has(key) || !lastAt.has(key)) return null;
    const ttl = Number(ttlOf(key)) || 0;
    if (ttl <= 0 || now() - Number(lastAt.get(key)) >= ttl) return null;
    const mirror = getMirrorStore();
    if (mirror && mirror.count(key) > 0) return mirror.listAll(key) || [];
    return localRows.get(key) || [];
  };

  const readTable = async (tableKey, { fresh = false, loader: callLoader } = {}) => {
    const key = String(tableKey || '').trim();
    const mirror = getMirrorStore();
    const count = mirror ? mirror.count(key) : 0;
    const at = now();
    const ttl = Number(ttlOf(key)) || 0;
    const expired = staleKeys.has(key) || !lastAt.has(key) || ttl <= 0 || at - Number(lastAt.get(key)) >= ttl;
    if (!mirror || count === 0) {
      // 镜像里没有这张表（如 staff 未登记镜像表）⇒ 用 reader 自己的本地快照缓存，
      //   不能每次都重读飞书，也不能返回空数组（生产会导致「没有工作台权限」）。
      if (fresh || expired) return refreshTable(key);
      return localRows.get(key) || [];
    }
    if (fresh || expired) {
      try {
        return await refreshTable(key, callLoader);
      } catch (error) {
        if (fresh) throw error;
        if (mirror && count > 0) {
          logWarn('mirror.config.stale_used', { table_key: key, error: String(error?.message || error).slice(0, 200) });
          return mirror.listAll(key) || [];
        }
        throw error;
      }
    }
    return mirror.listAll(key) || [];
  };

  const setLoader = (fn) => { loader = typeof fn === 'function' ? fn : null; };
  return { readTable, refreshTable, markStale, peekTable, setLoader };
};

let readers = new WeakMap();
let loaderReaders = new WeakMap();
let defaultReader = null;

const readerFor = (gateway, options = {}) => {
  if (!gateway) {
    if (!defaultReader) defaultReader = createConfigReader({ now: options.now || (() => Date.now()) });
    return defaultReader;
  }
  const isReal = /V1BitableGateway/.test(gateway.constructor?.name || '');
  let reader = readers.get(gateway);
  if (!reader) {
    reader = createConfigReader({
      gateway, getMirror: isReal && process.env.NODE_ENV === 'production' ? undefined : () => null,
      now: options.now || (() => Date.now()),
    });
    readers.set(gateway, reader);
  }
  return reader;
};

/** 原 readConfigTable 的统一入口（名字改为配置表直读镜像）。 */
const readConfigTable = async ({ gateway, tableKey, freshness = 'cache', fields, loader, now } = {}) => {
  try {
    if (loader) {
      if (!loaderReaders.has(gateway)) loaderReaders.set(gateway, new Map());
      const byTable = loaderReaders.get(gateway);
      if (!byTable.has(tableKey)) byTable.set(tableKey, createConfigReader({ gateway, getMirror: () => null, loader, now: now || (() => Date.now()) }));
      return await byTable.get(tableKey).readTable(tableKey, { fresh: freshness === 'fresh', fields });
    }
    const reader = readerFor(gateway, { now });
    return await reader.readTable(tableKey, { fresh: freshness === 'fresh', fields });
  } catch (error) {
    if (process.env.DEBUG_READCFG) console.error('READCFG_ERR', tableKey, error.message);
    throw error;
  }
};

const peekConfigTable = (tableKey, options = {}) => readerFor(options.gateway || null, options).peekTable(tableKey);
const resetConfigReadState = () => { readers = new WeakMap(); loaderReaders = new WeakMap(); defaultReader = null; staleKeys.clear(); };

module.exports = { createConfigReader, readConfigTable, peekConfigTable, resetConfigReadState };