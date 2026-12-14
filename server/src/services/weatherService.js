'use strict';

/** 天气记录：Open-Meteo → 飞书「天气记录」表（按日期去重，抓取时间交给飞书自动字段）。 */
const fs = require('fs');
const path = require('path');
const { WEATHER } = require('../config/weather');
const { logInfo, logWarn } = require('../utils/logger');

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const dayOf = (ts) => new Date(Number(ts) + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
const epochOfDate = (date) => {
  const [y, m, d] = String(date).split('-').map(Number);
  return Date.UTC(y, m - 1, d) - SHANGHAI_OFFSET_MS;
};

const createWeatherService = ({ gateway, fetchImpl = fetch, config = WEATHER, now = () => Date.now(), stateDir } = {}) => {
  if (!gateway) throw new Error('WeatherService requires gateway');
  const lastRunFile = path.join(stateDir || path.join(__dirname, '../../data/weather'), 'last_run.json');

  const fetchDaily = async ({ pastDays } = {}) => {
    const days = Number(pastDays || config.backfillDays) + 1;
    const params = new URLSearchParams({
      latitude: String(config.latitude),
      longitude: String(config.longitude),
      daily: 'temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum,weather_code',
      timezone: config.timezone,
      past_days: String(days),
      forecast_days: '1',
    });
    const response = await fetchImpl(`${config.apiUrl}?${params.toString()}`);
    if (!response || response.ok === false) throw new Error('weather_api_failed');
    const data = await response.json();
    return data?.daily || {};
  };

  const mapDaily = (daily, today) => {
    const dates = Array.isArray(daily.time) ? daily.time : [];
    const rows = [];
    for (let index = 0; index < dates.length; index += 1) {
      const date = String(dates[index] || '');
      if (!date || date >= today) continue; // 只写已完成的日子（昨天及更早）
      const code = Number(daily.weather_code?.[index]);
      const precip = Number(daily.precipitation_sum?.[index]) || 0;
      rows.push({
        date,
        max: Number(daily.temperature_2m_max?.[index]),
        min: Number(daily.temperature_2m_min?.[index]),
        mean: Number(daily.temperature_2m_mean?.[index]),
        precip,
        weather: config.weatherCodes[code] || '',
        rainSnow: precip > 0 || config.rainSnowCodes.includes(code),
      });
    }
    return rows;
  };

  const sync = async ({ days = config.backfillDays, onlyDate = '' } = {}) => {
    const daily = await fetchDaily({ pastDays: days });
    const today = dayOf(now());
    const rows = mapDaily(daily, today).filter((row) => !onlyDate || row.date === onlyDate);
    const existing = await gateway.listAll('weather').catch(() => []);
    const seen = new Set((existing || []).map((row) => {
      const value = row?.fields?.[gateway.table('weather').fields.date];
      return Number.isFinite(Number(value)) ? dayOf(Number(value)) : '';
    }).filter(Boolean));
    const pending = rows.filter((row) => !seen.has(row.date));
    const fields = gateway.table('weather').fields;
    if (pending.length) {
      await gateway.createBatch('weather', pending.map((row) => ({
        [fields.date]: epochOfDate(row.date),
        [fields.max]: row.max,
        [fields.min]: row.min,
        [fields.mean]: row.mean,
        [fields.precip]: row.precip,
        [fields.weather]: row.weather,
        [fields.rainSnow]: row.rainSnow,
        [fields.source]: config.source,
      })), { correlation: { reason: 'weather_sync' } });
    }
    logInfo('weather.sync.done', { fetched: rows.length, created: pending.length, skipped: rows.length - pending.length });
    return { fetched: rows.length, created: pending.length, skipped: rows.length - pending.length };
  };

  const dailyRun = async () => {
    const current = new Date(now() + SHANGHAI_OFFSET_MS);
    if (current.getUTCHours() * 60 + current.getUTCMinutes() < config.hour * 60 + config.minute) {
      return { ok: true, skipped: 'too_early' };
    }
    const day = dayOf(now());
    let last = '';
    try { last = JSON.parse(fs.readFileSync(lastRunFile, 'utf8')).day || ''; } catch (_) { last = ''; }
    if (last === day) return { ok: true, skipped: 'already_ran' };
    const yesterday = dayOf(now() - 24 * 60 * 60 * 1000);
    const result = await sync({ days: 1, onlyDate: yesterday });
    try {
      fs.mkdirSync(path.dirname(lastRunFile), { recursive: true });
      fs.writeFileSync(lastRunFile, JSON.stringify({ day, at: new Date(now()).toISOString() }));
    } catch (_) { /* 状态写失败不影响下次去重 */ }
    return { ok: true, ...result };
  };

  return { fetchDaily, mapDaily, sync, dailyRun, lastRunFile };
};

module.exports = { createWeatherService, dayOf, epochOfDate };