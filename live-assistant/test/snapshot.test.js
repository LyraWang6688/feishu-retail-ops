'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildSellableSnapshot,
  parseStockMap,
  createSnapshotLoader,
  listOf,
} = require('../src/snapshot');

function fixture() {
  return {
    updated_at: 1798519280724,
    rows: {
      recA: { fields: {
        '货号': '8035', '编号': [{ text: '8035|黑色|男' }], '品类': [{ text: '休闲棉鞋', text_arr: ['休闲棉鞋'] }],
        '类别': '男', '颜色': [{ text_arr: ['黑色'] }], '单价': '219',
        '主推人群': [{ text_arr: ['30-45岁商务男士'] }], '主推场景': [{ text_arr: ['上班通勤', '商务场合'] }],
        '核心卖点': [{ text_arr: ['保暖御寒', '防滑耐磨'] }],
        '当季': [{ text: '是' }], '下架': false, '库存情况': '38×1｜39×2',
      } },
      recB: { fields: {
        '货号': 'B1', '编号': [{ text: 'B1|棕色|女' }], '品类': [{ text: '单鞋' }],
        '类别': '女', '颜色': [{ text: '棕色' }], '单价': '159',
        '主推人群': [], '主推场景': [], '核心卖点': [],
        '当季': [{ text: '是' }], '下架': null, '库存情况': '',
      } },
      recC: { fields: { '货号': 'C1', '当季': [{ text: '是' }], '下架': true, '单价': '99', '库存情况': '40×1' } },
      recD: { fields: { '货号': 'D1', '当季': [{ text: '否' }], '下架': false, '单价': '99', '库存情况': '40×1' } },
      recE: { fields: { '货号': 'E1', '当季': '是', '下架': null, '单价': '', '类别': '女', '品类': '棉鞋', '库存情况': '40×1' } },
    },
  };
}

test('可售快照：只收当季=是且下架不是 true（下架未勾选 null 也算未下架）', () => {
  const snap = buildSellableSnapshot(fixture());
  assert.deepEqual(snap.items.map((p) => p.product_id).sort(), ['recA', 'recB', 'recE']);
  assert.equal(snap.stats.sellable, 3);
  assert.equal(snap.stats.totalProducts, 5);
  assert.equal(snap.stats.delistedCount, 1);
  assert.equal(snap.stats.male, 1);
  assert.equal(snap.stats.female, 2);
  assert.equal(snap.stats.missingPrice, 1);
  // 固定字段集（不再有可售尺码/样品尺码/是否下架/当季）
  assert.deepEqual(Object.keys(snap.items[0]).sort(), [
    'product_id', '主推人群', '主推场景', '库存说明', '单价', '品类', '快照更新时间', '核心卖点', '类别', '编号', '货号', '颜色',
  ].sort());
});

test('可售快照：库存说明直接取库存情况（空转无库存），单价转数字，关联字段展开为文本数组', () => {
  const snap = buildSellableSnapshot(fixture());
  const a = snap.items.find((p) => p.product_id === 'recA');
  assert.equal(a['库存说明'], '38×1｜39×2');
  assert.equal(a['单价'], 219);
  assert.equal(a['品类'], '休闲棉鞋');
  assert.equal(a['类别'], '男');
  assert.equal(a['颜色'], '黑色');
  assert.equal(a['编号'], '8035|黑色|男');
  assert.deepEqual(a['主推场景'], ['上班通勤', '商务场合']);
  assert.deepEqual(a['核心卖点'], ['保暖御寒', '防滑耐磨']);
  assert.equal(a['快照更新时间'], '2026-12-29T12:41:20+08:00');
  const b = snap.items.find((p) => p.product_id === 'recB');
  assert.equal(b['库存说明'], '无库存');
  assert.equal(b['单价'], 159);
});

test('parseStockMap：按尺码×数量解析（门盒+样品已合并计数，不再区分来源）', () => {
  assert.deepEqual([...parseStockMap('38×1｜40×2').entries()], [['38', 1], ['40', 2]]);
  assert.equal(parseStockMap('无库存').size, 0);
  assert.equal(parseStockMap('').size, 0);
});

test('listOf：关联字段 text_arr / 逗号文本均可展开去重', () => {
  assert.deepEqual(listOf([{ text_arr: ['a', 'b'] }, { text: 'b,c' }]), ['a', 'b', 'c']);
  assert.deepEqual(listOf(null), []);
});

test('快照加载器：镜像 mtime 变化才重建，并物化到 data/productSnapshot.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-assistant-snap-'));
  const mirrorDir = path.join(tmp, 'mirror');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(mirrorDir, { recursive: true });
  fs.writeFileSync(path.join(mirrorDir, 'product.json'), JSON.stringify(fixture()));
  const loader = createSnapshotLoader({ mirrorDir, dataDir });
  const first = loader.get();
  assert.equal(first.items.length, 3);
  const written = JSON.parse(fs.readFileSync(path.join(dataDir, 'productSnapshot.json'), 'utf8'));
  assert.equal(written.items.length, 3);
  assert.deepEqual(written.stats, first.stats);
  // 修改镜像（新增一条在售）→ mtime 变化后重建
  const next = fixture();
  next.rows.recF = { fields: { '货号': 'F1', '当季': [{ text: '是' }], '下架': null, '单价': '99', '库存情况': '41×1', '类别': '男', '品类': '棉鞋' } };
  fs.writeFileSync(path.join(mirrorDir, 'product.json'), JSON.stringify(next));
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(mirrorDir, 'product.json'), future, future);
  const second = loader.get();
  assert.equal(second.items.length, 4);
});
