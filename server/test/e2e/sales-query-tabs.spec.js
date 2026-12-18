import { test, expect } from '@playwright/test';

const json = (body) => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });

test('销售查询四标签：概览 / 明细 / 售后明细 / 趋势外链，查询条件和标签栏固定', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 800 });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    if (path === '/api/workbench/scan-entry') return route.fulfill(json({ success: true, canScan: false }));
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    if (path === '/api/workbench/sales/query') return route.fulfill(json({
      success: true,
      summary: {
        revenue: 258,
        accessory_sales: { amount: 0 },
        payment_methods: [{ method: '100元代金券部分商品适用参考吊牌价89.9', amount: 258, count: 1 }],
        pending_methods: [],
        delivered: { count: 1, amount: 258 },
        undelivered: { count: 0, amount: 0 },
        volume_breakdown: { delivered: { spot: { count: 1, amount: 258 }, prepaid: { count: 0, amount: 0 }, exchange: { count: 0, amount: 0 } }, undelivered: { prepaid: { count: 0, amount: 0 }, exchange: { count: 0, amount: 0 } }, returns: { count: 0, amount: 0 } },
        after_sales: { returns: { items: 0 }, exchanges: { items: 0 } },
        by_category: [{ name: '休闲鞋', delivered_count: 1, undelivered_count: 0, delivered_amount: 258, undelivered_amount: 0 }],
        by_type: [],
      },
      orders: [{
        order_no: 'XSD-20261122-0003',
        recorded_at: '2026-11-22T04:50:00.000Z',
        total_amount: 258,
        payments: [{ method: '微信扫码', amount: 258, status: '已收款' }],
        details: [{ number: '1033-8|棕色|女|超长货号用于测试横向滚动', size: 39, actual_amount: 258, fulfillment_status: '已交付' }],
      }],
    }));
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/?module=analysis&page=analysis-home', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '销售分析' }).click();

  await expect(page.locator('[data-sq-tab]').first()).toBeVisible();
  await expect(page.locator('[data-sq-tab]')).toHaveText(['经营概览', '销售明细', '售后明细', '趋势分析']);
  await expect(page.getByRole('heading', { name: '销售金额' })).toBeVisible();
  const methodCell = page.locator('.sq-methods-table tbody td:first-child').first();
  await expect(methodCell).toContainText('100元代金券');
  const methodLayout = await methodCell.evaluate((el) => { const box = el.getBoundingClientRect(); const style = getComputedStyle(el); return { whiteSpace: style.whiteSpace, height: box.height, lineHeight: parseFloat(style.lineHeight) || 0 }; });
  expect(methodLayout.whiteSpace).toBe('normal');
  expect(methodLayout.height).toBeGreaterThan(methodLayout.lineHeight * 1.5);
  const volumeRows = page.locator('[data-volume-row]');
  await expect(volumeRows).toHaveCount(3);
  const rowBoxes = await volumeRows.evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height }; }));
  expect(rowBoxes[1].y).toBeGreaterThan(rowBoxes[0].y);
  expect(rowBoxes[2].y).toBeGreaterThan(rowBoxes[1].y);
  expect(Math.abs(rowBoxes[0].x - rowBoxes[1].x)).toBeLessThan(3);
  expect(Math.abs(rowBoxes[1].x - rowBoxes[2].x)).toBeLessThan(3);
  await expect(volumeRows.nth(0)).toContainText('已交付');
  await expect(volumeRows.nth(0)).toContainText('现货');
  await expect(volumeRows.nth(1)).toContainText('未交付');
  await expect(volumeRows.nth(2)).toContainText('退货区');
  await expect(page.locator('.sq-volume-cards')).toHaveCount(0);
  const deliveredSubs = page.locator('[data-volume-row="delivered"] .sq-volume-subitem');
  await expect(deliveredSubs).toHaveCount(3);
  await expect(deliveredSubs).toHaveText(['现货 1 双 · ¥258', '预定 0 双 · ¥0', '换货 0 双 · ¥0']);
  await expect(page.locator('[data-volume-row="undelivered"] .sq-volume-subitem')).toHaveCount(2);
  await expect(page.locator('[data-volume-row="returns"] .sq-volume-subitem')).toHaveCount(1);
  const subBoxes = await deliveredSubs.evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right }; }));
  expect(subBoxes[1].y).toBeGreaterThan(subBoxes[0].y + 2);
  expect(subBoxes[2].y).toBeGreaterThan(subBoxes[1].y + 2);
  for (const box of subBoxes) expect(Math.abs(box.x - subBoxes[0].x)).toBeLessThan(2);
  const subValues = await page.locator('[data-volume-row="delivered"] .sq-volume-subvalue').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().right));
  expect(Math.max(...subValues) - Math.min(...subValues)).toBeLessThan(2);
  await page.locator('[data-sq-tab="details"]').click();
  await expect(page.getByRole('heading', { name: '销售明细' })).toBeVisible();
  await expect(page.getByText('XSD-20261122-0003')).toBeVisible();
  await expect(page.getByRole('heading', { name: '销售金额' })).toHaveCount(0);
  await page.locator('[data-sq-tab="after-sales"]').click();
  await expect(page.getByRole('heading', { name: '售后情况' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '销售金额' })).toHaveCount(0);
  const trendLink = page.locator('[data-sq-tab="trend"]');
  await expect(trendLink).toHaveRole('link');
  await expect(trendLink).toHaveAttribute('href', 'https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnC1mdzt1PqiGMUQ713FDsLd');
  await page.locator('[data-sq-tab="overview"]').click();
  await expect(page.getByRole('heading', { name: '销售金额' })).toBeVisible();

  await page.evaluate(() => { document.body.style.minHeight = '2400px'; window.scrollTo(0, 700); });
  await page.waitForTimeout(80);
  const boxes = await page.evaluate(() => {
    const main = document.querySelector('.main-tabs')?.getBoundingClientRect();
    const sticky = document.querySelector('.sq-sticky-head')?.getBoundingClientRect();
    return { mainBottom: main ? main.bottom : 0, stickyTop: sticky ? sticky.top : 0, scrollY: window.scrollY };
  });
  expect(boxes.scrollY).toBeGreaterThan(0);
  expect(boxes.stickyTop).toBeGreaterThanOrEqual(boxes.mainBottom - 2);
  await expect(page.locator('.sq-filters')).toBeVisible();
  await expect(page.locator('.sq-tabs')).toBeVisible();

  await page.route('https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnC1mdzt1PqiGMUQ713FDsLd', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<title>趋势分析</title>' });
  });
  await page.locator('[data-sq-tab="trend"]').click();
  await expect(page).toHaveURL('https://scnzoiwpgxik.feishuapp.cn/basevibe/shrcnC1mdzt1PqiGMUQ713FDsLd');
  await expect(page).toHaveTitle('趋势分析');
});
