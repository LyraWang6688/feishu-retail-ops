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

test('销售录单：鞋类/配品/资金 3 组 6 张卡；鞋类含首次销售、售后、三按钮操作卡', async ({ page }) => {
  await mock(page);
  await page.goto('/workbench/?module=sales&page=sales-entry');

  await expect(page.locator('[data-scan-group]')).toHaveCount(3);
  await expect(page.locator('.scan-group-title')).toHaveText(['鞋类', '配品', '资金']);
  const cards = page.locator('.domain-cards .entry-card');
  await expect(cards).toHaveCount(6);
  await expect(page.locator('.domain-cards .entry-card h3')).toHaveText([
    '首次销售', '售后', '配品销售', '每日现金', '费用填写',
  ]);
  const shoes = page.locator('[data-scan-group="sales-shoes"]');
  await expect(shoes.locator('.entry-card')).toHaveCount(3);
  const ops = shoes.locator('[role="group"][aria-label="鞋类操作"]');
  await expect(ops).toHaveCount(1);
  await expect(ops.locator('.entry-card-action')).toHaveText(['钱货交割', '录单修改', '草稿箱']);
  await expect(page.locator('[data-scan-group="sales-accessory"] .entry-card h3')).toHaveText(['配品销售']);
  await expect(page.locator('[data-scan-group="sales-funds"] .entry-card h3')).toHaveText(['每日现金', '费用填写']);
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '扫描二维码' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: '输入货号' })).toHaveCount(2);

  const boxes = await Promise.all(Array.from({ length: 6 }, (_, i) => cards.nth(i).boundingBox()));
  for (const box of boxes) {
    expect(Math.abs(box.x - boxes[0].x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThanOrEqual(1);
  }
});

test('分析：6 张卡；卡片在同一个 Tab 内展开；再点分析回到卡片', async ({ page }) => {
  await mock(page);
  await page.goto('/workbench/?module=analysis&page=analysis-home');

  const cards = page.locator('[data-analysis-cards] .entry-card');
  await expect(cards).toHaveCount(6);
  await expect(page.locator('[data-analysis-cards] h3')).toHaveText([
    '实时库存', '销售分析', '供应分析', '库存分析', '客户往来', '供应商名录',
  ]);
  await expect(page.locator('[data-view="domain-subtabs"]')).toHaveCount(0);

  await page.getByRole('button', { name: '客户往来' }).click();
  await expect(page.locator('[data-analysis-cards]')).toBeHidden();
  await expect(page.locator('[data-cf-page]')).toBeVisible();

  await page.getByRole('button', { name: '分析', exact: true }).click();
  await expect(page.locator('[data-analysis-cards]')).toBeVisible();
  await expect(page.locator('[data-analysis-cards] .entry-card')).toHaveCount(6);
});
