'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getDataAppCredentials } = require('../src/config/larkAgent');

const restore = (env) => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

test('AC-DATA-1 配置了数据应用 ⇒ Bitable 用数据应用凭证', () => {
  const before = { LARK_AGENT_APP_ID: process.env.LARK_AGENT_APP_ID, LARK_AGENT_APP_SECRET: process.env.LARK_AGENT_APP_SECRET, FEISHU_DATA_APP_ID: process.env.FEISHU_DATA_APP_ID, FEISHU_DATA_APP_SECRET: process.env.FEISHU_DATA_APP_SECRET };
  process.env.LARK_AGENT_APP_ID = 'agent_id';
  process.env.LARK_AGENT_APP_SECRET = 'agent_secret';
  process.env.FEISHU_DATA_APP_ID = 'data_id';
  process.env.FEISHU_DATA_APP_SECRET = 'data_secret';
  try {
    assert.deepEqual(getDataAppCredentials(), { appId: 'data_id', appSecret: 'data_secret', source: 'data_app' });
  } finally { restore(before); }
});

test('AC-DATA-2 没配数据应用 / 只配一半 ⇒ 回退机器人应用（行为不变）', () => {
  const before = { LARK_AGENT_APP_ID: process.env.LARK_AGENT_APP_ID, LARK_AGENT_APP_SECRET: process.env.LARK_AGENT_APP_SECRET, FEISHU_DATA_APP_ID: process.env.FEISHU_DATA_APP_ID, FEISHU_DATA_APP_SECRET: process.env.FEISHU_DATA_APP_SECRET };
  process.env.LARK_AGENT_APP_ID = 'agent_id';
  process.env.LARK_AGENT_APP_SECRET = 'agent_secret';
  delete process.env.FEISHU_DATA_APP_ID;
  process.env.FEISHU_DATA_APP_SECRET = 'only_secret';
  try {
    assert.deepEqual(getDataAppCredentials(), { appId: 'agent_id', appSecret: 'agent_secret', source: 'lark_agent' });
  } finally { restore(before); }
});