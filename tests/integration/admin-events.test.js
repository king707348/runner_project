const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const { eventRepository, userRepository, crawlJobRepository } = require('../../src/repositories');

const TEST_JWT_SECRET = 'test-admin-events-jwt-secret';
const NOW = new Date('2026-12-03T06:00:00Z');

// 假資料庫：以記憶體 Map 取代 repository 單例上的方法，測試「路由 → controller → service」整段串接
const db = new Map();
let nextId = 100;

/** 建立一筆既有賽事 */
function seedEvent(id, status) {
  db.set(String(id), {
    id: String(id),
    name: `測試賽事 ${id}`,
    category: 'ROAD_RUN',
    county: '宜蘭縣',
    district: '冬山鄉',
    venue: '親水公園',
    organizer: '宜蘭縣政府',
    eventDate: '2027-03-01',
    registrationStart: null,
    registrationEnd: '2027-01-31',
    registrationUrl: 'https://example.tw',
    description: null,
    coverUrl: '/images/cover-meadow.jpg',
    divisionName: null,
    distanceKm: 10,
    feeNtd: null,
    startTime: null,
    status,
    source: 'MANUAL_CRAWL',
    sourceName: '運動筆記',
    sourceUrl: null,
    submittedAt: NOW,
    publishedAt: null,
    updatedAt: NOW,
    updater: null,
  });
}

eventRepository.findEventById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null);
eventRepository.createEvent = async (data) => {
  const saved = { id: String(nextId++), ...data, submittedAt: NOW, updatedAt: NOW, updater: { nickname: '林管理' } };
  db.set(saved.id, saved);
  return { ...saved };
};
eventRepository.updateEvent = async (id, fields) => {
  db.set(String(id), { ...db.get(String(id)), ...fields });
  return { ...db.get(String(id)) };
};
eventRepository.findAdminEvents = async ({ status, limit, offset }) => {
  const rows = [...db.values()].filter((e) => e.status !== 'CANCELLED' && (!status || e.status === status));
  return [rows.slice(offset, offset + limit), rows.length];
};
eventRepository.countAdminEventsByStatus = async () => {
  const counts = { PENDING: 0, PUBLISHED: 0, REJECTED: 0, CLOSED: 0 };
  for (const e of db.values()) {
    if (e.status in counts) counts[e.status] += 1;
  }
  return counts;
};
eventRepository.updateEventStatusIf = async (id, fromStatus, fields) => {
  const current = db.get(String(id));
  if (!current || current.status !== fromStatus) return false;
  db.set(String(id), { ...current, ...fields });
  return true;
};
eventRepository.countEventsBy = async (where) => [...db.values()].filter((e) => e.status === where.status && (!where.source || e.source === where.source)).length;
eventRepository.countPublishedSince = async () => 0;
eventRepository.findLatestPendingEvents = async (limit) => [...db.values()].filter((e) => e.status === 'PENDING').slice(0, limit);
userRepository.countUsers = async (where) => (where?.role === 'ADMIN' ? 1 : 2);
crawlJobRepository.findRecentCrawlJobs = async () => [];

let server;
let baseUrl;
let originalJwtSecret;

/** 簽發指定角色的測試 JWT（資料庫未連線時 authenticate 直接採用 payload） */
function tokenFor(role) {
  return jwt.sign({ id: '9', email: `${role.toLowerCase()}@example.com`, role, tokenVersion: 1 }, TEST_JWT_SECRET, { expiresIn: '1h' });
}

/** 以管理員身分呼叫 API，回傳狀態碼與 JSON */
async function callApi(method, path, body, role = 'ADMIN') {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(role)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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
  seedEvent(1, 'PENDING');
  seedEvent(2, 'PUBLISHED');
  seedEvent(3, 'REJECTED');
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

test('GET /admin/events：未登入 401、一般會員 403', async () => {
  const noToken = await fetch(`${baseUrl}/admin/events`);
  assert.equal(noToken.status, 401);

  const { status, json } = await callApi('GET', '/admin/events', undefined, 'USER');
  assert.equal(status, 403);
  assert.equal(json.code, 'FORBIDDEN');
});

test('GET /admin/events：回傳列表欄位與含 statusCounts 的 meta', async () => {
  const { status, json } = await callApi('GET', '/admin/events?pageSize=2');
  assert.equal(status, 200);
  assert.equal(json.success, true);
  assert.deepEqual(json.meta, {
    page: 1,
    pageSize: 2,
    total: 3,
    totalPages: 2,
    statusCounts: { ALL: 3, PENDING: 1, PUBLISHED: 1, REJECTED: 1, CLOSED: 0 },
  });
  assert.deepEqual(Object.keys(json.data[0]).sort(), ['category', 'county', 'coverUrl', 'eventDate', 'id', 'name', 'source', 'status', 'updatedAt']);
  assert.equal(json.data[0].id, 1);
});

test('GET /admin/events/:id：非法 id 400、不存在 404', async () => {
  assert.equal((await callApi('GET', '/admin/events/abc')).status, 400);
  const notFound = await callApi('GET', '/admin/events/999');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.json.code, 'NOT_FOUND');
  assert.equal((await callApi('GET', '/admin/events/1')).json.data.status, 'PENDING');
});

test('POST /admin/events：驗證失敗回平面錯誤格式，成功直接發布', async () => {
  const payload = {
    name: '2027 花蓮太平洋路跑',
    category: 'ROAD_RUN',
    county: '花蓮縣',
    district: '花蓮市',
    venue: '花蓮港',
    organizer: '花蓮縣政府',
    eventDate: '2027-03-01',
    registrationEnd: '2027-01-31',
    registrationUrl: 'https://hualien-run.tw',
    distanceKm: 10,
  };

  const invalid = await callApi('POST', '/admin/events', { ...payload, name: '' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.json, { success: false, message: '請輸入活動名稱', code: 'VALIDATION_ERROR' });

  // 封面網址會放進前台 <img src>，javascript: 等寫法不可寫入
  const sizeBefore = db.size;
  const badCover = await callApi('POST', '/admin/events', { ...payload, coverUrl: 'javascript:alert(1)' });
  assert.equal(badCover.status, 400);
  assert.deepEqual(badCover.json, { success: false, message: '封面圖片網址須以 https:// 或 /images/ 開頭', code: 'VALIDATION_ERROR' });
  assert.equal(db.size, sizeBefore);

  const created = await callApi('POST', '/admin/events', payload);
  assert.equal(created.status, 201);
  assert.equal(created.json.data.status, 'PUBLISHED');
  assert.equal(created.json.data.source, 'MANUAL');
  assert.equal(created.json.data.updatedBy, '林管理');
});

test('PUT /admin/events/:id：已棄用的賽事不可編輯', async () => {
  const { status, json } = await callApi('PUT', '/admin/events/3', {});
  assert.equal(status, 409);
  assert.equal(json.code, 'EVENT_NOT_EDITABLE');
});

test('PATCH /admin/events/:id/status：合法轉換 200、不合法轉換 409', async () => {
  const published = await callApi('PATCH', '/admin/events/1/status', { status: 'PUBLISHED' });
  assert.equal(published.status, 200);
  assert.equal(published.json.data.status, 'PUBLISHED');
  assert.equal(published.json.data.id, 1);

  const invalid = await callApi('PATCH', '/admin/events/2/status', { status: 'REJECTED' });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.json.code, 'INVALID_STATUS_TRANSITION');
});

test('DELETE /admin/events/:id：改為 CANCELLED 後查不到', async () => {
  const deleted = await callApi('DELETE', '/admin/events/2');
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.json, { success: true, data: null });
  assert.equal(db.get('2').status, 'CANCELLED');
  assert.equal((await callApi('GET', '/admin/events/2')).status, 404);
});

test('GET /admin/overview：回傳總覽五大區塊', async () => {
  const { status, json } = await callApi('GET', '/admin/overview');
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(json.data).sort(), ['crawlLogs', 'members', 'pendingEvents', 'pendingList', 'publishedEvents']);
  assert.deepEqual(json.data.pendingEvents, { total: 1, fromScheduled: 0 });
  assert.deepEqual(json.data.members, { total: 2, admins: 1 });
});

test('POST /admin/uploads/event-cover：不支援的檔案類型回 400', async () => {
  const { status, json } = await callApi('POST', '/admin/uploads/event-cover', { fileName: 'a.gif', contentType: 'image/gif', fileSize: 100 });
  assert.equal(status, 400);
  assert.equal(json.message, '僅支援 JPG 或 PNG 圖片');
});
