/**
 * 使用者資料轉換：資料表欄位 → 前端 User 型別（runner_frontend/src/types/index.ts）。
 * 一律經過這裡輸出，避免把 passwordHash、refresh token 等敏感欄位回給前端。
 */

/**
 * 將日期轉為 ISO 字串；空值回傳 null。
 * @param {Date | string | null | undefined} value
 * @returns {string | null}
 */
function toIsoString(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * 轉成前端 User 格式。
 * @param {object} user users 資料表的 entity
 * @returns {{
 *   id: number, nickname: string, email: string, role: 'USER'|'ADMIN',
 *   authProvider: 'PASSWORD'|'GOOGLE',
 *   google: { linked: boolean, email: string|null, needsReauth: boolean },
 *   mustChangePassword: boolean, createdAt: string|null
 * }}
 */
function toPublicUser(user) {
  return {
    // PostgreSQL bigint 會以字串讀出，前端需要 number
    id: Number(user.id),
    nickname: user.nickname,
    email: user.email,
    role: user.role,
    authProvider: user.authProvider,
    google: {
      linked: Boolean(user.hasOauth),
      email: user.oauthEmail ?? null,
      needsReauth: Boolean(user.needsReauth),
    },
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: toIsoString(user.createdAt),
  };
}

module.exports = { toPublicUser, toIsoString };
