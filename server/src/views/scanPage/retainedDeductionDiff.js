'use strict';

/**
 * 已留存抵扣「差额处理」块（2026-12-03）。
 * 单独成文件，避免动现有换款式的差价弹窗；流程与提交接口都来自 scanFlows 配置。
 */
const retainedDeductionDiffBlock = (flow) => {
  if (flow?.id !== 'retainedDeduction' || !flow.diff) return '';
  const cfg = {
    submitEndpoint: flow.diff.submitEndpoint,
    paymentMethodsPath: flow.diff.paymentMethodsPath,
    amountField: 'amount',
    sizeField: 'size',
    texts: flow.diff.texts || {},
  };
  return `
<div data-retained-modal hidden style="position:fixed;inset:0;z-index:99;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;padding:16px">
  <div style="background:#fff;border-radius:12px;padding:16px;max-width:420px;width:100%">
    <h3 data-retained-title style="margin:0 0 8px;font-size:18px"></h3>
    <p data-retained-hint style="margin:0 0 12px;color:#666;font-size:14px"></p>
    <p data-retained-diff style="margin:0 0 12px;color:#1f2329;font-size:18px;font-weight:700"></p>
    <div data-retained-remainder-wrap hidden>
      <label data-retained-remainder-label style="display:block;margin:0 0 6px;font-size:14px"></label>
      <select data-retained-remainder style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px"></select>
    </div>
    <div data-retained-method-wrap>
      <label data-retained-method-label style="display:block;margin:8px 0 6px;font-size:14px"></label>
      <select data-retained-method style="width:100%;padding:10px;border:1px solid #ccc;border-radius:8px"></select>
    </div>
    <p data-retained-error hidden style="color:#d33;font-size:13px;margin:8px 0 0"></p>
    <div style="display:flex;gap:8px;margin-top:14px">
      <button type="button" data-retained-cancel style="flex:1;padding:11px;border:1px solid #ccc;border-radius:8px;background:#fff"></button>
      <button type="button" data-retained-confirm style="flex:1;padding:11px;border:0;border-radius:8px;background:#165dff;color:#fff"></button>
    </div>
  </div>
</div>
<script data-view="retained-deduction-diff">
(function () {
  var cfg = ${JSON.stringify(cfg).replace(/</g, '\\u003c')};
  var form = document.querySelector('form[data-exchange-form]');
  if (!form || !cfg || !cfg.texts) return;
  var modal = document.querySelector('[data-retained-modal]');
  var title = modal.querySelector('[data-retained-title]');
  var hint = modal.querySelector('[data-retained-hint]');
  var diffLine = modal.querySelector('[data-retained-diff]');
  var remainderWrap = modal.querySelector('[data-retained-remainder-wrap]');
  var remainderLabel = modal.querySelector('[data-retained-remainder-label]');
  var remainder = modal.querySelector('[data-retained-remainder]');
  var methodWrap = modal.querySelector('[data-retained-method-wrap]');
  var methodLabel = modal.querySelector('[data-retained-method-label]');
  var method = modal.querySelector('[data-retained-method]');
  var error = modal.querySelector('[data-retained-error]');
  var cancel = modal.querySelector('[data-retained-cancel]');
  var confirm = modal.querySelector('[data-retained-confirm]');
  var methods = null;
  var refunds = null;
  var pending = null;
  function load(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.json(); });
  }
  function prepare() {
    if (methods) return Promise.resolve();
    return Promise.all([
      load(cfg.paymentMethodsPath),
      load(cfg.paymentMethodsPath + '?use=refund'),
    ]).then(function (out) {
      methods = (out[0] && out[0].items) || [];
      refunds = (out[1] && out[1].items) || [];
    });
  }
  function valueOf(name) { var el = form.querySelector('[name="' + name + '"]'); return el ? String(el.value || '') : ''; }
  function ctx(name) { return valueOf('ctx_' + name); }
  function selectedSize() {
    var el = form.querySelector('[name="' + cfg.sizeField + '"]:checked');
    return el ? String(el.value || '') : '';
  }
  function fillMethods(list) {
    method.innerHTML = '';
    (list || []).forEach(function (name) {
      var option = document.createElement('option');
      option.value = String(name); option.textContent = String(name);
      method.appendChild(option);
    });
  }
  function post(amount, size, paymentMethod, remainderMode) {
    var f = document.createElement('form');
    f.method = 'post';
    f.action = cfg.submitEndpoint;
    f.style.display = 'none';
    var path = decodeURIComponent(String(location.pathname || ''));
    var newProductRecordId = path.slice(path.lastIndexOf('/') + 1);
    var fields = {
      requestId: ctx('requestId'),
      retainedPaymentRecordId: ctx('retainedPaymentRecordId'),
      retainedSalesEntryRecordId: ctx('retainedSalesEntryRecordId'),
      newProductRecordId: newProductRecordId,
      newSize: size,
      newAmount: String(amount),
      diffPaymentMethod: paymentMethod || '',
      remainderMode: remainderMode || '',
    };
    Object.keys(fields).forEach(function (key) {
      var input = document.createElement('input');
      input.type = 'hidden'; input.name = key; input.value = fields[key] || '';
      f.appendChild(input);
    });
    document.body.appendChild(f);
    f.submit();
  }
  function setRemainderMode() {
    var isRetain = remainder.value === 'retained';
    methodWrap.hidden = isRetain;
    if (!isRetain) fillMethods(refunds);
  }
  function openModal(diff) {
    var isCollect = diff > 0;
    title.textContent = isCollect ? cfg.texts.collectTitle : cfg.texts.refundTitle;
    hint.textContent = isCollect ? cfg.texts.collectHint : cfg.texts.refundHint;
    diffLine.textContent = String(cfg.texts.diffAmountLabel || '') + '¥' + Number(Math.abs(diff)).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    remainderWrap.hidden = isCollect;
    methodWrap.hidden = false;
    if (isCollect) {
      methodLabel.textContent = cfg.texts.methodLabel;
      fillMethods(methods);
    } else {
      remainderLabel.textContent = cfg.texts.remainderLabel;
      remainder.innerHTML = '';
      [['refund', cfg.texts.refundOption], ['retained', cfg.texts.retainOption]].forEach(function (item) {
        var option = document.createElement('option');
        option.value = item[0]; option.textContent = item[1];
        remainder.appendChild(option);
      });
      remainder.value = 'refund';
      methodLabel.textContent = cfg.texts.methodLabel;
      setRemainderMode();
    }
    cancel.textContent = cfg.texts.cancel;
    confirm.textContent = cfg.texts.confirm;
    pending = { diff: diff, amount: '', size: '' };
    modal.hidden = false;
    modal.style.display = 'flex';
  }
  cancel.addEventListener('click', function () { modal.hidden = true; modal.style.display = 'none'; pending = null; });
  remainder.addEventListener('change', setRemainderMode);
  confirm.addEventListener('click', function () {
    if (!pending) return;
    var remainderMode = remainderWrap.hidden ? '' : String(remainder.value || '');
    var paymentMethod = (remainderMode === 'retained') ? '' : String(method.value || '');
    if (!remainderWrap.hidden && !remainderMode) { error.textContent = cfg.texts.needRemainderMode; error.hidden = false; return; }
    if ((pending.diff > 0 || remainderMode === 'refund') && !paymentMethod) {
      error.textContent = cfg.texts.needMethod; error.hidden = false; return;
    }
    post(pending.amount, pending.size, paymentMethod, remainderMode);
  });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var amount = parseFloat(valueOf(cfg.amountField));
    var retained = parseFloat(ctx('retainedAmount'));
    var size = selectedSize();
    var message = '';
    if (!(amount > 0)) message = cfg.texts.needAmount;
    else if (!size) message = cfg.texts.needSize;
    else if (!isFinite(retained)) message = cfg.texts.needAmount;
    if (message) { error.textContent = message; error.hidden = false; return; }
    var diff = Math.round((amount - retained) * 100) / 100;
    if (!diff) { post(amount, size, '', ''); return; }
    prepare().then(function () {
      openModal(diff);
      pending.amount = amount;
      pending.size = size;
    });
  }, true);
})();
</script>`;
};

module.exports = { retainedDeductionDiffBlock };
