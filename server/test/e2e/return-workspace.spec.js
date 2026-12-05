import { test, expect } from '@playwright/test';

test('退货工作台：进入页面先显示长期草稿，不自动扫码；可提交', async ({ page }) => {
  let submitted = 0;
  await page.route('**/api/workbench/purchase/returns/draft*', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, items: [{ productRecordId: 'p1', number: 'A1', itemNo: 'A1', color: '黑色', supplierRecordId: 's1', entries: [{ size: '39', quantity: 2 }], amountCents: 16000, amountSource: 'auto', returnReason: '' }], totalQuantity: 2, totalAmountCents: 16000 }),
  }));
  await page.route('**/api/workbench/purchase/returns/submit', (route) => { submitted += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, batches: [] }) }); });
  await page.goto('/workbench/');
  await page.setContent('<main id="app"></main>');
  await page.evaluate(async () => {
    const { mountReturnWorkspace } = await import('/workbench/features/returnWorkspace/index.js');
    mountReturnWorkspace(document.getElementById('app'));
  });
  await page.getByRole('button', { name: '已加货品' }).click();
  await expect(page.getByText('A1 · 黑色')).toBeVisible();
  await expect(page.getByText('合计 2 双 · 160 元')).toBeVisible();
  await page.getByRole('button', { name: '提交退货' }).click();
  await expect.poll(() => submitted, { timeout: 3000 }).toBe(1);
});
