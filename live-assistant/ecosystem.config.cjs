'use strict';
// 独立 PM2 配置（不写进 server/ecosystem.config.js，与零售后端互不影响）。
module.exports = {
  apps: [{
    name: 'live-assistant',
    script: 'src/server.js',
    cwd: __dirname,
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    max_memory_restart: '300M',
    env: { NODE_ENV: 'production' },
  }],
};
