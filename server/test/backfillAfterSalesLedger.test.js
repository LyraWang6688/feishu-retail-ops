'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, readTasks } = require('../scripts/backfill-after-sales-ledger');

test('补录脚本参数：--write / --limit，默认干跑', () => {
  assert.deepEqual(parseArgs([]), { write: false, limit: 0 });
  assert.deepEqual(parseArgs(['--write', '--limit=20']), { write: true, limit: 20 });
  assert.deepEqual(parseArgs(['--write', '--dry-run']), { write: false, limit: 0 }, 'dry-run 优先');
});

test('补录脚本读任务：坏 JSON 不中断，返回 error 行', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-backfill-'));
  fs.writeFileSync(path.join(dir, 'ok.json'), JSON.stringify({ request_id: 'r1', status: 'completed', result: { action: 'return' } }));
  fs.writeFileSync(path.join(dir, 'bad.json'), '{not json');
  const rows = readTasks(dir);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((row) => row.task?.request_id === 'r1'));
  assert.ok(rows.some((row) => row.error));
});