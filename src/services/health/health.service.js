const AppError = require('../../utils/app-error');
const { decryptToken } = require('../../utils/token-crypto');
const { userRepository } = require('../../repositories/user.repository');
const {
  refreshGoogleAccessToken,
  fetchGoogleHealthData,
} = require('./googleFit.client');
const {
  RANGE_CONFIG,
  buildHealthAnalysisReport,
} = require('./healthAnalytics.engine');

const REAUTH_TRIGGER_CODES = new Set([
  'GOOGLE_REAUTH_REQUIRED',
  'GOOGLE_SCOPE_REQUIRED',
]);

function normalizeRange(range) {
  if (range === undefined || range === null || range === '') {
    return '8W';
  }
  if (typeof range !== 'string' || !Object.hasOwn(RANGE_CONFIG, range)) {
    throw new AppError('range 參數無效，僅支援 4W、8W、12W、6M、1Y', 400, 'VALIDATION_ERROR');
  }
  return range;
}

async function getHealthAnalysis(userId, range, deps = {}) {
  const normalizedRange = normalizeRange(range);
  const {
    userRepository: repo = userRepository,
    decryptToken: decrypt = decryptToken,
    refreshGoogleAccessToken: refreshAccessToken = refreshGoogleAccessToken,
    fetchGoogleHealthData: fetchHealthData = fetchGoogleHealthData,
    buildHealthAnalysisReport: buildReport = buildHealthAnalysisReport,
    now = new Date(),
  } = deps;

  const user = await repo.findUserWithOAuthTokenById(userId);
  if (!user) {
    throw new AppError('使用者不存在或已被停用', 401, 'UNAUTHORIZED');
  }
  if (!user.hasOauth) {
    throw new AppError('尚未綁定 Google 帳號，請先綁定後再查看健康分析', 403, 'GOOGLE_NOT_LINKED');
  }
  if (user.needsReauth || !user.encryptedRefreshToken) {
    if (!user.needsReauth) {
      await repo.updateUser(user.id, { needsReauth: true });
    }
    throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
  }

  const refreshToken = decrypt(user.encryptedRefreshToken);
  if (!refreshToken) {
    await repo.updateUser(user.id, { needsReauth: true });
    throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
  }

  let rawData;
  try {
    const { accessToken } = await refreshAccessToken(refreshToken);
    rawData = await fetchHealthData({
      accessToken,
      rangeWeeks: RANGE_CONFIG[normalizedRange].weeks,
      now,
    });
  } catch (error) {
    if (REAUTH_TRIGGER_CODES.has(error?.code)) {
      await repo.updateUser(user.id, { needsReauth: true });
    }
    throw error;
  }

  return buildReport(rawData, normalizedRange, now);
}

module.exports = {
  getHealthAnalysis,
  normalizeRange,
};
