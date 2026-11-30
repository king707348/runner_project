const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const {
  parseCompetitionListHtml,
  parseCompetitionDetailHtml,
  parseDistanceKm,
  determineCategory,
} = require('../../src/services/events/bijiEventParser');
const { EventCrawlerService, eventCrawlerService } = require('../../src/services/events/eventCrawler.service');

const TEST_JWT_SECRET = 'test-admin-crawler-jwt-secret';

const MOCK_LIST_HTML = `
<div id="competition-inner">
  <div class="month-wrap">
    <div id="cp_part_99001" class="competition-list-row">
      <div class="competition-date">
        <div class="competition-date-title">12-20 (週 日)</div>
        <a href="https://calendar.google.com/?dates=20261220/20261221">行事曆</a>
      </div>
      <div class="competition-place"><span>臺北市</span></div>
      <div class="competition-name">
        <a href="/index.php?q=competition&act=info&cid=99001">2026 臺北馬拉松</a>
      </div>
      <div class="competition-event">
        <div class="event-item">42.195K</div>
        <div class="event-item">21K</div>
      </div>
    </div>
    <div id="cp_part_99002" class="competition-list-row">
      <div class="competition-place"><span>新北市</span></div>
      <div class="competition-name">
        <a href="/index.php?q=competition&act=info&cid=99002">2026 萬金石馬拉松接力賽</a>
      </div>
      <div class="competition-event">
        <div class="event-item">42K接力</div>
      </div>
    </div>
  </div>
</div>
`;

const MOCK_DETAIL_HTML = `
<html>
<head>
  <meta property="og:image" content="https://running.biji.co/images/cover-tp-marathon.jpg" />
</head>
<body>
  <ul>
    <li class="stack-column-item">
      <div class="data-title">活動日期</div>
      <div class="data-content">2026/12/20</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">主辦單位</div>
      <div class="data-content">臺北市政府</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">地點</div>
      <div class="data-content">臺北市 臺北市政府市民廣場查看地圖</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">費用</div>
      <div class="data-content">2000元</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">起跑</div>
      <div class="data-content">06:30</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">其他時程</div>
      <div class="data-content">【報名日期】2026/08/01 ~ 2026/09/15</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">簡介</div>
      <div class="data-content">全台最高規格世界田總金標籤賽事。</div>
    </li>
    <li class="stack-column-item">
      <div class="data-title">相關連結</div>
      <div class="data-content comma-list">
        <a href="https://www.taipeicitymarathon.com" class="comma-item">大會報名官網</a>
      </div>
    </li>
  </ul>
</body>
</html>
`;

test('Parser: parses list HTML and determines category and distance', () => {
  const items = parseCompetitionListHtml(MOCK_LIST_HTML);
  assert.equal(items.length, 2);
  assert.equal(items[0].cid, '99001');
  assert.equal(items[0].name, '2026 臺北馬拉松');
  assert.equal(items[0].county, '臺北市');
  assert.deepEqual(items[0].divisions, ['42.195K', '21K']);

  assert.equal(determineCategory(items[0].name, items[0].divisions), 'MARATHON');
  assert.equal(determineCategory(items[1].name, items[1].divisions), 'RELAY');
});

test('Parser: parses detail HTML and forces status to PENDING', () => {
  const item = {
    cid: '99001',
    name: '2026 臺北馬拉松',
    county: '臺北市',
    url: 'https://running.biji.co/index.php?q=competition&act=info&cid=99001',
    divisions: ['42.195K', '21K'],
  };

  const parsed = parseCompetitionDetailHtml(MOCK_DETAIL_HTML, item);
  assert.equal(parsed.name, '2026 臺北馬拉松');
  assert.equal(parsed.organizer, '臺北市政府');
  assert.equal(parsed.venue, '臺北市 臺北市政府市民廣場');
  assert.equal(parsed.distanceKm, 42.195);
  assert.equal(parsed.feeNtd, 2000);
  assert.equal(parsed.startTime, '06:30:00');
  assert.equal(parsed.registrationStart, '2026-08-01');
  assert.equal(parsed.registrationEnd, '2026-09-15');
  assert.equal(parsed.status, 'PENDING');
  assert.equal(parsed.source, 'MANUAL_CRAWL');
  assert.ok(parsed.fingerprint);
});

test('Parser: handles edge cases (multi-day date, comma fee, year-like division, long strings)', () => {
  assert.equal(parseDistanceKm('2026 親子組'), null);
  assert.equal(parseDistanceKm('500公尺'), 0.5);
  assert.equal(parseDistanceKm('21.1KM'), 21.1);

  const edgeHtml = `
    <div class="data-title">活動日期</div><div class="data-content">2026/12/5 ~ 2026/12/6</div>
    <div class="data-title">費用</div><div class="data-content">1,250元</div>
    <div class="data-title">地點</div><div class="data-content">查看地圖</div>
    <div class="data-title">主辦單位</div><div class="data-content">   </div>
  `;
  const longName = '超長賽事名稱'.repeat(40);
  const longUrl = `https://running.biji.co/index.php?q=competition&subtitle=${'a'.repeat(600)}`;

  const parsed = parseCompetitionDetailHtml(edgeHtml, {
    name: longName,
    url: longUrl,
    county: '臺北市',
    divisions: ['2026 親子組'],
  });

  assert.equal(parsed.eventDate, '2026-12-05');
  assert.equal(parsed.feeNtd, 1250);
  assert.equal(parsed.distanceKm, 10);
  assert.equal(parsed.venue, '台灣各地');
  assert.equal(parsed.organizer, '主辦單位公告');
  assert.equal(parsed.name.length, 150);
  assert.equal(parsed.sourceUrl.length, 500);
});

test('EventCrawlerService: uploads cover image to S3, inserts PENDING events, and skips duplicates', async () => {
  const insertedInDb = [];
  const uploadedUrls = [];

  const mockEventRepo = {
    async findEventByFingerprint(fp) {
      return insertedInDb.find((e) => e.fingerprint === fp) || null;
    },
    async createEvent(data) {
      const record = { id: `${insertedInDb.length + 1}`, ...data };
      insertedInDb.push(record);
      return record;
    },
  };

  let mockJobRecord = null;
  const mockCrawlJobRepo = {
    async createCrawlJob(data) {
      mockJobRecord = { id: '101', ...data };
      return mockJobRecord;
    },
    async updateCrawlJob(id, fields) {
      Object.assign(mockJobRecord, fields);
      return mockJobRecord;
    },
  };

  const mockS3Service = {
    async uploadImageFromUrl(imageUrl) {
      uploadedUrls.push(imageUrl);
      return `https://pacer-race-images-2026.s3.ap-southeast-2.amazonaws.com/events/mock-${uploadedUrls.length}.jpg`;
    },
  };

  const mockFetch = async (url) => {
    if (url.includes('act=info')) {
      return { ok: true, text: async () => MOCK_DETAIL_HTML };
    }
    return { ok: true, text: async () => MOCK_LIST_HTML };
  };

  const service = new EventCrawlerService({
    eventRepo: mockEventRepo,
    crawlJobRepo: mockCrawlJobRepo,
    s3Service: mockS3Service,
    fetchFn: mockFetch,
  });

  const res1 = await service.runManualCrawl({
    operator: { id: '1', role: 'ADMIN' },
    maxItems: 5,
  });

  assert.equal(res1.status, 'SUCCESS');
  assert.equal(res1.summary.submittedCount, 2);
  assert.equal(insertedInDb.length, 2);
  assert.equal(insertedInDb[0].status, 'PENDING');
  assert.equal(insertedInDb[1].status, 'PENDING');
  assert.match(insertedInDb[0].coverUrl, /^https:\/\/pacer-race-images-2026\.s3\.ap-southeast-2\.amazonaws\.com\/events\//);
  assert.equal(uploadedUrls.length, 2);

  // 第二次執行相同資料，應全部略過且不再重複上傳 S3
  const res2 = await service.runManualCrawl({
    operator: { id: '1', role: 'ADMIN' },
    maxItems: 5,
  });

  assert.equal(res2.status, 'NO_NEW');
  assert.equal(res2.summary.submittedCount, 0);
  assert.equal(res2.summary.skippedCount, 2);
  assert.equal(uploadedUrls.length, 2);
});

let server;
let baseUrl;
let originalJwtSecret;
let originalRunManualCrawl;

test.before(async () => {
  originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  originalRunManualCrawl = eventCrawlerService.runManualCrawl.bind(eventCrawlerService);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  eventCrawlerService.runManualCrawl = originalRunManualCrawl;
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /admin/crawl-jobs returns 401 UNAUTHORIZED when token is missing or invalid', async () => {
  const noAuthRes = await fetch(`${baseUrl}/admin/crawl-jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(noAuthRes.status, 401);
  const noAuthJson = await noAuthRes.json();
  assert.equal(noAuthJson.success, false);
  assert.equal(noAuthJson.code, 'UNAUTHORIZED');

  const badTokenRes = await fetch(`${baseUrl}/admin/crawl-jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer invalid.jwt.token',
    },
  });
  assert.equal(badTokenRes.status, 401);
  const badTokenJson = await badTokenRes.json();
  assert.equal(badTokenJson.success, false);
  assert.equal(badTokenJson.code, 'INVALID_TOKEN');
});

test('POST /admin/crawl-jobs returns 403 FORBIDDEN when JWT role is USER', async () => {
  const userToken = jwt.sign(
    { id: '2', email: 'runner@example.com', role: 'USER', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/crawl-jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userToken}`,
    },
  });

  assert.equal(response.status, 403);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'FORBIDDEN');
  assert.match(json.message, /admin/i);
});

test('POST /admin/crawl-jobs returns 400 VALIDATION_ERROR when maxItems is invalid', async () => {
  const adminToken = jwt.sign(
    { id: '1', email: 'admin@example.com', role: 'ADMIN', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/crawl-jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ maxItems: -5 }),
  });

  assert.equal(response.status, 400);
  const json = await response.json();
  assert.equal(json.success, false);
  assert.equal(json.code, 'VALIDATION_ERROR');
});

test('POST /admin/crawl-jobs succeeds with 201 and utils response format when JWT role is ADMIN', async () => {
  let receivedOperator = null;
  let receivedMaxItems = null;
  eventCrawlerService.runManualCrawl = async ({ operator, maxItems }) => {
    receivedOperator = operator;
    receivedMaxItems = maxItems;
    return {
      jobId: '42',
      status: 'SUCCESS',
      summary: { fetchedCount: 1, submittedCount: 1, skippedCount: 0 },
      insertedEvents: [
        {
          id: '10',
          name: '2026 臺北馬拉松',
          eventDate: '2026-12-20',
          county: '臺北市',
          status: 'PENDING',
          distanceKm: 42.195,
          coverUrl: 'https://pacer-race-images-2026.s3.ap-southeast-2.amazonaws.com/events/sample.jpg',
        },
      ],
      skippedEvents: [],
    };
  };

  const adminToken = jwt.sign(
    { id: '1', email: 'admin@example.com', role: 'ADMIN', tokenVersion: 1 },
    TEST_JWT_SECRET,
    { expiresIn: '1h' },
  );

  const response = await fetch(`${baseUrl}/admin/crawl-jobs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ maxItems: 3 }),
  });

  assert.equal(response.status, 201);
  const json = await response.json();
  assert.equal(json.success, true);
  assert.equal(json.data.status, 'SUCCESS');
  assert.equal(json.data.insertedEvents[0].status, 'PENDING');
  assert.equal(receivedOperator.id, '1');
  assert.equal(receivedOperator.role, 'ADMIN');
  assert.equal(receivedMaxItems, 3);
});
