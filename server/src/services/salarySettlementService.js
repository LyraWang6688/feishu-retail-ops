'use strict';

const { StaffDirectoryService } = require('./staffDirectoryService');
const { mapAttendance, isPresentAttendance } = require('./attendanceClockService');
const { linkedRecordIds } = require('./v1BitableGateway');
const { relation } = require('./v1ReferenceResolver');
const { SALARY_TEXTS } = require('../config/workbenchSalary');
const { shanghaiDayOf, shanghaiDayStart, addDays } = require('../utils/shanghaiDay');

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
const dayOf = (value) => {
  const key = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw fail(SALARY_TEXTS.badPeriod);
  const at = shanghaiDayStart(key);
  if (!Number.isFinite(at)) throw fail(SALARY_TEXTS.badPeriod);
  return { key, at };
};

const createSalarySettlementService = ({ gateway, directory } = {}) => {
  if (!gateway) throw new Error('SalarySettlementService requires gateway');
  const staffDirectory = directory || new StaffDirectoryService({ gateway });

  const staffById = async (staffRecordId) => {
    const staff = (await staffDirectory.listStaff()).find((item) => item.recordId === String(staffRecordId || ''));
    if (!staff) throw fail(SALARY_TEXTS.staffMissing);
    if (!staff.active) throw fail(SALARY_TEXTS.staffInactive);
    return staff;
  };

  const listEmployees = async () => (await staffDirectory.listStaff())
    .filter((staff) => staff.active)
    .map((staff) => ({ recordId: staff.recordId, name: staff.name, dailyWage: money(staff.dailyWage) }));

  const attendanceDays = async (staffRecordId, startAt, endAt) => {
    const fields = gateway.table('attendance').fields;
    const rows = await gateway.listAll('attendance');
    const days = new Set();
    for (const row of rows || []) {
      const item = mapAttendance(row, fields);
      if (item.staffRecordId !== staffRecordId) continue;
      if (item.date < startAt || item.date > endAt) continue;
      if (isPresentAttendance(item)) days.add(item.date);
    }
    return days.size;
  };

  const preview = async ({ staffRecordId, start, end } = {}) => {
    const staff = await staffById(staffRecordId);
    const from = dayOf(start);
    const to = dayOf(end);
    if (from.at > to.at) throw fail(SALARY_TEXTS.badPeriod);
    const days = await attendanceDays(staff.recordId, from.at, to.at);
    const dailyWage = money(staff.dailyWage);
    return {
      staffRecordId: staff.recordId, staffName: staff.name, dailyWage,
      periodStart: from.at, periodEnd: to.at, periodStartKey: from.key, periodEndKey: to.key,
      days, grossAmount: money(days * dailyWage),
      nextPayDate: shanghaiDayStart(addDays(to.key, 1)),
    };
  };

  const mapSettlement = (row, fields, staffMap = new Map()) => {
    const staffRecordId = linkedRecordIds(row.fields?.[fields.staff])[0] || '';
    return {
      recordId: row.record_id,
      staffRecordId,
      staffName: staffMap.get(staffRecordId)?.name || '',
      settlementDate: Number(row.fields?.[fields.settlementDate]) || 0,
      periodStart: Number(row.fields?.[fields.periodStart]) || 0,
      periodEnd: Number(row.fields?.[fields.periodEnd]) || 0,
      grossAmount: money(row.fields?.[fields.grossAmount]),
      nextPayDate: Number(row.fields?.[fields.nextPayDate]) || 0,
      deduction: money(row.fields?.[fields.deduction]),
      netAmount: money(row.fields?.[fields.netAmount]),
      deductionNote: String(row.fields?.[fields.deductionNote] || '').trim(),
    };
  };

  const listSettlements = async ({ staffRecordId = null } = {}) => {
    const fields = gateway.table('salarySettlement').fields;
    const staff = await staffDirectory.listStaff();
    const staffMap = new Map(staff.map((item) => [item.recordId, item]));
    const rows = await gateway.listAll('salarySettlement');
    return (rows || [])
      .map((row) => mapSettlement(row, fields, staffMap))
      .filter((row) => !staffRecordId || row.staffRecordId === String(staffRecordId))
      .sort((left, right) => right.settlementDate - left.settlementDate || right.recordId.localeCompare(left.recordId));
  };

  const createSettlement = async ({ staffRecordId, start, end, deduction = 0, deductionNote = '' } = {}) => {
    const computed = await preview({ staffRecordId, start, end });
    const deduct = Number(deduction);
    if (!Number.isFinite(deduct) || deduct < 0) throw fail(SALARY_TEXTS.badDeduction);
    const note = String(deductionNote || '').trim();
    if (deduct > computed.grossAmount) throw fail(SALARY_TEXTS.deductionTooLarge);
    if (deduct > 0 && !note) throw fail(SALARY_TEXTS.deductionNoteRequired);

    const existing = await listSettlements({ staffRecordId: computed.staffRecordId });
    if (existing.some((row) => row.periodStart === computed.periodStart && row.periodEnd === computed.periodEnd)) {
      throw fail(SALARY_TEXTS.alreadySettled, 409);
    }

    const created = await gateway.create('salarySettlement', {
      settlementDate: shanghaiDayStart(shanghaiDayOf(Date.now())),
      periodStart: computed.periodStart,
      periodEnd: computed.periodEnd,
      grossAmount: computed.grossAmount,
      nextPayDate: computed.nextPayDate,
      staff: relation(computed.staffRecordId),
      deduction: money(deduct),
      netAmount: money(computed.grossAmount - deduct),
      ...(note ? { deductionNote: note } : {}),
    });
    return { ...computed, recordId: created.recordId, deduction: money(deduct), netAmount: money(computed.grossAmount - deduct), deductionNote: note };
  };

  return { listEmployees, preview, listSettlements, createSettlement };
};

module.exports = { createSalarySettlementService };
