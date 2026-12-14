#!/usr/bin/env node
'use strict';
require('dotenv').config();
const { V1BitableGateway } = require('../src/services/v1BitableGateway');
const { createWeatherService } = require('../src/services/weatherService');
const { WEATHER } = require('../src/config/weather');

(async () => {
  const gateway = new V1BitableGateway({ mirrorBypass: true });
  const service = createWeatherService({ gateway });
  const days = Number(process.argv[2]) || WEATHER.backfillDays;
  const result = await service.sync({ days });
  console.log(JSON.stringify({ ok: true, days, ...result }));
})().catch((error) => { console.error('weather backfill failed:', error.message); process.exit(1); });