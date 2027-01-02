#!/usr/bin/env node
'use strict';

/**
 * 补齐「人员 open_id 跨应用映射」：用两套应用分别读一次花名册的「姓名」人员字段，
 * 按同一条花名册记录（record_id）配对，得到同一员工在 data / agent 两个命名空间的 open_id，
 * 写进现有 personOpenIdMap（复用 remember）。
 *
 * 只读飞书（花名册两次读取）；只写本机 data/person_openid_map.json，不改任何飞书表。
 *
 * 用法：
 *   node scripts/sync-person-openid-map.js
 *   node scripts/sync-person-openid-map.js --dry-run
 */
const fs = require('node:fs');
const path = require('node:path');

const personOfRow = (row, fieldName) => {
  const cell = (row?.fields || {})[fieldName];
  const first = Array.isArray(cell) ? cell[0] : cell;
  if (!first) return { id: '', name: '' };
  if (typeof first === 'string') return { id: first.trim(), name: '' };
  return {
    id: String(first.id || first.open_id || first.openId || '').trim(),
    name: String(first.name || first.en_name || '').trim(),
  };
};

/** 两份花名册（data / agent）按 record_id 配对，只返回两边都有 open_id 的员工。 */
const buildStaffPairs = ({ dataRows = [], agentRows = [], fieldName } = {}) => {
  const agentByRecord = new Map((agentRows || []).map((row) => [row.record_id, personOfRow(row, fieldName)]));
  const pairs = [];
  const skipped = [];
  for (const row of dataRows || []) {
    const data = personOfRow(row, fieldName);
    const agent = agentByRecord.get(row.record_id) || { id: '', name: '' };
    const name = data.name || agent.name || '';
    if (!data.id || !agent.id) {
      skipped.push({ recordId: row.record_id, name, missing: !data.id ? 'data' : 'agent' });
      continue;
    }
    pairs.push({ recordId: row.record_id, name, dataId: data.id, agentId: agent.id });
  }
  return { pairs, skipped };
};

const syncStaffPairs = ({ dataRows = [], agentRows = [], fieldName, remember, dryRun = false } = {}) => {
  const { pairs, skipped } = buildStaffPairs({ dataRows, agentRows, fieldName });
  let remembered = 0;
  if (!dryRun && typeof remember === 'function') {
    for (const pair of pairs) {
      if (pair.dataId === pair.agentId) continue;
      if (remember(pair.agentId, pair.dataId) === true) remembered += 1;
    }
  }
  return { staff: (dataRows || []).length, paired: pairs.length, remembered, skipped, pairs };
};

const loadEnv = () => {
  const serverRoot = path.resolve(__dirname, '..');
  const repoRoot = path.resolve(serverRoot, '..');
  const envPath = path.join(repoRoot, '.env');
  if (!fs.existsSync(envPath)) return;
  // eslint-disable-next-line global-require
  require('dotenv').config({ path: envPath, quiet: true });
};

const main = async () => {
  loadEnv();
  const dryRun = process.argv.includes('--dry-run');
  // eslint-disable-next-line global-require
  const { getSharedAppRouter } = require('../src/services/feishuAppRouter');
  // eslint-disable-next-line global-require
  const { V1BitableGateway } = require('../src/services/v1BitableGateway');
  // eslint-disable-next-line global-require
  const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
  // eslint-disable-next-line global-require
  const { remember } = require('../src/services/personOpenIdMap');
  const router = getSharedAppRouter();
  const fieldName = V1_BITABLE_SCHEMA.tables?.staff?.fields?.name;
  if (!fieldName) throw new Error('花名册缺少姓名字段映射');
  const read = (source) => new V1BitableGateway({
    client: router.getClientFor(source), mirrorBypass: true,
  }).listAll('staff');
  const [dataRows, agentRows] = await Promise.all([read('data'), read('agent')]);
  const result = syncStaffPairs({
    dataRows, agentRows, fieldName, remember, dryRun,
  });
  console.log(JSON.stringify({
    mode: dryRun ? 'dry-run' : 'write',
    staff: result.staff,
    paired: result.paired,
    remembered: result.remembered,
    skipped: result.skipped,
  }));
};

if (require.main === module) {
  main().catch((error) => {
    console.error(String(error?.stack || error));
    process.exit(1);
  });
}

module.exports = { personOfRow, buildStaffPairs, syncStaffPairs };
