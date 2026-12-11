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

async function fetchGoogleFitJson(url, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  if (response.status === 401) {
    throw new AppError('Google 授權已失效，請重新綁定 Google 帳號', 403, 'GOOGLE_REAUTH_REQUIRED');
  }
  if (response.status === 403) {
    throw new AppError('尚未授權讀取 Google 健康資料，請重新綁定 Google 帳號', 403, 'GOOGLE_SCOPE_REQUIRED');
  }
  if (!response.ok) {
    throw new AppError('無法取得 Google 健康資料，請稍後再試', 502, 'UPSTREAM_FITNESS_UNAVAILABLE');
  }

  try {
    return await response.json();
  } catch {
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
  } catch (error) {
    if (error?.code === 'GOOGLE_REAUTH_REQUIRED') {
      throw error;
    }
    return null;
  }
}

async function fetchSessionMetrics({ accessToken, session, fetchImpl }) {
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
    fetchSessionHeartRate({ accessToken, startMs, endMs, durationMillis, fetchImpl }),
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
    startedAt: new Date(startMs).toISOString(),
    durationMin: Math.round((endMs - startMs) / 60000),
    durationSec: Math.round((endMs - startMs) / 1000),
    distanceKm: Math.round((combined.distanceMeters / 1000) * 100) / 100,
    caloriesKcal: Math.round(combined.caloriesKcal),
    avgHeartRate,
    steps: Math.round(combined.steps),
  };
}

async function fetchRecentSessions({ accessToken, nowMs, fetchImpl }) {
  const startIso = new Date(nowMs - SESSION_LOOKBACK_DAYS * DAY_MS).toISOString();
  const endIso = new Date(nowMs).toISOString();
  const query = new URLSearchParams({ startTime: startIso, endTime: endIso });
  const data = await fetchGoogleFitJson(
    `${GOOGLE_FIT_SESSIONS_URL}?${query.toString()}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    fetchImpl,
  );

  const filtered = (data?.session || [])
    .filter((s) => {
      const startMs = Number(s?.startTimeMillis);
      const endMs = Number(s?.endTimeMillis);
      return RUNNING_WALKING_ACTIVITY_TYPES.has(Number(s?.activityType))
        && Number.isFinite(startMs)
        && Number.isFinite(endMs)
        && (endMs - startMs) >= MIN_SESSION_DURATION_MS;
    })
    .sort((a, b) => {
      const aRunning = RUNNING_ACTIVITY_TYPES.has(Number(a.activityType)) ? 1 : 0;
      const bRunning = RUNNING_ACTIVITY_TYPES.has(Number(b.activityType)) ? 1 : 0;
      if (bRunning !== aRunning) return bRunning - aRunning;
      return Number(b.startTimeMillis) - Number(a.startTimeMillis);
    })
    .slice(0, MAX_RECENT_SESSIONS);

  if (filtered.length === 0) {
    return [];
  }

  const settled = await Promise.allSettled(
    filtered.map((session) => fetchSessionMetrics({ accessToken, session, fetchImpl })),
  );

  const results = [];
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      results.push(item.value);
    } else if (item.reason?.code === 'GOOGLE_REAUTH_REQUIRED') {
      throw item.reason;
    }
  }
  return results;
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
  refreshGoogleAccessToken,
  fetchGoogleHealthData,
  toTaipeiDateString,
  getTaipeiDayStartMs,
  getTaipeiWeekMondayMs,
  splitTimeWindow,
};
