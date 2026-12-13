'use strict';

/**
 * 统一授权（2026-11-26）：登录 open_id → 花名册 actor → 权限矩阵。
 *
 * 口径（业务负责人确认）：
 *   · 不在花名册 / 在职=false ⇒ 拒绝进入与操作；
 *   · 角色来自花名册 →「角色管理」；权限矩阵在 config/permissions.js；
 *   · 不加管理员兜底 env。
 */
const { StaffDirectoryService } = require('./staffDirectoryService');
const { logWarn } = require('../utils/logger');
const { V1BitableGateway } = require('./v1BitableGateway');
const { canAny, permissionsOfRoles } = require('../config/permissions');
const { STAFF_TEXTS } = require('../config/workbenchStaff');

const resolveActor = async ({ gateway, openId, name = '' } = {}) => {
  const directory = new StaffDirectoryService({ gateway });
  let staff = await directory.findActor(openId);
  let matchedByName = false;
  // 2026-12-13：数据应用（另一租户）读人员字段拿到的 open_id 与登录应用不同名空间 ⇒
  //   按姓名精确兜底（唯一 + 在职才生效），并在调用方记 actor.by_name。
  if (!staff || !staff.active) {
    const wanted = String(name || '').trim();
    if (!wanted) return null;
    const all = await directory.listStaff();
    const matches = all.filter((item) => item.active && item.name === wanted);
    if (matches.length !== 1) return null;
    staff = matches[0];
    matchedByName = true;
    try {
      // eslint-disable-next-line global-require
      require('./personOpenIdMap').remember(openId, staff.openId);
    } catch (_) { /* 映射失败不影响登录 */ }
  }
  const roleNames = Array.isArray(staff.roleNames) && staff.roleNames.length
    ? staff.roleNames
    : [staff.roleName].filter(Boolean);
  return {
    ...staff,
    role: roleNames[0] || '',
    roleNames,
    permissions: permissionsOfRoles(roleNames),
    matchedByName,
  };
};

const loadWorkbenchActor = ({ gateway } = {}) => async (req, res, next) => {
  try {
    const gw = gateway || new V1BitableGateway();
    const actor = await resolveActor({ gateway: gw, openId: req.workbenchUser?.open_id, name: req.workbenchUser?.name });
    if (actor?.matchedByName) logWarn('workbench.actor.matched_by_name', { name: actor.name });
    if (!actor) return res.status(403).json({ success: false, error: STAFF_TEXTS.forbidden });
    req.workbenchActor = actor;
    return next();
  } catch (error) {
    return next(error);
  }
};

const requirePermission = (permission) => (req, res, next) => {
  const actor = req.workbenchActor;
  if (!actor) return res.status(403).json({ success: false, error: STAFF_TEXTS.forbidden });
  const roles = Array.isArray(actor.roleNames) && actor.roleNames.length ? actor.roleNames : actor.role;
  if (!canAny(roles, permission)) {
    return res.status(403).json({ success: false, error: STAFF_TEXTS.roleForbidden });
  }
  return next();
};

module.exports = { resolveActor, loadWorkbenchActor, requirePermission };