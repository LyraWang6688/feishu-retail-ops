import { test, expect } from '@playwright/test';

const html = `<form data-view="purchase-return"
  data-return-product="rec_a"
  data-return-draft-url="/r/rec_a/return-draft"
  data-return-qty-prefix="return_qty_"
  data-amount-field="purchase_amount"
  data-draft-version="1"
  data-draft-debounce="20"
  data-draft-max-wait="100"
  data-draft-saving="保存中…"
  data-draft-saved="已保存"
  data-draft-saved-at="已保存 {time}"
  data-draft-unsaved="有未保存修改"
  data-draft-error="保存失败">
  <input name="return_qty_39" value="0">
  <input name="purchase_amount" value="">
  <div hidden data-return-draft data-json=""></div>
  <p data-return-draft-status></p>
</form>`;

test('退货草稿：停止输入后自动 POST 数量/金额到现有会话接口', async ({ page }) => {
  const calls = [];
  await page.route('**/r/rec_a/return-draft', async (route) => {
    calls.push(JSON.parse(route.request().postData() || '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, savedAt: '2026-12-05T09:00:00.000Z' }) });
  });
  await page.goto('/workbench/');
  await page.setContent(html);
  await page.evaluate(async () => {
    const { mountReturnDraftAutoSave } = await import('/workbench/features/scanReturn/returnDraft.js');
    mountReturnDraftAutoSave();
  });
  await page.locator('input[name="return_qty_39"]').fill('2');
  await page.locator('input[name="purchase_amount"]').fill('100');
  await expect.poll(() => calls.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(calls[calls.length - 1]).toMatchObject({
    version: 1, product_record_id: 'rec_a', amount_cents: 10000,
    entries: [{ size: 39, quantity: 2 }],
  });
});

test('退货草稿：页面带旧快照时回填数量/金额', async ({ page }) => {
  await page.route('**/r/rec_a/return-draft', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, savedAt: '2026-12-05T09:00:00.000Z' }) }));
  await page.goto('/workbench/');
  await page.setContent(html.replace('data-json=""', 'data-json="{&quot;version&quot;:1,&quot;product_record_id&quot;:&quot;rec_a&quot;,&quot;entries&quot;:[{&quot;size&quot;:39,&quot;quantity&quot;:2}],&quot;amount_cents&quot;:10000,&quot;saved_at&quot;:&quot;2026-12-05T09:00:00.000Z&quot;}"'));
  await page.evaluate(async () => {
    const { mountReturnDraftAutoSave } = await import('/workbench/features/scanReturn/returnDraft.js');
    mountReturnDraftAutoSave();
  });
  await expect(page.locator('input[name="return_qty_39"]')).toHaveValue('2');
  await expect(page.locator('input[name="purchase_amount"]')).toHaveValue('100');
  await expect(page.locator('[data-return-draft-status]')).toContainText('已保存');
});
