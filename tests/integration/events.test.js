const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const { eventRepository } = require('../../src/repositories');

const TEST_JWT_SECRET = 'test-events-jwt-secret';

// 假資料庫：以記憶體 Map 取代 repository 單例上的方法，測試「路由 → controller → service」整段串接
const db = new Map();
let lastListFilters;

/** 建立一筆賽事；報名截止日預設在很久以後，避免測試受執行日期影響 */
function seedEvent(id, overrides = {}) {
  db.set(String(id), {
    id: String(id),
    name: `測試賽事 ${id}`,
    category: 'ROAD_RUN',
    county: '宜蘭縣',
    district: '冬山鄉',
    venue: '親水公園',
    organizer: '宜蘭縣政府',
    eventDate: '2099-03-01',
    registrationStart: null,
    registrationEnd: '2099-01-31',
    registrationUrl: 'https://example.tw',
    description: null,
    coverUrl: '/images/cover-meadow.jpg',
    divisionName: '挑戰組',
    distanceKm: 10,
    feeNtd: 800,
    startTime: '06:30:00',
    status: 'PUBLISHED',
    ...overrides,
  });
}

eventRepository.findEventById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null);
eventRepository.findPublicEvents = async (filters) => {
  lastListFilters = filters;
  const rows = [...db.values()].filter((e) => e.status === 'PUBLISHED' && e.registrationEnd >= filters.today);
  return [rows.slice(filters.offset, filters.offset + filters.limit), rows.length];
};
eventRepository.countPublicEventsByCategory = async () => ({ MARATHON: 0, ROAD_RUN: 1, TRAIL: 0, RELAY: 0 });

let server;
let baseUrl;
let originalJwtSecret;

/** 以一般會員身分呼叫 API（資料庫未連線時 authenticate 直接採用 payload） */
async function callApi(path) {
  const token = jwt.sign({ id: '1', email: 'user@example.com', role: 'USER', tokenVersion: 1 }, TEST_JWT_SECRET, { expiresIn: '1h' });
  const response = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, json: await response.json() };
}

test.before(async () => {
  originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.beforeEach(() => {
  db.clear();
  lastListFilters = undefined;
  seedEvent(1);
  seedEvent(2, { status: 'PENDING' });
  seedEvent(3, { status: 'CANCELLED' });
  seedEvent(4, { registrationEnd: '2000-01-01' });
});

test.after(async () => {
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /events：未登入回 401', async () => {
  const response = await fetch(`${baseUrl}/events`);
  assert.equal(response.status, 401);
});

test('GET /events：只回 PUBLISHED 且未截止的賽事，meta 含 categoryCounts', async () => {
  const { status, json } = await callApi('/events?categories=ROAD_RUN&distance=K6_10');
  assert.equal(status, 200);
  assert.deepEqual(json.data.map((e) => e.id), [1]);
  assert.equal(json.data[0].distanceKm, 10);
  assert.equal(json.data[0].badge, 'OPEN');
  assert.equal(Object.hasOwn(json.data[0], 'distancesKm'), false);
  assert.deepEqual(json.meta, {
    page: 1,
    pageSize: 6,
    total: 1,
    totalPages: 1,
    categoryCounts: { MARATHON: 0, ROAD_RUN: 1, TRAIL: 0, RELAY: 0 },
  });
  assert.deepEqual(lastListFilters.categories, ['ROAD_RUN']);
  assert.match(lastListFilters.today, /^\d{4}-\d{2}-\d{2}$/);
});

test('GET /events：篩選值不合法回 400 VALIDATION_ERROR', async () => {
  const { status, json } = await callApi('/events?sort=name');
  assert.equal(status, 400);
  assert.deepEqual(json, { success: false, message: '排序方式無效', code: 'VALIDATION_ERROR' });
});

test('GET /events/:id：回傳前台詳情', async () => {
  const { status, json } = await callApi('/events/1');
  assert.equal(status, 200);
  assert.equal(json.data.id, 1);
  assert.equal(json.data.divisionName, '挑戰組');
  assert.equal(json.data.startTime, '06:30');
  assert.equal(json.data.badge, 'OPEN');
  assert.equal(typeof json.data.daysUntilDeadline, 'number');
  assert.equal(Object.hasOwn(json.data, 'status'), false);
});

test('GET /events/:id：待審核、已取消、已截止、不存在回 404；id 格式錯誤回 400', async () => {
  for (const id of ['2', '3', '4', '999']) {
    const { status, json } = await callApi(`/events/${id}`);
    assert.equal(status, 404, id);
    assert.equal(json.code, 'NOT_FOUND');
  }
  const { status, json } = await callApi('/events/abc');
  assert.equal(status, 400);
  assert.equal(json.code, 'VALIDATION_ERROR');
});
