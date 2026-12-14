'use strict';

/** 天气记录（Open-Meteo，邯郸）：配置先行；代码只消费这里。 */
const WEATHER = Object.freeze({
  city: '邯郸',
  latitude: 36.6,
  longitude: 114.49,
  timezone: 'Asia/Shanghai',
  apiUrl: 'https://api.open-meteo.com/v1/forecast',
  backfillDays: 90,
  // 每日 00:10（上海时间）之后跑：抓**昨天**的最终数据，日期 = 昨天。
  hour: 0,
  minute: 10,
  intervalMs: 10 * 60 * 1000,
  source: 'open-meteo',
  fields: Object.freeze({
    date: 'date', max: 'max', min: 'min', mean: 'mean', precip: 'precip', weather: 'weather', rainSnow: 'rainSnow', source: 'source',
  }),
  weatherCodes: Object.freeze({
    0: '晴', 1: '晴间多云', 2: '多云', 3: '阴',
    45: '雾', 48: '雾凇',
    51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 56: '冻雨', 57: '冻雨',
    61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
    71: '小雪', 73: '中雪', 75: '大雪', 77: '米雪',
    80: '阵雨', 81: '阵雨', 82: '阵雨', 85: '阵雪', 86: '阵雪',
    95: '雷阵雨', 96: '雷阵雨', 99: '雷阵雨',
  }),
  rainSnowCodes: Object.freeze([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]),
});

module.exports = { WEATHER };