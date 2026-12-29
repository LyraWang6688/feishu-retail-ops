'use strict';
module.exports = {
  apps: [{
    name: 'eos-collector',
    script: 'eos-browser/bridge.cjs',
    cwd: __dirname,
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    max_memory_restart: '500M',
    env: { NODE_ENV: 'production' },
  }],
};
