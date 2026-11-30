/**
 * 後台會員管理（/admin/users）的 controller。
 */
const { success } = require('../utils/response');
const userService = require('../services/user.service');

/** POST /admin/users/:id/temp-password：為會員產生臨時密碼（重設密碼） */
async function createTempPassword(req, res) {
  const result = await userService.issueTempPassword(req.params.id);
  return success(res, result, 201);
}

module.exports = { createTempPassword };
