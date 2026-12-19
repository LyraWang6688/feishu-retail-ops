const { test, expect } = require('@playwright/test');

const json = (body) => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });

const CANDIDATE = {
  sales_entry_record_id: 'e1',
  sales_detail_record_id: 'd1',
  order_no: 'XSD-1',
  sales_date: Date.now(),
  size: 40,
  actual_amount: 100,
  settlement: {},
  order: {
    order_no: 'XSD-1', recorded_at: Date.now(), total_amount: 100,
    details: [{ record_id: 'd1', number: 'X1|黑|男', size: 40, actual_amount: 100, fulfillment_status: '已交付' }],
    payments: [],
  },
};

const sizesReply = (groups) => json({ success: true, groups });

async function openExchangeModal(page) {
  await page.route('**/api/workbench/sales/after-sales/scan-candidates**', (route) =>
    route.fulfill(json({ success: true, product: { item_no: 'X1', color: '黑' }, candidates: [CANDIDATE] })));
  await page.goto('/workbench/after-sales.html?productRecordId=p1');
  await page.locator('[data-as-match="d1"]').click();
  await page.locator('[data-action="exchange"]').click();
  await page.locator('[data-as-exchange-kind="same"]').click();
  await expect(page.locator('[data-as-modal]')).toBeVisible();
}

test('换尺码：读取中 / 未选码 / 选样品未补样品时不出现确认，全部做完才出现', async ({ page }) => {
  let releaseSizes;
  const sizesReady = new Promise((resolve) => { releaseSizes = resolve; });
  await page.route('**/api/workbench/sales/after-sales/stock-sizes**', async (route) => {
    await sizesReady;
    await route.fulfill(sizesReply({
      inStock: [
        { size: 41, count: 1, states: [{ key: '门盒', label: '门盒', count: 1 }] },
        { size: 42, count: 1, states: [{ key: '样品', label: '样品', count: 1 }] },
      ],
      reserve: [],
      special: [],
      sampleCandidates: ['43'],
    }));
  });

  await openExchangeModal(page);

  // 1）读取中：没有确认
  await expect(page.locator('.as-hint')).toContainText('正在读取尺码');
  await expect(page.locator('[data-as-exchange-form] button[type="submit"]')).toHaveCount(0);

  releaseSizes();

  // 2）尺码回来了，但还没选：没有确认
  await expect(page.locator('[data-as-size-value="41"]')).toBeVisible();
  await expect(page.locator('[data-as-exchange-form] button[type="submit"]')).toHaveCount(0);

  // 3）选了正常尺码：确认出现
  await page.locator('[data-as-size-value="41"]').click();
  await expect(page.locator('[data-as-exchange-form] button[type="submit"]')).toBeVisible();

  // 4）改选只有样品的尺码：确认消失，直到补样品也选好
  await page.locator('[data-as-size-value="42"]').click();
  await expect(page.locator('[data-as-sample-size]')).toBeVisible();
  await expect(page.locator('[data-as-exchange-form] button[type="submit"]')).toHaveCount(0);
  await page.locator('[data-as-sample-size]').selectOption('p1:43');
  await expect(page.locator('[data-as-exchange-form] input[name="samplePromotionSize"]')).toHaveValue('p1:43');
  await expect(page.locator('[data-as-exchange-form] button[type="submit"]')).toBeVisible();
});
