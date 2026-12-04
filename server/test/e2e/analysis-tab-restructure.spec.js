import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

const mock = async (page, { permission = true } = {}) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') {
      return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
    }
    if (path === '/api/workbench/staff/me') {
      return route.fulfill(json({
        success: true,
        actor: { roleNames: ['结算人'], permissions: permission ? ['sales.dailyCash.read'] : [] },
      }));
    }
    if (path === '/api/workbench/customer-funds') {
      return route.fulfill(json({
        success: true, rows: [], customers: [],
        totals: { unpaidAmount: 729, depositAmount: 79, balanceImpact: -650 },
      }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });
};

test('销售录单：9 张卡、两列、左 5 右 4', async ({ page }) => {
  await mock(page);
  await page.goto('/workbench/?module=sales&page=sales-entry');

  const cards = page.locator('.domain-cards .entry-card');
  await expect(cards).toHaveCount(9);
  await expect(page.locator('.domain-cards .entry-card h3')).toHaveText([
    '每日现金', '鞋类销售·扫描二维码', '交割单', '售后单·扫码二维码', '配品销售',
    '鞋类销售·输入货号', '售后单·输入货号', '草稿单', '确认单',
  ]);
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);

  const boxes = await Promise.all(Array.from({ length: 9 }, (_, i) => cards.nth(i).boundingBox()));
  const leftX = boxes[0].x;
  const rightX = boxes[5].x;
  for (let i = 0; i < 5; i += 1) expect(Math.abs(boxes[i].x - leftX)).toBeLessThanOrEqual(1);
  for (let i = 5; i < 9; i += 1) expect(Math.abs(boxes[i].x - rightX)).toBeLessThanOrEqual(1);
  expect(rightX).toBeGreaterThan(leftX);
});

test('分析：5 张卡；卡片在同一个 Tab 内展开；再点分析回到卡片', async ({ page }) => {
  await mock(page);
  await page.goto('/workbench/?module=analysis&page=analysis-home');

  const cards = page.locator('[data-analysis-cards] .entry-card');
  await expect(cards).toHaveCount(5);
  await expect(page.locator('[data-analysis-cards] h3')).toHaveText([
    '销售分析', '供应分析', '库存分析', '客户往来', '供应商名录',
  ]);
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);

  await page.getByRole('button', { name: '客户往来' }).click();
  await expect(page.locator('[data-analysis-cards]')).toBeHidden();
  await expect(page.locator('[data-cf-page]')).toBeVisible();

  await page.getByRole('button', { name: '分析', exact: true }).click();
  await expect(page.locator('[data-analysis-cards]')).toBeVisible();
  await expect(page.locator('[data-analysis-cards] .entry-card')).toHaveCount(5);
});
