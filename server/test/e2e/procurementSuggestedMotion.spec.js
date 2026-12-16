import { test, expect } from '@playwright/test';
import { mockApi } from './fixtures/procurementMock.js';

const order = (page) => page.locator('[data-pr-group]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-pr-group')));
const plus = (page, record, size) => page.locator(`[data-pr-step="1"][data-record="${record}"][data-size="${size}"]`).click();

test('报货置顶回归：点下一张卡前加的数量不当场移；选择下一张卡才移', async ({ page }) => {
  await page.goto('/workbench/procurement.html');
  await page.evaluate(() => localStorage.clear());
  await mockApi(page);
  await page.reload();
  await expect(page.locator('.pr-tabs')).toBeVisible();
  await expect(page.getByText('LY001 · 黑色')).toBeVisible();
  expect(await order(page)).toEqual(['recProdA', 'recNewA']);

  // 先点了 recProdA 的卡面（此时还没数量）；这是“当前卡”
  await page.locator('[data-pr-group="recProdA"] .pr-group-name').click();

  // 点下一张 recNewA 的 +：捕获重排用的是「点之前」的草稿（还没这次加的 1）
  await plus(page, 'recNewA', 38);
  await expect(page.locator('[data-pr-group="recNewA"]')).toHaveClass(/is-picked/);
  expect(await order(page), '刚加 1 双不得当场把 recNewA 移走').toEqual(['recProdA', 'recNewA']);

  // 再点下一张 recProdA 的 +：捕获时点前草稿 recNewA 已有 1 → recNewA 才置顶
  await plus(page, 'recProdA', 41);
  await expect(page.locator('[data-pr-group="recProdA"]')).toHaveClass(/is-picked/);
  expect(await order(page)).toEqual(['recNewA', 'recProdA']);
});

test('报货置顶回归：输入数量本身不重排；点另一张卡才重排', async ({ page }) => {
  await page.goto('/workbench/procurement.html');
  await page.evaluate(() => localStorage.clear());
  await mockApi(page);
  await page.reload();
  await expect(page.locator('.pr-tabs')).toBeVisible();
  await expect(page.getByText('LY001 · 黑色')).toBeVisible();

  const qty = page.locator('[data-pr-qty][data-record="recNewA"][data-size="38"]');
  await qty.click();
  await qty.fill('1');
  await expect(page.locator('[data-pr-group="recNewA"]')).toHaveClass(/is-picked/);
  expect(await order(page)).toEqual(['recProdA', 'recNewA']);

  await page.locator('[data-pr-group="recProdA"] .pr-group-name').click();
  expect(await order(page)).toEqual(['recNewA', 'recProdA']);
});
