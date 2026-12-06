import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });

test('配品采购页面：必填校验 + 提交', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/workbench/purchase/accessory/options') return route.fulfill(json({ success: true, suppliers: [{ recordId: 'sup1', name: '王丰收' }], accessories: [{ recordId: 'acc1', name: '棉垫' }] }));
    if (path === '/api/workbench/purchase/accessory/reports') return route.fulfill(json({ success: true, accepted: true, redirect_url: '/workbench/?toast=' + encodeURIComponent('数据提交成功，后台自动写入') }, 202));
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/accessory-purchase.html');
  await expect(page.locator('#supplier')).toContainText('王丰收');
  await expect(page.locator('[data-row] .label')).toHaveText(['配品名称 *', '数量说明 *', '规格说明（选填）']);
  await expect(page.locator('.sub')).toHaveCount(0);
  await expect(page.locator('.summary-line')).toHaveCount(0);
  await expect(page.locator('.hint')).toHaveCount(0);
  await page.locator('#submit').click();
  await expect(page.locator('#toast')).toContainText('请先把红色的配品名称和数量补齐');
  await page.locator('[data-accessory]').selectOption('acc1');
  await page.locator('[data-qty]').fill('3包');
  await page.locator('[data-spec]').fill('黑色，3包');
  await page.locator('#submit').click();
  await expect(page).toHaveURL(/\/workbench\/\?toast=/);
});

test('配品验收页面：逐行验收，最后一行完成', async ({ page }) => {
  let completed = false;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/workbench/purchase/accessory/pending') {
      return route.fulfill(json({ success: true, orders: completed ? [] : [{ batchNo: '王丰收-20261206-0001', supplierName: '王丰收', lines: [{ detailId: 'D-01', accessoryName: '棉垫', specification: '1件', quantity: 1, accepted: false }] }] }));
    }
    if (path === '/api/workbench/purchase/accessory/accept') { completed = true; return route.fulfill(json({ success: true, completed: true })); }
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/accessory-purchase-acceptance.html');
  await expect(page.locator('[data-accept]')).toBeVisible();
  await page.locator('[data-amount]').fill('99');
  await page.locator('[data-accept]').click();
  await expect(page.locator('#toast')).toContainText('整单验收完成');
  await expect(page.locator('#orders')).toContainText('没有待验收的配品采购单');
});
