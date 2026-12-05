/**
 * 會員相關商業邏輯：修改暱稱、修改密碼、刪除帳號、管理員產生臨時密碼。
 * 規則與前端 mock（runner_frontend/src/mock/adapter.ts）一致。
 */
const { randomInt } = require('node:crypto');
const AppError = require('../utils/app-error');
const {
  isPositiveInteger,
  isValidPassword,
  isValidNickname,
  NICKNAME_MIN_LENGTH,
  NICKNAME_MAX_LENGTH,
} = require('../utils/validators');
const { hashPassword, comparePassword } = require('./auth.service');
const { userRepository } = require('../repositories');
const { toPublicUser } = require('../mappers/user.mapper');

/** 由資料庫遞增 tokenVersion，避免同時更新時互相覆蓋（TypeORM 以函式表示原生 SQL） */
const INCREMENT_TOKEN_VERSION = () => 'token_version + 1';

/** 臨時密碼字元集：排除 0/O、1/l/I 等容易看錯的字元 */
const TEMP_PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/**
 * 是否為沒有密碼的帳號（Google 註冊的會員）。
 * @param {object} user
 * @returns {boolean}
 */
function isPasswordlessAccount(user) {
  return user.authProvider === 'GOOGLE' || !user.passwordHash;
}

/**
 * 產生一段指定長度的隨機字串（使用密碼學安全的亂數）。
 * @param {number} length
 * @returns {string}
 */
function randomChars(length) {
  return Array.from({ length }, () => TEMP_PASSWORD_CHARS[randomInt(TEMP_PASSWORD_CHARS.length)]).join('');
}

/**
 * 產生臨時密碼，格式 Pcr-xxxx-xxx（含英文與數字的機率極高，但仍以迴圈保證符合密碼規則）。
 * @returns {string}
 */
function generateTempPassword() {
  let password;
  do {
    password = `Pcr-${randomChars(4)}-${randomChars(3)}`;
  } while (!isValidPassword(password));
  return password;
}

/**
 * 修改自己的暱稱。
 * @param {object} currentUser 目前登入者（req.user）
 * @param {*} nickname 新暱稱
 * @returns {Promise<object>} 更新後的完整 User（toPublicUser 格式）
 */
async function updateNickname(currentUser, nickname) {
  if (!isValidNickname(nickname)) {
    throw new AppError(
      `暱稱需為 ${NICKNAME_MIN_LENGTH}～${NICKNAME_MAX_LENGTH} 字`,
      400,
      'VALIDATION_ERROR',
    );
  }

  const updated = await userRepository.updateUser(currentUser.id, { nickname: nickname.trim() });
  return toPublicUser(updated);
}

/**
 * 修改自己的密碼（臨時密碼登入後的強制改密碼也走這裡）。
 * 成功後遞增 tokenVersion，使所有裝置上的舊 token 失效。
 * @param {object} currentUser 目前登入者（req.user）
 * @param {{ currentPassword?: *, newPassword?: * }} body
 * @returns {Promise<object>} 更新後的使用者（含新的 tokenVersion，供重新簽發 token）
 */
async function changePassword(currentUser, { currentPassword, newPassword } = {}) {
  const user = await userRepository.findUserWithPasswordById(currentUser.id);
  if (!user) {
    throw new AppError('登入已失效，請重新登入', 401, 'UNAUTHORIZED');
  }
  if (isPasswordlessAccount(user)) {
    throw new AppError('Google 會員沒有密碼', 400, 'NO_PASSWORD_ACCOUNT');
  }
  // 請求內容可能不是字串，先擋下以免 bcrypt 拋錯變成 500
  if (typeof currentPassword !== 'string' || !(await comparePassword(currentPassword, user.passwordHash))) {
    throw new AppError('目前密碼不正確', 400, 'WRONG_PASSWORD');
  }
  if (!isValidPassword(newPassword)) {
    throw new AppError('新密碼至少 8 碼，需包含英文與數字', 400, 'VALIDATION_ERROR');
  }
  if (newPassword === currentPassword) {
    throw new AppError('新密碼不可與目前密碼相同', 400, 'VALIDATION_ERROR');
  }

  return userRepository.updateUser(user.id, {
    passwordHash: await hashPassword(newPassword),
    mustChangePassword: false,
    tokenVersion: INCREMENT_TOKEN_VERSION,
  });
}

/**
 * 刪除自己的帳號。管理員不可刪除自己，避免系統失去管理員。
 * 該會員建立 / 更新過的賽事與爬蟲紀錄會保留（外鍵 ON DELETE SET NULL）。
 * @param {object} currentUser 目前登入者（req.user）
 * @returns {Promise<void>}
 */
async function deleteOwnAccount(currentUser) {
  if (currentUser.role === 'ADMIN') {
    throw new AppError('管理員帳號無法刪除，請先由其他管理員將你改為一般會員', 403, 'ADMIN_CANNOT_DELETE_SELF');
  }
  await userRepository.deleteUser(currentUser.id);
}

/**
 * 管理員為會員產生臨時密碼（重設密碼）。
 * 會員下次需用臨時密碼登入並立即設定新密碼；原密碼與所有裝置的登入狀態立即失效。
 * @param {*} targetUserId 路由參數中的會員 id
 * @returns {Promise<{ userId: number, nickname: string, tempPassword: string }>}
 */
async function issueTempPassword(targetUserId) {
  const user = isPositiveInteger(targetUserId) ? await userRepository.findUserWithPasswordById(targetUserId) : null;
  if (!user) {
    throw new AppError('找不到此會員', 404, 'NOT_FOUND');
  }
  if (user.authProvider === 'GOOGLE') {
    throw new AppError('Google 會員沒有密碼，無法產生臨時密碼', 400, 'NO_PASSWORD_ACCOUNT');
  }

  const tempPassword = generateTempPassword();
  await userRepository.updateUser(user.id, {
    passwordHash: await hashPassword(tempPassword),
    mustChangePassword: true,
    tokenVersion: INCREMENT_TOKEN_VERSION,
  });

  // 臨時密碼只在這次回應出現一次，資料庫只存雜湊
  return { userId: Number(user.id), nickname: user.nickname, tempPassword };
}

module.exports = {
  updateNickname,
  changePassword,
  deleteOwnAccount,
  issueTempPassword,
  generateTempPassword,
};
