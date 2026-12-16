'use strict';

/**
 * 「建议报货」卡片置顶的轻量反馈（2026-12-16，业务负责人定）：
 *   · 输数量时不重排（只由 rowHelpers 切 is-picked = 立即变绿，卡片不跳）
 *   · 点另一张货品卡片时才按当前草稿重排：报货数量合计 > 0 的排前面
 *   · 只有真的有卡片上移时，才响一次合成「咻」+ 轻位移动画
 *   · 只重排已有 DOM 节点，不重画 innerHTML：不丢焦点、不打断刚点的控件
 */
import { supplierFilteredBody } from './supplierFilter.js';
import { orderSuggestedGroups } from './suggested.js';

/** 当前筛选下，按「草稿报货合计 > 0 优先」排好的货品 record id 序列。 */
export const suggestedOrderIds = ({ body, draft, state, config }) => {
  const filtered = supplierFilteredBody('suggested', body, state.supplierId, config, '', { allSuppliers: state.todayOnly });
  return orderSuggestedGroups(filtered.visible, draft).map((group) => String(group.productRecordId));
};

/** 有没有卡片从后面移到前面（只用于决定要不要响一次）。 */
export const cardMovedUp = (beforeIds, afterIds) => afterIds.some((id, index) => {
  const oldIndex = beforeIds.indexOf(id);
  return oldIndex >= 0 && oldIndex > index;
});

/** Web Audio 合成「咻」：0.15s 扫频。没有 AudioContext / 失败 ⇒ 静默 false。 */
export const playSuggestedWhoosh = (config, options = {}) => {
  const whoosh = config?.motion?.whoosh || {};
  const Ctx = options.audioContext
    || (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null);
  if (typeof Ctx !== 'function') return false;
  try {
    const ctx = new Ctx();
    const now = ctx.currentTime;
    const duration = Math.max(0.01, (Number(whoosh.durationMs) || 150) / 1000);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = whoosh.wave || 'triangle';
    osc.frequency.setValueAtTime(Number(whoosh.fromHz) || 400, now);
    osc.frequency.exponentialRampToValueAtTime(Number(whoosh.toHz) || 1500, now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Number(whoosh.gain) || 0.08, now + duration * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
    osc.onended = () => { try { if (typeof ctx.close === 'function') ctx.close(); } catch (_) { /* noop */ } };
    return true;
  } catch (_) {
    return false;
  }
};

/**
 * 点另一张货品卡片时才重排：本监听用**捕获阶段**（先于 host 既有 bubble 的 click 处理器），
 * 所以再排用的是「点下一张卡之前」的草稿——刚给下一张卡加的数量不会当场把它移走。
 * 同一张卡片内点击不重排。
 */
export const installSuggestedMotion = ({ host, config, state, getDraft, getBody, getPanel }) => {
  let activeGroupId = '';

  const reorder = () => {
    if (state.tab !== 'suggested') return false;
    const panel = getPanel();
    if (!panel) return false;
    const nodes = [...panel.querySelectorAll('[data-pr-group]')];
    if (!nodes.length) return false;
    const beforeIds = nodes.map((node) => String(node.dataset.prGroup));
    const afterIds = suggestedOrderIds({ body: getBody(), draft: getDraft(), state, config });
    if (afterIds.length !== beforeIds.length) return false;
    const byId = new Map(nodes.map((node) => [String(node.dataset.prGroup), node]));
    if (afterIds.some((id) => !byId.has(id))) return false;
    if (afterIds.every((id, index) => id === beforeIds[index])) return false;
    const parent = nodes[0].parentElement;
    if (!parent) return false;
    const topBefore = new Map(nodes.map((node) => [node, node.getBoundingClientRect().top]));
    for (const id of afterIds) parent.appendChild(byId.get(id));
    const duration = Number(config.motion?.moveDurationMs) || 180;
    const easing = config.motion?.moveEasing || 'ease-out';
    for (const node of nodes) {
      const delta = topBefore.get(node) - node.getBoundingClientRect().top;
      if (!delta || typeof node.animate !== 'function') continue;
      node.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], { duration, easing });
    }
    if (cardMovedUp(beforeIds, afterIds)) playSuggestedWhoosh(config);
    return true;
  };

  host.addEventListener('click', (event) => {
    if (state.tab !== 'suggested') { activeGroupId = ''; return; }
    const groupEl = typeof event.target?.closest === 'function' ? event.target.closest('[data-pr-group]') : null;
    if (!groupEl) return;
    const groupId = String(groupEl.dataset?.prGroup || '');
    if (!groupId) return;
    if (activeGroupId && groupId !== activeGroupId) reorder();
    activeGroupId = groupId;
  }, true); // capture: 必须在既有的 bubble click 处理器「先把新卡数量加上」之前重排

  return { reorder };
};
