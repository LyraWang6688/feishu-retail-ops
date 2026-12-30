import { test, expect } from '@playwright/test';

const json = (body) => ({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });

const OVERVIEW = {
  success: true,
  range: { from: '2026-11-25', to: '2026-11-25', days: 1 },
  change: {
    from: '2026-11-25',
    to: '2026-11-25',
    inbound: { records: 2, pairs: 3 },
    outbound: { records: 1, pairs: 1 },
    net_pairs: 2,
    groups: [
      { key: 'inbound', label: '入库', direction: '增加', records: 2, pairs: 3, behaviors: [{ key: 'b1', name: '手工调增', records: 2, pairs: 3 }] },
      { key: 'outbound', label: '出库', direction: '减少', records: 1, pairs: 1, behaviors: [{ key: 'b2', name: '销售减少', records: 1, pairs: 1 }] },
      // 状态调整：双数 = 笔数（后端 buildChange 就是这么算的；mock 直接给接口数据，要一致）。
      { key: 'state', label: '状态调整', direction: '不影响', records: 1, pairs: 1, behaviors: [{ key: 'b3', name: '转样品', records: 1, pairs: 1 }] },
      { key: 'unknown', label: '未分类', direction: '', records: 0, pairs: 0, behaviors: [] },
    ],
    truncated: false,
    limit: 20000,
    state_anomalies: 0,
  },
  snapshot: {
    total: { pairs: 5, styles: 3 },
    seasons: {
      current: { key: 'current', label: '当季', pairs: 4, styles: 2 },
      off: { key: 'off', label: '非当季', pairs: 1, styles: 1 },
    },
    current: {
      pairs: 4,
      styles: 2,
      states: [{ key: 'doorbox', label: '门盒', pairs: 3 }, { key: 'sample', label: '样品', pairs: 1 }],
      by_category: [
        {
          name: '单鞋',
          pairs: 3,
          styles: 1,
          share: 0.75,
          genders: [
            { name: '男', pairs: 2, states: [{ key: 'doorbox', label: '门盒', pairs: 1 }, { key: 'sample', label: '样品', pairs: 1 }] },
            { name: '女', pairs: 1, states: [{ key: 'doorbox', label: '门盒', pairs: 1 }, { key: 'sample', label: '样品', pairs: 0 }] },
          ],
        },
        {
          name: '棉鞋',
          pairs: 1,
          styles: 1,
          share: 0.25,
          genders: [
            { name: '男', pairs: 0, states: [{ key: 'doorbox', label: '门盒', pairs: 0 }, { key: 'sample', label: '样品', pairs: 0 }] },
            { name: '女', pairs: 1, states: [{ key: 'doorbox', label: '门盒', pairs: 1 }, { key: 'sample', label: '样品', pairs: 0 }] },
          ],
        },
      ],
      by_class: [{ name: '男', pairs: 3, styles: 2, share: 0.75 }, { name: '女', pairs: 1, styles: 1, share: 0.25 }],
      by_supplier: [{ name: '信踏', pairs: 4, styles: 2, share: 1 }],
    },
    missing: { season: 'current', category_pairs: 0, class_pairs: 0, supplier_pairs: 0 },
  },
};

const mockApi = async (page) => page.route('**/api/**', async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname;
  if (path === '/api/auth/feishu/me') return route.fulfill(json({ enabled: true, authenticated: true, user: { name: 'E2E' } }));
  if (path === '/api/workbench/scan-entry') return route.fulfill(json({ success: true, canScan: false }));
  if (path === '/api/workbench/ui-tap') return route.fulfill({ status: 204, body: '' });
  if (path === '/api/workbench/inventory/overview') return route.fulfill(json(OVERVIEW));
  if (path === '/api/workbench/inventory/ledger') return route.fulfill(json({
    success: true,
    from: '2026-11-22',
    to: '2026-11-22',
    total: 1,
    truncated: false,
    rows: [{
      created_at: '2026-11-22T04:50:00.000Z',
      behavior: '销售减少',
      number: '1033-8|棕色|女|超长货号用于测试横向滚动',
      size: '39',
      quantity_change: 1,
    }],
  }));
  return route.fulfill(json({ success: true }));
});

test('库存分析：只剩库存变动 + 库存流水；实时库存单独一张卡（无日期栏）', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 800 });
  await mockApi(page);
  await page.goto('/workbench/?module=analysis&page=analysis-home', { waitUntil: 'networkidle' });

  // 2026-12-10：第一张卡是「实时库存」；分析卡名回到「库存分析」，页内 tab 叫「变动分析」。
  await expect(page.getByRole('button', { name: '实时库存' })).toBeVisible();
  await page.getByRole('button', { name: '库存分析' }).click();

  await expect(page.locator('[data-ledger-tab]').first()).toBeVisible();
  await expect(page.locator('[data-ledger-tab]')).toHaveText(['变动分析', '库存流水']);
  await expect(page.locator('.ledger-filters')).toHaveCount(1);

  const change = page.locator('[data-overview-change]');
  await expect(change).toBeVisible();
  // A 段「库存现状」已搬走：这一页不能再出现快照。
  await expect(page.locator('[data-overview-snapshot]')).toHaveCount(0);

  // 2026-12-10（业务负责人）：标题「库存变动」与「统计区间 … 按库存流水创建时间」已去掉。
  await expect(change).not.toContainText('库存变动');
  await expect(change).not.toContainText('统计区间');
  // 状态调整组头是「X 双 · N 笔」，所以这里不再断言「没有笔」。
  await expect(page.locator('[data-change-group="inbound"]')).toContainText('手工调增');
  await expect(page.locator('[data-change-group="inbound"]')).toContainText('3 双');
  await expect(page.locator('[data-change-group="outbound"]')).toContainText('1 双');
  await expect(page.locator('[data-change-group="state"]')).toContainText('转样品');
  await expect(page.locator('[data-change-group="state"]')).toContainText('不改库存总量');
  const formula = page.locator('[data-overview-formula]');
  await expect(formula).toContainText('期间净增');
  await expect(formula.locator('.formula-amounts b').first()).toHaveText('2 双');
  await expect(page.locator('[data-change-group="state"]')).toContainText('1 双');
  // 2026-12-10：状态调整**每行**也要各自的双数（不只是组头合计）。
  await expect(page.locator('[data-change-group="state"] li').first()).toContainText('1 双');

  await page.locator('[data-ledger-tab="ledger"]').click();
  await expect(page.locator('.ledger-table')).toBeVisible();
  await expect(page.getByText('1033-8|棕色|女|超长货号用于测试横向滚动')).toBeVisible();
  await expect(page.locator('.ledger-summary')).toContainText('共 1 条');

  await page.evaluate(() => { document.querySelector('.ledger-page').style.minHeight = '1600px'; document.body.style.minHeight = '2400px'; window.scrollTo(0, 700); });
  await page.waitForTimeout(80);
  const boxes = await page.evaluate(() => {
    const main = document.querySelector('.main-tabs')?.getBoundingClientRect();
    const sticky = document.querySelector('.ledger-sticky-head')?.getBoundingClientRect();
    return { mainBottom: main ? main.bottom : 0, stickyTop: sticky ? sticky.top : 0, scrollY: window.scrollY };
  });
  expect(boxes.scrollY).toBeGreaterThan(0);
  expect(boxes.stickyTop).toBeGreaterThanOrEqual(boxes.mainBottom - 2);
  await expect(page.locator('.ledger-filters')).toBeVisible();
  await expect(page.locator('.ledger-tabs')).toBeVisible();

  // 实时库存：快照单独一页，没有日期栏，只请求 parts=snapshot。
  const calls = [];
  await page.route('**/api/workbench/inventory/overview**', (route) => {
    calls.push(route.request().url());
    return route.fulfill(json(OVERVIEW));
  });
  await page.goto('/workbench/?module=analysis&page=analysis-home', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '实时库存' }).click();
  const snapshot = page.locator('[data-overview-snapshot]');
  await expect(snapshot).toBeVisible();
  await expect(snapshot).toContainText('门盒');
  await expect(snapshot).toContainText('单鞋');
  await expect(snapshot).toContainText('信踏');
  // 2026-12-28（业务负责人）：当季品类块改表格 — 品类 → 男/女 → 门盒/样品，合计保留双数/占比/款数。
  const categoryTable = snapshot.locator('[data-category-table]');
  await expect(categoryTable).toBeVisible();
  await expect(categoryTable).toContainText('合计');
  await expect(categoryTable).toContainText('男（门盒 / 样品）');
  await expect(categoryTable).toContainText('女（门盒 / 样品）');
  await expect(categoryTable).toContainText('3 双');
  await expect(categoryTable).toContainText('75% · 1 款');
  await expect(categoryTable).toContainText('2（1 / 1）');
  // 2026-12-30（业务负责人）：表格下方「品类查询」按钮，飞书外链，无下划线。
  const categoryQuery = snapshot.locator('a.ledger-category-query');
  await expect(categoryQuery).toBeVisible();
  await expect(categoryQuery).toHaveText('品类查询');
  await expect(categoryQuery).toHaveAttribute('href', 'https://scnzoiwpgxik.feishu.cn/share/base/query/shrcnf1WP7lCiEvUNUMYyfdg1mg');
  await expect(categoryQuery).toHaveAttribute('target', '_blank');
  await expect(categoryQuery).toHaveCSS('text-decoration-line', 'none');
  // 2026-12-10（业务负责人）：这行提示已删；刷新和标题同字号。
  await expect(page.getByText('实时快照，不受上方日期影响')).toHaveCount(0);
  await expect(page.locator('[data-snapshot-refresh]')).toHaveClass(/ledger-refresh-text/);
  await expect(page.locator('.ledger-filters')).toHaveCount(0);
  expect(calls.some((url) => url.includes('parts=snapshot'))).toBe(true);
});
