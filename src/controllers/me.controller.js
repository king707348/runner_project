/**
 * 目前登入者（/me）的 controller：只負責讀取 request、呼叫 service、組回應。
 */
const { success } = require('../utils/response');
const { toPublicUser } = require('../mappers/user.mapper');
const userService = require('../services/user.service');
const healthService = require('../services/health/health.service');
const { signAccessToken } = require('../services/auth.service');

/** GET /me：取得目前登入者資料 */
function getMe(req, res) {
  return success(res, toPublicUser(req.user));
}

/** PATCH /me：修改暱稱 */
async function updateMe(req, res) {
  const result = await userService.updateNickname(req.user, req.body?.nickname);
  return success(res, result);
}

/** PUT /me/password：修改密碼，成功後換發新 token（舊 token 全部失效）；與登入相同只在 body 回傳 token */
async function changeMyPassword(req, res) {
  const updated = await userService.changePassword(req.user, req.body ?? {});
  const token = signAccessToken(updated);
  return success(res, { mustChangePassword: false, token });
}

/** DELETE /me：刪除自己的帳號 */
async function deleteMe(req, res) {
  await userService.deleteOwnAccount(req.user);
  return success(res, null);
}

/** GET /me/health-analysis：取得目前登入者的 Google Fitness 健康分析資料 */
async function getHealthAnalysis(req, res) {
  const result = await healthService.getHealthAnalysis(req.user.id, req.query?.range);
  return success(res, result);
}

/** GET /me/race-recommendation：依近 8 週純跑步訓練紀錄推薦賽事距離級距（A13） */
async function getRaceRecommendation(req, res) {
  const result = await healthService.getRaceRecommendation(req.user.id);
  return success(res, result);
}

module.exports = { getMe, updateMe, changeMyPassword, deleteMe, getHealthAnalysis, getRaceRecommendation };
