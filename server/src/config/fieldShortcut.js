'use strict';

/**
 * 通用「多表关联」字段捷径的解析接口配置。
 * 字段捷径 FaaS 里只有 context.fetch，没有直接读 Bitable 的 API；它调用本文件的只读 resolver。
 */
const FIELD_SHORTCUT = Object.freeze({
  maxTargets: 20,
  maxResults: 500, // 对齐飞书原生关联字段的单格上限
  cacheTtlMs: 30 * 1000,
  rateLimitMax: 100000,
  path: '/api/field-shortcuts/multi-table-link/resolve',
  tokenEnv: 'FIELD_SHORTCUT_RESOLVER_TOKEN',
  texts: Object.freeze({
    tokenNotConfigured: '字段捷径解析服务尚未配置访问令牌',
    unauthorized: '字段捷径解析令牌无效',
    invalidTargets: '请选择 1–20 张要关联的数据表',
    invalidSelectionMode: '选择方式只能是单选（single）或多选（multiple）',
    invalidScopeMode: '记录范围只能是所有记录（all）或指定记录（specified）',
    specifiedIdsRequired: '指定记录模式需要填写至少一个 record ID',
    requestFailed: '字段捷径解析失败，请查看服务端日志',
    rateLimited: '请求过于频繁，请稍后重试',
  }),
});

module.exports = { FIELD_SHORTCUT };
