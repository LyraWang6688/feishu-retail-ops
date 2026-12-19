import { api } from '../../core/api-client.js';
import { escapeHtml } from '../../core/formatters.js';
import { STAFF_PAGE as T } from '../../config/staffPage.js';
import { showToast, showErrorToast } from '../shared/toast.js';

const dayOf = (offsetDays) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(Date.now() + offsetDays * 86400000));
const dayText = (ms) => (ms ? new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(ms)) : '');
const isToday = (record) => dayText(record.date) === dayOf(0);

const statusClass = (record) => record?.status === '上班' ? 'work' : record?.status === '不上班' ? 'off' : 'missing';

const recordHtml = (record, canWrite) => {
  const editable = canWrite && isToday(record);
  const actions = editable
    ? '<button class="staff-mini" type="button" data-staff-edit="' + escapeHtml(record.recordId) + '">' + escapeHtml(T.edit) + '</button>'
      + '<button class="staff-mini danger" type="button" data-staff-delete="' + escapeHtml(record.recordId) + '">' + escapeHtml(T.remove) + '</button>'
    : '';
  return '<div class="staff-row">'
    + '<span class="staff-day">' + escapeHtml(dayText(record.date)) + '</span>'
    + '<span class="staff-status staff-status--' + statusClass(record) + '">' + escapeHtml(record.statusLabel || T.notClocked) + '</span>'
    + actions + '</div>';
};

const formHtml = (editing) => '<form class="staff-form" data-staff-form data-staff-id="' + escapeHtml(editing.staffRecordId) + '" data-record-id="' + escapeHtml(editing.recordId || '') + '">'
  + '<label>' + escapeHtml(T.date) + '<input type="date" name="date" value="' + escapeHtml(editing.date) + '" required' + (editing.recordId ? ' readonly' : '') + '></label>'
  + '<label>' + escapeHtml(T.status) + '<select name="status" required>'
  + [['上班', T.statePresent], ['不上班', T.stateAbsent]].map(([value, label]) => '<option value="' + value + '"' + (editing.status === value ? ' selected' : '') + '>' + escapeHtml(label) + '</option>').join('')
  + '</select></label>'
  + '<button class="btn small primary" type="submit">' + escapeHtml(T.save) + '</button>'
  + '<button class="btn small" type="button" data-staff-cancel>' + escapeHtml(T.cancel) + '</button>'
  + '</form>';

const staffCardHtml = (member, records, canWrite, canClock, editing) => {
  const todayRecord = records.find(isToday) || null;
  const currentLabel = todayRecord?.statusLabel || T.notClocked;
  const canClockThis = canClock && member.active;
  const clockButton = canClockThis && (!todayRecord || todayRecord.status !== '上班')
    ? '<button class="btn small primary" type="button" data-staff-clock-in="' + escapeHtml(member.recordId) + '">' + escapeHtml(T.clockIn) + '</button>'
    : '';
  const notWorkingButton = canClockThis && (!todayRecord || todayRecord.status === '未打卡')
    ? '<button class="btn small" type="button" data-staff-not-working="' + escapeHtml(member.recordId) + '">' + escapeHtml(T.notWorking) + '</button>'
    : '';
  const addButton = canWrite && member.active
    ? '<button class="btn small" type="button" data-staff-add="' + escapeHtml(member.recordId) + '">' + escapeHtml(T.custom) + '</button>'
    : '';
  const rows = records.length
    ? records.map((record) => recordHtml(record, canWrite)).join('')
    : '<p class="staff-empty">' + escapeHtml(T.emptyAttendance) + '</p>';
  const form = editing && editing.staffRecordId === member.recordId ? formHtml(editing) : '';
  return '<section class="staff-card" data-staff-card="' + escapeHtml(member.recordId) + '">'
    + '<div class="staff-card-head"><b>' + escapeHtml(member.name || '-') + '</b>'
    + '<span class="staff-status staff-status--' + (todayRecord ? statusClass(todayRecord) : 'missing') + '" data-staff-state="' + escapeHtml(member.recordId) + '">' + escapeHtml(currentLabel) + '</span>'
    + clockButton + notWorkingButton + addButton + '</div>'
    + '<div class="staff-records">' + rows + '</div>'
    + form
    + '</section>';
};

const panelHtml = (state) => {
  const permissions = state.actor.permissions || [];
  const canWrite = permissions.includes('attendance.write');
  // 考勤人只给「看全员 + 代打卡」，没有 write；clock.any 也能让所有人的上班按钮出现。
  const canClock = permissions.includes('attendance.clock.self') || permissions.includes('attendance.clock.any');
  const cards = state.staff.length
    ? state.staff.map((member) => staffCardHtml(
      member,
      state.attendance.filter((item) => item.staffRecordId === member.recordId),
      canWrite,
      canClock,
      state.editing,
    )).join('')
    : '<p class="staff-empty">' + escapeHtml(T.emptyStaff) + '</p>';
  return '<div class="staff-head"><h2>' + escapeHtml(T.title) + '</h2></div>'
    + '<div class="staff-filters">'
    + '<label>' + escapeHtml(T.from) + '<input type="date" data-staff-from value="' + escapeHtml(state.from) + '"></label>'
    + '<label>' + escapeHtml(T.to) + '<input type="date" data-staff-to value="' + escapeHtml(state.to) + '"></label>'
    + '<button class="btn small" type="button" data-staff-refresh>' + escapeHtml(T.refresh) + '</button>'
    + '</div>'
    + '<div class="staff-list">' + cards + '</div>';
};

export function openStaffPanel(host) {
  if (!host) return;
  host.querySelectorAll('[data-view="staff-attendance"], [data-view="salary-settlement"]').forEach((node) => node.remove());
  const cards = host.querySelector('.domain-cards');
  if (cards) cards.classList.add('hidden');
  const note = host.querySelector('.placeholder-note');
  if (note) note.classList.add('hidden');
  const panel = document.createElement('div');
  panel.dataset.view = 'staff-attendance';
  host.append(panel);
  panel.hidden = false;
  panel.innerHTML = '<p class="staff-empty">' + escapeHtml(T.loading) + '</p>';

  const state = {
    actor: { role: '', permissions: [] }, staff: [], attendance: [],
    from: dayOf(-13), to: dayOf(0), editing: null,
  };
  const render = () => { panel.innerHTML = panelHtml(state); };
  const load = async () => {
    try {
      const me = await api.get(T.api.me);
      state.actor = me?.actor || state.actor;
      const roster = await api.get(T.api.roster);
      state.staff = Array.isArray(roster?.staff) ? roster.staff : [];
      const list = await api.get(T.api.attendance + '?from=' + encodeURIComponent(state.from) + '&to=' + encodeURIComponent(state.to));
      state.attendance = Array.isArray(list?.attendance) ? list.attendance : [];
      state.editing = null;
      render();
    } catch (error) {
      panel.innerHTML = '<div class="staff-head"><h2>' + escapeHtml(T.title) + '</h2></div><p class="staff-empty">' + escapeHtml(T.loadFailed) + '</p>';
    }
  };

  const save = async (form) => {
    const staffRecordId = form.dataset.staffId || '';
    const recordId = form.dataset.recordId || '';
    const body = {
      staffRecordId,
      date: String(form.elements.date?.value || ''),
      status: String(form.elements.status?.value || ''),
    };
    try {
      await (recordId ? api.patch(T.api.attendance + '/' + encodeURIComponent(recordId), body) : api.post(T.api.attendance, body));
      showToast(T.saved);
      await load();
    } catch (error) {
      // 直接把服务端的人话带出来（例如“开始/结束时间不对”），不要只报“保存失败”。
      showErrorToast(error?.message || T.saveFailed);
    }
  };

  panel.addEventListener('click', async (event) => {
    const clockIn = event.target.closest?.('[data-staff-clock-in]');
    if (clockIn) {
      try {
        await api.post(T.api.clockIn, { staffRecordId: clockIn.dataset.staffClockIn });
        showToast(T.saved);
        await load();
      } catch (error) {
        showErrorToast(error?.message || T.saveFailed);
      }
      return;
    }
    const notWorking = event.target.closest?.('[data-staff-not-working]');
    if (notWorking) {
      try {
        await api.post(T.api.notWorking, { staffRecordId: notWorking.dataset.staffNotWorking });
        showToast(T.notWorkingDone);
        await load();
      } catch (error) {
        showErrorToast(error?.message || T.saveFailed);
      }
      return;
    }
    const add = event.target.closest?.('[data-staff-add]');
    if (add) {
      // 补记/修改：只选 日期 + 打卡状态（上班 / 不上班）。
      state.editing = { staffRecordId: add.dataset.staffAdd, recordId: '', date: state.to, status: '上班' };
      render();
      return;
    }
    const edit = event.target.closest?.('[data-staff-edit]');
    if (edit) {
      const record = state.attendance.find((item) => item.recordId === edit.dataset.staffEdit);
      if (!record) return;
      state.editing = {
        staffRecordId: record.staffRecordId, recordId: record.recordId,
        date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(record.date)),
        status: record.status === '未打卡' ? '上班' : record.status,
      };
      render();
      return;
    }
    const remove = event.target.closest?.('[data-staff-delete]');
    if (remove) {
      if (!globalThis.confirm(T.confirmDelete)) return;
      try {
        await api.delete(T.api.attendance + '/' + encodeURIComponent(remove.dataset.staffDelete));
        showToast(T.deleted);
        await load();
      } catch (error) {
        showErrorToast(T.deleteFailed);
      }
      return;
    }
    if (event.target.closest?.('[data-staff-cancel]')) {
      state.editing = null;
      render();
      return;
    }
    if (event.target.closest?.('[data-staff-refresh]')) {
      await load();
    }
  });

  panel.addEventListener('submit', async (event) => {
    const form = event.target.closest?.('[data-staff-form]');
    if (!form) return;
    event.preventDefault();
    await save(form);
  });

  panel.addEventListener('change', async (event) => {
    const fromInput = event.target.closest?.('[data-staff-from]');
    const toInput = event.target.closest?.('[data-staff-to]');
    if (fromInput) { state.from = String(fromInput.value || state.from); await load(); return; }
    if (toInput) { state.to = String(toInput.value || state.to); await load(); }
  });

  void load();
}
