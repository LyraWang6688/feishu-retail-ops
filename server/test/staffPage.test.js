'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'public', 'workbench');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('人员管理是配置子 tab，内含考勤管理/工资结算两张卡', () => {
  const domains = read('config/domains.js');
  assert.ok(domains.includes("id: 'product-personnel'"), '配置下要有人力管理子 tab');
  assert.ok(domains.includes("action: 'staff-attendance'"));
  assert.ok(domains.includes("action: 'salary-settlement'"));
  const action = read('features/domains/dataConfigAction.js');
  assert.ok(action.includes("data-domain-action=\"staff-attendance\""), '点击分发到考勤管理');
  assert.ok(action.includes("data-domain-action=\"salary-settlement\""), '点击分发到工资结算');
  assert.ok(action.includes('openStaffPanel(host)') && action.includes('openSalaryPanel(host)'));
  assert.ok(fs.existsSync(path.join(ROOT, 'features/domains/staff.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'features/domains/salary.js')));
  const staff = read('features/domains/staff.js');
  const salary = read('features/domains/salary.js');
  assert.ok(staff.includes("cards.classList.add('hidden')"), '打开考勤管理时隐藏卡片');
  assert.ok(salary.includes("cards.classList.add('hidden')"), '打开工资结算时隐藏卡片');
  assert.ok(read('config/staffPage.js').includes("title: '考勤管理'"), '考勤面板标题是考勤管理');
});

test('人员管理页面：按权限判断编辑，不写死角色', () => {
  const page = read('features/domains/staff.js');
  const config = read('config/staffPage.js');
  assert.ok(page.includes("'attendance.write'"), '考勤编辑权限');
  assert.doesNotMatch(page, /data-staff-role|data-staff-active/, '所有卡片不显示角色/在职控件');
  assert.ok(page.includes("permissions.includes('attendance.write')"), '编辑按钮按权限');
  assert.equal(page.includes('staff.write'), false, '页面不再管理角色/在职');
  assert.ok(page.includes('data-staff-from') && page.includes('data-staff-to'), '日期范围');
  assert.ok(page.includes('data-staff-form'), '时间段编辑表单');
  assert.ok(page.includes('api.delete'), '删除考勤');
  // 三态模型：补记只选 日期 + 状态；不再有上下班时间/工时字段。
  assert.ok(page.includes("status: '上班'"), '补记默认选中上班');
  assert.ok(page.includes('form.elements.status'), '保存只提交打卡状态');
  assert.equal(page.includes('startAt'), false, '不再用开始时间');
  assert.equal(page.includes('endAt'), false, '不再用结束时间');
  assert.ok(page.includes('canWrite && isToday(record)'), '修改/删除只对今天显示');
  assert.ok(page.includes("editing.recordId ? ' readonly'"), '编辑时日期锁定');
  assert.ok(page.includes('record.statusLabel'), '显示 未打卡/已上班/未上班 三态');
});

test('9 点考勤弹窗：主入口调用 + 代打卡权限 + 文案', () => {
  const main = read('main.js');
  assert.ok(main.includes('maybeShowAttendancePrompt'), '工作台启动后查弹窗');
  assert.ok(fs.existsSync(path.join(ROOT, 'features/domains/attendancePrompt.js')));
  const config = read('config/staffPage.js');
  assert.ok(config.includes("prompt: '/api/workbench/staff/attendance/prompt'"));
  assert.ok(config.includes('promptManagedTitle'), '管理者弹窗文案');
  assert.ok(config.includes("promptProxyClockIn: '替TA打卡'"), '管理者代打卡用 TA，不用「他」');
  const page = read('features/domains/staff.js');
  assert.ok(page.includes("'attendance.clock.any'"), '代打卡权限也能显示上下班按钮');
});

test('未上班：走服务端状态；人员管理显示 未打卡/已上班/未上班 三态', () => {
  const prompt = read('features/domains/attendancePrompt.js');
  const config = read('config/staffPage.js');
  const page = read('features/domains/staff.js');
  assert.ok(prompt.includes('api.post(T.api.notWorking'), '点不上班要写服务端');
  assert.equal(prompt.includes('localStorage'), false, '不再只写本机 localStorage');
  assert.ok(config.includes("notWorking: '/api/workbench/staff/attendance/not-working'"), '新接口');
  assert.ok(config.includes("notWorking: '未上班'"), '状态文案是未上班（不是今天不上班）');
  assert.ok(config.includes("notClocked: '未打卡'") && config.includes("statePresent: '已上班'") && config.includes("stateAbsent: '未上班'"), '三种固定状态');
  assert.ok(config.includes('notWorkingDone') && config.includes('proxyNotWorkingDone'), '本人/代打卡提示');
  assert.ok(page.includes('statusLabel'), '人员管理显示 未打卡/已上班/未上班');
  assert.ok(page.includes('T.notWorking'), '人员管理显示未上班按钮');
  assert.equal(config.includes('今天不上班'), false, '不再用相对今天的文案');
});
