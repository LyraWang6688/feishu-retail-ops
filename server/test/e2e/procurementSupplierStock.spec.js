import { test, expect } from '@playwright/test';
import { mockApi, replenishBody } from './fixtures/procurementMock.js';

test('报货区供应商 tab 按供应商管理.库存从大到小（默认选中库存最高）', async ({ page }) => {
  await page.goto('/workbench/procurement.html');
  await page.evaluate(() => localStorage.clear());
  const body = replenishBody();
  body.groups[0].supplierStock = 28; // 供应商 A：库存 28
  body.groups[1].supplierStock = 210; // 供应商 B：库存 210
  await mockApi(page, { replenishBody: body });
  await page.reload();
  await expect(page.locator('.pr-tabs')).toBeVisible();
  await expect(page.locator('[data-pr-supplier]')).toHaveCount(2);
  expect(await page.locator('[data-pr-supplier]').allTextContents()).toEqual(['供应商 B', '供应商 A']);
  expect(await page.locator('[data-pr-supplier][aria-selected="true"]').allTextContents()).toEqual(['供应商 B']);
  await expect(page.getByText('92608 · 咖色')).toBeVisible();
  await expect(page.getByText('86822 · 黑色')).toHaveCount(0);
});
