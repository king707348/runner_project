const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const { userRepository } = require('../../src/repositories');
const { encryptToken, decryptToken } = require('../../src/utils/token-crypto');
const { clearHealthCache } = require('../../src/services/health/health.service');

let server;
let baseUrl;
let currentUser = null;
let existingEmailUser = null;
let existingOAuthUser = null;
let createdUserPayload = null;
let updatedCalls = [];

const originalMethods = {
  findUserById: userRepository.findUserById,
  findUserByEmail: userRepository.findUserByEmail,
  findUserByOAuth: userRepository.findUserByOAuth,
  findUserWithOAuthTokenById: userRepository.findUserWithOAuthTokenById,
  createUser: userRepository.createUser,
  updateUser: userRepository.updateUser,
};

const originalEnv = {
  JWT_SECRET: process.env.JWT_SECRET,
  TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
};

function signUserToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role || 'USER', tokenVersion: user.tokenVersion ?? 1 },
    process.env.JWT_SECRET,
  );
}

async function withMockedFetch(handler, callback) {
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = String(input);
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, options);
    }
    return handler(url, options);
  };
  try {
    await callback();
  } finally {
    global.fetch = originalFetch;
  }
}

before(async () => {
  process.env.JWT_SECRET = 'health-test-jwt-secret';
  process.env.TOKEN_ENCRYPTION_KEY = 'health-test-token-key';
  process.env.GOOGLE_CLIENT_ID = 'health-test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'health-test-client-secret';

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  clearHealthCache();
  currentUser = null;
  existingEmailUser = null;
  existingOAuthUser = null;
  createdUserPayload = null;
  updatedCalls = [];

  userRepository.findUserById = async () => currentUser;
  userRepository.findUserByEmail = async () => existingEmailUser;
  userRepository.findUserByOAuth = async () => existingOAuthUser;
  userRepository.findUserWithOAuthTokenById = async () => currentUser;
  userRepository.createUser = async (data) => {
    createdUserPayload = data;
    return { id: '100', tokenVersion: 1, ...data };
  };
  userRepository.updateUser = async (id, fields) => {
    updatedCalls.push({ id, fields });
    if (currentUser && String(currentUser.id) === String(id)) {
      currentUser = { ...currentUser, ...fields };
      return currentUser;
    }
    if (existingOAuthUser && String(existingOAuthUser.id) === String(id)) {
      existingOAuthUser = { ...existingOAuthUser, ...fields };
      return existingOAuthUser;
    }
    return { id, ...fields };
  };
});

after(async () => {
  Object.assign(userRepository, originalMethods);
  for (const [key, val] of Object.entries(originalEnv)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('GET /me/health-analysis returns 401 UNAUTHORIZED when unauthenticated', async () => {
  const response = await fetch(`${baseUrl}/me/health-analysis`);
  const body = await response.json();

  assert.equal(response.status, 401);
  assert.equal(body.success, false);
  assert.equal(body.code, 'UNAUTHORIZED');
});

test('GET /me/health-analysis returns 403 GOOGLE_NOT_LINKED when Google is not linked', async () => {
  currentUser = {
    id: '10',
    email: 'runner@example.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: false,
    needsReauth: false,
    encryptedRefreshToken: null,
  };

  const response = await fetch(`${baseUrl}/me/health-analysis`, {
    headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
  });
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.code, 'GOOGLE_NOT_LINKED');
});

test('GET /me/health-analysis returns 403 GOOGLE_REAUTH_REQUIRED when needsReauth is true', async () => {
  currentUser = {
    id: '11',
    email: 'runner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: true,
    encryptedRefreshToken: encryptToken('refresh-token-valid'),
  };

  const response = await fetch(`${baseUrl}/me/health-analysis`, {
    headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
  });
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.equal(body.code, 'GOOGLE_REAUTH_REQUIRED');
});

test('GET /me/health-analysis returns 400 VALIDATION_ERROR for invalid range', async () => {
  currentUser = {
    id: '12',
    email: 'runner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('refresh-token-valid'),
  };

  const response = await fetch(`${baseUrl}/me/health-analysis?range=99W`, {
    headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.code, 'VALIDATION_ERROR');
});

test('GET /me/health-analysis returns full HealthAnalysis shape for a valid Google user', async () => {
  currentUser = {
    id: '13',
    email: 'runner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('refresh-token-valid'),
  };

  const nowMs = Date.now();
  const sessionStartMs = nowMs - 2 * 60 * 60 * 1000;
  const sessionEndMs = sessionStartMs + 30 * 60 * 1000;

  await withMockedFetch(async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fit-access-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('/dataset:aggregate')) {
      const body = JSON.parse(options.body);
      if (body.aggregateBy.length === 1 && body.aggregateBy[0].dataTypeName === 'com.google.heart_rate.bpm') {
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(sessionStartMs),
            dataset: [
              { dataSourceId: 'derived:com.google.heart_rate.bpm:merge', point: [{ value: [{ fpVal: 148 }] }] },
            ],
          }],
        }), { status: 200 });
      }
      if (body.aggregateBy.length === 3 && !body.aggregateBy.some((a) => a.dataTypeName === 'com.google.active_minutes')) {
        return new Response(JSON.stringify({
          bucket: [{
            startTimeMillis: String(sessionStartMs),
            dataset: [
              { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 5200 }] }] },
              { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 340 }] }] },
              { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 4800 }] }] },
            ],
          }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        bucket: [{
          startTimeMillis: String(nowMs),
          dataset: [
            { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 10500 }] }] },
            { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 7400 }] }] },
            { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 520 }] }] },
            { dataSourceId: 'derived:com.google.active_minutes:merge', point: [{ value: [{ intVal: 52 }] }] },
          ],
        }],
      }), { status: 200 });
    }
    if (url.includes('/sessions')) {
      return new Response(JSON.stringify({
        session: [{
          name: '大安森林公園慢跑',
          activityType: 8,
          startTimeMillis: String(sessionStartMs),
          endTimeMillis: String(sessionEndMs),
        }],
      }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const response = await fetch(`${baseUrl}/me/health-analysis?range=4W`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);

    const data = body.data;
    assert.equal(data.range, '4W');
    assert.equal(typeof data.syncedAt, 'string');
    assert.equal(typeof data.headline, 'string');
    assert.equal(typeof data.summary.runnerType, 'string');
    assert.equal(typeof data.summary.todaySuggestion, 'string');
    assert.equal(data.summary.dataQuality.days, 10);
    assert.equal(data.summary.dataQuality.validTrainings, 1);
    assert.equal(data.today.steps, 10500);
    assert.equal(data.today.distanceKm, 7.4);
    assert.equal(data.today.caloriesKcal, 520);
    assert.equal(data.today.activeMinutes, 52);
    assert.equal(data.weeklyMileage.weeks.length, 4);
    assert.equal(data.weeklyMileage.weeks[3].type, 'CURRENT');
    assert.equal(data.achievements.total, 5);
    assert.equal(data.achievements.items.length, 5);
    assert.equal(data.trainings.length, 1);
    assert.equal(data.trainings[0].name, '大安森林公園慢跑');
    assert.equal(data.trainings[0].avgHeartRate, 148);
    assert.equal(data.trainings[0].quality, 'VALID');
  });
});

test('GET /me/health-analysis flips needsReauth=true when Google returns invalid_grant', async () => {
  currentUser = {
    id: '14',
    email: 'runner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('revoked-refresh-token'),
  };

  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const response = await fetch(`${baseUrl}/me/health-analysis`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    const body = await response.json();

    assert.equal(response.status, 403);
    assert.equal(body.code, 'GOOGLE_REAUTH_REQUIRED');
    assert.equal(updatedCalls.length, 1);
    assert.deepEqual(updatedCalls[0], { id: '14', fields: { needsReauth: true } });
  });
});

test('GET /me/health-analysis handles corrupted token, 403 scope error, 502 transient error, and duplicate range param', async () => {
  // 1. Duplicate range query param -> 400 VALIDATION_ERROR
  currentUser = {
    id: '15',
    email: 'runner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('valid-token'),
  };
  const dupRes = await fetch(`${baseUrl}/me/health-analysis?range=4W&range=8W`, {
    headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
  });
  assert.equal(dupRes.status, 400);
  assert.equal((await dupRes.json()).code, 'VALIDATION_ERROR');

  // 2. Corrupted ciphertext flips needsReauth=true and returns 403 GOOGLE_REAUTH_REQUIRED
  currentUser = { ...currentUser, id: '16', encryptedRefreshToken: 'v1:bad:ciphertext:data' };
  const corruptRes = await fetch(`${baseUrl}/me/health-analysis`, {
    headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
  });
  assert.equal(corruptRes.status, 403);
  assert.equal((await corruptRes.json()).code, 'GOOGLE_REAUTH_REQUIRED');
  assert.deepEqual(updatedCalls[0], { id: '16', fields: { needsReauth: true } });

  // 3. 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT flips needsReauth=true
  updatedCalls = [];
  currentUser = { ...currentUser, id: '17', needsReauth: false, encryptedRefreshToken: encryptToken('valid-token') };
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fit-token', expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({
      error: {
        code: 403,
        message: 'Insufficient scopes',
        details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
      },
    }), { status: 403 });
  }, async () => {
    const scopeRes = await fetch(`${baseUrl}/me/health-analysis`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    assert.equal(scopeRes.status, 403);
    assert.equal((await scopeRes.json()).code, 'GOOGLE_SCOPE_REQUIRED');
    assert.deepEqual(updatedCalls[0], { id: '17', fields: { needsReauth: true } });
  });

  // 4. 403 SERVICE_DISABLED returns 503 FITNESS_API_UNAVAILABLE and does NOT flip needsReauth
  updatedCalls = [];
  currentUser = { ...currentUser, id: '19', needsReauth: false, encryptedRefreshToken: encryptToken('valid-token') };
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fit-token', expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({
      error: {
        code: 403,
        message: 'Fitness API has not been used in project before or it is disabled.',
        details: [{ reason: 'SERVICE_DISABLED' }],
      },
    }), { status: 403 });
  }, async () => {
    const disabledRes = await fetch(`${baseUrl}/me/health-analysis`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    assert.equal(disabledRes.status, 503);
    assert.equal((await disabledRes.json()).code, 'FITNESS_API_UNAVAILABLE');
    assert.equal(updatedCalls.length, 0);
  });

  // 5. 502 transient error uses non-GOOGLE_ code and does NOT flip needsReauth
  updatedCalls = [];
  currentUser = { ...currentUser, id: '18', needsReauth: false, encryptedRefreshToken: encryptToken('valid-token') };
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fit-token', expires_in: 3600 }), { status: 200 });
    }
    throw new Error('network timeout');
  }, async () => {
    const errRes = await fetch(`${baseUrl}/me/health-analysis`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    assert.equal(errRes.status, 502);
    assert.equal((await errRes.json()).code, 'UPSTREAM_FITNESS_UNAVAILABLE');
    assert.equal(updatedCalls.length, 0);
  });
});

test('POST /auth/google/bind does not clear needsReauth when Google omits refresh_token', async () => {
  currentUser = {
    id: '56',
    email: 'member@example.com',
    nickname: 'Member',
    role: 'USER',
    authProvider: 'PASSWORD',
    hasOauth: true,
    oauthProvider: 'GOOGLE',
    oauthId: 'google-sub-56',
    needsReauth: true,
    tokenVersion: 1,
    mustChangePassword: false,
  };
  existingOAuthUser = currentUser;

  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'google-access', expires_in: 3600 }), { status: 200 });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({
        sub: 'google-sub-56',
        email: 'member@gmail.com',
        email_verified: true,
        name: 'Member',
      }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const bindRes = await fetch(`${baseUrl}/auth/google/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signUserToken(currentUser)}`,
      },
      body: JSON.stringify({
        code: 'rebind-no-refresh',
        redirectUri: 'https://runner.example.com/auth/callback',
      }),
    });
    assert.equal(bindRes.status, 200);
    assert.equal(updatedCalls.length, 1);
    assert.equal('needsReauth' in updatedCalls[0].fields, false);
  });
});

test('POST /auth/google and POST /auth/google/bind persist encrypted refresh tokens', async () => {
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({
        access_token: 'google-access',
        refresh_token: '1//persisted-refresh-token',
        expires_in: 3600,
      }), { status: 200 });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({
        sub: 'google-sub-999',
        email: 'fresh-runner@gmail.com',
        email_verified: true,
        name: 'Fresh Runner',
      }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const loginRes = await fetch(`${baseUrl}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'auth-code-1',
        redirectUri: 'https://runner.example.com/auth/callback',
      }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(typeof createdUserPayload.encryptedRefreshToken, 'string');
    assert.equal(decryptToken(createdUserPayload.encryptedRefreshToken), '1//persisted-refresh-token');
    assert.equal(createdUserPayload.needsReauth, false);

    // Now test POST /auth/google/bind persisting encryptedRefreshToken
    currentUser = {
      id: '55',
      email: 'member@example.com',
      nickname: 'Member',
      role: 'USER',
      authProvider: 'PASSWORD',
      hasOauth: false,
      tokenVersion: 1,
      mustChangePassword: false,
    };
    const bindRes = await fetch(`${baseUrl}/auth/google/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signUserToken(currentUser)}`,
      },
      body: JSON.stringify({
        code: 'auth-code-2',
        redirectUri: 'https://runner.example.com/auth/callback',
      }),
    });
    assert.equal(bindRes.status, 200);
    assert.equal(updatedCalls.length, 1);
    assert.equal(decryptToken(updatedCalls[0].fields.encryptedRefreshToken), '1//persisted-refresh-token');
    assert.equal(updatedCalls[0].fields.needsReauth, false);
  });
});

test('POST /auth/google marks needsReauth=true when tokenData.scope lacks Fitness scopes', async () => {
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({
        access_token: 'google-access',
        refresh_token: '1//no-fitness-scope-token',
        scope: 'openid email profile',
      }), { status: 200 });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
      return new Response(JSON.stringify({
        sub: 'google-sub-noscope',
        email: 'noscope@gmail.com',
        email_verified: true,
        name: 'NoScope Runner',
      }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const loginRes = await fetch(`${baseUrl}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'auth-code-noscope',
        redirectUri: 'https://runner.example.com/auth/callback',
      }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(createdUserPayload.needsReauth, true);
  });
});

test('GET /me/race-recommendation returns 200 recommendation from 8 completed weeks of running and caches result', async () => {
  currentUser = {
    id: '25',
    email: 'marathoner@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('valid-refresh'),
  };

  let googleTokenCalls = 0;
  const nowMs = Date.now();
  // Create 16 running sessions spaced across the past 8 completed weeks (starting 10 days ago)
  const sessions = Array.from({ length: 16 }, (_, idx) => {
    const startMs = nowMs - (10 + idx * 3) * 24 * 3600000;
    return {
      name: `跑步 ${idx + 1}`,
      activityType: 8,
      startTimeMillis: String(startMs),
      endTimeMillis: String(startMs + 60 * 60 * 1000),
    };
  });

  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      googleTokenCalls += 1;
      return new Response(JSON.stringify({ access_token: 'fit-access', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('/sessions')) {
      return new Response(JSON.stringify({ session: sessions }), { status: 200 });
    }
    if (url.includes('/dataset:aggregate')) {
      return new Response(JSON.stringify({
        bucket: [{
          dataset: [
            { dataSourceId: 'derived:com.google.distance.delta:merge', point: [{ value: [{ fpVal: 11000 }] }] },
            { dataSourceId: 'derived:com.google.calories.expended:merge', point: [{ value: [{ fpVal: 650 }] }] },
            { dataSourceId: 'derived:com.google.step_count.delta:merge', point: [{ value: [{ intVal: 9000 }] }] },
          ],
        }],
      }), { status: 200 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const first = await fetch(`${baseUrl}/me/race-recommendation`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    const firstBody = await first.json();
    assert.equal(first.status, 200);
    assert.equal(firstBody.success, true);
    assert.deepEqual(firstBody.data.distanceBuckets, ['K6_10', 'K11_21']);
    assert.equal(firstBody.data.basis.weeks, 8);
    assert.equal(firstBody.data.basis.longestRunKm, 11);
    assert.equal(googleTokenCalls, 1);

    // Second request within 5 minutes should hit cache without calling Google again
    const second = await fetch(`${baseUrl}/me/race-recommendation`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    assert.equal(second.status, 200);
    assert.equal(googleTokenCalls, 1);

    // If user is later marked needsReauth=true, cached data must NOT bypass auth check
    currentUser = { ...currentUser, needsReauth: true };
    const afterReauth = await fetch(`${baseUrl}/me/race-recommendation`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    assert.equal(afterReauth.status, 403);
    assert.equal((await afterReauth.json()).code, 'GOOGLE_REAUTH_REQUIRED');
  });
});

test('GET /me/race-recommendation propagates 503 FITNESS_API_UNAVAILABLE from session aggregate without caching fake 200', async () => {
  currentUser = {
    id: '26',
    email: 'runner26@gmail.com',
    role: 'USER',
    tokenVersion: 1,
    hasOauth: true,
    needsReauth: false,
    encryptedRefreshToken: encryptToken('valid-refresh'),
  };

  const sessionStart = Date.now() - 14 * 24 * 3600000;
  await withMockedFetch(async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fit-access', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('/sessions')) {
      return new Response(JSON.stringify({
        session: [{
          name: '跑步',
          activityType: 8,
          startTimeMillis: String(sessionStart),
          endTimeMillis: String(sessionStart + 40 * 60 * 1000),
        }],
      }), { status: 200 });
    }
    if (url.includes('/dataset:aggregate')) {
      return new Response(JSON.stringify({
        error: {
          code: 403,
          message: 'Fitness API disabled',
          details: [{ reason: 'SERVICE_DISABLED' }],
        },
      }), { status: 403 });
    }
    throw new Error(`Unexpected external fetch: ${url}`);
  }, async () => {
    const res = await fetch(`${baseUrl}/me/race-recommendation`, {
      headers: { Authorization: `Bearer ${signUserToken(currentUser)}` },
    });
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.code, 'FITNESS_API_UNAVAILABLE');
    assert.equal(updatedCalls.length, 0);
  });
});
