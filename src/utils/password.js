const bcrypt = require('bcrypt');

/**
 * 密碼雜湊工具（bcrypt，與種子資料的 $2b$10$ 格式相容）。
 * 註冊、修改密碼、臨時密碼、登入驗證都應共用這裡，確保雜湊方式一致。
 */

/** bcrypt 運算成本；10 約 50～100ms，兼顧安全與回應速度 */
const SALT_ROUNDS = 10;

/** bcrypt 只取前 72 bytes，超過的部分會被忽略，因此限制密碼長度上限 */
const PASSWORD_MAX_LENGTH = 72;

/** 密碼最少字數 */
const PASSWORD_MIN_LENGTH = 8;

/**
 * 將明文密碼雜湊。
 * @param {string} plainPassword 明文密碼
 * @returns {Promise<string>} bcrypt 雜湊值
 */
async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

/**
 * 比對明文密碼與雜湊值是否相符；雜湊值為空（例如 Google 會員）時一律回傳 false。
 * @param {string} plainPassword 明文密碼
 * @param {string | null | undefined} passwordHash 資料庫中的雜湊值
 * @returns {Promise<boolean>}
 */
async function verifyPassword(plainPassword, passwordHash) {
  if (typeof plainPassword !== 'string' || !passwordHash) return false;
  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * 密碼強度規則（與組員 origin/feature/auth-login 及前端 utils/validators.ts 一致）：
 * 8～72 字，且至少包含一個英文字母與一個數字。
 * @param {*} value
 * @returns {boolean}
 */
function isValidPassword(value) {
  return typeof value === 'string'
    && value.length >= PASSWORD_MIN_LENGTH
    && value.length <= PASSWORD_MAX_LENGTH
    && /[A-Za-z]/.test(value)
    && /\d/.test(value);
}

module.exports = { hashPassword, verifyPassword, isValidPassword };
