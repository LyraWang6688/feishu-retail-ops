'use strict';

/**
 * 一次性回填：S交易明细 → 客户资金往来。
 *
 * 用法（服务器上，确认允许写生产后）：
 *   FEISHU_ALLOW_PRODUCTION_WRITE=true node scripts/sync_customer_funds.js
 *
 * 只写客户资金往来的派生字段；不会覆盖客户姓名 / 联系方式，也不会回写 S交易明细。
 */
const path = require('node:path');

require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

const { V1BitableGateway } = require('../src/services/v1BitableGateway');
const { createCustomerFundsSyncService } = require('../src/services/customerFundsSyncService');

const main = async () => {
  if (String(process.env.FEISHU_ALLOW_PRODUCTION_WRITE || '').toLowerCase() !== 'true') {
    throw new Error('拒绝执行：回填会写生产表，请显式设置 FEISHU_ALLOW_PRODUCTION_WRITE=true');
  }
  const gateway = new V1BitableGateway();
  const service = createCustomerFundsSyncService({ gateway });
  const stats = await service.syncAll();
  console.log(JSON.stringify(stats, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
