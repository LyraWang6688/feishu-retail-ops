import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { SALARY_PAGE as T } from '../../config/salaryPage.js';
import { showToast, showErrorToast } from '../shared/toast.js';

const dateText = (ms) => (ms ? new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(ms)) : '');
const moneyText = (value) => '¥' + (Number(value) || 0).toFixed(2);
const todayKey = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const monthStartKey = () => todayKey().slice(0, 8) + '01';
const periodText = (record) => dateText(record.periodStart) + ' - ' + dateText(record.periodEnd);

const recordHtml = (record, canSettle) => '<div class="salary-row">'
  + '<div class="salary-row-main"><b>' + escapeHtml(canSettle ? (record.staffName || T.texts.employee) : T.texts.myTitle) + '</b>'
  + '<span>' + escapeHtml(periodText(record)) + '</span></div>'
  + '<div class="salary-row-money">'
  + '<span>' + escapeHtml(T.texts.gross) + ' ' + escapeHtml(moneyText(record.grossAmount)) + '</span>'
  + '<span>' + escapeHtml(T.texts.deduction) + ' ' + escapeHtml(moneyText(record.deduction)) + '</span>'
  + '<b>' + escapeHtml(T.texts.net) + ' ' + escapeHtml(moneyText(record.netAmount)) + '</b>'
  + '</div>'
  + (record.deductionNote ? '<p class="salary-note">' + escapeHtml(T.texts.deductionNote + '：' + record.deductionNote) + '</p>' : '')
  + '<div class="salary-row-meta"><span>' + escapeHtml(dateText(record.settlementDate)) + '</span>'
  + '<span>' + escapeHtml(T.texts.nextPayDate + ' ' + dateText(record.nextPayDate)) + '</span></div>'
  + '</div>';

const formHtml = (state) => {
  const options = state.employees.length
    ? state.employees.map((employee) => '<option value="' + escapeHtml(employee.recordId) + '"'
      + (employee.recordId === state.employeeId ? ' selected' : '') + '>'
      + escapeHtml(employee.name) + '（' + escapeHtml(T.texts.dailyWage) + ' ' + escapeHtml(moneyText(employee.dailyWage)) + '）</option>').join('')
    : '<option value="">' + escapeHtml(T.texts.employeesEmpty) + '</option>';
  const preview = state.preview;
  return '<div class="salary-form">'
    + '<label>' + escapeHtml(T.texts.employee) + '<select data-salary-employee>' + options + '</select></label>'
    + '<label>' + escapeHtml(T.texts.start) + '<input type="date" data-salary-start value="' + escapeHtml(state.start) + '"></label>'
    + '<label>' + escapeHtml(T.texts.end) + '<input type="date" data-salary-end value="' + escapeHtml(state.end) + '"></label>'
    + '<button class="btn small" type="button" data-salary-preview>' + escapeHtml(T.texts.preview) + '</button>'
    + '<div class="salary-preview" data-salary-preview-box>'
      + (preview
        ? '<div><span>' + escapeHtml(T.texts.days) + '</span><b>' + escapeHtml(String(preview.days)) + '</b></div>'
          + '<div><span>' + escapeHtml(T.texts.dailyWage) + '</span><b>' + escapeHtml(moneyText(preview.dailyWage)) + '</b></div>'
          + '<div><span>' + escapeHtml(T.texts.gross) + '</span><b>' + escapeHtml(moneyText(preview.grossAmount)) + '</b></div>'
          + '<div><span>' + escapeHtml(T.texts.nextPayDate) + '</span><b>' + escapeHtml(dateText(preview.nextPayDate)) + '</b></div>'
        : '<span class="salary-muted">' + escapeHtml(T.texts.noPreview) + '</span>')
    + '</div>'
    + '<label>' + escapeHtml(T.texts.deduction) + '<input type="number" min="0" step="0.01" data-salary-deduction value="' + escapeHtml(state.deduction) + '"></label>'
    + '<label>' + escapeHtml(T.texts.deductionNote) + '<input type="text" data-salary-note placeholder="' + escapeHtml(T.texts.deductionNotePlaceholder) + '" value="' + escapeHtml(state.note) + '"></label>'
    + '<button class="btn small primary" type="button" data-salary-settle>' + escapeHtml(T.texts.settle) + '</button>'
  + '</div>';
};

export function openSalaryPanel(host) {
  if (!host) return;
  host.querySelectorAll('[data-view="staff-attendance"], [data-view="salary-settlement"]').forEach((node) => node.remove());
  const cards = host.querySelector('.domain-cards');
  if (cards) cards.classList.add('hidden');
  const note = host.querySelector('.placeholder-note');
  if (note) note.classList.add('hidden');
  const panel = document.createElement('div');
  panel.dataset.view = 'salary-settlement';
  host.append(panel);
  const state = {
    canSettle: false, employees: [], records: [], employeeId: '',
    start: monthStartKey(), end: todayKey(), preview: null, deduction: '0', note: '',
  };
  const render = () => {
    panel.innerHTML = '<div class="salary-head"><h2>' + escapeHtml(state.canSettle ? T.texts.allTitle : T.texts.myTitle) + '</h2></div>'
      + (state.canSettle ? formHtml(state) : '')
      + '<div class="salary-list">' + (state.records.length
        ? state.records.map((record) => recordHtml(record, state.canSettle)).join('')
        : '<p class="staff-empty">' + escapeHtml(T.texts.empty) + '</p>') + '</div>';
  };
  const load = async () => {
    try {
      panel.innerHTML = '<p class="staff-empty">' + escapeHtml(T.texts.loading) + '</p>';
      const data = await api.get(T.api.base);
      state.canSettle = Boolean(data?.canSettle);
      state.records = Array.isArray(data?.settlements) ? data.settlements : [];
      if (state.canSettle) {
        const result = await api.get(T.api.employees);
        state.employees = Array.isArray(result?.employees) ? result.employees : [];
        if (!state.employeeId && state.employees[0]) state.employeeId = state.employees[0].recordId;
      }
      render();
    } catch (error) {
      panel.innerHTML = '<p class="staff-empty">' + escapeHtml(T.texts.loadFailed) + '</p>';
    }
  };
  const collect = () => {
    state.employeeId = String(panel.querySelector('[data-salary-employee]')?.value || state.employeeId);
    state.start = String(panel.querySelector('[data-salary-start]')?.value || state.start);
    state.end = String(panel.querySelector('[data-salary-end]')?.value || state.end);
    state.deduction = String(panel.querySelector('[data-salary-deduction]')?.value || '0');
    state.note = String(panel.querySelector('[data-salary-note]')?.value || '').trim();
  };
  const preview = async () => {
    collect();
    if (!state.employeeId || !state.start || !state.end) { showErrorToast(T.texts.required); return; }
    try {
      state.preview = await api.get(T.api.preview + '?staffRecordId=' + encodeURIComponent(state.employeeId)
        + '&start=' + encodeURIComponent(state.start) + '&end=' + encodeURIComponent(state.end));
      render();
    } catch (error) {
      showErrorToast(error?.message || T.texts.loadFailed);
    }
  };
  const settle = async () => {
    collect();
    if (!state.preview) { showErrorToast(T.texts.noPreview); return; }
    try {
      await api.post(T.api.settlements, {
        staffRecordId: state.employeeId, start: state.start, end: state.end,
        deduction: state.deduction, deductionNote: state.note,
      });
      showToast(T.texts.saved);
      state.preview = null; state.deduction = '0'; state.note = '';
      const data = await api.get(T.api.base);
      state.records = Array.isArray(data?.settlements) ? data.settlements : [];
      render();
    } catch (error) {
      showErrorToast(error?.message || T.texts.saveFailed);
    }
  };
  panel.addEventListener('click', (event) => {
    if (event.target.closest?.('[data-salary-preview]')) { void preview(); return; }
    if (event.target.closest?.('[data-salary-settle]')) { void settle(); }
  });
  panel.addEventListener('change', (event) => {
    if (event.target.closest?.('[data-salary-employee], [data-salary-start], [data-salary-end]')) {
      collect(); state.preview = null; render();
    }
  });
  void load();
}
