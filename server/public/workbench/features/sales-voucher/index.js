import { api } from '../../core/api-client.js';

const API = '/api/workbench/sales-voucher';
const MODE = new URLSearchParams(window.location.search).get('mode') === 'electronic' ? 'electronic' : 'paper';

const COPY = {
  paper: {
    kicker: '纸质单据', lead: '80mm 连续卷纸 · 提交后由店里打印小助手自动打印',
    action: '打印销售凭证', busy: '提交中…',
  },
  electronic: {
    kicker: '电子单据', lead: '生成电子销售凭证，转发给顾客',
    action: '生成电子单据', busy: '生成中…',
  },
};

const T = {
  title: '销售凭证',
  dateLabel: '销售日期', queryLabel: '销售单号',
  queryPlaceholder: '输入单号搜索，例如 XSD-20261217-0007',
  searchDate: '按日期找', searchNo: '按单号找', loading: '读取中…', error: '读取失败',
  printAgain: '再打一张', empty: '这一天没有销售记录，换一天或按单号搜索。',
  emptyQ: '没有找到匹配这条单号的销售记录。',
  submitted: '已交给店里打印小助手', queued: '已排队。打印电脑现在未连接，等它上线后会自动打印。',
  reused: '这一单刚刚已经提交过，未重复出纸；要补打请点「再打一张」。',
  electronicReady: '电子单据已生成。点「转发客户」会打开系统分享，请选择微信 / 企业微信和要发送的顾客。',
  sendCustomer: '转发客户', shareTitle: '销售凭证 ', shareText: '请查收这张销售凭证',
  shareDone: '已打开分享菜单，请选择微信 / 企业微信并发送给顾客。',
  shareFallback: '当前浏览器不能直接调起分享，已保存电子单据图片，请在微信 / 企业微信里发给顾客。',
  shareCancelled: '已取消分享。', generated: '电子单据已生成。',
  downloadPng: '保存图片', downloadPdf: '保存 PDF', generatedFailed: '电子单据生成失败',
};

const shanghaiToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const money = (n) => '¥' + Number(n || 0).toFixed(2);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(16).slice(2));
const statusLabel = (s) => ({ queued: '待打印', claimed: '打印机已领取', done: '已打印', failed: '打印失败' }[s] || s || '未知');
const base64Bytes = (b64) => {
  const bin = atob(String(b64 || ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

export function createSalesVoucherModule() {
  let host = null;
  let searchForm, resultsEl, jobEl, statusEl, electronicEl;
  let pollTimer = null;
  const state = { mode: MODE, date: shanghaiToday(), q: '', loading: false, error: '', orders: [], total: 0, busy: '', last: null, electronic: null };

  const setNotice = (text, isError = false) => {
    if (!statusEl) return;
    statusEl.innerHTML = text ? '<p class="sv-notice' + (isError ? ' error' : '') + '">' + esc(text) + '</p>' : '';
  };

  const clearElectronic = () => {
    if (state.electronic && state.electronic.previewUrl) URL.revokeObjectURL(state.electronic.previewUrl);
    state.electronic = null;
    if (electronicEl) electronicEl.innerHTML = '';
  };

  const renderResults = () => {
    if (!resultsEl) return;
    const busy = state.busy;
    if (state.loading) { resultsEl.innerHTML = '<p class="sv-empty">' + T.loading + '</p>'; return; }
    if (state.error) { resultsEl.innerHTML = '<p class="sv-notice error">' + esc(state.error) + '</p>'; return; }
    if (!state.orders.length) {
      resultsEl.innerHTML = '<p class="sv-empty">' + esc(state.q ? T.emptyQ : T.empty) + '</p>';
      return;
    }
    resultsEl.innerHTML = '<p class="sv-summary">' + (state.q ? '匹配「' + esc(state.q) + '」' : esc(state.date))
      + ' · 共 ' + state.total + ' 条</p><div class="sv-list">'
      + state.orders.map((o) => {
        const active = busy === o.orderNo;
        const btn = active ? COPY[state.mode].busy : COPY[state.mode].action;
        return '<div class="sv-order"><div class="sv-order-main"><div class="sv-order-no">' + esc(o.orderNo) + '</div><div class="sv-order-meta">'
          + esc(o.recordedAtText) + ' · 录单人 ' + esc(o.recorder) + ' · ' + Number(o.itemCount || 0) + ' 双<br>总额 ' + money(o.totalAmount) + ' · 已收 ' + money(o.receivedAmount) + ' · 待收 ' + money(o.dueAmount)
          + '</div></div><button class="btn" type="button" data-voucher-order="' + esc(o.orderNo) + '" data-voucher-record="' + esc(o.recordId) + '"' + (busy ? ' disabled' : '') + '>'
          + esc(btn) + '</button></div>';
      }).join('') + '</div>';
  };

  const renderJob = () => {
    if (!jobEl) return;
    const j = state.last;
    if (!j) { jobEl.innerHTML = ''; return; }
    const status = statusLabel(j.status);
    jobEl.innerHTML = '<div class="sv-job"><h2>' + esc(j.orderNo) + ' · 销售凭证</h2>'
      + '<p data-voucher-job-status>状态：' + esc(status) + (j.online === false ? ' · 店里电脑现在未连接，已排队' : '') + '</p>'
      + (j.reused ? '<p>' + T.reused + '</p>' : '')
      + (j.failure_reason ? '<p class="sv-notice error">' + esc(j.failure_reason) + '</p>' : '')
      + '<button type="button" data-voucher-again="' + esc(j.orderNo) + '">' + T.printAgain + '</button></div>';
  };

  const renderElectronic = () => {
    if (!electronicEl) return;
    const e = state.electronic;
    if (!e) { electronicEl.innerHTML = ''; return; }
    electronicEl.innerHTML = '<div class="sv-electronic"><h2>' + esc(e.orderNo) + ' · 电子单据</h2>'
      + '<img class="sv-electronic__preview" src="' + esc(e.previewUrl) + '" alt="' + esc(e.orderNo) + ' 销售凭证电子单据预览">'
      + '<p>' + T.electronicReady + '</p><div class="sv-electronic__actions">'
      + '<button class="btn sv-electronic__send" type="button" data-voucher-share>' + T.sendCustomer + '</button>'
      + '<button class="btn" type="button" data-voucher-download-png>' + T.downloadPng + '</button>'
      + '<button class="btn" type="button" data-voucher-download-pdf>' + T.downloadPdf + '</button>'
      + '</div></div>';
  };

  const loadOrders = async () => {
    state.loading = true; state.error = '';
    clearElectronic();
    renderResults();
    try {
      const params = new URLSearchParams();
      if (state.q) params.set('q', state.q); else params.set('date', state.date);
      const data = await api.get(API + '/orders?' + params.toString());
      state.orders = Array.isArray(data.orders) ? data.orders : [];
      state.total = Number(data.total || state.orders.length);
    } catch (error) {
      state.error = (error && error.message) ? error.message : T.error;
      state.orders = [];
    } finally {
      state.loading = false;
      renderResults();
    }
  };

  const runPoll = async () => {
    if (!state.last) return;
    if (pollTimer) clearTimeout(pollTimer);
    const jobId = state.last.jobId;
    try {
      const data = await api.get('/api/workbench/label-print/jobs/' + encodeURIComponent(jobId));
      if (state.last && state.last.jobId === jobId && data.job) {
        state.last.status = data.job.status || state.last.status;
        state.last.failure_reason = data.job.failure_reason || '';
        if (data.printer && data.printer.online === false) state.last.online = false;
        renderJob();
        if (!['done', 'failed'].includes(state.last.status)) pollTimer = setTimeout(runPoll, 1800);
      }
    } catch (error) {
      if (state.last && state.last.jobId === jobId) pollTimer = setTimeout(runPoll, 3000);
    }
  };

  const submitPrint = async (recordId, orderNo, again = false) => {
    if (state.busy) return;
    state.busy = orderNo; setNotice(''); renderResults();
    try {
      const res = await api.post(API + '/jobs', {
        recordId: recordId || '', orderNo: orderNo || '', submit_key: uuid(), again: again === true,
      });
      state.busy = '';
      state.last = {
        jobId: res.job_id || '', orderNo: orderNo || (res.numbers && res.numbers[0]) || '',
        recordId: recordId || '', status: res.job && res.job.status || 'queued',
        online: res.status ? res.status.online !== false : true, reused: res.reused === true || res.reused_reason === 'recent_same_request',
      };
      setNotice(res.reused ? T.reused : (state.last.online ? T.submitted : T.queued), false);
      renderResults(); renderJob();
      if (state.last.jobId) void runPoll();
    } catch (error) {
      state.busy = '';
      setNotice((error && error.message) ? error.message : '提交打印失败', true);
      renderResults();
    }
  };

  const generateElectronic = async (recordId, orderNo) => {
    if (state.busy) return;
    state.busy = orderNo; setNotice(''); clearElectronic(); renderResults();
    try {
      const res = await api.post(API + '/electronic', { recordId: recordId || '', orderNo: orderNo || '' });
      const bytes = base64Bytes(res.png_base64);
      const blob = new Blob([bytes], { type: 'image/png' });
      const file = new File([blob], res.filename || 'sales-voucher.png', { type: 'image/png' });
      const pdfFile = new File([base64Bytes(res.pdf_base64)], res.pdf_filename || 'sales-voucher.pdf', { type: 'application/pdf' });
      state.electronic = {
        recordId: recordId || '', orderNo: orderNo || res.order_no || '',
        filename: res.filename || 'sales-voucher.png', pdfFilename: res.pdf_filename || 'sales-voucher.pdf',
        file, pdfFile, previewUrl: URL.createObjectURL(blob),
      };
      state.busy = '';
      renderResults(); renderElectronic();
      setNotice(T.generated, false);
      if (typeof electronicEl.scrollIntoView === 'function') electronicEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (error) {
      state.busy = '';
      setNotice((error && error.message) ? error.message : '生成电子单据失败', true);
      renderResults();
    }
  };

  const downloadBlob = (file, filename) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url; a.download = filename || 'sales-voucher.png';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const shareElectronic = async () => {
    const e = state.electronic; if (!e) return;
    const payload = { files: [e.file], title: T.shareTitle + e.orderNo, text: T.shareText };
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare(payload))) {
        await navigator.share(payload);
        setNotice(T.shareDone, false);
      } else {
        downloadBlob(e.file, e.filename);
        setNotice(T.shareFallback, false);
      }
    } catch (error) {
      if (error && error.name === 'AbortError') { setNotice(T.shareCancelled, false); return; }
      try { downloadBlob(e.file, e.filename); setNotice(T.shareFallback, false); }
      catch (fallbackError) { setNotice((error && error.message) || '分享没有成功', true); }
    }
  };

  return {
    mount(container) {
      host = container;
      document.title = (state.mode === 'electronic' ? '电子单据' : '纸质单据') + ' · 邯美工作台';
      host.innerHTML = '<div class="sv-page"><div class="sv-head"><div class="sv-kicker">销售凭证 · ' + COPY[state.mode].kicker + '</div>'
        + '<h1>🧾 ' + T.title + '</h1><p>' + COPY[state.mode].lead + '</p></div>'
        + '<form class="sv-search">'
        + '<label>' + T.dateLabel + '<input type="date" name="date" value="' + state.date + '"></label>'
        + '<button class="btn" type="submit" data-voucher-search="date">' + T.searchDate + '</button>'
        + '<label>' + T.queryLabel + '<input type="search" name="q" value="' + esc(state.q) + '" placeholder="' + esc(T.queryPlaceholder) + '"></label>'
        + '<button class="btn" type="submit" data-voucher-search="q">' + T.searchNo + '</button></form>'
        + '<div data-voucher-status></div><div data-voucher-results></div><div data-voucher-electronic></div><div data-voucher-job></div></div>';
      searchForm = host.querySelector('form.sv-search');
      resultsEl = host.querySelector('[data-voucher-results]');
      jobEl = host.querySelector('[data-voucher-job]');
      statusEl = host.querySelector('[data-voucher-status]');
      electronicEl = host.querySelector('[data-voucher-electronic]');
      searchForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const fd = new FormData(searchForm);
        const which = event.submitter && event.submitter.dataset ? event.submitter.dataset.voucherSearch : '';
        state.date = String(fd.get('date') || '').trim() || shanghaiToday();
        state.q = String(fd.get('q') || '').trim();
        if (which === 'date') { state.q = ''; searchForm.elements.q.value = ''; }
        void loadOrders();
      });
      host.addEventListener('click', (event) => {
        const printBtn = event.target.closest && event.target.closest('[data-voucher-order]');
        if (printBtn) {
          const recordId = printBtn.getAttribute('data-voucher-record');
          const orderNo = printBtn.getAttribute('data-voucher-order');
          if (state.mode === 'electronic') void generateElectronic(recordId, orderNo);
          else void submitPrint(recordId, orderNo, false);
          return;
        }
        const againBtn = event.target.closest && event.target.closest('[data-voucher-again]');
        if (againBtn && state.last) { void submitPrint(state.last.recordId, state.last.orderNo, true); return; }
        if (event.target.closest && event.target.closest('[data-voucher-share]')) { void shareElectronic(); return; }
        if (event.target.closest && event.target.closest('[data-voucher-download-png]')) {
          if (state.electronic) downloadBlob(state.electronic.file, state.electronic.filename);
          return;
        }
        if (event.target.closest && event.target.closest('[data-voucher-download-pdf]')) {
          if (state.electronic) downloadBlob(state.electronic.pdfFile, state.electronic.pdfFilename);
        }
      });
      void loadOrders();
    },
  };
}
