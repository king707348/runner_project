const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
require('dotenv').config();
const app = require('../../src/app');
const routeRoutes = require('../../src/routes/route.routes');
const curatedRoutes = require('../../src/services/routes/data/curatedRoutes.json');
const {
  RouteRecommendationService,
  haversineDistance,
  calculatePathDistance,
  toValidCoord,
} = require('../../src/services/routes/routeRecommendation.service');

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

beforeEach(async () => {
  RouteRecommendationService.clearCache();
  await routeRoutes.resetRateLimit();
});

test('GET /routes/recommendations returns 200 and matches frontend contract', async () => {
  const response = await fetch(
    `${baseUrl}/routes/recommendations?county=臺北市&district=文山區&targetDistance=5.0`
  );

  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.deepEqual(json.data.origin, {
    county: '臺北市',
    district: '文山區',
    lat: null,
    lng: null,
  });
  assert.equal(json.data.cached, false);
  assert.ok(Array.isArray(json.data.routes));
  assert.ok(json.data.routes.length >= 1 && json.data.routes.length <= 4);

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
});

test('GET /routes/recommendations hits memory cache on second identical query', async () => {
  const url = `${baseUrl}/routes/recommendations?county=臺北市&district=文山區`;
  const firstRes = await fetch(url);
  const firstJson = await firstRes.json();
  assert.equal(firstJson.data.cached, false);

  const secondRes = await fetch(url);
  const secondJson = await secondRes.json();
  assert.equal(secondJson.data.cached, true);
  assert.deepEqual(secondJson.data.routes, firstJson.data.routes);
});

test('GET /routes/recommendations normalizes 台/臺 for origin, matching, and cache key', async () => {
  const firstRes = await fetch(`${baseUrl}/routes/recommendations?county=台北市`);
  assert.equal(firstRes.status, 200);
  const firstJson = await firstRes.json();
  assert.equal(firstJson.data.origin.county, '臺北市');
  assert.equal(firstJson.data.origin.district, null);
  assert.equal(firstJson.data.cached, false);
  assert.ok(firstJson.data.routes.length >= 1);

  const secondRes = await fetch(`${baseUrl}/routes/recommendations?county=臺北市`);
  assert.equal(secondRes.status, 200);
  const secondJson = await secondRes.json();
  assert.equal(secondJson.data.cached, true);
  assert.deepEqual(secondJson.data.routes, firstJson.data.routes);
});

test('GET /routes/recommendations uses exact county match (rejects partial substring)', async () => {
  for (const partial of ['北', '市', '臺']) {
    const res = await fetch(`${baseUrl}/routes/recommendations?county=${encodeURIComponent(partial)}`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.deepEqual(json.data.routes, []);
  }
});

test('GET /routes/recommendations returns structured origin without UI text for GPS query', async () => {
  const response = await fetch(
    `${baseUrl}/routes/recommendations?lat=25.0478&lng=121.517&targetDistance=5.0`
  );
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.deepEqual(json.data.origin, {
    county: null,
    district: null,
    lat: 25.0478,
    lng: 121.517,
  });
  assert.ok(Array.isArray(json.data.routes));
  assert.ok(json.data.routes.length >= 1);
});

test('GET /routes/recommendations enforces 30km search radius for GPS queries', async () => {
  // 泰國曼谷附近座標，距離台灣所有路線皆超過 30 公里
  const response = await fetch(`${baseUrl}/routes/recommendations?lat=16&lng=100`);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.deepEqual(json.data.routes, []);
});

test('GET /routes/recommendations returns 400 VALIDATION_ERROR for missing or invalid parameters', async () => {
  const invalidUrls = [
    `${baseUrl}/routes/recommendations`,
    `${baseUrl}/routes/recommendations?lat=25.0`,
    `${baseUrl}/routes/recommendations?lng=121.5`,
    `${baseUrl}/routes/recommendations?county=臺北市&lat=25.0`,
    `${baseUrl}/routes/recommendations?county=臺北市&county=新北市&lat=25.0478&lng=121.517`,
    `${baseUrl}/routes/recommendations?county=臺北市&district=文山區&district=大安區`,
    `${baseUrl}/routes/recommendations?lat=invalid&lng=121.5`,
    `${baseUrl}/routes/recommendations?lat=91&lng=121.5`,
    `${baseUrl}/routes/recommendations?lat=-91&lng=121.5`,
    `${baseUrl}/routes/recommendations?lat=25.0&lng=181`,
    `${baseUrl}/routes/recommendations?lat=25.0&lng=-181`,
    `${baseUrl}/routes/recommendations?lat=0x10&lng=121.5`,
    `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=0`,
    `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=-2`,
    `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=1e2`,
    `${baseUrl}/routes/recommendations?county=臺北市&toleranceKm=-1`,
    `${baseUrl}/routes/recommendations?county=臺北市&toleranceKm=1e1`,
    `${baseUrl}/routes/recommendations?county=臺北市&limit=0`,
    `${baseUrl}/routes/recommendations?county=臺北市&limit=1.5`,
    `${baseUrl}/routes/recommendations?county=臺北市&limit=50`,
    `${baseUrl}/routes/recommendations?county=臺北市&limit=0x10`,
    `${baseUrl}/routes/recommendations?county=臺北市&limit=1e1`,
  ];

  for (const url of invalidUrls) {
    const res = await fetch(url);
    assert.equal(res.status, 400, `Expected 400 for ${url}`);
    const json = await res.json();
    assert.equal(json.success, false);
    assert.equal(json.code, 'VALIDATION_ERROR');
  }
});

test('GET /routes/recommendations allows limit=20', async () => {
  const res = await fetch(`${baseUrl}/routes/recommendations?county=臺北市&limit=20`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
});

test('GET /routes/recommendations allows normal burst (10 requests) without 429', async () => {
  const url = `${baseUrl}/routes/recommendations?county=臺北市`;
  for (let i = 0; i < 10; i++) {
    const res = await fetch(url);
    assert.equal(res.status, 200);
  }
});

test('GET /routes/recommendations enforces rate limit and ignores spoofed leftmost X-Forwarded-For', async () => {
  const realClientIp = '203.0.113.10';
  const url = `${baseUrl}/routes/recommendations?county=臺北市`;

  for (let i = 0; i < routeRoutes.RATE_LIMIT_MAX; i++) {
    // 模擬 1 層反向代理：攻擊者每次偽造最左側 XFF，代理附加真實 IP 於最右側
    const spoofed = `198.51.100.${(i % 250) + 1}, ${realClientIp}`;
    const res = await fetch(url, { headers: { 'x-forwarded-for': spoofed } });
    assert.equal(res.status, 200);
  }

  const blockedRes = await fetch(url, {
    headers: { 'x-forwarded-for': `198.51.100.254, ${realClientIp}` },
  });
  assert.equal(blockedRes.status, 429);
  const json = await blockedRes.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'RATE_LIMITED');
});

test('GET /routes/recommendations does not filter by distance when targetDistance is omitted', async () => {
  // 前端預設只傳 county + district，不帶 targetDistance；臺中市路線為 7.47 / 8.1 / 2.87 km
  const res = await fetch(`${baseUrl}/routes/recommendations?county=臺中市&district=西屯區`);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.data.routes.length, 3);

  // 顯式指定 targetDistance=5.0&toleranceKm=2.0 時才嚴格套用距離容差篩選
  const filteredRes = await fetch(
    `${baseUrl}/routes/recommendations?county=臺中市&targetDistance=5.0&toleranceKm=2.0`
  );
  assert.equal(filteredRes.status, 200);
  const filteredJson = await filteredRes.json();
  assert.deepEqual(filteredJson.data.routes, []);
});

test('GET /routes/recommendations returns empty array when no routes match tolerance', async () => {
  const res = await fetch(
    `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=9999&toleranceKm=0`
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.deepEqual(json.data.routes, []);
});

test('GET /routes/recommendations handles floating-point tolerance boundary accurately', async () => {
  // 臺北市路線 distanceKm=19.33，|19.33 - 19.53| 在 IEEE 754 為 0.20000000000000284
  const res = await fetch(
    `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=19.53&toleranceKm=0.2`
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.ok(json.data.routes.some((r) => r.distanceKm === 19.33));
});

test('GET /routes/recommendations respects toleranceKm=0 and separates cache keys by toleranceKm', async () => {
  const urlTol0 = `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=19.33&toleranceKm=0`;
  const urlTol5 = `${baseUrl}/routes/recommendations?county=臺北市&targetDistance=19.33&toleranceKm=5`;

  const resTol0 = await fetch(urlTol0);
  assert.equal(resTol0.status, 200);
  const jsonTol0 = await resTol0.json();
  assert.equal(jsonTol0.data.cached, false);
  assert.ok(jsonTol0.data.routes.length >= 1);
  assert.ok(jsonTol0.data.routes.every((r) => r.distanceKm === 19.33));

  const resTol5 = await fetch(urlTol5);
  assert.equal(resTol5.status, 200);
  const jsonTol5 = await resTol5.json();
  assert.equal(jsonTol5.data.cached, false);
  assert.ok(jsonTol5.data.routes.length > jsonTol0.data.routes.length);
});

test('RouteRecommendationService caps memoryCache size at MAX_CACHE_ENTRIES', () => {
  const originalMax = RouteRecommendationService.MAX_CACHE_ENTRIES;
  RouteRecommendationService.MAX_CACHE_ENTRIES = 5;

  try {
    for (let i = 1; i <= 12; i++) {
      RouteRecommendationService.getRecommendations({
        county: '臺北市',
        targetDistance: i,
        toleranceKm: 0,
      });
    }
    assert.equal(RouteRecommendationService.memoryCache.size, 5);
  } finally {
    RouteRecommendationService.MAX_CACHE_ENTRIES = originalMax;
    RouteRecommendationService.clearCache();
  }
});

test('toValidCoord and _rankAndFormat return null for missing coords and preserve 0', () => {
  assert.equal(toValidCoord(0), 0);
  assert.equal(toValidCoord('0'), 0);
  assert.equal(toValidCoord(null), null);
  assert.equal(toValidCoord(undefined), null);
  assert.equal(toValidCoord(''), null);
  assert.equal(toValidCoord('not-a-number'), null);

  const formatted = RouteRecommendationService._rankAndFormat(
    [
      {
        id: 'test_missing_coords',
        name: '測試路線',
        distanceKm: 5,
        county: '臺北市',
        district: '文山區',
        start: { name: '起點', lat: 0, lng: undefined },
        end: { name: '終點' },
      },
    ],
    { district: '文山區', targetDistance: 5, limit: 4, radiusKm: 30 }
  );

  assert.equal(formatted.length, 1);
  assert.equal(formatted[0].start.lat, 0);
  assert.equal(formatted[0].start.lng, null);
  assert.equal(formatted[0].end.lat, null);
  assert.equal(formatted[0].end.lng, null);
});

test('haversineDistance and calculatePathDistance compute expected distances', () => {
  assert.equal(calculatePathDistance([]), 0);
  assert.equal(calculatePathDistance(null), 0);
  assert.equal(calculatePathDistance([[25.0335, 121.5358]]), 0);
  assert.equal(haversineDistance(25.0335, 121.5358, 25.0335, 121.5358), 0);

  const p1 = [25.0726, 121.535];
  const p2 = [25.0745, 121.541];
  const p3 = [25.0786, 121.556];
  const expectedSum = Number(
    (haversineDistance(...p1, ...p2) + haversineDistance(...p2, ...p3)).toFixed(2)
  );
  assert.equal(calculatePathDistance([p1, p2, p3]), expectedSum);
  assert.ok(expectedSum > 0);
});

test('GET /api-docs.json matches updated /routes/recommendations contract and real dataset', async () => {
  const res = await fetch(`${baseUrl}/api-docs.json`);
  assert.equal(res.status, 200);
  const spec = await res.json();
  const routeGet = spec.paths['/routes/recommendations']?.get;
  assert.ok(routeGet);
  assert.equal(routeGet.responses['504'], undefined);
  assert.ok(routeGet.responses['429']);

  const targetDistParam = routeGet.parameters.find((p) => p.name === 'targetDistance');
  assert.equal(targetDistParam.schema.minimum, 0);
  assert.equal(targetDistParam.schema.exclusiveMinimum, true);

  const okProps = routeGet.responses['200'].content['application/json'].schema.properties.data.properties;
  assert.equal(okProps.origin.properties.county.nullable, true);
  assert.equal(okProps.origin.properties.district.nullable, true);
  assert.equal(okProps.origin.properties.lat.nullable, true);
  assert.equal(okProps.origin.properties.lng.nullable, true);
  assert.ok(okProps.routes.items.properties.source.properties.name);
  assert.ok(okProps.routes.items.properties.source.properties.url);

  const exampleId = okProps.routes.items.properties.id.example;
  assert.ok(
    curatedRoutes.some((r) => r.id === exampleId),
    `OpenAPI example route id (${exampleId}) should exist in curatedRoutes.json`
  );
});
