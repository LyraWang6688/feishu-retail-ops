import { test, expect } from '@playwright/test';
import assert from 'node:assert/strict';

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
  await expect(page).toHaveURL(/\/workbench\/$/);
});

test('配品验收页面：勾选明细 + 货单金额 + 验收单后提交', async ({ page }) => {
  let accepted = null;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/workbench/purchase/accessory/pending') {
      return route.fulfill(json({ success: true, orders: [{ batchNo: '王丰收-20261206-0001', supplierName: '王丰收', lines: [{ detailId: 'D-01', accessoryName: '棉垫', specification: '1件', quantity: '1件', accepted: false }] }] }));
    }
    if (path === '/api/workbench/purchase/arrivals/acceptance-doc') {
      return route.fulfill(json({ success: true, file: { file_token: 'tok_doc', file_name: '验收单.png' } }));
    }
    if (path === '/api/workbench/purchase/accessory/accept') {
      accepted = JSON.parse(route.request().postData() || '{}');
      return route.fulfill(json({ success: true, completed: true, redirect_url: '/workbench/?toast=' + encodeURIComponent('数据提交成功，后台自动写入') }));
    }
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/accessory-purchase-acceptance.html');
  await expect(page.locator('input[data-accept]')).toHaveCount(1);
  await page.locator('input[data-accept]').check();
  await page.locator('[data-amount]').fill('99');
  await page.locator('[data-doc]').setInputFiles({ name: '验收单.png', mimeType: 'image/png', buffer: Buffer.from('png') });
  await page.locator('[data-submit]').click();
  await expect(page).toHaveURL(/\/workbench\/$/);
  assert.deepEqual(accepted.detailIds, ['D-01']);
  assert.equal(accepted.amount, 99);
  assert.deepEqual(accepted.documents, [{ fileToken: 'tok_doc', fileName: '验收单.png' }]);
});
