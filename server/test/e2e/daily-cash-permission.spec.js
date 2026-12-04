import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

async function openSalesEntry(page, actor) {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/staff/me') {
      return route.fulfill(json({ success: true, actor }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/?module=sales&page=sales-entry');
}

test('每日现金：结算人可见', async ({ page }) => {
  await openSalesEntry(page, { roleNames: ['结算人'], permissions: ['sales.dailyCash.read'] });
  await expect(page.getByRole('link', { name: /每日现金/ })).toBeVisible();
  await expect(page.locator('.domain-cards .entry-card')).toHaveCount(4);
});

test('每日现金：店员 / 管理员都不可见（严格只给结算人）', async ({ page }) => {
  await openSalesEntry(page, { roleNames: ['店员'], permissions: [] });
  await expect(page.getByText('每日现金')).toHaveCount(0);
  await expect(page.locator('.domain-cards .entry-card')).toHaveCount(3);
  await page.unroute('**/api/**');
  await openSalesEntry(page, { roleNames: ['管理员'], permissions: [] });
  await expect(page.getByText('每日现金')).toHaveCount(0);
});

test('每日现金：非结算人直接打开独立页，只看到无权限提示', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/staff/me') {
      return route.fulfill(json({ success: true, actor: { roleNames: ['店员'], permissions: [] } }));
    }
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/sales-daily-cash.html');
  await expect(page.locator('#page-error')).toContainText('每日现金只对结算人开放');
  await expect(page.locator('[data-page-kind="sales-daily-cash"]')).toHaveCount(0);
});
