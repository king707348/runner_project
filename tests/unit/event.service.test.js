const test = require('node:test');
const assert = require('node:assert/strict');
const { EventService, DISTANCE_BUCKETS } = require('../../src/services/events/event.service');

const TODAY = '2026-12-09';

/** 建立一筆 DB 讀出的賽事 */
function storedEvent(id, overrides = {}) {
  return {
    id: String(id),
    name: `測試賽事 ${id}`,
    category: 'MARATHON',
    county: '南投縣',
    district: '魚池鄉',
    venue: '向山遊客中心',
    organizer: '南投縣政府',
    eventDate: '2027-01-20',
    registrationStart: null,
    registrationEnd: '2026-12-31',
    registrationUrl: 'https://example.tw',
    description: null,
    coverUrl: '/images/cover-meadow.jpg',
    divisionName: '半程馬拉松',
    distanceKm: 21.1,
    feeNtd: 1200,
    startTime: '06:00:00',
    status: 'PUBLISHED',
    ...overrides,
  };
}

/**
 * 假 eventRepository：記錄 service 傳入的參數，回傳可由測試指定的結果。
 * @param {object[]} seed findEventById 可查到的賽事
 */
function createService(seed = []) {
  const db = new Map(seed.map((event) => [event.id, event]));
  const eventRepo = {
    listCall: null,
    countCall: null,
    listResult: [[], 0],
    async findPublicEvents(filters) {
      this.listCall = filters;
      return this.listResult;
    },
    async countPublicEventsByCategory(filters) {
      this.countCall = filters;
      return { MARATHON: 1, ROAD_RUN: 0, TRAIL: 0, RELAY: 0 };
    },
    async findEventById(id) {
      return db.get(String(id)) ?? null;
    },
  };
  return { service: new EventService({ eventRepo, todayFn: () => TODAY }), eventRepo };
}

/** 斷言丟出指定的 AppError */
async function assertAppError(promise, statusCode, code, message) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode);
    assert.equal(err.code, code);
    if (message) assert.equal(err.message, message);
    return true;
  });
}

// ===== A11 listEvents =====

test('listEvents：預設每頁 6 筆、近到遠排序，帶入台灣時區今天，並回傳 categoryCounts', async () => {
  const { service, eventRepo } = createService();
  eventRepo.listResult = [[storedEvent(1, { registrationEnd: '2026-12-16' })], 1];

  const result = await service.listEvents({});
  assert.deepEqual(result.pagination, { page: 1, pageSize: 6, total: 1 });
  assert.deepEqual(result.categoryCounts, { MARATHON: 1, ROAD_RUN: 0, TRAIL: 0, RELAY: 0 });
  assert.equal(result.rows[0].id, 1);
  assert.equal(result.rows[0].distanceKm, 21.1);
  assert.equal(result.rows[0].badge, 'CLOSING_SOON');
  assert.equal(eventRepo.listCall.today, TODAY);
  assert.equal(eventRepo.listCall.order, 'ASC');
  assert.deepEqual(eventRepo.listCall.categories, []);
  assert.deepEqual(eventRepo.listCall.distanceRanges, []);
  // 分類統計不可帶分類篩選
  assert.equal(Object.hasOwn(eventRepo.countCall, 'categories'), false);
});

test('listEvents：解析逗號分隔的分類與距離級距，並轉成距離區間', async () => {
  const { service, eventRepo } = createService();
  await service.listEvents({
    keyword: ' 日月潭 ',
    categories: 'MARATHON,TRAIL,MARATHON',
    county: '南投縣',
    distance: 'LE_5K,K11_21',
    dateFrom: '2026-12-01',
    dateTo: '2027-01-31',
    sort: '-eventDate',
    page: '2',
    pageSize: '100',
  });
  const call = eventRepo.listCall;
  assert.equal(call.keyword, '日月潭');
  assert.deepEqual(call.categories, ['MARATHON', 'TRAIL']);
  assert.equal(call.county, '南投縣');
  assert.deepEqual(call.distanceRanges, [DISTANCE_BUCKETS.LE_5K, DISTANCE_BUCKETS.K11_21]);
  assert.equal(call.dateFrom, '2026-12-01');
  assert.equal(call.dateTo, '2027-01-31');
  assert.equal(call.order, 'DESC');
  assert.equal(call.limit, 50);
  assert.equal(call.offset, 50);
  assert.deepEqual(eventRepo.countCall.distanceRanges, call.distanceRanges);
});

test('listEvents：空字串參數一律視為未帶', async () => {
  const { service, eventRepo } = createService();
  await service.listEvents({ keyword: ' ', categories: '', county: '', distance: '', dateFrom: '', dateTo: '', sort: '' });
  const call = eventRepo.listCall;
  assert.equal(call.keyword, undefined);
  assert.equal(call.county, undefined);
  assert.deepEqual(call.categories, []);
  assert.deepEqual(call.distanceRanges, []);
  assert.equal(call.dateFrom, undefined);
  assert.equal(call.order, 'ASC');
});

test('listEvents：重複帶同名參數（陣列）時分類與距離仍可解析', async () => {
  const { service, eventRepo } = createService();
  await service.listEvents({ categories: ['MARATHON', 'RELAY'], distance: ['K6_10'] });
  assert.deepEqual(eventRepo.listCall.categories, ['MARATHON', 'RELAY']);
  assert.deepEqual(eventRepo.listCall.distanceRanges, [DISTANCE_BUCKETS.K6_10]);
});

const INVALID_QUERIES = [
  [{ categories: 'MARATHON,SWIM' }, '賽事分類篩選值無效'],
  [{ distance: 'K5' }, '距離級距篩選值無效'],
  [{ dateFrom: '2026-02-30' }, '活動日期起須為 YYYY-MM-DD'],
  [{ dateTo: '2026/12/31' }, '活動日期迄須為 YYYY-MM-DD'],
  [{ dateFrom: '2027-01-01', dateTo: '2026-12-31' }, '活動日期起不可晚於活動日期迄'],
  [{ sort: 'name' }, '排序方式無效'],
  [{ sort: 'constructor' }, '排序方式無效'],
];

for (const [query, message] of INVALID_QUERIES) {
  test(`listEvents：${JSON.stringify(query)} → ${message}`, async () => {
    const { service } = createService();
    await assertAppError(service.listEvents(query), 400, 'VALIDATION_ERROR', message);
  });
}

test('DISTANCE_BUCKETS：左開右閉，5.5 km、半馬、全馬各只落在一個級距', () => {
  const inBucket = (km, { min, max }) => (min === null || km > min) && (max === null || km <= max);
  // numeric(6,2) 會把 21.0975、42.195 存成 21.10、42.20
  const cases = [[5, 'LE_5K'], [5.5, 'K6_10'], [10, 'K6_10'], [21.1, 'K11_21'], [21.2, 'K22_42'], [42.2, 'K22_42'], [42.21, 'ULTRA']];
  for (const [km, expected] of cases) {
    const matched = Object.entries(DISTANCE_BUCKETS).filter(([, range]) => inBucket(km, range)).map(([name]) => name);
    assert.deepEqual(matched, [expected], `${km} km`);
  }
});

// ===== A12 getEvent =====

test('getEvent：回傳前台詳情格式與距截止天數', async () => {
  const { service } = createService([storedEvent(128, { registrationEnd: '2026-12-23' })]);
  const detail = await service.getEvent('128');
  assert.equal(detail.id, 128);
  assert.equal(detail.daysUntilDeadline, 14);
  assert.equal(detail.badge, 'OPEN');
  assert.equal(detail.divisionName, '半程馬拉松');
  assert.equal(detail.startTime, '06:00');
  assert.equal(Object.hasOwn(detail, 'status'), false);
});

test('getEvent：截止當天仍可查詢，badge 為 CLOSING_SOON', async () => {
  const { service } = createService([storedEvent(1, { registrationEnd: TODAY })]);
  const detail = await service.getEvent('1');
  assert.equal(detail.daysUntilDeadline, 0);
  assert.equal(detail.badge, 'CLOSING_SOON');
});

test('getEvent：非 PUBLISHED、報名已截止或不存在一律 404 NOT_FOUND', async () => {
  const { service } = createService([
    storedEvent(1, { status: 'PENDING' }),
    storedEvent(2, { status: 'CANCELLED' }),
    storedEvent(3, { status: 'CLOSED' }),
    storedEvent(4, { status: 'REJECTED' }),
    storedEvent(5, { registrationEnd: '2026-12-08' }),
  ]);
  for (const id of ['1', '2', '3', '4', '5', '999']) {
    await assertAppError(service.getEvent(id), 404, 'NOT_FOUND', '找不到這場賽事');
  }
});

test('getEvent：id 格式錯誤回 400 VALIDATION_ERROR', async () => {
  const { service } = createService();
  await assertAppError(service.getEvent('abc'), 400, 'VALIDATION_ERROR');
});
