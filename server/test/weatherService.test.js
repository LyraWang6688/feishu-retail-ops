'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWeatherService, dayOf, epochOfDate } = require('../src/services/weatherService');

const FIELDS = { date: '日期', max: '最高温', min: '最低温', mean: '平均温', precip: '降水量', weather: '天气', rainSnow: '是否雨雪', source: '数据来源' };
const makeGateway = (existing = []) => {
  const created = [];
  return {
    created,
    table: () => ({ tableId: 't_weather', fields: FIELDS }),
    listAll: async () => existing,
    createBatch: async (tableKey, rows) => { created.push(...rows); return rows.map((r, i) => ({ recordId: 'r' + i, record: r })); },
  };
};
const makeFetch = (daily) => async () => ({ ok: true, json: async () => ({ daily }) });
const DAILY = {
  time: ['2026-12-12', '2026-12-13', '2026-12-14'],
  temperature_2m_max: [9.2, 7.8, 5.1],
  temperature_2m_min: [-1.2, -2, -3],
  temperature_2m_mean: [4.1, 2.6, 1.0],
  precipitation_sum: [0, 3.6, 0],
  weather_code: [0, 71, 3],
};

test('天气同步：只写昨天及更早，按日期去重，天气代码/雨雪/时区正确', async () => {
  const gateway = makeGateway([{ record_id: 'old', fields: { [FIELDS.date]: epochOfDate('2026-12-12') } }]);
  const now = () => Date.parse('2026-12-14T00:20:00+08:00');
  const service = createWeatherService({ gateway, fetchImpl: makeFetch(DAILY), now });
  const result = await service.sync({ days: 3 });
  assert.deepEqual(result, { fetched: 2, created: 1, skipped: 1 });
  const row = gateway.created[0];
  assert.equal(row[FIELDS.date], epochOfDate('2026-12-13'));
  assert.equal(row[FIELDS.weather], '小雪');
  assert.equal(row[FIELDS.rainSnow], true);
  assert.equal(row[FIELDS.source], 'open-meteo');
  assert.equal(Object.prototype.hasOwnProperty.call(row, '抓取时间'), false);
});

test('每日 00:10 之前不跑；之后一天只跑一次', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weather-state-'));
  const gateway = makeGateway();
  let now = Date.parse('2026-12-14T00:05:00+08:00');
  const service = createWeatherService({ gateway, fetchImpl: makeFetch(DAILY), now: () => now, stateDir: dir });
  assert.deepEqual(await service.dailyRun(), { ok: true, skipped: 'too_early' });
  now = Date.parse('2026-12-14T00:20:00+08:00');
  const first = await service.dailyRun();
  assert.equal(first.ok, true);
  assert.equal(first.created, 1);
  const second = await service.dailyRun();
  assert.deepEqual(second, { ok: true, skipped: 'already_ran' });
});

test('dayOf 固定上海时间', () => {
  assert.equal(dayOf(Date.parse('2026-12-14T00:01:00+08:00')), '2026-12-14');
  assert.equal(dayOf(Date.parse('2026-12-13T23:59:00+08:00')), '2026-12-13');
});