const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const {
  GOOGLE_HEALTH_SCOPES,
  refreshGoogleAccessToken,
  fetchGoogleHealthData,
  fetchGoogleRunningSessions,
} = require('../../src/services/health/googleFit.client');

const originalClientId = process.env.GOOGLE_CLIENT_ID;
const originalClientSecret = process.env.GOOGLE_CLIENT_SECRET;

afterEach(() => {
  if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
  else process.env.GOOGLE_CLIENT_ID = originalClientId;

  if (originalClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
  else process.env.GOOGLE_CLIENT_SECRET = originalClientSecret;
});

test('GOOGLE_HEALTH_SCOPES includes required read scopes', () => {
  assert.deepEqual(GOOGLE_HEALTH_SCOPES, [
    'https://www.googleapis.com/auth/fitness.activity.read',
    'https://www.googleapis.com/auth/fitness.location.read',
    'https://www.googleapis.com/auth/fitness.heart_rate.read',
  ]);
});

test('refreshGoogleAccessToken returns accessToken and expiresAt on 200', async () => {
  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';

  const result = await refreshGoogleAccessToken('refresh-123', {
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      assert.equal(options.method, 'POST');
      const form = new URLSearchParams(options.body);
      assert.equal(form.get('grant_type'), 'refresh_token');
      assert.equal(form.get('refresh_token'), 'refresh-123');
      return new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 });
    },
  });

  assert.equal(result.accessToken, 'new-access');
  assert.ok(result.expiresAt instanceof Date);
});

test('refreshGoogleAccessToken maps missing credentials, invalid_grant, and network errors', async () => {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;

  await assert.rejects(
    () => refreshGoogleAccessToken('r1', { fetchImpl: async () => new Response('{}') }),
    (err) => err.statusCode === 503 && err.code === 'FITNESS_AUTH_NOT_CONFIGURED',
  );

  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';

  await assert.rejects(
    () => refreshGoogleAccessToken('r1', {
      fetchImpl: async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    }),
    (err) => err.statusCode === 403 && err.code === 'GOOGLE_REAUTH_REQUIRED',
  );

  await assert.rejects(
    () => refreshGoogleAccessToken('r1', {
      fetchImpl: async () => {
        throw new Error('ECONNRESET');
      },
    }),
    (err) => err.statusCode === 502 && err.code === 'UPSTREAM_FITNESS_UNAVAILABLE',
  );
});

test('fetchGoogleHealthData splits 6M and 1Y windows into <=84-day chunks and parses aggregates + sessions', async () => {
  const aggregateRequests = [];
  const now = new Date('2026-06-10T04:00:00.000Z'); // 2026-06-10 12:00 UTC+8 (Wednesday)
  const todayStartMs = Date.parse('2026-06-09T16:00:00.000Z'); // 2026-06-10 00:00 UTC+8
  const sessionStartMs = Date.parse('2026-06-09T22:00:00.000Z'); // 2026-06-10 06:00 UTC+8
  const sessionEndMs = sessionStartMs + 35 * 60 * 1000;

  const mockFetch = async (url, options) => {
    if (url.includes('/dataset:aggregate')) {
      const body = JSON.parse(options.body);
      if (body.aggregateBy.length === 1 && body.aggregateBy[0].dataTypeName === 'com.google.heart_rate.bpm') {
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(sessionStartMs),
            dataset: [
              { dataSourceId: 'derived:com.google.heart_rate.bpm:merge', point: [{ value: [{ fpVal: 152.2 }] }] },
            ],
          }],
        }), { status: 200 });
      }
      if (body.aggregateBy.length === 3 && !body.aggregateBy.some((a) => a.dataTypeName === 'com.google.active_minutes')) {
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(sessionStartMs),
            dataset: [
              { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 6250 }] }] },
              { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 410.4 }] }] },
              { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 5800 }] }] },
            ],
          }],
        }), { status: 200 });
      }

      aggregateRequests.push(body);
      const spanDays = (body.endTimeMillis - body.startTimeMillis) / (24 * 60 * 60 * 1000);
      assert.ok(spanDays <= 84, `Chunk span ${spanDays} exceeded 84 days`);

      const includesToday = body.startTimeMillis <= todayStartMs && body.endTimeMillis > todayStartMs;
      return new Response(JSON.stringify({
        bucket: includesToday
          ? [{
              startTimeMillis: String(todayStartMs),
              dataset: [
                { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 8420 }] }] },
                { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 6500 }] }] },
                { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 480.6 }] }] },
                { dataSourceId: 'derived:com.google.active_minutes:merge', point: [{ value: [{ intVal: 45 }] }] },
              ],
            }]
          : [],
      }), { status: 200 });
    }

    if (url.includes('/sessions')) {
      return new Response(JSON.stringify({
        session: [
          {
            name: '河濱晨跑',
            activityType: 8,
            startTimeMillis: String(sessionStartMs),
            endTimeMillis: String(sessionEndMs),
          },
          {
            name: '騎腳踏車',
            activityType: 1, // cycling — should be ignored
            startTimeMillis: String(sessionStartMs - 3600000),
            endTimeMillis: String(sessionStartMs),
          },
        ],
      }), { status: 200 });
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await fetchGoogleHealthData({
    accessToken: 'valid-token',
    rangeWeeks: 52,
    now,
    fetchImpl: mockFetch,
  });

  assert.ok(aggregateRequests.length >= 5, '52 weeks should split into at least 5 chunks');
  assert.deepEqual(result.today, {
    steps: 8420,
    distanceKm: 6.5,
    caloriesKcal: 481,
    activeMinutes: 45,
  });
  assert.equal(result.dailyBuckets.length, 1);
  assert.equal(result.dailyBuckets[0].date, '2026-06-10');
  assert.equal(result.rawSessions.length, 1);
  assert.deepEqual(result.rawSessions[0], {
    name: '河濱晨跑',
    activityType: 8,
    startedAt: new Date(sessionStartMs).toISOString(),
    durationMin: 35,
    durationSec: 2100,
    distanceKm: 6.25,
    caloriesKcal: 410,
    avgHeartRate: 152,
    steps: 5800,
  });
});

test('fetchGoogleHealthData filters out short walks (<10 min) and degrades gracefully when heart_rate returns 403', async () => {
  const now = new Date('2026-06-10T04:00:00.000Z');
  const baseMs = now.getTime();
  const shortWalks = Array.from({ length: 12 }, (_, idx) => ({
    name: `短程步行 ${idx}`,
    activityType: 7,
    startTimeMillis: String(baseMs - (idx + 1) * 3600000),
    endTimeMillis: String(baseMs - (idx + 1) * 3600000 + 5 * 60 * 1000), // 5 min (<10 min)
  }));
  const realRunStart = baseMs - 4 * 24 * 3600000;
  const realRunEnd = realRunStart + 40 * 60 * 1000;

  const mockFetch = async (url, options) => {
    if (url.includes('/sessions')) {
      return new Response(JSON.stringify({
        session: [
          ...shortWalks,
          {
            name: '4天前長跑',
            activityType: 8,
            startTimeMillis: String(realRunStart),
            endTimeMillis: String(realRunEnd),
          },
        ],
      }), { status: 200 });
    }
    if (url.includes('/dataset:aggregate')) {
      const body = JSON.parse(options.body);
      if (body.aggregateBy.length === 1 && body.aggregateBy[0].dataTypeName === 'com.google.heart_rate.bpm') {
        return new Response('forbidden', { status: 403 });
      }
      if (body.aggregateBy.length === 3) {
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(realRunStart),
            dataset: [
              { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 8000 }] }] },
              { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 500 }] }] },
              { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 6800 }] }] },
            ],
          }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ bucket: [] }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await fetchGoogleHealthData({
    accessToken: 'valid-token',
    rangeWeeks: 4,
    now,
    fetchImpl: mockFetch,
  });

  assert.equal(result.rawSessions.length, 1);
  assert.equal(result.rawSessions[0].name, '4天前長跑');
  assert.equal(result.rawSessions[0].avgHeartRate, null);
});

test('fetchGoogleHealthData maps 401, 403 scope vs SERVICE_DISABLED, and network errors accurately', async () => {
  await assert.rejects(
    () => fetchGoogleHealthData({
      accessToken: 'tok',
      rangeWeeks: 4,
      fetchImpl: async () => new Response(JSON.stringify({
        error: { code: 401, message: 'Invalid Credentials' },
      }), { status: 401 }),
    }),
    (err) => err.statusCode === 502 && err.code === 'UPSTREAM_FITNESS_UNAVAILABLE',
  );

  await assert.rejects(
    () => fetchGoogleHealthData({
      accessToken: 'tok',
      rangeWeeks: 4,
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          code: 403,
          message: 'Request had insufficient authentication scopes.',
          details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
        },
      }), { status: 403 }),
    }),
    (err) => err.statusCode === 403 && err.code === 'GOOGLE_SCOPE_REQUIRED',
  );

  await assert.rejects(
    () => fetchGoogleHealthData({
      accessToken: 'tok',
      rangeWeeks: 4,
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          code: 403,
          message: 'Fitness API has not been used in project before or it is disabled.',
          details: [{ reason: 'SERVICE_DISABLED' }],
        },
      }), { status: 403 }),
    }),
    (err) => err.statusCode === 503 && err.code === 'FITNESS_API_UNAVAILABLE',
  );

  await assert.rejects(
    () => fetchGoogleHealthData({
      accessToken: 'tok',
      rangeWeeks: 4,
      fetchImpl: async () => {
        throw new Error('timeout');
      },
    }),
    (err) => err.statusCode === 502 && err.code === 'UPSTREAM_FITNESS_UNAVAILABLE',
  );
});

test('fetchGoogleRunningSessions queries 8+ weeks and keeps only running activity types without walking', async () => {
  const now = new Date('2026-06-10T04:00:00.000Z');
  const runStart = now.getTime() - 20 * 24 * 3600000;
  const runEnd = runStart + 45 * 60 * 1000;
  const walkStart = now.getTime() - 5 * 24 * 3600000;
  const walkEnd = walkStart + 40 * 60 * 1000;

  let heartRateRequested = false;
  const sessions = await fetchGoogleRunningSessions({
    accessToken: 'valid-token',
    weeks: 8,
    now,
    fetchImpl: async (url, options) => {
      if (url.includes('/sessions')) {
        return new Response(JSON.stringify({
          session: [
            { name: '20天前長跑', activityType: 8, startTimeMillis: String(runStart), endTimeMillis: String(runEnd) },
            { name: '5天前健走', activityType: 7, startTimeMillis: String(walkStart), endTimeMillis: String(walkEnd) },
          ],
        }), { status: 200 });
      }
      if (url.includes('/dataset:aggregate')) {
        const body = JSON.parse(options.body);
        if (body.aggregateBy.some((a) => a.dataTypeName === 'com.google.heart_rate.bpm')) {
          heartRateRequested = true;
        }
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(runStart),
            dataset: [
              { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 10500 }] }] },
              { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 620 }] }] },
              { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 8200 }] }] },
            ],
          }],
        }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  assert.equal(heartRateRequested, false);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].name, '20天前長跑');
  assert.equal(sessions[0].distanceKm, 10.5);
});
