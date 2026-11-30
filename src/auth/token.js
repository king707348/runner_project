/**
 * 【暫時替代】JWT 簽發與驗證。
 * 之後會換成負責登入功能組員的實作，換掉時只要維持 verifyAccessToken 的回傳格式，
 * middlewares/auth.js 就不需要修改。此檔先不 commit。
 */
const jwt = require('jsonwebtoken');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/** 簽章演算法；驗證時明確指定，避免 alg=none 等降級攻擊 */
const ALGORITHM = 'HS256';

/** 未設定 JWT_SECRET 時的本機開發用金鑰（正式環境禁止使用） */
const DEV_FALLBACK_SECRET = 'dev-only-insecure-jwt-secret';

let hasWarnedFallback = false;

/**
 * 取得簽章金鑰；正式環境未設定時直接拋錯，避免用預設金鑰上線。
 * @returns {string}
 */
function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('正式環境必須設定 JWT_SECRET');
  }
  if (!hasWarnedFallback) {
    logger.warn('[Auth] 未設定 JWT_SECRET，暫用開發用金鑰');
    hasWarnedFallback = true;
  }
  return DEV_FALLBACK_SECRET;
}

/**
 * 簽發 access token；payload 與組員登入實作（services/auth.service.js）一致。
 * @param {{ id: number|string, email?: string, role?: string, tokenVersion: number }} user
 * @returns {string} JWT 字串
 */
function signAccessToken(user) {
  const payload = { id: user.id, email: user.email, role: user.role, tokenVersion: user.tokenVersion };
  return jwt.sign(payload, getSecret(), {
    algorithm: ALGORITHM,
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
}

/**
 * 驗證 access token，成功回傳使用者 id 與 token 版本號。
 * @param {string} token JWT 字串
 * @returns {{ userId: string, tokenVersion: number }}
 * @throws {AppError} 401：token 無效或過期
 */
function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, getSecret(), { algorithms: [ALGORITHM] });
    return { userId: payload.id, tokenVersion: payload.tokenVersion };
  } catch (err) {
    // 只處理 token 本身的問題；其他錯誤（例如缺少金鑰）照常往外拋成 500
    if (err instanceof jwt.JsonWebTokenError) {
      throw new AppError('登入已失效，請重新登入', 401, 'UNAUTHORIZED');
    }
    throw err;
  }
}

module.exports = { signAccessToken, verifyAccessToken };
