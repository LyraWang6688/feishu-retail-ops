import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

const mockApi = async (page, {
  orders = [], dailyCashRecord = undefined, dailyCashPost = null,
  dailyCashReference = { date: '2026-11-20', retained_amount: 320 },
  dailyCashPostDelayMs = 0,
  permissions = ['sales.dailyCash.read'],
} = {}) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/staff/me') {
      return route.fulfill(json({ success: true, actor: { roleNames: ['结算人'], permissions } }));
    }
    if (path === '/api/workbench/sales/daily-cash') {
      if (route.request().method() === 'POST' && dailyCashPost) {
        if (dailyCashPostDelayMs > 0) await new Promise((resolve) => { setTimeout(resolve, dailyCashPostDelayMs); });
        return route.fulfill(json(dailyCashPost, 202));
      }
      return route.fulfill(json({
        success: true,
        date: '2026-11-21',
        record: dailyCashRecord === undefined ? {
          record_id: 'dc1', date: '2026-11-21', opening_amount: 500,
          withdrawal_amount: 0, withdrawal_saved: false, received_amount: 900, realtime_amount: 1320, sales_amount: 820,
          douyin_settlement_amount: 256.2, douyin_settlement_status: '未到账',
        } : dailyCashRecord,
        reference: dailyCashReference,
      }));
    }
    if (path === '/api/workbench/products/search') {
      return route.fulfill(json({
        success: true,
        items: [{
          recordId: 'p2', number: 'COMPLETE|黑|男', itemNo: 'COMPLETE', color: '黑',
          recordUrl: 'https://example.com/base?record=p2', hasSampleImage: false, imageUrl: '', issues: [],
        }],
      }));
    }
    if (path === '/api/workbench/customer-funds') {
      return route.fulfill(json({
        success: true,
        rows: [{
          recordId: 'cf1', customer: '', contact: '', customerKey: '__unassigned__', customerLabel: '未填写客户',
          transactionId: 'XSD-1-收款-02', source: 'S交易明细', occurredAt: 1795591855000,
          salesOrder: 'XSD-1', sTransaction: 'sd1', paymentStatus: '未收款', originalAmount: 100,
          openAmount: 100, openingBalance: 0, settleStatus: '未结清', settledAt: 0,
          businessType: '客户未付款', purchaseContent: '283-35|黑色|女|40', note: '', unpaidAmount: 100, depositAmount: 0, balanceImpact: -100, direction: '客户未付款',
        }, {
          recordId: 'cf4', customer: '小美', contact: '', customerKey: '小美', customerLabel: '小美',
          transactionId: 'XSD-4-留存-02', source: 'S交易明细', occurredAt: Date.now() - 2 * 86400000,
          salesOrder: 'XSD-4', sTransaction: 'sd4', paymentStatus: '已留存', originalAmount: 50,
          openAmount: 50, openingBalance: 0, settleStatus: '未结清', settledAt: 0,
          businessType: '客户留存款', purchaseContent: '283-35|黑色|女|40', note: '', unpaidAmount: 0, depositAmount: 50, balanceImpact: 50, direction: '客户留存款',
        }, {
          recordId: 'cf2', customer: '宁宁', contact: '', customerKey: '宁宁', customerLabel: '宁宁',
          transactionId: 'XSD-2-收款-02', source: 'S交易明细', occurredAt: Date.now() - 86400000,
          salesOrder: 'XSD-2', sTransaction: 'sd2', paymentStatus: '已收款', originalAmount: 100,
          openAmount: 0, openingBalance: 0, settleStatus: '已结清', settledAt: Date.now() - 86400000,
          businessType: '客户未付款', purchaseContent: '283-35|黑色|女|40', note: '', unpaidAmount: 0, depositAmount: 0, balanceImpact: 0, direction: '已结清',
        }, {
          recordId: 'cf3', customer: '旧客户', contact: '', customerKey: '旧客户', customerLabel: '旧客户',
          transactionId: 'XSD-3-收款-02', source: 'S交易明细', occurredAt: Date.now() - 40 * 86400000,
          salesOrder: 'XSD-3', sTransaction: 'sd3', paymentStatus: '已收款', originalAmount: 100,
          openAmount: 0, openingBalance: 0, settleStatus: '已结清', settledAt: Date.now() - 40 * 86400000,
          businessType: '客户未付款', purchaseContent: '283-35|黑色|女|40', note: '', unpaidAmount: 0, depositAmount: 0, balanceImpact: 0, direction: '已结清',
        }],
        customers: [{ key: '__unassigned__', customer: '', label: '未填写客户', unpaidAmount: 100, depositAmount: 0, balanceImpact: -100, count: 1 }],
        totals: { unpaidAmount: 100, depositAmount: 50, balanceImpact: -50 },
      }));
    }
    if (path.startsWith('/api/workbench/customer-funds/') && route.request().method() === 'POST') {
      return route.fulfill(json({ success: true, jobId: 'customer_funds_job_e2e', redirect_url: '/workbench/?toast=%E6%95%B0%E6%8D%AE%E6%8F%90%E4%BA%A4%E6%88%90%E5%8A%9F%EF%BC%8C%E5%90%8E%E5%8F%B0%E8%87%AA%E5%8A%A8%E5%86%99%E5%85%A5' }, 202));
    }
    if (path === '/api/workbench/purchase/supplier-balances') {
      return route.fulfill(json({
        success: true,
        windowDays: 30,
        suppliers: [{
          recordId: 'sup1', name: '七匹狼/吉祥鸟', balance: 10430,
          transactions: [
            { recordId: 'tx1', type: '付款', tradeDate: '2026-11-20T12:56:47+08:00', amount: 20000, balance: 10430 },
            { recordId: 'tx2', type: '报货', tradeDate: '2026-11-20T00:00:00+08:00', amount: 2732, balance: 30430 },
          ],
        }, {
          recordId: 'sup2', name: '恒安利', balance: -60, transactions: [],
        }],
      }));
    }
    if (path === '/api/workbench/products/delisted') {
      return route.fulfill(json({
        success: true,
        total: 2,
        items: [{
          recordId: 'down1', number: 'DOWN|黑|男', itemNo: 'DOWN', status: '无货', delisted: false,
          hasSampleImage: false, imageUrl: '',
        }, {
          recordId: 'down2', number: 'DOWN2|白|女', itemNo: 'DOWN2', status: '无货', delisted: false,
          hasSampleImage: false, imageUrl: '',
        }],
      }));
    }
    if (path.startsWith('/api/workbench/products/') && route.request().method() === 'DELETE') {
      const recordId = path.split('/').pop();
      return route.fulfill(json({
        success: true, accepted: true, job_id: `job_${recordId}`,
        toast: '数据提交成功，后台自动写入',
      }, 202));
    }
    if (path.startsWith('/api/workbench/async-jobs/')) {
      return route.fulfill(json({ success: true, job: { status: 'succeeded' } }));
    }
    if (path === '/api/workbench/products/completion') {
      const q = new URL(route.request().url()).searchParams.get('q');
      if (q) {
        return route.fulfill(json({
          success: true,
          query: q,
          items: [{
            recordId: 'p2', number: 'COMPLETE|黑|男', itemNo: 'COMPLETE', color: '黑',
            recordUrl: 'https://example.com/base?record=p2', hasSampleImage: false, imageUrl: '', issues: [],
          }],
        }));
      }
      return route.fulfill(json({
        success: true, total: 1,
        dimensions: [
          { key: 'sample', label: '样例图', count: 1, items: [{ number: 'E2E|黑|男', recordId: 'p1', recordUrl: 'https://example.com/base', imageUrl: '', missingProduct: '齐备', missingTag: '齐备' }] },
          { key: 'product', label: '商品信息缺失', count: 0, items: [] },
          { key: 'tag', label: '标签信息缺失', count: 0, items: [] },
        ],
      }));
    }
    if (path === '/api/workbench/sales/drafts') {
      return route.fulfill(json({ success: true, drafts: [] }));
    }
    if (path === '/api/workbench/sales/after-sales/scan-candidates') {
      // 2026-10-29：售后扫一扫落地页的只读候选（销售日 / 尺码 / 该单总金额）
      return route.fulfill(json({
        success: true,
        product: { record_id: 'p1', item_no: 'YD1', color: '黑' },
        days: 7,
        cutoff: Date.now() - 7 * 86400000,
        candidates: [{
          sales_entry_record_id: 'o1',
          order_no: 'XSD-E2E-001',
          sales_detail_record_id: 'd1',
          sales_date: Date.now(),
          sales_date_source: 'sold_at',
          size: 40,
          size_record_id: 's40',
          total_amount: 300,
          actual_amount: 100,
          fulfillment_status: '已交付',
          order: {
            order_no: 'XSD-E2E-001', recorded_at: Date.now() - 3600000, total_amount: 300,
            gift: '袜子×1', accessory: '鞋油×1', accessory_amount: 10,
            remark: '客户要求鞋盒压扁',
            payments: [{ method: '现金', amount: 100, status: '已收款' }],
            details: [{ record_id: 'd1', number: 'YD1|黑|男', size: 40, actual_amount: 100, fulfillment_status: '已交付' }],
          },
        }, {
          sales_entry_record_id: 'o2',
          order_no: 'XSD-E2E-002',
          sales_detail_record_id: 'd2',
          sales_date: Date.now() - 86400000,
          sales_date_source: 'sold_at',
          size: 41,
          size_record_id: 's41',
          total_amount: 200,
          actual_amount: 200,
          fulfillment_status: '已交付',
          order: {
            order_no: 'XSD-E2E-002', recorded_at: Date.now() - 86400000, total_amount: 200,
            payments: [{ method: '微信扫码', amount: 200, status: '已收款' }],
            details: [{ record_id: 'd2', number: 'YD1|黑|男', size: 41, actual_amount: 200, fulfillment_status: '已交付' }],
          },
        }],
        excluded: { byFulfillment: {}, notPosted: 0, outOfWindow: 0, missingSalesDate: 0 },
      }));
    }
    if (path === '/api/workbench/sales/after-sales/payment-methods') {
      return route.fulfill(json({ success: true, items: ['现金', '微信扫码'] }));
    }
    if (path === '/api/workbench/sales/after-sales/submit' && route.request().method() === 'POST') {
      // 表单 POST ⇒ 服务端入队后 303 回**工作台首页**并带统一 toast（与销售/采购一致）
      const toast = encodeURIComponent('数据提交成功，后台自动写入');
      return route.fulfill({
        status: 303,
        headers: { location: `/workbench/?toast=${toast}` },
        body: '',
      });
    }
    if (path === '/api/workbench/sales/after-sales/stock-sizes') {
      // 换尺码：与销售扫码页同一套视图模型（现货 / 预订 / 特殊码）
      return route.fulfill(json({
        success: true,
        groups: {
          inStock: [{ size: 40, count: 2 }],
          reserve: [{ size: 41, count: 0 }, { size: 42, count: 0 }],
          special: [{ size: 45, count: 0 }],
        },
      }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });
};

test.beforeEach(async ({ page }) => { await mockApi(page); });

test('六个领域 tab + 销售录单分组卡片', async ({ page }) => {
  const orderRequests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/workbench/sales/orders') orderRequests.push(request.url());
  });
  await page.goto('/workbench/');
  await expect(page).toHaveTitle('邯美工作台 · E2E');
  await expect(page.locator('.main-tab')).toHaveText(['销售', '供应', '库存', '分析', '营销', '配置']);
  const groups = page.locator('[data-scan-group]');
  await expect(groups).toHaveCount(3);
  await expect(page.locator('.scan-group-title')).toHaveText(['鞋类', '配品', '资金']);
  await expect(page.locator('.domain-cards .entry-card')).toHaveCount(6);
  await expect(groups.nth(0).locator('.entry-card h3')).toHaveText(['首次销售', '售后']);
  await expect(groups.nth(0).locator('[role="group"][aria-label="鞋类操作"] .entry-card-action')).toHaveText(['钱货交割', '录单修改', '草稿箱']);
  await expect(groups.nth(1).locator('.entry-card h3')).toHaveText(['配品销售']);
  await expect(groups.nth(2).locator('.entry-card h3')).toHaveText(['每日现金', '费用填写']);
  expect(orderRequests).toHaveLength(0);

  // 「钱货交割」按钮跳独立页。
  await page.getByRole('button', { name: '钱货交割' }).click();
  await expect(page).toHaveURL(/\/workbench\/sales-delivery\.html/);
  await expect(page.locator('[data-sd-tab]')).toHaveCount(3);
  expect(orderRequests, '原型页不请求订单接口').toHaveLength(0);
});

test('销售 → 费用填写：外链费用流水飞书表单', async ({ page }) => {
  const url = 'https://scnzoiwpgxik.feishu.cn/share/base/form/shrcn4ACSIZjmADJLbFefUxkcNf';
  await page.route(url, async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<title>费用填写</title>' });
  });
  await page.goto('/workbench/?module=sales&page=sales-entry');
  const link = page.getByRole('link', { name: /费用填写/ });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', url);
  await link.click();
  await expect(page).toHaveURL(url);
  await expect(page).toHaveTitle('费用填写');
});

test('分析 tab：6 张卡（实时库存第一），无子 Tab', async ({ page }) => {
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '分析', exact: true }).click();
  await expect(page.locator('[data-analysis-cards] .entry-card h3')).toHaveText([
    '实时库存', '销售分析', '供应分析', '库存分析', '客户往来', '供应商名录',
  ]);
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);
  await expect(page.getByText(/未知工作台模块/)).toHaveCount(0);
});

test('货品 → 货品资料：货品信息宽卡 + 四张配置卡；配置审计已删除', async ({ page }) => {
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await expect(page.getByRole('button', { name: '配置审计', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '货品资料', exact: true }).click();

  await expect(page.locator('[data-pp-info] h3')).toHaveText('货品信息');
  await expect(page.locator('[data-pp-info] .entry-card-action')).toHaveText(['上新', '下架', '完善', '查询']);
  await expect(page.locator('[data-pp-info] .entry-card-actions')).toHaveClass(/entry-card-actions--two/);
  const infoActionBoxes = await page.locator('[data-pp-info] .entry-card-action').evaluateAll((els) => els.map((el) => {
    const box = el.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }));
  expect(infoActionBoxes).toHaveLength(4);
  expect(Math.abs(infoActionBoxes[0].y - infoActionBoxes[1].y)).toBeLessThan(2);
  expect(Math.abs(infoActionBoxes[0].x - infoActionBoxes[2].x)).toBeLessThan(2);
  expect(Math.abs(infoActionBoxes[2].y - infoActionBoxes[3].y)).toBeLessThan(2);
  expect(infoActionBoxes[2].y).toBeGreaterThan(infoActionBoxes[0].y + 10);
  const productQueryLink = page.locator('[data-pp-info] a.entry-card-action');
  await expect(productQueryLink).toHaveAttribute('href', 'https://scnzoiwpgxik.feishu.cn/share/base/query/shrcnKTStyVCZ1GxvykywkTsMOg');
  await expect(productQueryLink).toHaveAttribute('target', '_blank');
  await expect(productQueryLink).toHaveAttribute('rel', 'noopener');
  expect(await productQueryLink.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');
  expect(await page.locator('[data-pp="cards"] .entry-card h3').allTextContents())
    .toEqual(['货品信息', '配品配置', '同步云盘', '同步团购券', '产品特点配置']);
  await expect(page.getByRole('button', { name: /配品配置/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /同步云盘/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /同步团购券/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /产品特点配置/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /数据写入审计/ })).toHaveCount(0);

  await page.getByRole('button', { name: '完善', exact: true }).click();
  await expect(page.locator('[data-pp-complete-tabs]')).toBeVisible();
});

test('配品配置：名称查重、赠品勾选、列表标签', async ({ page }) => {
  await mockApi(page);
  const rows = [
    { recordId: 'a1', name: '39元腰带', price: 39, cost: null, stockQuantity: 4, isGift: true, hasSampleImage: true, sampleImageUrl: '/api/workbench/products/accessories/a1/sample-image' },
    { recordId: 'a2', name: '鞋油', price: 15, cost: null, stockQuantity: 8, isGift: false, hasSampleImage: false },
  ];
  let submitted = null;
  await page.route('**/api/workbench/products/accessories**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/sample-image')) {
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
      });
    }
    if (url.pathname === '/api/workbench/products/accessories' && request.method() === 'GET') {
      return route.fulfill(json({ success: true, rows }));
    }
    if (url.pathname === '/api/workbench/products/accessories' && request.method() === 'POST') {
      submitted = JSON.parse(request.postData() || '{}');
      rows.push({ recordId: 'a3', name: submitted.name, price: submitted.price, cost: null, stockQuantity: null, isGift: submitted.isGift, hasSampleImage: false });
      return route.fulfill(json({ success: true, accepted: true, job_id: 'job_acc', toast: '数据提交成功，后台自动写入' }, 202));
    }
    return route.fallback();
  });

  await page.goto('/workbench/');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('button', { name: '货品资料', exact: true }).click();
  await page.getByRole('button', { name: /配品配置/ }).click();
  await expect(page.locator('.ac-form')).toBeVisible();
  await expect(page.locator('.ac-card')).toHaveCount(2);
  await expect(page.locator('.ac-card').filter({ hasText: '39元腰带' })).toContainText('赠品');
  await expect(page.locator('.ac-card').filter({ hasText: '鞋油' })).not.toContainText('赠品');

  await page.locator('.ac-card').filter({ hasText: '39元腰带' }).locator('.ac-thumb img').click();
  await expect(page.locator('[data-ac-image-modal]')).toBeVisible();
  await page.locator('[data-ac-image-close]').click();
  await expect(page.locator('[data-ac-image-modal]')).toBeHidden();

  const gift = page.locator('[data-ac-gift]');
  await expect(gift).not.toBeChecked();
  const nameBox = await page.locator('[data-ac-name]').boundingBox();
  const priceBox = await page.locator('[data-ac-price]').boundingBox();
  const costBox = await page.locator('[data-ac-cost]').boundingBox();
  const stockBox = await page.locator('[data-ac-stock]').boundingBox();
  const sampleBox = await page.locator('.ac-upload-row').boundingBox();
  const giftBox = await gift.boundingBox();
  expect(Math.abs(priceBox.y - nameBox.y)).toBeLessThan(6, '名称与单价同一行');
  expect(Math.abs(costBox.y - stockBox.y)).toBeLessThan(6, '成本与库存数量同一行');
  expect(giftBox.y).toBeGreaterThanOrEqual(sampleBox.y - 1);
  expect(giftBox.y + giftBox.height).toBeLessThanOrEqual(sampleBox.y + sampleBox.height + 1, '样例图与赠品同一行');

  // 名称全局唯一：前端先查重，重复名称不发请求。
  await page.locator('[data-ac-name]').fill(' 39元腰带 ');
  await page.locator('[data-ac-price]').fill('49');
  await gift.check();
  await page.getByRole('button', { name: '确认新增' }).click();
  await expect(page.getByText('已经有同名配品，不要重复添加')).toBeVisible();
  expect(submitted).toBeNull();

  await page.locator('[data-ac-name]').fill('新腰带');
  await page.getByRole('button', { name: '确认新增' }).click();
  // 2026-11-27：配品配置提交后统一回工作台并带 toast（与配品销售同一条回执）。
  await page.waitForURL(/\/workbench\/\?toast=/, { timeout: 8000 });
  expect(submitted.isGift).toBe(true);
  expect(submitted).not.toHaveProperty('category');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('button', { name: '货品资料', exact: true }).click();
  await page.getByRole('button', { name: /配品配置/ }).click();
  await expect(page.locator('.ac-card').filter({ hasText: '新腰带' })).toContainText('赠品');
});

test('分析 → 客户往来是真实页面', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '分析', exact: true }).click();
  await page.getByRole('button', { name: /客户往来/ }).click();
  await expect(page.locator('[data-page-kind="customer-funds"]')).toBeVisible();
  await expect(page.locator('.cf-summary-card').filter({ hasText: '客户未付款' })).toBeVisible();
  await expect(page.locator('[data-cf-section="open"]')).toBeVisible();
  await expect(page.locator('[data-cf-section="open"]')).toContainText('未结清');
  await expect(page.locator('[data-cf-bucket="unpaid"]')).toContainText('客户未付款');
  await expect(page.locator('[data-cf-bucket="deposit"]')).toContainText('客户留存款');
  await expect(page.locator('[data-cf-section="settled"]')).toBeVisible();
  await expect(page.locator('[data-cf-section="settled"]')).toContainText('近 30 天结清');
  await expect(page.getByRole('heading', { name: '未填写客户', exact: true })).toBeVisible();
  await expect(page.locator('[data-cf-contact]').first()).toBeVisible();
  await expect(page.locator('[data-cf-section="open"] .sq-order').first()).toBeVisible();
  await expect(page.locator('[data-cf-section="open"] .sq-detail-product').filter({ hasText: '283-35' }).first()).toBeVisible();
  await expect(page.locator('[data-cf-card="旧客户"]')).toHaveCount(0);
});

test('分析 → 供应分析：卡片直接打飞书供应总览外链（不再有交易流水 tab）', async ({ page }) => {
  await mockApi(page);
  await page.route('https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnsQOxVe44qxA7NSax77ygfd', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<title>供应总览</title>' });
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '供应', exact: true }).click();
  await expect(page.locator('.domain-cards:visible .entry-card')).toHaveCount(2);
  await expect(page.locator('.domain-cards:visible')).not.toContainText('货款支付');
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);
  await page.getByRole('button', { name: '分析', exact: true }).click();
  const analysisLink = page.getByRole('link', { name: /供应分析/ });
  await expect(analysisLink).toHaveAttribute('href', 'https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnsQOxVe44qxA7NSax77ygfd');
  await expect(page.locator('[data-analysis-module="supplier-balance"]')).toHaveCount(0);
  await analysisLink.click();
  await expect(page).toHaveURL('https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnsQOxVe44qxA7NSax77ygfd');
  await expect(page).toHaveTitle('供应总览');
});

test('供应 → 货款支付：原交易流水 + 每家供应商名字旁付款链接（现行货款飞书表单）', async ({ page }) => {
  await mockApi(page, { permissions: ['sales.dailyCash.read', 'purchase.payment.read'] });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '供应', exact: true }).click();
  await expect(page.locator('.domain-cards:visible .entry-card')).toHaveCount(3);
  const paymentCard = page.getByRole('link', { name: /货款支付/ });
  await expect(paymentCard).toHaveAttribute('href', '/workbench/supplier-payment.html');
  await paymentCard.click();
  await expect(page).toHaveURL(/\/workbench\/supplier-payment\.html$/);
  await expect(page.locator('[data-page-kind="supplier-balance"]')).toBeVisible();
  await expect(page.locator('.sb-page-title')).toHaveText('货款支付');
  await expect(page.locator('[data-sb-tab]')).toHaveCount(0);
  await expect(page.locator('[data-sb-card]')).toHaveCount(2);
  await expect(page.locator('[data-sb-card]').first()).toContainText('七匹狼/吉祥鸟');
  const pays = page.locator('[data-sb-card] .sb-pay');
  await expect(pays).toHaveCount(2);
  await expect(pays.first()).toHaveText('付款');
  await expect(pays.first()).toHaveAttribute('href', 'https://scnzoiwpgxik.feishu.cn/share/base/form/shrcnkw0A6W9JW9WKXo5cmPqNEb');
  await expect(pays.nth(1)).toHaveAttribute('href', 'https://scnzoiwpgxik.feishu.cn/share/base/form/shrcnkw0A6W9JW9WKXo5cmPqNEb');
  await expect(pays.first()).toHaveAttribute('target', '_blank');
  await page.getByPlaceholder('搜索供应商').fill('恒安利');
  await expect(page.locator('[data-sb-card]')).toHaveCount(1);
  await expect(page.locator('[data-sb-card]')).toContainText('恒安利');
  const pay = page.locator('[data-sb-card] .sb-pay');
  await expect(pay).toHaveCount(1);
  await expect(pay).toHaveAttribute('href', 'https://scnzoiwpgxik.feishu.cn/share/base/form/shrcnkw0A6W9JW9WKXo5cmPqNEb');
  await expect(pay).toHaveAttribute('aria-label', '给 恒安利 付款');
});

test('货款支付独立页：没有 purchase.payment.read 权限被拦下', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/supplier-payment.html');
  await expect(page.locator('#page-error')).toBeVisible();
  await expect(page.locator('#page-error')).toContainText('货款支付只对结算人开放');
  await expect(page.locator('[data-sb-card]')).toHaveCount(0);
});

test('每日现金：录单子卡片、期初已填写状态', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await expect(page.locator('[data-page-kind="sales-daily-cash"]')).toBeVisible();
  await expect(page.locator('[data-dc-summary]')).toContainText('¥500.00');
  await expect(page.locator('[data-dc-summary]')).toContainText('入账现金');
  await expect(page.locator('[data-dc-summary]')).toContainText('¥900.00');
  await expect(page.locator('[data-dc-summary]')).toContainText('实时现金');
  await expect(page.locator('[data-dc-summary]')).toContainText('¥1,320.00');
  await expect(page.locator('[data-dc-douyin]')).toContainText('抖音团购券');
  await expect(page.locator('[data-dc-douyin]')).toContainText('¥256.20');
  await expect(page.locator('[data-dc-douyin]')).toContainText('未到账');
  const dateCentered = await page.locator('[data-dc-summary]').evaluate((summary) => {
    const head = summary.querySelector('.dc-summary-head');
    const date = head?.querySelector('span:last-child');
    if (!head || !date) return false;
    const box = head.getBoundingClientRect();
    const dateBox = date.getBoundingClientRect();
    return Math.abs((dateBox.left + dateBox.width / 2) - (box.left + box.width / 2)) < 2;
  });
  expect(dateCentered).toBe(true);
  await expect(page.locator('[data-dc-opening]')).toHaveValue('500');
  await expect(page.getByRole('button', { name: '已填写' })).toBeDisabled();
  await expect(page.locator('[data-dc-withdrawal]')).toHaveValue('');
  expect(await page.locator('[data-dc-withdrawal]').getAttribute('placeholder')).toBeNull();
});

test('每日现金：昨日留存一键填入并提交，走异步回执跳工作台', async ({ page }) => {
  await mockApi(page, {
    dailyCashRecord: null,
    dailyCashPost: {
      success: true, accepted: true, job_id: 'daily_reference_job',
      toast: '数据提交成功，后台自动写入',
      redirect_url: '/workbench/?toast=' + encodeURIComponent('数据提交成功，后台自动写入'),
    },
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await expect(page.locator('[data-dc-douyin]')).toContainText('¥0.00');
  await expect(page.locator('[data-dc-douyin]')).toContainText('—');
  await expect(page.locator('[data-dc-reference]')).toContainText('昨日留存资金');
  await expect(page.locator('[data-dc-reference]')).toContainText('¥320.00');
  await expect(page.getByRole('button', { name: '填入并提交 ¥320.00' })).toBeVisible();
  await page.getByRole('button', { name: '填入并提交 ¥320.00' }).click();
  await page.waitForURL(/\/workbench\/\?toast=/);
});

test('每日现金：拿走金额保存后按钮变已填写', async ({ page }) => {
  await mockApi(page, {
    dailyCashRecord: {
      record_id: 'dc_saved', date: '2026-11-21', opening_amount: 500,
      withdrawal_amount: 200, withdrawal_saved: true, received_amount: 900,
      realtime_amount: 1200, sales_amount: 700,
    },
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await expect(page.locator('[data-dc-withdrawal]')).toHaveValue('200');
  await expect(page.locator('[data-dc-save-withdrawal]')).toHaveText('已填写');
  await expect(page.locator('[data-dc-save-withdrawal]')).toBeDisabled();
});

test('每日现金：未填就是空（无 0、无数字 placeholder）；明确保存过 0 才显示 0', async ({ page }) => {
  await mockApi(page, {
    dailyCashRecord: {
      record_id: 'dc_saved_zero', date: '2026-11-21', opening_amount: 500,
      withdrawal_amount: 0, withdrawal_saved: true, received_amount: 900,
      realtime_amount: 1200, sales_amount: 700,
    },
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await expect(page.locator('[data-dc-withdrawal]')).toHaveValue('0');
  await expect(page.locator('[data-dc-save-withdrawal]')).toHaveText('已填写');
  await expect(page.locator('[data-dc-save-withdrawal]')).toBeDisabled();
});

test('每日现金：点击后按钮立即变提交中，POST 返回后立刻跳转', async ({ page }) => {
  await mockApi(page, {
    dailyCashRecord: null,
    dailyCashPostDelayMs: 500,
    dailyCashPost: {
      success: true, accepted: true, job_id: 'daily_job_immediate',
      toast: '数据提交成功，后台自动写入',
      redirect_url: '/workbench/?toast=' + encodeURIComponent('数据提交成功，后台自动写入'),
    },
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await page.locator('[data-dc-opening]').fill('378');
  const save = page.getByRole('button', { name: '保存期初现金' });
  const saveButton = page.locator('[data-dc-save-opening]');
  await save.click();
  await expect(saveButton).toHaveText('提交中…');
  await expect(saveButton).toBeDisabled();
  await page.waitForURL(/\/workbench\/\?toast=/);
});

test('每日现金保存成功后跳回工作台（期初 / 拿走同一逻辑）', async ({ page }) => {
  await mockApi(page, {
    dailyCashRecord: null,
    dailyCashPost: {
      success: true, accepted: true, job_id: 'daily_job_1',
      toast: '数据提交成功，后台自动写入',
      redirect_url: '/workbench/?toast=' + encodeURIComponent('数据提交成功，后台自动写入'),
    },
  });
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '销售', exact: true }).click();
  await page.getByRole('link', { name: /每日现金/ }).click();
  await page.locator('[data-dc-opening]').fill('378');
  await page.getByRole('button', { name: '保存期初现金' }).click();
  await page.waitForURL(/\/workbench\/\?toast=/);
});

test('货品下架：连续下架多个，行保留且按钮置灰', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('button', { name: '货品资料', exact: true }).click();
  await page.getByRole('button', { name: '下架', exact: true }).click();
  await expect(page.locator('[data-pp-delisted-list]')).toContainText('DOWN2|白|女');

  await page.locator('[data-pp-delete]').first().click();
  await page.locator('[data-pp-delete-confirm]').click();
  await expect(page.locator('[data-pp-delisted-row="down1"] [data-pp-delete]')).toHaveText('已下架');
  await expect(page.locator('[data-pp-delisted-row="down1"] [data-pp-delete]')).toBeDisabled();

  await page.locator('[data-pp-delete]').nth(1).click();
  await page.locator('[data-pp-delete-confirm]').click();
  await expect(page.locator('[data-pp-delisted-row="down2"] [data-pp-delete]')).toHaveText('已下架');
  await expect(page.locator('[data-pp-delisted-row="down1"]')).toBeVisible();
  await expect(page.locator('[data-pp-delisted-row="down2"]')).toBeVisible();
});

test('货品下架：无货且未下架列表 + 按货号搜索 + 下架确认', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('button', { name: '货品资料', exact: true }).click();
  await page.getByRole('button', { name: '下架', exact: true }).click();
  await expect(page.locator('[data-pp-delisted-list]')).toContainText('DOWN|黑|男');
  const input = page.getByPlaceholder('按货号搜索无货且未下架的货品');
  await input.fill('DOWN');
  await expect(page.locator('[data-pp-delisted-list]')).toContainText('DOWN|黑|男');
  await page.locator('[data-pp-delete]').first().click();
  await expect(page.locator('[data-pp-delete-modal]')).toBeVisible();
  await expect(page.locator('[data-pp-delete-modal]')).toContainText('确认下架这个货品');
  await page.locator('[data-pp-delete-cancel]').click();
  await expect(page.locator('[data-pp-delete-modal]')).toBeHidden();
});

test('货品完善：搜索按货品全量，不限制待完善；清空恢复默认分组', async ({ page }) => {
  await mockApi(page);
  await page.goto('/workbench/');
  await page.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('button', { name: '货品资料', exact: true }).click();
  await page.getByRole('button', { name: '完善', exact: true }).click();
  const tabs = page.locator('[data-pp-complete-tabs]');
  await expect(tabs).toBeVisible();

  const input = page.getByPlaceholder('按货号搜索待完善货品');
  await input.fill('COMPLETE');
  await expect(page.locator('[data-pp-complete-search-results]')).toContainText('COMPLETE|黑|男');
  await expect(tabs).toBeHidden();

  await input.fill('');
  await expect(tabs).toBeVisible();
});

test('草稿单独立页：空态一句人话，无返回按钮', async ({ page }) => {
  await page.route('**/api/workbench/sales/drafts', (route) =>
    route.fulfill(json({ success: true, drafts: [] })));
  await page.goto('/workbench/sales-drafts.html');
  await expect(page.getByText('还没有保存的草稿')).toBeVisible();
  await expect(page.getByRole('button', { name: /返回/ })).toHaveCount(0);
});

// ⭐ 2026-10-29（业务负责人当天定的页面口径）：扫一扫落地页 = 货品（颜色）→ 近 7 天销售
//   （销售日 / 尺码 / 该单总金额）→ 选一条 → 两个动作按钮，水平顺序 **换货 · 退货**。
//   ⭐ 2026-10-29 第二步：按钮之后是**弹窗原型**（退货=退款/留存；换货=换尺码/换款式），
//   确认只 toast、不写库（本用例钉住弹窗交互；接写库时再改断言）。
test('售后扫一扫落地页：选哪条卡片，那条卡片就变成换货/退货两个按钮', async ({ page }) => {
  await page.goto('/workbench/after-sales.html?productRecordId=p1');
  await expect(page.getByText('YD1 · 黑')).toBeVisible();
  // ⭐ 2026-10-29 HTML 批注：提示语逐字是「请选择售后单」（「要」字已去掉），且居中加粗大字号。
  const hint = page.getByText('请选择售后单', { exact: true });
  await expect(hint).toBeVisible();
  const hintStyle = await hint.evaluate((node) => {
    const style = getComputedStyle(node);
    return { align: style.textAlign, weight: style.fontWeight };
  });
  expect(hintStyle.align).toBe('center');
  expect(Number(hintStyle.weight)).toBeGreaterThanOrEqual(600);

  const cards = page.locator('.sq-order');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('.candidate-action')).toHaveCount(0);

  const first = cards.first();
  // 新卡复用销售订单卡：整单信息 + 命中明细高亮。
  await expect(first).toContainText('XSD-E2E-001');
  await expect(first).toContainText('40 码');
  await expect(first).toContainText('¥300');
  await expect(first).toContainText('赠品：袜子×1');
  await expect(first).toContainText('配品：鞋油×1');
  await expect(first).toContainText('¥10');
  // 2026-12-10：主表备注显示在赠品/配品下面。
  await expect(first.locator('[data-sq-remark]')).toContainText('备注：客户要求鞋盒压扁');
  await expect(page.locator('.sq-detail-highlight')).toHaveCount(2);

  // 选中哪条记录，**那条卡片上**就出现两个按钮（换货 · 退货）。
  await first.click();
  const buttons = page.locator('.candidate-action');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(0)).toHaveText('换货');
  await expect(buttons.nth(1)).toHaveText('退货');
  await expect(page.getByText('换一双给她')).toHaveCount(0);
  await expect(page.locator('.candidate-card-actions')).toHaveCount(1);
  await expect(page.locator('.sq-detail-action-row')).toHaveCount(1);

  // 换选另一条 ⇒ 按钮跟着挪到新选中的那条卡片上（仍然是两个）。
  await cards.nth(1).click();
  await expect(page.locator('.candidate-card-actions')).toHaveCount(1);
  await expect(page.locator('.candidate-action')).toHaveCount(2);
  await expect(page.locator('.sq-detail-highlight')).toHaveCount(2);

  // 点击「退货」⇒ 弹窗（只剩 退款 / 留存；选退款才出现退款方式）
  await page.locator('.candidate-action').nth(1).click();
  await expect(page.locator('[data-as-modal]:not([hidden])')).toBeVisible();
  await expect(page.locator('[data-as-money-mode="refund"]')).toBeVisible();
  await expect(page.locator('[data-as-method]')).toHaveCount(0);
  await page.locator('[data-as-money-mode="refund"]').click();
  await expect(page.locator('[data-as-method]')).toHaveCount(1);
  // 退款方式来自「支付方式管理」接口（不写死）
  await expect(page.locator('[data-as-method] option')).toHaveText(['请选择', '现金', '微信扫码']);
  await page.locator('[data-as-method]').selectOption('现金');
  // 提交退货表单 ⇒ 303 回**工作台首页** + 统一 toast「数据提交成功，后台自动写入」（与销售/采购一致）
  await page.locator('[data-as-return-form] button[type="submit"]').click();
  await expect(page.locator('.workbench-toast')).toContainText('数据提交成功，后台自动写入');
  // toast 显示后前端会清掉 URL 上的 toast 参数（刷新不重复弹）⇒ 落在工作台首页
  await expect(page).toHaveURL(/\/workbench\/$/);
  // 后端行为已由单测钉住；这里为了继续测「换货弹窗」再回到售后页（候选重新加载、无选中）
  await page.goto('/workbench/after-sales.html?productRecordId=p1');
  await page.locator('.sq-order').first().click();

  // 点击「换货」→ 换尺码 ⇒ 尺码按销售扫码页口径分三组（现货 / 预订 / 特殊码折叠）
  await page.locator('.candidate-action').nth(0).click();
  await expect(page.locator('[data-as-modal]:not([hidden])')).toBeVisible();
  await page.locator('[data-as-exchange-kind="same"]').click();
  await expect(page.locator('.as-size-group')).toHaveCount(3); // 现货 + 预订 + 特殊码(折叠)
  await expect(page.locator('.as-size-fold')).toHaveCount(1);
  await expect(page.locator('[data-as-size-value="40"]')).toBeVisible();
  await page.locator('[data-as-size-value="40"]').click();
  await expect(page.locator('[data-as-size-value="40"]')).toHaveClass(/active/);
  await expect(page).toHaveURL(/after-sales\.html/);
});
