/**
 * 【暫時替代】重新簽發 token 並寫回前端 cookie。
 * 修改密碼會遞增 tokenVersion，目前裝置手上的 token 也會失效；
 * 前端 changePassword 不會處理回傳的 token，因此由後端直接覆寫前端存 token 的 cookie（pacer_token）。
 * 之後換成組員的登入實作時一併替換。此檔先不 commit。
 *
 * 注意：前後端不同網域時（例如 pacer.com 與 api.pacer.com），需設定 COOKIE_DOMAIN=.pacer.com
 * 前端才讀得到這個 cookie。
 */
const { signAccessToken } = require('./token');

/** 與前端 utils/cookie.ts 的 TOKEN_KEY 相同 */
const TOKEN_COOKIE_NAME = 'pacer_token';

/** cookie 有效期，與前端 setCookie 預設 7 天一致 */
const TOKEN_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 簽發新 token 並以 Set-Cookie 覆寫前端的 token cookie。
 * @param {import('express').Response} res
 * @param {{ id: number|string, tokenVersion: number }} user
 * @returns {string} 新的 token（也一併放在回應中，方便 Swagger / curl 測試）
 */
function refreshTokenCookie(res, user) {
  const token = signAccessToken(user);
  res.cookie(TOKEN_COOKIE_NAME, token, {
    path: '/',
    sameSite: 'lax',
    maxAge: TOKEN_COOKIE_MAX_AGE_MS,
    // 前端用 document.cookie 讀 token 再放進 Authorization 標頭，因此不能設 httpOnly
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    ...(process.env.COOKIE_DOMAIN ? { domain: process.env.COOKIE_DOMAIN } : {}),
  });
  return token;
}

module.exports = { refreshTokenCookie, TOKEN_COOKIE_NAME };
