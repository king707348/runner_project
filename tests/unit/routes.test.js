const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
require('dotenv').config();
const app = require('../../src/app');
const RouteCrawlerAdapter = require('../../src/services/routes/routeCrawlerAdapter');

let server;
let baseUrl;

async function startSafeServer(targetApp) {
  while (true) {
    const s = targetApp.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      s.once('listening', resolve);
      s.once('error', reject);
    });
    const port = s.address().port;
    // 排除 WHATWG Fetch 規範封鎖之特殊通訊埠 (如 IRC 6665-6679 及 6000 範圍)
    if (port < 1024 || (port >= 6000 && port <= 6699)) {
      await new Promise((r) => s.close(r));
      continue;
    }
    return s;
  }
}

before(async () => {
  server = await startSafeServer(app);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

beforeEach(() => {
  RouteCrawlerAdapter.clearCache();
  RouteCrawlerAdapter.resetRateLimit();
});

test('GET /api/v1/routes/recommendations returns 200 and matches frontend contract', async () => {
  const response = await fetch(
    `${baseUrl}/api/v1/routes/recommendations?county=臺北市&district=中山區&targetDistance=5.0`
  );

  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.equal(json.data.origin.county, '臺北市');
  assert.equal(json.data.origin.district, '中山區');
  assert.equal(json.data.cached, false);
  assert.ok(Array.isArray(json.data.routes));
  assert.ok(json.data.routes.length <= 4);

  if (json.data.routes.length > 0) {
    const route = json.data.routes[0];
    assert.equal(typeof route.id, 'string');
    assert.equal(typeof route.name, 'string');
    assert.equal(typeof route.distanceKm, 'number');
    assert.equal(typeof route.county, 'string');
    assert.equal(typeof route.district, 'string');
    assert.ok(Array.isArray(route.surface));
    assert.equal(typeof route.start, 'object');
    assert.equal(typeof route.start.name, 'string');
    assert.equal(typeof route.start.lat, 'number');
    assert.equal(typeof route.start.lng, 'number');
    assert.equal(typeof route.end, 'object');
    assert.equal(typeof route.end.name, 'string');
    assert.equal(typeof route.end.lat, 'number');
    assert.equal(typeof route.end.lng, 'number');
    assert.equal(typeof route.loop, 'boolean');
    assert.ok(Array.isArray(route.path));
    assert.equal(typeof route.description, 'string');
    assert.equal(typeof route.coverUrl, 'string');
    assert.equal(typeof route.source, 'object');
    assert.equal(typeof route.source.name, 'string');
    assert.equal(typeof route.source.url, 'string');
  }
});

test('GET /api/v1/routes/recommendations hits memory cache on second identical query', async () => {
  const url = `${baseUrl}/api/v1/routes/recommendations?county=臺北市&district=中山區`;
  const firstRes = await fetch(url);
  const firstJson = await firstRes.json();
  assert.equal(firstJson.data.cached, false);

  const secondRes = await fetch(url);
  const secondJson = await secondRes.json();
  assert.equal(secondJson.data.cached, true);
  assert.deepEqual(secondJson.data.routes, firstJson.data.routes);
});

test('GET /routes/recommendations without /api/v1 prefix is also supported', async () => {
  const response = await fetch(`${baseUrl}/routes/recommendations?county=臺北市&district=大安區`);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.ok(Array.isArray(json.data.routes));
});

test('GET /api/v1/routes/recommendations supports GPS coordinates lat and lng', async () => {
  const response = await fetch(
    `${baseUrl}/api/v1/routes/recommendations?lat=25.0478&lng=121.5170&targetDistance=5.0`
  );
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.equal(json.data.origin.county, '目前位置');
  assert.ok(Array.isArray(json.data.routes));
});

test('GET /api/v1/routes/recommendations returns 400 VALIDATION_ERROR when missing parameters', async () => {
  const response = await fetch(`${baseUrl}/api/v1/routes/recommendations`);
  assert.equal(response.status, 400);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'VALIDATION_ERROR');
});

test('GET /api/v1/routes/recommendations returns 400 VALIDATION_ERROR for invalid lat/lng', async () => {
  const response = await fetch(`${baseUrl}/api/v1/routes/recommendations?lat=invalid&lng=121.5`);
  assert.equal(response.status, 400);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'VALIDATION_ERROR');
});

test('GET /api/v1/routes/recommendations returns 400 VALIDATION_ERROR for non-positive targetDistance', async () => {
  const response = await fetch(`${baseUrl}/api/v1/routes/recommendations?county=臺北市&targetDistance=-2`);
  assert.equal(response.status, 400);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'VALIDATION_ERROR');
});

test('GET /api/v1/routes/recommendations enforces rate limit (max 5 requests per min)', async () => {
  const customIp = '198.51.100.42';
  const url = `${baseUrl}/api/v1/routes/recommendations?county=臺北市`;

  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: { 'x-forwarded-for': customIp } });
    assert.equal(res.status, 200);
  }

  const blockedRes = await fetch(url, { headers: { 'x-forwarded-for': customIp } });
  assert.equal(blockedRes.status, 429);
  const json = await blockedRes.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'RATE_LIMITED');
});

test('GET /api/v1/routes/recommendations returns empty array for non-existent county', async () => {
  const response = await fetch(`${baseUrl}/api/v1/routes/recommendations?county=未知宇宙`);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.deepEqual(json.data.routes, []);
});
