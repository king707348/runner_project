/**
 * 後台會員管理（/admin/users）的 controller。
 */
const { success, paginated } = require('../utils/response');
const userService = require('../services/user.service');

/** POST /admin/users/:id/temp-password：為會員產生臨時密碼（重設密碼） */
async function createTempPassword(req, res) {
  const result = await userService.issueTempPassword(req.params.id);
  return success(res, result, 201);
}

/** GET /admin/users：後台會員列表（含各角色筆數） */
async function listUsers(req, res) {
  const { rows, pagination, roleCounts } = await userService.listUsers(req.user, req.query);
  return paginated(res, rows, pagination, { roleCounts });
}

/** PATCH /admin/users/:id/role：變更會員角色（沒帶 body 時 req.body 為 undefined） */
async function updateUserRole(req, res) {
  return success(res, await userService.changeUserRole(req.user, req.params.id, req.body?.role));
}

module.exports = { listUsers, updateUserRole, createTempPassword };
