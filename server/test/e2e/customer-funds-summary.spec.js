import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

test('客户往来：三个汇总卡在手机上一行三张', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/customer-funds') {
      return route.fulfill(json({
        success: true,
        rows: [],
        customers: [],
        totals: { unpaidAmount: 729, depositAmount: 79, balanceImpact: -650 },
      }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });

  await page.goto('/workbench/?module=analysis&page=analysis-home');
  await page.getByRole('button', { name: '客户往来' }).click();

  const cards = page.locator('[data-cf-summary] .cf-summary-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText('客户未付款');
  await expect(cards.nth(0)).toContainText('¥729');
  await expect(cards.nth(1)).toContainText('客户留存款');
  await expect(cards.nth(1)).toContainText('¥79');
  await expect(cards.nth(2)).toContainText('净额');
  await expect(cards.nth(2)).toContainText('-¥650');

  const boxes = await Promise.all([0, 1, 2].map((i) => cards.nth(i).boundingBox()));
  const tops = boxes.map((box) => Math.round(box.y));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
  const summary = await page.locator('[data-cf-summary]').boundingBox();
  expect(summary.width).toBeLessThanOrEqual(390);
});
