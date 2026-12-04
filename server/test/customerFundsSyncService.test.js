'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCustomerFundsSyncService } = require('../src/services/customerFundsSyncService');
const { CUSTOMER_FUNDS_TABLE } = require('../src/config/customerFunds');
const { V1_BITABLE_SCHEMA } = require('../src/config/v1BitableSchema');

const F = CUSTOMER_FUNDS_TABLE.fields;
const P = V1_BITABLE_SCHEMA.tables.paymentRecord.fields;
const D = V1_BITABLE_SCHEMA.tables.salesDetail.fields;
const PRODUCT = V1_BITABLE_SCHEMA.tables.product.fields;

const payment = ({ id, tx, amount, status, entry = '', receivedAt = 1000, createdAt = 1000, recordId = id }) => ({
  record_id: id,
  fields: {
    [P.receiptId]: tx,
    [P.amount]: amount,
    [P.status]: status,
    [P.salesEntry]: entry ? [{ record_ids: [entry] }] : [],
    [P.receivedAt]: receivedAt,
    [P.createdAt]: createdAt,
    __recordId: recordId,
  },
});
const funds = ({ id, tx, customer = '', contact = '', type = '', open = 0, status = '未结清', sId = '' }) => ({
  record_id: id,
  fields: {
    [F.customer]: customer,
    [F.contact]: contact,
    [F.transactionId]: tx,
    [F.businessType]: type,
    [F.openAmount]: open,
    [F.settleStatus]: status,
    [F.sTransaction]: sId ? [{ record_ids: [sId] }] : [],
    [F.source]: tx.startsWith('INIT:') ? '期初余额' : 'S交易明细',
  },
});
const detail = ({ id, entry, productId, size, number }) => ({
  record_id: id,
  fields: {
    [D.salesEntry]: [{ record_ids: [entry] }],
    [D.product]: [{ record_ids: [productId] }],
    [D.size]: size,
    __number: number,
  },
});
const product = ({ id, number }) => ({ record_id: id, fields: { [PRODUCT.number]: number } });

const gatewayOf = (seed) => {
  const tables = {
    paymentRecord: seed.payments || [],
    customerFunds: seed.funds || [],
    salesDetail: seed.details || [],
    product: seed.products || [],
  };
  let seq = 0;
  const physical = (patch) => Object.fromEntries(Object.entries(patch).map(([key, value]) => [F[key] || key, value]));
  return {
    tables,
    async listAll(key) { return tables[key] || []; },
    async create(key, patch) {
      seq += 1;
      const record = { record_id: key + '_new_' + seq, fields: { ...physical(patch) } };
      tables[key].push(record);
      return { recordId: record.record_id, record };
    },
    async update(key, id, patch) {
      const record = tables[key].find((row) => row.record_id === id);
      if (!record) throw new Error('missing record ' + id);
      Object.assign(record.fields, physical(patch));
      return record;
    },
  };
};

const seed = () => ({
  payments: [
    payment({ id: 's_unpaid', tx: 'TX-U', amount: 160, status: '未收款', entry: 'e1', receivedAt: 0, createdAt: 1000 }),
    payment({ id: 's_deposit', tx: 'TX-D', amount: 79, status: '已留存', entry: 'e2', receivedAt: 0, createdAt: 1000 }),
    payment({ id: 's_paid', tx: 'TX-P', amount: 100, status: '已收款', entry: 'e3', receivedAt: 2000, createdAt: 1000 }),
    payment({ id: 's_zero', tx: 'TX-Z', amount: 0, status: '未收款', entry: 'e4' }),
    payment({ id: 's_pending', tx: 'TX-W', amount: 50, status: '待平台结算', entry: 'e5' }),
  ],
  funds: [
    funds({ id: 'f_init', tx: 'INIT:init', customer: '期初客户', type: '期初余额', open: 400, status: '未结清' }),
    funds({ id: 'f_deposit', tx: 'TX-D', customer: '老客户', contact: '13800000000', type: '客户留存款', open: 79, sId: 's_deposit' }),
    funds({ id: 'f_paid', tx: 'TX-P', customer: '已付客户', contact: '13900000000', type: '客户未付款', open: 100, sId: 's_paid' }),
  ],
  details: [
    detail({ id: 'd1', entry: 'e1', productId: 'p1', size: 39 }),
    detail({ id: 'd2', entry: 'e2', productId: 'p2', size: 40 }),
  ],
  products: [
    product({ id: 'p1', number: '5689-8|黑色|女' }),
    product({ id: 'p2', number: '66015|棕色|女' }),
  ],
});

test('全量同步：新建未收款/留存款，结算已收款，跳过 0 元与待平台结算，保留客户信息', async () => {
  const gateway = gatewayOf(seed());
  const service = createCustomerFundsSyncService({ gateway });
  const stats = await service.syncAll();
  assert.equal(stats.created, 1);
  assert.equal(stats.settled, 1);
  assert.ok(stats.skipped >= 1);

  const byTx = new Map(gateway.tables.customerFunds.map((row) => [row.fields[F.transactionId], row]));
  const unpaid = byTx.get('TX-U');
  assert.equal(unpaid.fields[F.customer], '');
  assert.equal(unpaid.fields[F.contact], '');
  assert.equal(unpaid.fields[F.businessType], '客户未付款');
  assert.equal(unpaid.fields[F.openAmount], 160);
  assert.equal(unpaid.fields[F.purchaseContent], '5689-8|黑色|女|39');
  assert.equal(unpaid.fields[F.settleStatus], '未结清');
  assert.equal(unpaid.fields[F.occurredAt], 1000, '交易日 = 创建时间');
  assert.equal(unpaid.fields[F.settledAt], undefined, '未结清不写结清日期');

  assert.equal(byTx.get('TX-D').fields[F.customer], '老客户');
  assert.equal(byTx.get('TX-D').fields[F.contact], '13800000000');
  assert.equal(byTx.get('TX-D').fields[F.openAmount], 79);
  assert.equal(byTx.get('TX-D').fields[F.occurredAt], 1000, '留存款的交易日 = 创建时间');
  assert.equal(byTx.get('TX-D').fields[F.settledAt], undefined, '未结清时不写结清日期');

  const paid = byTx.get('TX-P');
  assert.equal(paid.fields[F.customer], '已付客户');
  assert.equal(paid.fields[F.contact], '13900000000');
  assert.equal(paid.fields[F.openAmount], 0);
  assert.equal(paid.fields[F.settleStatus], '已结清');
  assert.equal(paid.fields[F.occurredAt], 1000, '交易日 = 创建时间');
  assert.equal(paid.fields[F.settledAt], 2000, '结清日期 = 收付日');
  assert.equal(byTx.has('TX-Z'), false);
  assert.equal(byTx.has('TX-W'), false);
  assert.equal(byTx.get('INIT:init').fields[F.customer], '期初客户');
});

test('全量同步幂等：再跑一次不重复创建', async () => {
  const gateway = gatewayOf(seed());
  const service = createCustomerFundsSyncService({ gateway });
  await service.syncAll();
  const before = gateway.tables.customerFunds.length;
  const stats = await service.syncAll();
  assert.equal(gateway.tables.customerFunds.length, before);
  assert.equal(stats.created, 0);
});

test('增量同步：只处理本次变更，已收款结算且不改客户信息', async () => {
  const gateway = gatewayOf(seed());
  const service = createCustomerFundsSyncService({ gateway });
  const changed = gateway.tables.paymentRecord.find((row) => row.record_id === 's_unpaid');
  changed.fields[P.receiptId] = 'TX-U';
  const stats = await service.handleTableChanges([{ record_id: 's_unpaid', action: 'record_added' }]);
  assert.equal(stats.created, 1);
  const row = gateway.tables.customerFunds.find((item) => item.fields[F.transactionId] === 'TX-U');
  assert.ok(row);
  assert.equal(row.fields[F.businessType], '客户未付款');

  const paid = gateway.tables.paymentRecord.find((item) => item.record_id === 's_paid');
  paid.fields[P.status] = '已收款';
  await service.handleTableChanges([{ record_id: 's_paid', action: 'record_edited' }]);
  const settled = gateway.tables.customerFunds.find((item) => item.fields[F.transactionId] === 'TX-P');
  assert.equal(settled.fields[F.openAmount], 0);
  assert.equal(settled.fields[F.customer], '已付客户');
});

test('删除事件不物理删除客户往来', async () => {
  const gateway = gatewayOf(seed());
  const service = createCustomerFundsSyncService({ gateway });
  await service.handleTableChanges([{ record_id: 's_paid', action: 'record_deleted' }]);
  assert.ok(gateway.tables.customerFunds.some((row) => row.fields[F.transactionId] === 'TX-P'));
});
