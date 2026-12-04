import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

test('供应录单：采购·配品占位卡在最后，两个按钮都给出待建设提示', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });

  await page.goto('/workbench/?module=purchase&page=purchase-entry');

  const cards = page.locator('.domain-cards .entry-card');
  await expect(cards).toHaveCount(5);
  await expect(cards.first()).toContainText('👟');

  const card = page.locator('.domain-cards [data-card-actions]');
  await expect(card).toContainText('采购·配品');
  await expect(card).toHaveClass(/entry-card--wide/);
  await expect(card.getByRole('button', { name: '报货' })).toBeVisible();
  await expect(card.getByRole('button', { name: '验收' })).toBeVisible();

  await card.getByRole('button', { name: '报货' }).click();
  await expect(page.locator('[data-view="scan-launch-notice"]')).toHaveText('配品报货功能待建设');

  await card.getByRole('button', { name: '验收' }).click();
  await expect(page.locator('[data-view="scan-launch-notice"]')).toHaveText('配品验收功能待建设');
});
