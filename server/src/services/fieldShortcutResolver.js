'use strict';

const { FIELD_SHORTCUT } = require('../config/fieldShortcut');
const { listRecordsInTable } = require('./bitableTableAccess');
const { linkedRecordIds, textValue } = require('./v1BitableGateway');

const bad = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

const clean = (value) => String(value ?? '').trim();

function normalizeTargets(raw) {
  const list = Array.isArray(raw) ? raw : (raw == null || raw === '' ? [] : [raw]);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    let ids = [];
    let name = '';
    if (typeof item === 'string') {
      ids = item.split(/[\n,，]+/).map(clean).filter(Boolean);
    } else if (item && typeof item === 'object') {
      const id = clean(item.id || item.tableId || item.value);
      if (id) ids = [id];
      name = clean(item.name || item.tableName || item.label);
    }
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: name || id });
    }
  }
  return out;
}

function parseRecordIds(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\n,，\s]+/);
  return [...new Set(list.map(clean).filter(Boolean))];
}

function collectStrings(value, depth = 0, out = []) {
  if (value == null || depth > 6) return out;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const text = String(value).trim();
    if (text) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, depth + 1, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const key of ['record_ids', 'link_record_ids', 'text_arr']) {
      if (value[key] != null) collectStrings(value[key], depth + 1, out);
    }
    for (const key of ['text', 'value', 'name']) {
      if (value[key] != null) collectStrings(value[key], depth + 1, out);
    }
  }
  return out;
}

function matchesValue(targetValue, sourceValue) {
  const sourceTokens = new Set(collectStrings(sourceValue));
  if (!sourceTokens.size) return false;
  const targetTokens = new Set([...collectStrings(targetValue), ...linkedRecordIds(targetValue)]);
  for (const token of targetTokens) if (sourceTokens.has(token)) return true;
  return false;
}

function displayOf(record, displayField) {
  if (!displayField) return clean(record?.record_id);
  const fields = record?.fields || {};
  const value = fields[displayField];
  if (value == null) return clean(record?.record_id);
  const text = textValue(value).trim();
  if (text) return text;
  const ids = linkedRecordIds(value);
  return ids.length ? ids.join(',') : clean(record?.record_id);
}

const createFieldShortcutResolver = ({ gateway, listRecords = listRecordsInTable, now = () => Date.now(), cacheTtlMs } = {}) => {
  if (!gateway) throw new Error('FieldShortcutResolver requires gateway');
  const ttlMs = cacheTtlMs === undefined ? FIELD_SHORTCUT.cacheTtlMs : Number(cacheTtlMs);
  const cache = new Map();

  const readTable = async (tableId) => {
    const hit = cache.get(tableId);
    if (ttlMs > 0 && hit && hit.expiresAt > now()) return hit.records;
    const records = await listRecords(gateway, tableId);
    if (ttlMs > 0) cache.set(tableId, { records, expiresAt: now() + ttlMs });
    return records;
  };

  const resolve = async (input = {}) => {
    const targets = normalizeTargets(input.targets);
    if (targets.length < 1 || targets.length > FIELD_SHORTCUT.maxTargets) throw bad(FIELD_SHORTCUT.texts.invalidTargets);
    const selectionMode = clean(input.selectionMode) || 'single';
    if (!['single', 'multiple'].includes(selectionMode)) throw bad(FIELD_SHORTCUT.texts.invalidSelectionMode);
    const scopeMode = clean(input.scopeMode) || 'all';
    if (!['all', 'specified'].includes(scopeMode)) throw bad(FIELD_SHORTCUT.texts.invalidScopeMode);
    const recordIds = scopeMode === 'specified' ? parseRecordIds(input.recordIds) : [];
    if (scopeMode === 'specified' && !recordIds.length) throw bad(FIELD_SHORTCUT.texts.specifiedIdsRequired);
    const recordIdSet = new Set(recordIds);
    const matchTarget = clean(input.matchTarget);
    const sourceTokens = collectStrings(input.sourceValue);

    const matched = [];
    for (const target of targets) {
      const records = await readTable(target.id);
      for (const record of (Array.isArray(records) ? records : [])) {
        const recordId = clean(record?.record_id);
        if (!recordId) continue;
        if (scopeMode === 'specified' && !recordIdSet.has(recordId)) continue;
        if (matchTarget && !matchesValue(record?.fields?.[matchTarget], input.sourceValue)) continue;
        matched.push({ tableId: target.id, tableName: target.name, recordId, display: displayOf(record, clean(input.displayField)) });
      }
    }

    const total = matched.length;
    const cap = selectionMode === 'single' ? 1 : FIELD_SHORTCUT.maxResults;
    const results = matched.slice(0, cap);
    return { count: results.length, total, truncated: total > results.length, results };
  };

  return { resolve };
};

module.exports = { createFieldShortcutResolver, normalizeTargets, parseRecordIds, collectStrings, matchesValue, displayOf };
