const jwt = require('jsonwebtoken');
const AppError = require('../utils/app-error');
const { AppDataSource } = require('../../db/data-source');
const { userRepository } = require('../repositories');

/** 簽章演算法；驗證時明確指定，避免 alg=none 等降級攻擊 */
const JWT_ALGORITHM = 'HS256';

/**
 * 驗證 Authorization Bearer JWT，並將使用者資訊注入 req.user。
 * 若資料庫已連線，會額外比對 tokenVersion 與最新角色，確保已撤銷的 token 無法使用，
 * 並將 req.user 換成資料庫中的完整 user entity（/me 等路由需要 nickname 等欄位）。
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AppError('未提供認證權杖，請先登入', 401, 'UNAUTHORIZED'));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new AppError('未提供認證權杖，請先登入', 401, 'UNAUTHORIZED'));
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  } catch {
    return next(new AppError('無效或已過期的認證權杖', 401, 'INVALID_TOKEN'));
  }

  if (AppDataSource.isInitialized && payload.id) {
    try {
      const dbUser = await userRepository.findUserById(payload.id);
      if (!dbUser) {
        return next(new AppError('使用者不存在或已被停用', 401, 'UNAUTHORIZED'));
      }
      if (
        payload.tokenVersion !== undefined
        && dbUser.tokenVersion !== undefined
        && dbUser.tokenVersion !== payload.tokenVersion
      ) {
        return next(new AppError('認證權杖已失效，請重新登入', 401, 'TOKEN_REVOKED'));
      }
      req.user = dbUser;
      return next();
    } catch (err) {
      return next(err);
    }
  }

  req.user = {
    id: payload.id,
    email: payload.email,
    role: payload.role,
    tokenVersion: payload.tokenVersion,
  };

  return next();
}

/**
 * 角色守衛 middleware 工廠。
 * 必須接在 authenticate 之後使用。
 *
 * @param {...string} allowedRoles 允許的角色清單（例如 'ADMIN'）
 */
function requireRole(...allowedRoles) {
  const normalizedAllowed = allowedRoles.map((r) => String(r).toUpperCase());

  return (req, res, next) => {
    const currentRole = req.user?.role ? String(req.user.role).toUpperCase() : null;
    if (!currentRole || !normalizedAllowed.includes(currentRole)) {
      return next(new AppError('權限不足，只有 admin 才可以執行此操作', 403, 'FORBIDDEN'));
    }
    return next();
  };
}

/** 要求已登入（authenticate 的別名，供 /me 等路由使用） */
const requireUser = authenticate;

/**
 * 要求已登入且為管理員；本身已包含登入驗證，可直接 router.use(requireAdmin)。
 * 若已先掛 authenticate 再接 requireAdmin，只會重複驗證一次，不影響結果。
 */
const requireAdmin = [authenticate, requireRole('ADMIN')];

module.exports = {
  authenticate,
  requireUser,
  requireRole,
  requireAdmin,
};
