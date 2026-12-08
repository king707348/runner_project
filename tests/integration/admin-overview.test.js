const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const { adminOverviewService } = require('../../src/services/admin-overview.service');

const TEST_JWT_SECRET = 'test-admin-overview-jwt-secret';

let server;
let baseUrl;
let originalJwtSecret;
let originalGetOverview;

test.before(async () => {
  originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  originalGetOverview = adminOverviewService.getOverview.bind(adminOverviewService);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterEach(() => {
  adminOverviewService.getOverview = originalGetOverview;
});

test.after(async () => {
  adminOverviewService.getOverview = originalGetOverview;
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /admin/overview returns 401 when token is missing or invalid', async () => {
  const noAuthRes = await fetch(`${baseUrl}/admin/overview`);
  assert.equal(noAuthRes.status, 401);
  const noAuthJson = await noAuthRes.json();
  assert.equal(noAuthJson.success, false);
  assert.equal(noAuthJson.code, 'UNAUTHORIZED');

  const badTokenRes = await fetch(`${baseUrl}/admin/overview`, {
    headers: { Authorization: 'Bearer invalid.jwt.token' },
  });
  assert.equal(badTokenRes.status, 401);
  const badTokenJson = await badTokenRes.json();
  assert.equal(badTokenJson.success, false);
  assert.equal(badTokenJson.code, 'INVALID_TOKEN');
});

test('GET /admin/overview returns 403 FORBIDDEN when JWT role is USER', async () => {
  const userToken = jwt.sign(
    { id: '2', email: 'runner@example.com', role: 'USER', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/overview`, {
    headers: { Authorization: `Bearer ${userToken}` },
  });

  assert.equal(response.status, 403);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'FORBIDDEN');
});

test('GET /admin/overview returns 200 with AdminOverview shape when JWT role is ADMIN', async () => {
  const mockOverview = {
    pendingEvents: { total: 3, fromScheduled: 2 },
    publishedEvents: { total: 24, addedThisMonth: 5 },
    members: { total: 100, admins: 2 },
    pendingList: [
      {
        id: 101,
        name: '2026 臺北馬拉松',
        eventDate: '2026-12-20',
        county: '臺北市',
        source: 'SCHEDULED_CRAWL',
        submittedAt: '2026-05-09T08:00:00.000Z',
      },
    ],
    crawlLogs: [
      {
        id: 12,
        startedAt: '2026-05-09T02:00:00.000Z',
        trigger: 'SCHEDULED',
        operator: null,
        status: 'SUCCESS',
        fetchedCount: 15,
        submittedCount: 2,
        failureReason: null,
      },
    ],
  };

  adminOverviewService.getOverview = async () => mockOverview;

  const adminToken = jwt.sign(
    { id: '1', email: 'admin@example.com', role: 'ADMIN', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  assert.equal(response.status, 200);
  const json = await response.json();
  assert.deepEqual(json, {
    success: true,
    data: mockOverview,
  });
});

test('GET /admin/overview returns 500 when service throws an unexpected error', async () => {
  adminOverviewService.getOverview = async () => {
    throw new Error('database unavailable');
  };

  const adminToken = jwt.sign(
    { id: '1', email: 'admin@example.com', role: 'ADMIN', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  assert.equal(response.status, 500);
  const json = await response.json();
  assert.equal(json.success, false);
});

test('GET /api-docs.json exposes /admin/overview contract', async () => {
  const response = await fetch(`${baseUrl}/api-docs.json`);
  assert.equal(response.status, 200);
  const spec = await response.json();
  const overviewOp = spec.paths['/admin/overview']?.get;
  assert.ok(overviewOp);
  const dataProps = overviewOp.responses['200'].content['application/json'].schema.properties.data.properties;
  assert.deepEqual(
    Object.keys(dataProps).sort(),
    ['crawlLogs', 'members', 'pendingEvents', 'pendingList', 'publishedEvents'],
  );
  assert.equal(dataProps.pendingList.maxItems, 10);
  assert.equal(dataProps.crawlLogs.maxItems, 10);
});
