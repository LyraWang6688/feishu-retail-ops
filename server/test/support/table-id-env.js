'use strict';

/**
 * 测试专用预加载：给 **17 张表**都塞一个**测试用** tableId。
 *
 * 为什么需要它（2026-10-17，业务负责人指令）：
 *   「代码里 15 个兜底默认值**可以删除了，统统从环境变量读**」
 *   ⇒ `v1BitableSchema` 现在**没有任何硬编码 tableId**（17 张全部 `getEnv('FEISHU_V1_*_TABLE_ID')`）。
 *   ⇒ 单测进程不加载 `.env` ⇒ 若这里不补，任何引用 schema 的用例都会拿到**空串**
 *     （`v1BitableGateway` 会当场抛「未配置 table_id」）。
 *
 * 🔴 只给**测试**用：生产/本地跑服务靠各自 `.env`（见 `.env.example`）。
 * 🔴 值刻意用 `tbl_test_*`（**不是**生产 id）：万一有测试意外走到"真请求"也不会打到生产表。
 * ⭐ 已有环境变量时不覆盖（`if (!process.env[key])`）⇒ 用例自己显式设的值仍然生效。
 *
 * 由 `package.json` 的 test 脚本通过 `--require` 预加载（已实测 Node 20 / 24 都会传到测试子进程）。
 */
/**
 * ⚠️ **刻意不包含** `FEISHU_V1_ACCESSORY_TABLE_ID` / `FEISHU_V1_SIZE_TABLE_ID`：
 *   这两张在本次改动**之前就没有兜底**（测试进程里一直是**空串**，服务会因此跳过读它们）——
 *   很多既有判据的"读表次数"就是按这个形状钉的。塞上值会凭空多出读 → 一堆**假红**。
 *   需要它们的用例自己显式设（既有做法：`orderThreeStates` 等在假网关里覆盖 tableId）。
 */
/**
 * ⭐ 2026-11-08（#948）：统一异步任务的本地 job 存储目录 —— 测试进程里指到**临时目录**。
 *
 * 为什么：job 存储默认落 `server/data/async_jobs/`（gitignored）。测试若共用那一份，
 *   上一次跑留下的 `succeeded` job 会让本次"同一个 submitKey"直接命中终态 ⇒ 写入口不再跑 ⇒ **跨次假红/假绿**。
 *   ⭐ 每个测试进程一个 mkdtemp ⇒ 同进程内仍共享（状态接口/去重语义照测），跨进程互不影响。
 */
if (!process.env.ASYNC_JOBS_DIR) {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  process.env.ASYNC_JOBS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-async-jobs-'));
}

const TEST_TABLE_IDS = Object.freeze({
  FEISHU_V1_PRODUCT_TABLE_ID: 'tbl_test_product',
  FEISHU_V1_COLOR_TABLE_ID: 'tbl_test_color',
  FEISHU_V1_CATEGORY_TABLE_ID: 'tbl_test_category',
  FEISHU_V1_BEHAVIOR_TABLE_ID: 'tbl_test_behavior',
  FEISHU_V1_GROUP_BUY_VOUCHER_TABLE_ID: 'tbl_test_group_buy_voucher',
  FEISHU_V1_PAYMENT_METHOD_TABLE_ID: 'tbl_test_payment_method',
  FEISHU_V1_SUPPLIER_TABLE_ID: 'tbl_test_supplier',
  FEISHU_V1_SUPPLIER_BALANCE_INIT_TABLE_ID: 'tbl_test_supplier_balance_init',
  FEISHU_V1_SALES_SUMMARY_TABLE_ID: 'tbl_test_sales_summary',
  FEISHU_V1_SALES_ENTRY_TABLE_ID: 'tbl_test_sales_entry',
  FEISHU_V1_SALES_DETAIL_TABLE_ID: 'tbl_test_sales_detail',
  FEISHU_V1_PAYMENT_RECORD_TABLE_ID: 'tbl_test_payment_record',
  FEISHU_V1_ACCESSORY_SALE_TABLE_ID: 'tbl_test_accessory_sale',
  FEISHU_V1_STAFF_TABLE_ID: 'tbl_test_staff',
  FEISHU_V1_STAFF_ROLE_TABLE_ID: 'tbl_test_staff_role',
  FEISHU_V1_ATTENDANCE_TABLE_ID: 'tbl_test_attendance',
  FEISHU_V1_SALARY_TABLE_ID: 'tbl_test_salary',
  FEISHU_V1_PRODUCT_GROUP_TABLE_ID: 'tbl_test_product_group',
  FEISHU_V1_PAYMENT_TRANSACTION_TABLE_ID: 'tbl_test_payment_transaction',
  FEISHU_V1_PURCHASE_REQUEST_TABLE_ID: 'tbl_test_purchase_request',
  FEISHU_V1_ACCESSORY_PURCHASE_DETAIL_TABLE_ID: 'tbl_test_accessory_purchase_detail',
  FEISHU_V1_PURCHASE_ORDER_BATCH_TABLE_ID: 'tbl_test_purchase_order_batch',
  FEISHU_V1_INVENTORY_LEDGER_TABLE_ID: 'tbl_test_inventory_ledger',
  FEISHU_V1_LIVE_INVENTORY_TABLE_ID: 'tbl_test_live_inventory',
  FEISHU_V1_EXPENSE_LEDGER_TABLE_ID: 'tbl_test_expense_ledger',
  FEISHU_V1_LABEL_PRINT_REQUEST_TABLE_ID: 'tbl_test_label_print_request',
  FEISHU_V1_VOUCHER_PRINT_LOG_TABLE_ID: 'tbl_test_voucher_print_log',
  FEISHU_V1_CUSTOMER_FUNDS_TABLE_ID: 'tbl_test_customer_funds',
  FEISHU_V1_AFTER_SALES_LEDGER_TABLE_ID: 'tbl_test_after_sales_ledger',
});

for (const [key, value] of Object.entries(TEST_TABLE_IDS)) {
  if (!process.env[key]) process.env[key] = value;
}

module.exports = { TEST_TABLE_IDS };
