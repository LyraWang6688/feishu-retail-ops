require('./support/scanPageReadRedirect');   // ⭐ 拆分后：把'按旧路径读 routes/scanPage.js'重定向到聚合文本 ✓（断言不动 ✓）
const { rendererSource } = require('./support/rendererSource');
/**
 * ⭐⭐ 2026-10-13「金额两步走 + 成功页三入口」的验收标准（**先写先红**）。
 *
 * 口径出处：`docs/scan-sales-payment-flow-2026-10-13.md`（业务负责人 2026-10-13，逐字）
 *   · 第 1 步（**提交前**）：每双只显示 **颜色 · 尺码 · 这一双的成交金额** ✓
 *     🔴 **不出现**整单付款信息（全付/部分付/未付 · 付款方式 · 赠品）
 *   · 第 2 步（**提交后**）：整单 ⇒ **全付/部分付/未付（横向一排）** + **付款方式可加多行** + **赠品** + 「跳过」
 *     ⭐ **可填可不填** ⇒ 不填 = **待补充的信息单**（**不是失败** ✗ 不许报错拦人）
 *   · 成功页（**2026-10-16 版**）：「✅ **本单提交成功**（单号 XSD-…）」+ **那一句统一文案**
 *     「**已提交成功，数据会更新**」；🔴 **零链接 / 零按钮 / 零跳转** ✗
 *     —— 改前逐字 → 改后逐字 → 依据见下面 **AC-2S3 / AC-2S4** 两条的迁移注释 ✓
 *     （她 2026-10-13 那版的三入口「继续录下一单 / 去工作台看这一单 / 补整单付款」**已全删** ✗）
 *     ⚠️「正在提交…」只是**按钮态**，**不能替代成功页** ✗
 *   · §六（后出，作废 §一/§三 里"每双显示配品及其金额"）：**录入页不涉及配品**（配品是扫码页另一个 tab ✓）
 *
 * 🔴 底层链路一行不动（她的原话：现货/预订/幂等键/posted_keys/顺序/串行队列/
 *   「信息没填全怎么同步工作台」）⇒ 本文件**只断言展示与交互**，不碰那些 ✓
 *
 * ⚠️ 本文件现在**故意是红的**（第 1 步只写 AC，渲染层等"六 tab"合掉后再动 ✗）：
 *   · AC-2S1 **红**（录入页现在还带着整单付款字段）
 *   · AC-2S2 绿（每双金额输入是**现成能力**，只补断言 ✓）
 *   · AC-2S3/AC-2S4 **红**（第二步页 / 成功页三入口还没做）
 *   ⇒ 实现落地后这里必须全绿；页面级（表单结构）的严格断言在渲染层落地后**追加在本文件** ✓
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.LARK_AGENT_APP_ID = process.env.LARK_AGENT_APP_ID || 'cli_two_step';
process.env.LARK_AGENT_APP_SECRET = process.env.LARK_AGENT_APP_SECRET || 'two_step_secret';

const { SCAN_PAGE } = require('../src/config/scanPage');
const { SCAN_WRITE } = require('../src/config/scanWrite');
const { renderScanPage, renderSalePaymentStepPage } = require('../src/views/scanPageRenderer');
const { SALE_FORM_ID } = require('../src/views/scanPage/paymentBlock');

const SERVER = path.join(__dirname, '..');
const RENDERER_SRC = rendererSource();
const CONFIG_SRC = fs.readFileSync(path.join(SERVER, 'src/config/scanWrite.js'), 'utf8')
  + fs.readFileSync(path.join(SERVER, 'src/config/scanPage.js'), 'utf8');

const VIEW = {
  found: true, number: 'YD6693-2|棕色|男', item_no: 'YD6693-2', color: '棕色', category_name: '休闲鞋',
  price_text: '¥399', total: 1, columns: [{ key: '门盒', label: '门盒' }],
  rows: [{ size_text: '41', cells: [{ key: '门盒', count: 1 }], total: 1, missing: false }],
  missing_count: 0, sizes_degraded: false, notes: [], updated_at_text: '2026-10-13 17:00',
};

/** 录入页（第 1 步）的写上下文：本单里有 1 双。 */
const WRITE = {
  enabled: true, texts: SCAN_WRITE.texts, fields: SCAN_WRITE.fields, actions: SCAN_WRITE.actions,
  postAction: '/r/YD6693-2%7C%E6%A3%95%E8%89%B2%7CA?from=sales', saleKey: 'k',
  draft: { lines: [{ product_number: 'YD6693-2', size: 41, quantity: 1, sale_unit_price: 399 }] },
  paymentMethods: ['微信'], defaultPaymentMethod: '微信', saleEnabled: true,
};

const entryHtml = (write = WRITE) => renderScanPage(VIEW, SCAN_PAGE, write, 'sales', {});

test('AC-2S1 🔴 录入页（第 1 步）**不出现**整单付款字段与付款方式', () => {
  const html = entryHtml();
  // ① 三个整单付款字段（方式 / 金额 / 档位）一个都不许在录入页
  for (const field of [SCAN_WRITE.fields.paymentMethod, SCAN_WRITE.fields.paymentAmount, SCAN_WRITE.fields.paymentStatus]) {
    assert.equal(html.includes(`name="${field}"`), false, `录入页不许有整单付款字段 name="${field}"（挪到第 2 步）`);
  }
  // ② 「付款情况」那几个字（配置里的文案，不写死中文）也不许在录入页
  // ⚠️ 2026-10-13（实现落地时补的口径）：判据要**先去掉 `<style>` 块与 HTML 注释**再找那个词 ——
  //    它是**她看得见的文案**的判据，不是"源码里一个字节都不许出现"。
  //    为什么：`STYLE` 里那条**既有** CSS 注释（2026-10-11 写的，且被中文白名单收着）就含这个词，
  //    而那条注释**必须逐字不动**（门禁把整个 STYLE 字面量当一个串，动它就算"新增"）。
  //    ⇒ 去掉样式/注释之后仍然不许出现 ⇒ 原口径一刀不减 ✓
  const visibleHtml = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  assert.equal(visibleHtml.includes(SCAN_WRITE.texts.paymentStatusLabel), false,
    `录入页不许出现「${SCAN_WRITE.texts.paymentStatusLabel}」`);
  // ③ 赠品（整单维度）同样在第 2 步问
  assert.equal(html.includes(`name="${SCAN_WRITE.fields.gift}"`), false, '赠品也挪到第 2 步');
});

test('AC-2S2 ✅ 每双显示 颜色 · 尺码 · **这一双的成交金额**（2026-11-26 移到顶部本单条）', () => {
  const html = entryHtml();
  // 2026-11-26（业务负责人）：这一块从销售表单里**整块搬到顶部本单条**（原空白色块位置）。
  const barStart = html.indexOf('data-view="draft-bar"');
  const barEnd = html.indexOf('</section>', barStart);
  const bar = html.slice(barStart, barEnd);
  // 这一双的成交金额 = 每行一个输入（`fields.lineAmount`），现在在本单条里
  assert.ok(bar.includes(`name="${SCAN_WRITE.fields.lineAmount}"`), '每双一个「这一双的成交金额」输入（本单条）');
  assert.ok(bar.includes(SCAN_WRITE.texts.lineAmountLabel), `标签 = ${SCAN_WRITE.texts.lineAmountLabel}`);
  // 🔴 搬出表单后必须仍随销售表单提交：`form` 指向表单 id
  assert.ok(bar.includes(`form="${SALE_FORM_ID}"`), '输入框用 form 属性挂回销售表单');
  assert.ok(html.includes(`id="${SALE_FORM_ID}"`), '销售表单要有同一个 id');
  // 行上要有 颜色 / 尺码 的事实（本单行文案由配置给）
  const line = bar.slice(bar.indexOf('draft-line'));
  assert.ok(line.includes('棕色') || line.includes('41'), '每行带颜色/尺码事实');
  // 表单里**不再重复**一份（避免同名字段提交两次）
  const formStart = html.indexOf(`id="${SALE_FORM_ID}"`);
  const form = html.slice(formStart, html.indexOf('</form>', formStart));
  assert.equal(form.includes(`name="${SCAN_WRITE.fields.lineAmount}"`), false, '表单里不重复渲染本单行输入');
  // ⚠️ §六：录入页**不涉及配品**（配品是扫码页另一个 tab）
  assert.equal(html.includes('add_accessory'), false, '录入页没有配品控件（§六）');
});

test('AC-2S3 🔴 第二步页存在且能提交：三档（横向）+ 付款方式可加多行 + 赠品 + 「跳过」', () => {
  // ⭐⭐ 2026-10-16 迁移（改前逐字 → 改后逐字 → 依据）——
  //   改前逐字：`const must = ['跳过', '继续录下一单', '补整单付款', '本单提交成功'];`
  //   改后逐字：`const must = ['跳过', '本单提交成功'];` ＋ 单独一条
  //     `assert.ok(JSON.stringify(SCAN_PAGE.saleSuccess).includes('已提交成功，数据会更新'), …)`
  //     （⚠️ 那一句**钉配置的值**，不靠"源码里出现过"—— 否则注释里写一句就能满足，是弱判据 ✗）
  //   依据：业务负责人 2026-10-16 逐字「资金页上……**跳过也是成功页**……那三处提示【全删】……
  //     **全删就对了**」＋「用户提交之后**都是一个成功页**，说『**已提交成功，数据会更新**』类似这类的话就行了」
  //     ⇒ 第 2 步/成功页的必含文案换成"跳过 ＋ 成功页 ＋ **那一句**" ✓（三入口两条已全删 ✗，
  //     不是放宽：**必含集合换成她点名的那一句**，且下面 AC-2S4 反向钉住"三入口不许回来" ✓）
  const must = ['跳过', '本单提交成功'];
  for (const copy of must) {
    assert.ok(CONFIG_SRC.includes(copy) || RENDERER_SRC.includes(copy), `第 2 步/成功页缺文案「${copy}」`);
  }
  // 🔴 **那一句**必须钉在**配置的值**上（不是"源码里出现过" ✗ —— 注释里写一句也能满足，那是弱判据）
  assert.ok(JSON.stringify(SCAN_PAGE.saleSuccess).includes('已提交成功，数据会更新'),
    '成功页要有**那一句**统一文案（`SCAN_PAGE.saleSuccess` 的**值**里必须有 ⇒ 改坏它 ⇒ 本判据红 ✓）');
  // 三档必须**横向一排**（她 2026-10-13：垂直占屏太高 ✗）—— 契约：横向布局类名/样式要在
  assert.ok(/pay-status__options[\s\S]{0,200}grid-template-columns:\s*repeat\(3/.test(RENDERER_SRC)
    || /payment-step[\s\S]{0,300}repeat\(3/.test(RENDERER_SRC), '三档要横向一排（repeat(3,）');
  // 「跳过 ⇒ 待补充（不是失败）」：状态不得是失败态
  assert.ok(/待补充/.test(CONFIG_SRC) || /待补充/.test(RENDERER_SRC), '不填 = 待补充的信息单（不是失败）');
  assert.equal(/skip[\s\S]{0,80}(failed|error|失败)/i.test(CONFIG_SRC), false, '跳过**不是**失败路径');
});

// ⚠️ 2026-10-29：原 AC-2S4（成功页统一极简）**随成功页整件退场** ——
//   新判据在 `test/submitToast.test.js`（统一 toast ＋ 成功页不许回来）。


const buttonAt = (html, re) => { const m = html.match(re); return m ? m.index : -1; };

test('按钮顺序：货品页 提交 → 再加一双 → 保存草稿 → 清空本单', () => {
  const html = entryHtml();
  const addRe = new RegExp('<button\\b[^>]*value="' + SCAN_WRITE.actions.addLine + '"');
  const at = {
    submit: buttonAt(html, /<button\b[^>]*\bdata-progress-submit="1"/),
    add: buttonAt(html, addRe),
    save: buttonAt(html, /<button\b[^>]*\bdata-save-draft/),
  };
  const clearLabel = '>' + SCAN_WRITE.texts.clearButton + '</button>';
  at.clear = html.indexOf(clearLabel, at.save);
  assert.ok(Object.values(at).every((x) => x > 0), JSON.stringify(at));
  assert.ok(at.submit < at.add && at.add < at.save && at.save < at.clear,
    '货品页新顺序：提交 → 再加一双 → 保存草稿 → 清空本单；实际 ' + JSON.stringify(at));
  const hint = html.indexOf('data-draft-status', at.save);
  assert.ok(hint > at.save, '「已保存」提示跟着保存草稿按钮一起在后');
  const submitTag = html.slice(at.submit, html.indexOf('>', at.submit));
  assert.match(submitTag, /btn--primary/, '提交仍是主按钮');
});

test('按钮顺序：资金页 提交 → 保存草稿', () => {
  const html = renderSalePaymentStepPage({
    write: { texts: {}, fields: {}, paymentRows: [{ method: '微信', amount: '' }], paymentMethods: ['微信'], defaultPaymentMethod: '微信' },
    orderNo: 'XSD-TEST-1', postAction: '/r/TEST', submitKey: 'k', count: 1,
  });
  const submitRe = new RegExp('<button\\b[^>]*data-tap-target="' + SCAN_PAGE.paymentStep.payAction + '"');
  const submit = buttonAt(html, submitRe);
  const save = buttonAt(html, /<button\b[^>]*\bdata-save-draft/);
  assert.ok(submit > 0 && save > submit, JSON.stringify({ submit, save }));
  assert.equal((html.match(/<button\b[^>]*\bdata-save-draft/g) || []).length, 1, '资金页只有一颗保存草稿');
  const submitTag = html.slice(submit, html.indexOf('>', submit));
  assert.match(submitTag, /btn--primary/, '提交仍是主按钮');
});
