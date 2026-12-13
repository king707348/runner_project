const AppError = require('../../utils/app-error');
const { decryptToken } = require('../../utils/token-crypto');
const { userRepository } = require('../../repositories');
const {
  refreshGoogleAccessToken,
  fetchGoogleHealthData,
  fetchGoogleRunningSessions,
} = require('./googleFit.client');
const {
  RANGE_CONFIG,
  buildHealthAnalysisReport,
} = require('./healthAnalytics.engine');
const {
  DEFAULT_WEEKS,
  buildRaceRecommendation,
} = require('./raceRecommendation.engine');

const REAUTH_TRIGGER_CODES = new Set([
  'GOOGLE_REAUTH_REQUIRED',
  'GOOGLE_SCOPE_REQUIRED',
]);

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const responseCache = new Map();

function getCachedValue(key, nowMs) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedValue(key, value, nowMs) {
  if (responseCache.size >= MAX_CACHE_ENTRIES && !responseCache.has(key)) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) {
      responseCache.delete(oldestKey);
    }
  }
  responseCache.set(key, { value, expiresAt: nowMs + CACHE_TTL_MS });
}

function clearHealthCache(userId) {
  if (userId === undefined || userId === null) {
    responseCache.clear();
    return;
  }
  const prefix = `${String(userId)}:`;
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) {
      responseCache.delete(key);
    }
  }
}

function normalizeRange(range) {
  if (range === undefined || range === null || range === '') {
    return '8W';
  }
  if (typeof range !== 'string' || !Object.hasOwn(RANGE_CONFIG, range)) {
    throw new AppError('range 參數無效，僅支援 4W、8W、12W、6M、1Y', 400, 'VALIDATION_ERROR');
  }
  return range;
}

async function withValidGoogleAccessToken(userId, deps, { cacheKey, nowMs, useCache }, callback) {
  const {
    userRepository: repo = userRepository,
    decryptToken: decrypt = decryptToken,
    refreshGoogleAccessToken: refreshAccessToken = refreshGoogleAccessToken,
  } = deps;

  const user = await repo.findUserWithOAuthTokenById(userId);
  if (!user) {
    throw new AppError('使用者不存在或已被停用', 401, 'UNAUTHORIZED');
  }
  if (!user.hasOauth) {
    throw new AppError('尚未綁定 Google 帳號，請先綁定後再使用此功能', 403, 'GOOGLE_NOT_LINKED');
  }
  if (user.needsReauth || !user.encryptedRefreshToken) {
    clearHealthCache(user.id);
    if (!user.needsReauth) {
      await repo.updateUser(user.id, { needsReauth: true });
    }
    throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
  }

  if (useCache && cacheKey) {
    const cached = getCachedValue(cacheKey, nowMs);
    if (cached) return cached;
  }

  const refreshToken = decrypt(user.encryptedRefreshToken);
  if (!refreshToken) {
    clearHealthCache(user.id);
    await repo.updateUser(user.id, { needsReauth: true });
    throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
  }

  try {
    const { accessToken } = await refreshAccessToken(refreshToken);
    const result = await callback(accessToken);
    if (useCache && cacheKey) {
      setCachedValue(cacheKey, result, nowMs);
    }
    return result;
  } catch (error) {
    if (REAUTH_TRIGGER_CODES.has(error?.code)) {
      clearHealthCache(user.id);
      await repo.updateUser(user.id, { needsReauth: true });
    }
    throw error;
  }
}

async function getHealthAnalysis(userId, range, deps = {}) {
  const normalizedRange = normalizeRange(range);
  const {
    fetchGoogleHealthData: fetchHealthData = fetchGoogleHealthData,
    buildHealthAnalysisReport: buildReport = buildHealthAnalysisReport,
    now = new Date(),
    useCache = Object.keys(deps).length === 0,
  } = deps;

  const cacheKey = `${String(userId)}:analysis:${normalizedRange}`;
  const nowMs = now.getTime();

  return withValidGoogleAccessToken(userId, deps, { cacheKey, nowMs, useCache }, async (accessToken) => {
    const rawData = await fetchHealthData({
      accessToken,
      rangeWeeks: RANGE_CONFIG[normalizedRange].weeks,
      now,
    });
    return buildReport(rawData, normalizedRange, now);
  });
}

async function getRaceRecommendation(userId, deps = {}) {
  const {
    fetchGoogleRunningSessions: fetchRunningSessions = fetchGoogleRunningSessions,
    buildRaceRecommendation: buildRecommendation = buildRaceRecommendation,
    now = new Date(),
    useCache = Object.keys(deps).length === 0,
  } = deps;

  const cacheKey = `${String(userId)}:race-recommendation:${DEFAULT_WEEKS}W`;
  const nowMs = now.getTime();

  return withValidGoogleAccessToken(userId, deps, { cacheKey, nowMs, useCache }, async (accessToken) => {
    const runningSessions = await fetchRunningSessions({
      accessToken,
      weeks: DEFAULT_WEEKS,
      now,
    });
    return buildRecommendation(runningSessions, { weeks: DEFAULT_WEEKS, now });
  });
}

module.exports = {
  CACHE_TTL_MS,
  getHealthAnalysis,
  getRaceRecommendation,
  normalizeRange,
  clearHealthCache,
};
