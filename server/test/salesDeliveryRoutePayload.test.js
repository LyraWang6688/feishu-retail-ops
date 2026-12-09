'use strict';

/**
 * 交割单路由包装层的「payload 透传」哨兵（2026-12-09 线上事故后加）。
 *
 * 事故：弹窗填了 2 条赠品，job payload 里也有；但路由的 deliver 包装
 * 只把 3 个字段传给服务 ⇒ 赠品静默丢失（没有报错、也没有日志）。
 * 判据：少传任何一个（accessoryRows / giftRows / task_id）就红。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROUTE = path.join(__dirname, '..', 'src/routes/workbenchSalesDelivery.js');
const SERVICE = path.join(__dirname, '..', 'src/services/salesDeliveryService.js');

test('AC-SD-ROUTE-1 交付包装必须透传 配品/赠品 + task_id', () => {
  const src = fs.readFileSync(ROUTE, 'utf8');
  assert.match(src, /accessoryRows: Array\.isArray\(payload\.accessoryRows\)/, '必须透传 accessoryRows');
  assert.match(src, /giftRows: Array\.isArray\(payload\.giftRows\)/, '必须透传 giftRows');
  assert.match(src, /task_id: correlation\?\.task_id/, '必须透传 task_id（追加模式的幂等键）');
});

test('AC-SD-ROUTE-2 收款包装必须把整个 payload 交给 pay（不能逐字段挑）', () => {
  const src = fs.readFileSync(ROUTE, 'utf8');
  assert.match(src, /pay: \(payload\) => getPay\(\)\.pay\(payload\)/, '收款必须整包透传');
});

test('AC-SD-ROUTE-3 服务层 _deliver 必须接住这两个字段', () => {
  const src = fs.readFileSync(SERVICE, 'utf8');
  assert.match(src, /accessoryRows = \[\], giftRows = \[\]/, '_deliver 入参必须有 accessoryRows / giftRows');
});
