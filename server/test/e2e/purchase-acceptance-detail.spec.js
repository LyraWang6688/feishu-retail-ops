import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body),
});

test('验收明细：应到/实到/多到 + 自定义尺码后固定底栏同步', async ({ page }) => {
  const rows = [
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 38, quantity: 2 },
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 39, quantity: 1 },
    { product_record_id: 'p2', item_no: '206', color: '红色', number: '206|红色|女', size: 40, quantity: 4 },
  ];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { open_id: 'ou_e2e' } }));
    if (url.pathname === '/api/workbench/purchase/arrivals/detail') {
      return route.fulfill(json({ success: true, rows }));
    }
    if (url.pathname === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });

  await page.goto('/workbench/purchase-acceptance-detail.html?batchNo=BH-1&supplierRecordId=s1&supplierName=%E4%BE%9B%E5%BA%94%E5%95%86');
  await expect(page.locator('[data-view="arrival-summary"]')).toContainText('应到 7 双 / 实到 7 双 / 多到 0 双');
  await expect(page.locator('.arrival-product').first()).toContainText('1138-32');
  await page.evaluate(() => { document.body.style.minHeight = '1800px'; window.scrollTo(0, 900); });
  await page.waitForTimeout(50);
  const tabsBox = await page.locator('.arrival-tabs').boundingBox();
  const summaryBox = await page.locator('[data-view="arrival-summary"]').boundingBox();
  expect(tabsBox.y).toBeLessThanOrEqual(2);
  // 顶部「验收区 / 预览区」tab 与汇总条整体吸顶；汇总条在 tab 下方
  expect(summaryBox.y).toBeGreaterThanOrEqual(tabsBox.y + tabsBox.height - 2);
  expect(summaryBox.y).toBeLessThanOrEqual(120);

  const p1 = page.locator('.arrival-product').filter({ hasText: '1138-32' });
  const sizeBoxes = await p1.locator('.arrival-size-row').evaluateAll((nodes) => nodes.map((node) => {
    const box = node.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width };
  }));
  expect(sizeBoxes.length).toBeGreaterThanOrEqual(2);
  expect(Math.abs(sizeBoxes[0].y - sizeBoxes[1].y)).toBeLessThan(4);
  expect(sizeBoxes[1].x).toBeGreaterThan(sizeBoxes[0].x);
  expect(sizeBoxes[0].width).toBeLessThan(320);
  await p1.locator('[data-add-size="p1"]').click();
  const customSize = p1.locator('[data-field="custom-size"]');
  await customSize.fill('42');
  const uid = await customSize.getAttribute('data-row-uid');
  await p1.locator('[data-field="arrival-actual"][data-row-uid="' + uid + '"]').fill('2');
  await expect(page.locator('[data-view="arrival-summary"]')).toContainText('应到 7 双 / 实到 7 双 / 多到 2 双');
  await expect(page.locator('[data-view="arrival-total"]')).toHaveText('9 双');

  // 未提交修改：刷新后从本地草稿恢复（同账号 / 同批次 / 同供应商）。
  await page.locator('[data-field="arrival-amount"]').fill('123.45');
  await page.reload();
  const restored = page.locator('.arrival-product').filter({ hasText: '1138-32' });
  const restoredCustom = restored.locator('.arrival-custom-row');
  await expect(restoredCustom.locator('[data-field="custom-size"]')).toHaveValue('42');
  await expect(restoredCustom.locator('[data-field="arrival-actual"]')).toHaveValue('2');
  await expect(page.locator('[data-field="arrival-amount"]')).toHaveValue('123.45');
  await expect(page.locator('[data-view="arrival-summary"]')).toContainText('应到 7 双 / 实到 7 双 / 多到 2 双');
});

test('验收明细：货号前已核对复选框，勾选浅绿且不增加卡片高度', async ({ page }) => {
  const rows = [
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 38, quantity: 2 },
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 39, quantity: 1 },
  ];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { open_id: 'ou_e2e' } }));
    if (url.pathname === '/api/workbench/purchase/arrivals/detail') return route.fulfill(json({ success: true, rows }));
    if (url.pathname === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });

  await page.goto('/workbench/purchase-acceptance-detail.html?batchNo=BH-3&supplierRecordId=s1&supplierName=%E4%BE%9B%E5%BA%94%E5%95%86');
  const card = page.locator('.arrival-product').filter({ hasText: '1138-32' });
  const checkbox = card.locator('[data-arrival-verify="p1"]');
  await expect(checkbox).toBeVisible();
  const titleBox = await card.locator('.pr-group-name').boundingBox();
  const checkboxBox = await checkbox.boundingBox();
  expect(checkboxBox.x).toBeLessThan(titleBox.x);
  const before = await card.boundingBox();
  await checkbox.check();
  await expect(card).toHaveClass(/is-checked/);
  const after = await card.boundingBox();
  expect(Math.abs(after.height - before.height)).toBeLessThan(0.5);
  await expect(page.locator('[data-view="arrival-summary"]')).toContainText('应到 3 双 / 实到 3 双 / 多到 0 双');
  await checkbox.uncheck();
  await expect(card).not.toHaveClass(/is-checked/);
});

test('验收明细：验收区 / 预览区切换，三色状态实时跟随，自定义尺码算多到', async ({ page }) => {
  const rows = [
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 38, quantity: 2 },
    { product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 39, quantity: 1 },
    { product_record_id: 'p2', item_no: '206', color: '红色', number: '206|红色|女', size: 40, quantity: 4 },
  ];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { open_id: 'ou_e2e' } }));
    if (url.pathname === '/api/workbench/purchase/arrivals/detail') {
      return route.fulfill(json({ success: true, rows }));
    }
    if (url.pathname === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    return route.fulfill(json({ success: true }));
  });

  await page.goto('/workbench/purchase-acceptance-detail.html?batchNo=BH-2&supplierRecordId=s1&supplierName=%E4%BE%9B%E5%BA%94%E5%95%86');
  await expect(page.locator('[data-arrival-tab="accept"]')).toHaveText('验收区');
  await expect(page.locator('[data-arrival-tab="preview"]')).toHaveText('预览区');

  await page.locator('[data-arrival-tab="preview"]').click();
  await expect(page.locator('[data-view="arrival-panel-preview"]')).toBeVisible();
  await expect(page.locator('[data-view="arrival-panel-accept"]')).toBeHidden();
  await expect(page.locator('[data-view="arrival-preview-summary"]')).toContainText('应到 7 双 / 实到 7 双 / 多到 0 双');
  await expect(page.locator('.arrival-preview-row.is-match')).toHaveCount(3);

  await page.locator('[data-arrival-tab="accept"]').click();
  const p1 = page.locator('.arrival-product').filter({ hasText: '1138-32' });
  const row39 = p1.locator('.arrival-size-row').filter({ hasText: '39' });
  await row39.locator('[data-field="arrival-actual"]').fill('0');
  const p2 = page.locator('.arrival-product').filter({ hasText: '206' });
  await p2.locator('[data-field="arrival-actual"]').fill('5');
  await p1.locator('[data-add-size="p1"]').click();
  const customSize = p1.locator('[data-field="custom-size"]');
  await customSize.fill('42');
  const uid = await customSize.getAttribute('data-row-uid');
  await p1.locator('[data-field="arrival-actual"][data-row-uid="' + uid + '"]').fill('2');

  await page.locator('[data-arrival-tab="preview"]').click();
  await expect(page.locator('[data-view="arrival-preview-summary"]')).toContainText('应到 7 双 / 实到 6 双 / 多到 3 双');
  await expect(page.locator('.arrival-preview-row.is-short')).toHaveCount(1);
  await expect(page.locator('.arrival-preview-row.is-short')).toContainText('39');
  await expect(page.locator('.arrival-preview-row.is-short')).toContainText('未到货');
  await expect(page.locator('.arrival-preview-row.is-extra')).toHaveCount(2);
  await expect(page.locator('.arrival-preview-row.is-extra').filter({ hasText: '40' })).toContainText('多到货');
  await expect(page.locator('.arrival-preview-row.is-extra').filter({ hasText: '42' })).toContainText('自定义');
});


test('验收明细：从飞书聊天选图 → 最近 5 张缩略图 → 选 2 张变成验收单', async ({ page }) => {
  await page.addInitScript(() => {
    window.__jsapiConfig = null;
    window.h5sdk = {
      config: (cfg) => { window.__jsapiConfig = cfg; return Promise.resolve(); },
      ready: (cb) => setTimeout(cb, 0),
      error: () => {},
    };
    window.tt = {
      chooseChat: (options) => {
        window.__chooseChat = options;
        options.success({ data: [{ id: 'oc_chat_1', chatType: 1, name: '供应商群' }] });
      },
    };
  });
  const images = Array.from({ length: 5 }, (_, index) => ({ messageId: 'om_' + index, fileKey: 'img_' + index, createTime: 1765000000000 + index }));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64');
  let listQuery = '';
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { open_id: 'ou_e2e' } }));
    if (url.pathname === '/api/workbench/purchase/arrivals/detail') {
      return route.fulfill(json({ success: true, rows: [{ product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 38, quantity: 1 }] }));
    }
    if (url.pathname === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/api/workbench/purchase/arrivals/chat-images') {
      listQuery = url.search;
      return route.fulfill(json({ success: true, images }));
    }
    if (url.pathname === '/api/workbench/purchase/arrivals/chat-image') {
      return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    }
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/purchase-acceptance-detail.html?batchNo=BH-CHAT&supplierRecordId=s1&supplierName=%E4%BE%9B%E5%BA%94%E5%95%86');
  const pick = page.locator('[data-chat-doc-pick]');
  const albumPick = page.locator('[data-album-doc-pick]');
  await expect(pick).toHaveText('从飞书选图');
  await expect(albumPick).toHaveText('从相册选取文件');
  const albumBox = await albumPick.boundingBox();
  const chatBox = await pick.boundingBox();
  expect(albumBox && chatBox).toBeTruthy();
  expect(Math.abs(albumBox.y - chatBox.y)).toBeLessThan(3);
  expect(chatBox.x).toBeGreaterThan(albumBox.x);
  expect(Math.abs(albumBox.width - chatBox.width)).toBeLessThan(2);
  expect(Math.abs(albumBox.height - chatBox.height)).toBeLessThan(2);
  await pick.click();
  await expect(page.locator('.acp-mask .acp-item')).toHaveCount(5);
  await expect(page.locator('.acp-desc')).toContainText('最近 5 张图片');
  expect(listQuery).toContain('chatId=oc_chat_1');
  const opts = await page.evaluate(() => {
    const o = window.__chooseChat;
    const cfg = window.__jsapiConfig;
    return { selectType: o.selectType, multiSelect: o.multiSelect, allowCreateGroup: o.allowCreateGroup, showMessageInput: o.showMessageInput, confirmText: o.confirmText, jsApiList: cfg.jsApiList };
  });
  expect(opts.selectType).toBe(0);
  expect(opts.multiSelect).toBe(false);
  expect(opts.allowCreateGroup).toBe(false);
  expect(opts.showMessageInput).toBe(false);
  expect(opts.confirmText).toBe('下一步');
  expect(opts.jsApiList).toContain('chooseChat');
  await page.locator('.acp-item').nth(0).click();
  await page.locator('.acp-item').nth(3).click();
  await expect(page.locator('[data-acp-count]')).toHaveText('已选 2 张');
  await page.locator('[data-acp-confirm]').click();
  await expect(page.locator('.acp-mask')).toHaveCount(0);
  await expect(page.locator('[data-view="arrival-doc-hint"]')).toContainText('已选 2 张');
  const files = await page.locator('[data-field="arrival-doc"]').evaluate((el) => Array.from(el.files || []).map((file) => ({ name: file.name, type: file.type, size: file.size })));
  expect(files).toHaveLength(2);
  expect(files[0].type).toBe('image/png');
  expect(files[0].name).toContain('验收单-聊天-');
  expect(files[0].name).toContain('om_0');
});


test('验收明细：快递费在货款下面、验收单上面；只收整数，提交带 expressFee', async ({ page }) => {
  let accepted = null;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64');
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { open_id: 'ou_e2e' } }));
    if (path === '/api/workbench/purchase/arrivals/detail') {
      return route.fulfill(json({ success: true, rows: [{ product_record_id: 'p1', item_no: '1138-32', color: '黑色', number: '1138-32|黑色|女', size: 38, quantity: 1 }] }));
    }
    if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
    if (path === '/api/workbench/purchase/arrivals/acceptance-doc') {
      return route.fulfill(json({ success: true, file: { file_token: 'ft_doc', file_name: 'doc.png' } }));
    }
    if (path === '/api/workbench/purchase/arrivals/accept') {
      accepted = JSON.parse(route.request().postData() || '{}');
      return route.fulfill(json({ success: true, redirect_url: '/workbench/?toast=submitted' }));
    }
    return route.fulfill(json({ success: true }));
  });
  await page.goto('/workbench/purchase-acceptance-detail.html?batchNo=BH-FEE&supplierRecordId=s1&supplierName=%E4%BE%9B%E5%BA%94%E5%95%86');
  await expect(page.locator('[data-field="arrival-express-fee"]')).toBeVisible();
  const fields = await page.locator('[data-field="arrival-amount"], [data-field="arrival-express-fee"], [data-field="arrival-doc"]').evaluateAll((els) => els.map((el) => el.dataset.field));
  expect(fields).toEqual(['arrival-amount', 'arrival-express-fee', 'arrival-doc']);
  await page.locator('[data-field="arrival-amount"]').fill('100');
  await page.locator('[data-field="arrival-express-fee"]').fill('1.5');
  await page.locator('[data-view="arrival-submit"]').click();
  await expect(page.getByText('快递费只收整数（可以留空）')).toBeVisible();
  expect(accepted).toBe(null);
  await page.locator('[data-field="arrival-express-fee"]').fill('12');
  await page.locator('[data-field="arrival-doc"]').setInputFiles({ name: 'doc.png', mimeType: 'image/png', buffer: png });
  await page.locator('[data-view="arrival-submit"]').click();
  await page.waitForURL(/workbench\/\?toast=submitted/);
  expect(accepted.expressFee).toBe(12);
  expect(accepted.actualAmount).toBe('100');
});
