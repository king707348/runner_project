/**
 * 驗證 services/auth.service.js 簽發的 JWT；JWT_SECRET 是否設定由 bin/www.js 啟動時檢查。
 */
const jwt = require('jsonwebtoken');
const AppError = require('../utils/app-error');

/** 簽章演算法；驗證時明確指定，避免 alg=none 等降級攻擊 */
const ALGORITHM = 'HS256';

/**
 * 驗證 access token，成功回傳使用者 id 與 token 版本號。
 * @param {string} token JWT 字串
 * @returns {{ userId: string, tokenVersion: number }}
 * @throws {AppError} 401：token 無效或過期
 */
function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: [ALGORITHM] });
    return { userId: payload.id, tokenVersion: payload.tokenVersion };
  } catch (err) {
    // 只處理 token 本身的問題；其他非預期錯誤照常往外拋成 500
    if (err instanceof jwt.JsonWebTokenError) {
      throw new AppError('登入已失效，請重新登入', 401, 'UNAUTHORIZED');
    }
    throw err;
  }
}

module.exports = { verifyAccessToken };
