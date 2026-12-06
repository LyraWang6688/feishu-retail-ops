'use strict';

const accessoryRowsScriptHtml = () => `<script data-view="accessory-rows">
(function(){
  var section = document.querySelector('[data-accessory-section]');
  if (!section) return;
  var rows = section.querySelector('[data-accessory-rows]');
  var tpl = section.querySelector('[data-accessory-template]');
  var value = section.querySelector('[data-accessory-value]');
  var totalValue = section.querySelector('[data-accessory-total-value]');
  var totalNode = section.querySelector('[data-accessory-total]');
  var error = section.querySelector('[data-accessory-error]');
  var add = section.querySelector('[data-accessory-add]');
  var collectNode = document.querySelector('[data-collect-total]');
  var diffNode = document.querySelector('[data-payment-diff]');
  var shoe = Number((document.querySelector('[data-shoe-total]') || {}).value || 0) || 0;
  var payment = document.querySelector('[data-payment-row] input[name="payment_amount"]');
  var paymentDirty = false;
  if (!rows || !tpl || !value || !add) return;
  function money(n) { return String(Math.round(Number(n || 0) * 100) / 100); }
  function recalc() {
    var parts = [];
    var total = 0;
    var draftRows = [];
    var list = rows.querySelectorAll('[data-accessory-row]');
    for (var i = 0; i < list.length; i++) {
      var select = list[i].querySelector('[data-accessory-name]');
      var qty = list[i].querySelector('[data-accessory-quantity]');
      var amount = list[i].querySelector('[data-accessory-amount]');
      var name = select ? String(select.value || '').trim() : '';
      var n = qty ? Math.max(1, Math.floor(Number(qty.value) || 1)) : 1;
      var a = amount ? Number(String(amount.value || '').replace(/,/g, '')) : 0;
      if (!Number.isFinite(a) || a < 0) a = 0;
      if (name) {
        parts.push(name + '×' + n);
        total += a;
        var option = select && select.options[select.selectedIndex];
        draftRows.push({
          recordId: option ? String(option.getAttribute('data-record-id') || '') : '',
          name: name,
          quantity: String(n),
          amount: String(a),
        });
      }
    }
    total = Math.round(total * 100) / 100;
    if (draftInput) draftInput.value = JSON.stringify(draftRows);
    value.value = parts.join('、');
    if (totalValue) totalValue.value = money(total);
    if (totalNode) totalNode.textContent = money(total);
    if (collectNode) collectNode.textContent = money(shoe + total);
    if (error) error.hidden = true;
    if (payment) {
      if (!paymentDirty) payment.value = money(shoe + total);
      if (diffNode) {
        var paid = Number(String(payment.value || '').replace(/,/g, ''));
        var diff = Math.round((shoe + total - paid) * 100) / 100;
        var label = diffNode.getAttribute('data-diff-label') || '';
        if (paymentDirty && Number.isFinite(diff) && diff !== 0) {
          diffNode.textContent = label + ' ' + money(diff);
          diffNode.hidden = false;
        } else {
          diffNode.textContent = '';
          diffNode.hidden = true;
        }
      }
    }
  }
  if (payment) {
    payment.addEventListener('input', function(){ paymentDirty = true; recalc(); });
    payment.addEventListener('change', function(){ paymentDirty = true; recalc(); });
  }
  var options = null;
  var loading = null;
  function load() {
    if (options) return Promise.resolve(options);
    if (loading) return loading;
    loading = fetch('/api/workbench/accessories/options', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) { options = Array.isArray(data.items) ? data.items : []; return options; })
      .catch(function () { options = []; return options; });
    return loading;
  }
  function addRow(initial) {
    load().then(function (items) {
      if (!items.length && !initial) { if (error) error.hidden = false; return; }
      var row = tpl.content.firstElementChild.cloneNode(true);
      var select = row.querySelector('[data-accessory-name]');
      var placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = section.getAttribute('data-accessory-placeholder') || '';
      select.appendChild(placeholder);
      var known = false;
      for (var i = 0; i < items.length; i++) {
        var option = document.createElement('option');
        option.value = String(items[i].name || '');
        option.textContent = String(items[i].name || '');
        option.setAttribute('data-record-id', String(items[i].record_id || items[i].recordId || ''));
        select.appendChild(option);
        if (initial && String(items[i].name || '') === String(initial.name)) known = true;
      }
      if (initial && initial.name && !known) {
        var restored = document.createElement('option');
        restored.value = String(initial.name);
        restored.textContent = String(initial.name);
        select.appendChild(restored);
      }
      if (initial && initial.name) select.value = String(initial.name);
      if (initial) {
        var q = row.querySelector('[data-accessory-quantity]');
        var a = row.querySelector('[data-accessory-amount]');
        if (q) q.value = String(initial.quantity || '1');
        if (a) a.value = String(initial.amount || '');
      }
      row.querySelector('[data-accessory-remove]').addEventListener('click', function () {
        row.remove();
        recalc();
      });
      rows.appendChild(row);
      recalc();
    });
  }
  add.addEventListener('click', function(){ addRow(null); });
  rows.addEventListener('input', recalc);
  rows.addEventListener('change', recalc);
  var draftInput = section.querySelector('[data-accessory-draft]');
  if (draftInput && draftInput.value) {
    try {
      var draftRows = JSON.parse(draftInput.value);
      for (var d = 0; d < draftRows.length; d += 1) addRow(draftRows[d]);
    } catch (err) { /* bad draft rows: keep empty */ }
  }
  recalc();
})();
</script>`;

module.exports = { accessoryRowsScriptHtml };
