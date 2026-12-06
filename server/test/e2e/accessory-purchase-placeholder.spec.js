import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

test('供应录单：鞋类 2x2 四按钮 + 配品采购/验收入口', async ({ page }) => {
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
  await expect(cards).toHaveCount(2);

  const shoeCard = cards.nth(0);
  await expect(shoeCard).toContainText('👟');
  await expect(shoeCard).toContainText('鞋类');
  await expect(shoeCard).toHaveClass(/entry-card--wide/);
  await expect(shoeCard.locator('.entry-card-actions')).toHaveClass(/entry-card-actions--two/);
  await expect(shoeCard.locator('.entry-card-action')).toHaveText(['采购', '验收', '退货', '货款']);

  const accessoryCard = cards.nth(1);
  await expect(accessoryCard).toContainText('配品');
  await expect(accessoryCard).not.toContainText('采购·配品');
  await expect(accessoryCard.getByRole('button', { name: '采购' })).toBeVisible();
  await expect(accessoryCard.getByRole('button', { name: '验收' })).toBeVisible();

  await accessoryCard.getByRole('button', { name: '采购' }).click();
  await expect(page).toHaveURL(/accessory-purchase\.html/);

  await page.goto('/workbench/?module=purchase&page=purchase-entry');
  await page.locator('.domain-cards .entry-card').nth(1).getByRole('button', { name: '验收' }).click();
  await expect(page).toHaveURL(/accessory-purchase-acceptance\.html/);
});
