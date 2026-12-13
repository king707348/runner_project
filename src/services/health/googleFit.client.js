const AppError = require('../../utils/app-error');
const logger = require('../../utils/logger');

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_FIT_AGGREGATE_URL = 'https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate';
const GOOGLE_FIT_SESSIONS_URL = 'https://www.googleapis.com/fitness/v1/users/me/sessions';

const GOOGLE_HEALTH_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/fitness.activity.read',
  'https://www.googleapis.com/auth/fitness.location.read',
  'https://www.googleapis.com/auth/fitness.heart_rate.read',
]);

const REQUIRED_FITNESS_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/fitness.activity.read',
  'https://www.googleapis.com/auth/fitness.location.read',
]);

const SCOPE_ERROR_REASONS = new Set([
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
  'insufficientPermissions',
]);

const MAX_SESSION_CONCURRENCY = 6;

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGGREGATE_CHUNK_MS = 84 * DAY_MS;
const REQUEST_TIMEOUT_MS = 5000;
const SESSION_LOOKBACK_DAYS = 10;
const MAX_RECENT_SESSIONS = 10;
const MIN_SESSION_DURATION_MS = 10 * 60 * 1000;
const RUNNING_ACTIVITY_TYPES = new Set([8, 56, 57, 58]);
const RUNNING_WALKING_ACTIVITY_TYPES = new Set([7, 8, 56, 57, 58, 93]);

const DAILY_AGGREGATE_DATA_TYPES = [
  { dataTypeName: 'com.google.step_count.delta' },
  { dataTypeName: 'com.google.distance.delta' },
  { dataTypeName: 'com.google.calories.expended' },
  { dataTypeName: 'com.google.active_minutes' },
];

const SESSION_CORE_DATA_TYPES = [
  { dataTypeName: 'com.google.distance.delta' },
  { dataTypeName: 'com.google.calories.expended' },
  { dataTypeName: 'com.google.step_count.delta' },
];

const SESSION_HEART_RATE_DATA_TYPES = [
  { dataTypeName: 'com.google.heart_rate.bpm' },
];

function toTaipeiDateString(epochMs) {
  const shifted = new Date(epochMs + TAIPEI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getTaipeiDayStartMs(epochMs) {
  const shifted = new Date(epochMs + TAIPEI_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - TAIPEI_OFFSET_MS;
}

function getTaipeiWeekMondayMs(epochMs) {
  const dayStartMs = getTaipeiDayStartMs(epochMs);
  const shifted = new Date(dayStartMs + TAIPEI_OFFSET_MS);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  return dayStartMs - daysSinceMonday * DAY_MS;
}

function splitTimeWindow(startMs, endMs, maxChunkMs = MAX_AGGREGATE_CHUNK_MS) {
  const chunks = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const next = Math.min(cursor + maxChunkMs, endMs);
    chunks.push({ startTimeMillis: cursor, endTimeMillis: next });
    cursor = next;
  }
  return chunks;
}

function readNumericValue(valueObj) {
  if (!valueObj || typeof valueObj !== 'object') return 0;
  if (typeof valueObj.fpVal === 'number' && Number.isFinite(valueObj.fpVal)) return valueObj.fpVal;
  if (typeof valueObj.intVal === 'number' && Number.isFinite(valueObj.intVal)) return valueObj.intVal;
  return 0;
}

function classifyMetric(dataSourceId, dataTypeName) {
  const tag = `${dataSourceId || ''} ${dataTypeName || ''}`.toLowerCase();
  if (tag.includes('step_count')) return 'steps';
  if (tag.includes('distance')) return 'distance';
  if (tag.includes('calories')) return 'calories';
  if (tag.includes('active_minutes')) return 'activeMinutes';
  if (tag.includes('heart_rate')) return 'heartRate';
  return null;
}

function parseBucketMetrics(bucket) {
  let steps = 0;
  let distanceMeters = 0;
  let caloriesKcal = 0;
  let activeMinutes = 0;
  const heartRateSamples = [];

  for (const dataset of bucket?.dataset || []) {
    for (const point of dataset?.point || []) {
      const metric = classifyMetric(dataset.dataSourceId, point.dataTypeName);
      const firstValue = Array.isArray(point.value) ? point.value[0] : null;
      const numeric = readNumericValue(firstValue);

      if (metric === 'steps') steps += numeric;
      else if (metric === 'distance') distanceMeters += numeric;
      else if (metric === 'calories') caloriesKcal += numeric;
      else if (metric === 'activeMinutes') activeMinutes += numeric;
      else if (metric === 'heartRate' && numeric > 0) heartRateSamples.push(numeric);
    }
  }

  const avgHeartRate = heartRateSamples.length > 0
    ? Math.round(heartRateSamples.reduce((sum, v) => sum + v, 0) / heartRateSamples.length)
    : null;

  return {
    steps,
    distanceMeters,
    caloriesKcal,
    activeMinutes,
    avgHeartRate,
  };
}

function extractGoogleErrorInfo(payload) {
  const errObj = payload && typeof payload === 'object' ? payload.error : null;
  const message = typeof errObj?.message === 'string' ? errObj.message : null;
  const reasons = [];

  if (Array.isArray(errObj?.details)) {
    for (const detail of errObj.details) {
      if (typeof detail?.reason === 'string' && detail.reason) {
        reasons.push(detail.reason);
      }
    }
  }
  if (Array.isArray(errObj?.errors)) {
    for (const item of errObj.errors) {
      if (typeof item?.reason === 'string' && item.reason) {
        reasons.push(item.reason);
      }
    }
  }

  return { message, reasons: [...new Set(reasons)] };
}

async function fetchGoogleFitJson(url, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn({ errMessage: err?.message }, 'Google Fitness API 連線失敗');
    throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      // 非 JSON 錯誤回應維持 null
    }

    const { message, reasons } = extractGoogleErrorInfo(errorBody);
    logger.warn(
      { status: response.status, googleMessage: message, googleReasons: reasons },
      'Google Fitness API 回應錯誤',
    );

    if (response.status === 403) {
      if (reasons.some((r) => SCOPE_ERROR_REASONS.has(r))) {
        throw new AppError('尚未授權讀取 Google 健康資料，請重新綁定 Google 帳號', 403, 'GOOGLE_SCOPE_REQUIRED');
      }
      throw new AppError('Google Fitness 服務目前無法使用，請聯絡管理員', 503, 'FITNESS_API_UNAVAILABLE');
    }

    if (response.status === 401) {
      throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
    }

    throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  try {
    return await response.json();
  } catch {
    logger.warn({ status: response.status }, 'Google Fitness API 回應格式無效');
    throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }
}

async function refreshGoogleAccessToken(refreshToken, { fetchImpl = fetch } = {}) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
  if (!clientId || !clientSecret) {
    throw new AppError('Google 登入尚未設定', 503, 'FITNESS_AUTH_NOT_CONFIGURED');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  let response;
  try {
    response = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AppError('無法連線至 Google，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || !data || typeof data !== 'object' || !data.access_token) {
    const googleError = typeof data?.error === 'string' ? data.error : 'unknown';
    logger.warn({ googleError, status: response.status }, 'Google refresh token 交換失敗');
    if (
      (response.status === 400 || response.status === 401)
      && (googleError === 'invalid_grant' || googleError === 'unauthorized_client')
    ) {
      throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
    }
    throw new AppError('無法取得 Google 存取權杖', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  const expiresAt = typeof data.expires_in === 'number'
    ? new Date(Date.now() + data.expires_in * 1000)
    : null;

  return {
    accessToken: data.access_token,
    expiresAt,
  };
}

async function fetchAggregateChunk({ accessToken, startTimeMillis, endTimeMillis, fetchImpl }) {
  return fetchGoogleFitJson(
    GOOGLE_FIT_AGGREGATE_URL,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        aggregateBy: DAILY_AGGREGATE_DATA_TYPES,
        bucketByTime: { durationMillis: DAY_MS },
        startTimeMillis,
        endTimeMillis,
      }),
    },
    fetchImpl,
  );
}

async function fetchSessionHeartRate({ accessToken, startMs, endMs, durationMillis, fetchImpl }) {
  try {
    const payload = await fetchGoogleFitJson(
      GOOGLE_FIT_AGGREGATE_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          aggregateBy: SESSION_HEART_RATE_DATA_TYPES,
          bucketByTime: { durationMillis },
          startTimeMillis: startMs,
          endTimeMillis: endMs,
        }),
      },
      fetchImpl,
    );

    const heartRates = [];
    for (const bucket of payload?.bucket || []) {
      const m = parseBucketMetrics(bucket);
      if (m.avgHeartRate !== null) {
        heartRates.push(m.avgHeartRate);
      }
    }
    return heartRates.length > 0
      ? Math.round(heartRates.reduce((s, v) => s + v, 0) / heartRates.length)
      : null;
  } catch {
    return null;
  }
}

async function fetchSessionMetrics({ accessToken, session, includeHeartRate = true, fetchImpl }) {
  const startMs = Number(session.startTimeMillis);
  const endMs = Number(session.endTimeMillis);
  const durationMillis = Math.max(1, endMs - startMs);

  const [payload, avgHeartRate] = await Promise.all([
    fetchGoogleFitJson(
      GOOGLE_FIT_AGGREGATE_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          aggregateBy: SESSION_CORE_DATA_TYPES,
          bucketByTime: { durationMillis },
          startTimeMillis: startMs,
          endTimeMillis: endMs,
        }),
      },
      fetchImpl,
    ),
    includeHeartRate
      ? fetchSessionHeartRate({ accessToken, startMs, endMs, durationMillis, fetchImpl })
      : Promise.resolve(null),
  ]);

  const combined = {
    steps: 0,
    distanceMeters: 0,
    caloriesKcal: 0,
  };

  for (const bucket of payload?.bucket || []) {
    const m = parseBucketMetrics(bucket);
    combined.steps += m.steps;
    combined.distanceMeters += m.distanceMeters;
    combined.caloriesKcal += m.caloriesKcal;
  }

  const sessionName = typeof session.name === 'string' && session.name.trim()
    ? session.name.trim()
    : '跑步訓練';

  return {
    name: sessionName,
    activityType: Number(session.activityType),
    startedAt: new Date(startMs).toISOString(),
    durationMin: Math.round((endMs - startMs) / 60000),
    durationSec: Math.round((endMs - startMs) / 1000),
    distanceKm: Math.round((combined.distanceMeters / 1000) * 100) / 100,
    caloriesKcal: Math.round(combined.caloriesKcal),
    avgHeartRate,
    steps: Math.round(combined.steps),
  };
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      try {
        results[idx] = { status: 'fulfilled', value: await worker(items[idx]) };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }));

  return results;
}

async function fetchRecentSessions({
  accessToken,
  nowMs,
  startMs: customStartMs,
  endMs: customEndMs,
  lookbackDays = SESSION_LOOKBACK_DAYS,
  maxSessions = MAX_RECENT_SESSIONS,
  runningOnly = false,
  includeHeartRate = true,
  strictErrors = false,
  fetchImpl,
}) {
  const windowStartMs = customStartMs ?? (nowMs - lookbackDays * DAY_MS);
  const windowEndMs = customEndMs ?? nowMs;
  const query = new URLSearchParams({
    startTime: new Date(windowStartMs).toISOString(),
    endTime: new Date(windowEndMs).toISOString(),
  });
  const data = await fetchGoogleFitJson(
    `${GOOGLE_FIT_SESSIONS_URL}?${query.toString()}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchImpl,
  );

  const allowedTypes = runningOnly ? RUNNING_ACTIVITY_TYPES : RUNNING_WALKING_ACTIVITY_TYPES;
  const filtered = (data?.session || [])
    .filter((s) => {
      const startMs = Number(s?.startTimeMillis);
      const endMs = Number(s?.endTimeMillis);
      return allowedTypes.has(Number(s?.activityType))
        && Number.isFinite(startMs)
        && Number.isFinite(endMs)
        && startMs >= windowStartMs
        && startMs < windowEndMs
        && (endMs - startMs) >= MIN_SESSION_DURATION_MS;
    })
    .sort((a, b) => Number(b.startTimeMillis) - Number(a.startTimeMillis))
    .slice(0, maxSessions);

  if (filtered.length === 0) {
    return [];
  }

  const settled = await runWithConcurrency(
    filtered,
    MAX_SESSION_CONCURRENCY,
    (session) => fetchSessionMetrics({ accessToken, session, includeHeartRate, fetchImpl }),
  );

  const results = [];
  let firstError = null;
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      results.push(item.value);
    } else {
      const code = item.reason?.code;
      if (code === 'GOOGLE_SCOPE_REQUIRED' || code === 'FITNESS_API_UNAVAILABLE' || strictErrors) {
        throw item.reason;
      }
      if (!firstError) {
        firstError = item.reason;
      }
    }
  }
  if (results.length === 0 && firstError) {
    throw firstError;
  }
  return results;
}

async function fetchGoogleRunningSessions({ accessToken, weeks = 8, now = new Date(), fetchImpl = fetch }) {
  const currentWeekMondayMs = getTaipeiWeekMondayMs(now.getTime());
  const windowStartMs = currentWeekMondayMs - weeks * 7 * DAY_MS;
  return fetchRecentSessions({
    accessToken,
    nowMs: now.getTime(),
    startMs: windowStartMs,
    endMs: currentWeekMondayMs,
    maxSessions: 60,
    runningOnly: true,
    includeHeartRate: false,
    strictErrors: true,
    fetchImpl,
  });
}

async function fetchGoogleHealthData({ accessToken, rangeWeeks, now = new Date(), fetchImpl = fetch }) {
  const nowMs = now.getTime();
  const todayStartMs = getTaipeiDayStartMs(nowMs);
  const currentWeekMondayMs = getTaipeiWeekMondayMs(nowMs);
  const windowStartMs = currentWeekMondayMs - (rangeWeeks - 1) * 7 * DAY_MS;
  const windowEndMs = Math.max(nowMs, todayStartMs + 1);
  const chunks = splitTimeWindow(windowStartMs, windowEndMs);

  const [chunkPayloads, rawSessions] = await Promise.all([
    Promise.all(
      chunks.map((chunk) => fetchAggregateChunk({
        accessToken,
        startTimeMillis: chunk.startTimeMillis,
        endTimeMillis: chunk.endTimeMillis,
        fetchImpl,
      })),
    ),
    fetchRecentSessions({ accessToken, nowMs, fetchImpl }),
  ]);

  const dailyMap = new Map();
  for (const payload of chunkPayloads) {
    for (const bucket of payload?.bucket || []) {
      const startMs = Number(bucket?.startTimeMillis);
      if (!Number.isFinite(startMs)) continue;
      const date = toTaipeiDateString(startMs);
      const metrics = parseBucketMetrics(bucket);
      const prev = dailyMap.get(date) || {
        date,
        steps: 0,
        distanceMeters: 0,
        caloriesKcal: 0,
        activeMinutes: 0,
      };
      prev.steps += metrics.steps;
      prev.distanceMeters += metrics.distanceMeters;
      prev.caloriesKcal += metrics.caloriesKcal;
      prev.activeMinutes += metrics.activeMinutes;
      dailyMap.set(date, prev);
    }
  }

  const dailyBuckets = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((entry) => ({
      date: entry.date,
      steps: Math.round(entry.steps),
      distanceKm: Math.round((entry.distanceMeters / 1000) * 100) / 100,
      caloriesKcal: Math.round(entry.caloriesKcal),
      activeMinutes: Math.round(entry.activeMinutes),
    }));

  const todayDate = toTaipeiDateString(nowMs);
  const todayBucket = dailyBuckets.find((b) => b.date === todayDate);
  const today = todayBucket
    ? {
        steps: todayBucket.steps,
        distanceKm: todayBucket.distanceKm,
        caloriesKcal: todayBucket.caloriesKcal,
        activeMinutes: todayBucket.activeMinutes,
      }
    : { steps: 0, distanceKm: 0, caloriesKcal: 0, activeMinutes: 0 };

  return {
    syncedAt: now.toISOString(),
    today,
    dailyBuckets,
    rawSessions,
  };
}

module.exports = {
  GOOGLE_HEALTH_SCOPES,
  REQUIRED_FITNESS_SCOPES,
  RUNNING_ACTIVITY_TYPES,
  refreshGoogleAccessToken,
  fetchGoogleHealthData,
  fetchGoogleRunningSessions,
  toTaipeiDateString,
  getTaipeiDayStartMs,
  getTaipeiWeekMondayMs,
  splitTimeWindow,
};
