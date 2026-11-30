/**
 * 【暫時替代】登入驗證 middleware。
 * 之後會換成負責登入功能組員的實作；路由只依賴以下約定，替換時請維持：
 * - requireUser 通過後，req.user 為 users 資料表的 entity（不含 passwordHash）
 * - requireAdmin 另外要求 req.user.role === 'ADMIN'
 * 此檔先不 commit。
 */
const AppError = require('../utils/app-error');
const { userRepository } = require('../repositories');
const { verifyAccessToken } = require('../auth/token');

/**
 * 從 Authorization 標頭取出 Bearer token。
 * @param {import('express').Request} req
 * @returns {string | null}
 */
function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/**
 * 要求已登入：驗證 token、確認使用者仍存在且 token 版本號相符，
 * 通過後把使用者放到 req.user。
 * 修改密碼或重設密碼時遞增 tokenVersion，即可讓所有舊 token 失效。
 * @type {import('express').RequestHandler}
 */
async function requireUser(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    throw new AppError('請先登入', 401, 'UNAUTHORIZED');
  }

  const { userId, tokenVersion } = verifyAccessToken(token);
  const user = await userRepository.findUserById(userId);
  if (!user || user.tokenVersion !== tokenVersion) {
    throw new AppError('登入已失效，請重新登入', 401, 'UNAUTHORIZED');
  }

  req.user = user;
  next();
}

/**
 * 要求管理員權限（需放在 requireUser 之後）。
 * @type {import('express').RequestHandler}
 */
function ensureAdmin(req, res, next) {
  if (req.user?.role !== 'ADMIN') {
    throw new AppError('權限不足', 403, 'FORBIDDEN');
  }
  next();
}

/** 要求已登入且為管理員；可直接當成單一 middleware 使用：router.use(requireAdmin) */
const requireAdmin = [requireUser, ensureAdmin];

module.exports = { requireUser, requireAdmin, extractBearerToken };
