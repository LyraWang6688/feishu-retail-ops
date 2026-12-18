import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

const mock = async (page, permissions = []) => page.route('**/api/**', async (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/api/auth/feishu/me') {
    return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
  }
  if (path === '/api/workbench/staff/me') {
    return route.fulfill(json({ success: true, actor: { roleNames: [], permissions } }));
  }
  if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
  return route.fulfill(json({ success: true }));
});

test('供应录单：鞋类 3 按钮 + 配品；货款卡对无权限用户隐藏', async ({ page }) => {
  await mock(page, []);
  await page.goto('/workbench/?module=purchase&page=purchase-entry');

  const cards = page.locator('.domain-cards .entry-card');
  // 2026-12-18：货款支付卡只对结算人展示 ⇒ 无权限时是 2 张卡（鞋类 / 配品）。
  await expect(cards).toHaveCount(2);
  await expect(page.locator('.domain-cards')).not.toContainText('货款支付');

  const shoeCard = cards.nth(0);
  await expect(shoeCard).toContainText('👟');
  await expect(shoeCard).toContainText('鞋类');
  await expect(shoeCard).toHaveClass(/entry-card--wide/);
  // 2026-12-10：去掉 2 列网格 ⇒ 一行三等分；货款不再在鞋类里。
  await expect(shoeCard.locator('.entry-card-actions')).not.toHaveClass(/entry-card-actions--two/);
  await expect(shoeCard.locator('.entry-card-action')).toHaveText(['采购', '验收', '退货']);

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

test('供应录单：结算人看到货款支付卡（鞋类 → 配品 → 货款支付），整卡进交易流水页', async ({ page }) => {
  await mock(page, ['purchase.payment.read']);
  await page.goto('/workbench/?module=purchase&page=purchase-entry');

  const cards = page.locator('.domain-cards .entry-card');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.domain-cards .entry-card h3')).toHaveText(['鞋类', '配品', '货款支付']);

  const paymentCard = cards.nth(2);
  await expect(paymentCard).toContainText('💰');
  await expect(paymentCard).toContainText('货款支付');
  await expect(paymentCard).toHaveAttribute('href', '/workbench/supplier-payment.html');
  await paymentCard.click();
  await expect(page).toHaveURL(/\/workbench\/supplier-payment\.html$/);
  await expect(page.locator('[data-page-kind="supplier-balance"]')).toBeVisible();
  await expect(page.locator('[data-sb-tab]')).toHaveCount(0);
});
