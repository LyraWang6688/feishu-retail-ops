import { escapeHtml } from '../../core/formatters.js';
import { createSalesQueryModule } from '../sales-query/index.js';
import { createSupplierBalanceModule } from '../domains/supplierBalance.js';
import { createInventoryLedgerModule } from '../inventory/ledger.js';
import { createInventorySnapshotModule } from '../inventory/snapshot.js';
import { createCustomerFundsModule } from '../domains/customerFunds.js';

/**
 * 2026-12-04：分析 Tab 的首页（无子 Tab）。
 * 卡片是入口；点进去在**同一个 Tab 内**挂载对应分析模块。
 * 没有返回按钮：再点一次一级「分析」Tab = 回到这 5 张卡（沿用库存的交互）。
 */
const factories = {
  'inventory-snapshot': () => createInventorySnapshotModule(),
  'sales-query': () => createSalesQueryModule(),
  'supplier-balance': () => createSupplierBalanceModule(),
  'inventory-ledger': () => createInventoryLedgerModule(),
  'customer-funds': () => createCustomerFundsModule(),
};

const cardHtml = (card) => {
  const body = `<span class="icon">${escapeHtml(card.icon || '')}</span>
      <h3>${escapeHtml(card.title || '')}</h3>`;
  if (card.href) {
    return `<a class="entry-card" href="${escapeHtml(card.href)}" rel="noopener" data-tap-target="${escapeHtml('analysis:' + (card.id || card.title || ''))}">${body}</a>`;
  }
  return `<button class="entry-card card-button" type="button" data-analysis-module="${escapeHtml(card.module || '')}" data-tap-target="${escapeHtml('analysis:' + (card.id || card.title || ''))}">${body}</button>`;
};

export function createAnalysisHubModule(page = {}) {
  let host = null;
  let cardsNode = null;
  let detailNode = null;

  const mount = (container) => {
    host = container;
    host.innerHTML = `<div class="domain-page analysis-hub" data-analysis-hub>
      <div class="domain-cards" data-analysis-cards>${(page.cards || []).map(cardHtml).join('')}</div>
      <div class="analysis-detail" data-analysis-detail hidden></div>
    </div>`;
    cardsNode = host.querySelector('[data-analysis-cards]');
    detailNode = host.querySelector('[data-analysis-detail]');
    host.addEventListener('click', (event) => {
      const button = event.target.closest('[data-analysis-module]');
      if (!button) return;
      const factory = factories[button.dataset.analysisModule];
      if (!factory) return;
      cardsNode.hidden = true;
      detailNode.hidden = false;
      detailNode.innerHTML = '';
      factory().mount(detailNode);
    });
  };

  return { mount };
}
