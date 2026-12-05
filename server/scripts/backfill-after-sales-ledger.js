#!/usr/bin/env node
/**
 * 把本地已完成的售后任务补录到 Base「售后流水」。
 *
 * 默认干跑：只列出将要补录的任务，不写任何东西。
 * 真写必须显式 --write，并过 `assertWritableBase` 闸门
 * （测试 Base 或 FEISHU_ALLOW_PRODUCTION_WRITE=true 才放行）。
 *
 * 用法：
 *   node scripts/backfill-after-sales-ledger.js
 *   node scripts/backfill-after-sales-ledger.js --limit=20
 *   FEISHU_ALLOW_PRODUCTION_WRITE=true node scripts/backfill-after-sales-ledger.js --write
 */
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '..');
dotenv.config({ path: path.join(repoRoot, '.env'), quiet: true });

const parseArgs = (argv = []) => {
  const flags = { write: false, limit: 0 };
  for (const item of argv) {
    if (item === '--write') flags.write = true;
    else if (item === '--dry-run') flags.write = false;
    else if (item.startsWith('--limit=')) flags.limit = Math.max(0, Number(item.slice(8)) || 0);
  }
  return flags;
};

const readTasks = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => {
    const file = path.join(dir, name);
    try {
      return { file, task: JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch (error) {
      return { file, error: String(error?.message || error) };
    }
  });
};

const main = async () => {
  const flags = parseArgs(process.argv.slice(2));
  const dirs = [
    path.join(serverRoot, 'data', 'after_sales_returns'),
    path.join(serverRoot, 'data', 'after_sales_exchanges'),
  ];
  const all = dirs.flatMap((dir) => readTasks(dir)).filter((row) => {
    if (row.error) return true;
    return row.task?.status === 'completed' && row.task?.result;
  });
  const selected = flags.limit > 0 ? all.slice(0, flags.limit) : all;
  console.log(`售后任务文件：${all.length} 个已完成；本次处理：${selected.length} 个`);
  console.log(`模式：${flags.write ? '真写（--write）' : '干跑（默认，一个字都不写）'}`);

  const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');
  const { V1BitableGateway } = require('../src/services/v1BitableGateway');
  const { getLarkAgentCredentials } = require('../src/config/larkAgent');
  const { createAfterSalesLedgerService } = require('../src/services/afterSalesLedgerService');
  const { assertWritableBase } = require('../src/utils/writeTargetGuard');

  const targetAppToken = String(V1_BITABLE_SCHEMA.appToken || '').trim();
  if (flags.write) {
    try {
      assertWritableBase({ appToken: targetAppToken, scriptName: 'backfill-after-sales-ledger' });
    } catch (error) {
      console.error(`拒绝真写：${error.message}`);
      console.error('生产 Base 请显式带 FEISHU_ALLOW_PRODUCTION_WRITE=true 再跑。');
      process.exit(2);
    }
  }

  const { appId, appSecret } = getLarkAgentCredentials();
  const lark = require('@larksuiteoapi/node-sdk');
  const logger = { error() {}, warn() {}, info() {}, debug() {}, trace() {} };
  const client = new lark.Client({ appId, appSecret, logger });
  const gateway = new V1BitableGateway({ client });
  const service = createAfterSalesLedgerService({ gateway });

  const summary = { created: 0, skipped: 0, failed: 0, errors: [] };
  for (const row of selected) {
    if (row.error) {
      summary.failed += 1;
      summary.errors.push(`${row.file}: ${row.error}`);
      continue;
    }
    const task = row.task;
    const requestId = String(task.request_id || '').trim();
    const action = task.result?.action || (String(row.file).includes('exchange') ? 'exchange' : 'return');
    console.log(`- ${requestId} ${action} ${task.completed_at || ''}`);
    if (!flags.write) continue;
    try {
      const result = await service.recordFromTask(task, { dataSource: '补录' });
      if (result.created) summary.created += 1; else summary.skipped += 1;
    } catch (error) {
      summary.failed += 1;
      summary.errors.push(`${requestId || row.file}: ${error.message}`);
      console.error(`  ✗ ${error.message}`);
    }
  }

  console.log('');
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failed > 0) process.exit(1);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`补录失败：${error.message}`);
    process.exit(1);
  });
}

module.exports = { parseArgs, readTasks };