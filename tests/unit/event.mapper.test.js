const test = require('node:test');
const assert = require('node:assert/strict');
const {
  toAdminEventRow,
  toAdminEventDetail,
  toCrawlLog,
  toEventSummary,
  toEventDetail,
  daysUntilDeadline,
  toRegistrationBadge,
} = require('../../src/mappers/event.mapper');

/** 建立一筆完整的賽事 entity（模擬 TypeORM 讀出的資料：id 為字串、時間為 Date） */
function buildEvent(overrides = {}) {
  return {
    id: '201',
    name: '冬山河路跑',
    category: 'ROAD_RUN',
    county: '宜蘭縣',
    district: '冬山鄉',
    venue: '親水公園',
    organizer: '宜蘭縣政府',
    eventDate: '2026-12-27',
    registrationStart: null,
    registrationEnd: '2026-11-30',
    registrationUrl: 'https://a.tw',
    description: null,
    coverUrl: '/images/cover-meadow.jpg',
    divisionName: '挑戰組',
    distanceKm: 10,
    feeNtd: 800,
    startTime: '07:00:00',
    status: 'PENDING',
    source: 'MANUAL_CRAWL',
    sourceName: '運動筆記',
    sourceUrl: null,
    fingerprint: 'biji-1',
    submittedAt: new Date('2026-10-09T03:02:00Z'),
    publishedAt: null,
    createdAt: new Date('2026-10-09T03:02:00Z'),
    updatedAt: new Date('2026-10-09T03:02:00Z'),
    creator: null,
    updater: { id: '1', nickname: '林管理' },
    ...overrides,
  };
}

test('toAdminEventDetail：轉型 id、裁切 startTime、updatedBy 取暱稱', () => {
  const detail = toAdminEventDetail(buildEvent());
  assert.equal(detail.id, 201);
  assert.equal(detail.startTime, '07:00');
  assert.equal(detail.updatedBy, '林管理');
  assert.equal(detail.submittedAt, '2026-10-09T03:02:00.000Z');
  assert.equal(detail.publishedAt, null);
  assert.equal(detail.distanceKm, 10);
  // 內部欄位不可外洩
  assert.equal(Object.hasOwn(detail, 'fingerprint'), false);
  assert.equal(Object.hasOwn(detail, 'updater'), false);
});

test('toAdminEventDetail：無 updater、無 startTime 時輸出 null', () => {
  const detail = toAdminEventDetail(buildEvent({ updater: null, startTime: null, feeNtd: undefined }));
  assert.equal(detail.updatedBy, null);
  assert.equal(detail.startTime, null);
  assert.equal(detail.feeNtd, null);
});

test('toAdminEventRow：只輸出列表欄位', () => {
  const row = toAdminEventRow(buildEvent());
  assert.deepEqual(row, {
    id: 201,
    name: '冬山河路跑',
    category: 'ROAD_RUN',
    eventDate: '2026-12-27',
    county: '宜蘭縣',
    source: 'MANUAL_CRAWL',
    status: 'PENDING',
    updatedAt: '2026-10-09T03:02:00.000Z',
    coverUrl: '/images/cover-meadow.jpg',
  });
});

test('toCrawlLog：operator 取暱稱，排程無操作者為 null', () => {
  const base = {
    id: '55',
    trigger: 'SCHEDULED',
    status: 'FAILED',
    fetchedCount: 0,
    submittedCount: 0,
    failureReason: '連線逾時',
    startedAt: new Date('2026-10-09T07:40:00Z'),
    operator: null,
  };
  assert.deepEqual(toCrawlLog(base), {
    id: 55,
    startedAt: '2026-10-09T07:40:00.000Z',
    trigger: 'SCHEDULED',
    operator: null,
    status: 'FAILED',
    fetchedCount: 0,
    submittedCount: 0,
    failureReason: '連線逾時',
  });
  assert.equal(toCrawlLog({ ...base, operator: { nickname: '林管理' } }).operator, '林管理');
});

test('daysUntilDeadline / toRegistrationBadge：截止當天 0 天、剩 7 天為即將截止、剩 8 天為報名中', () => {
  const today = '2026-12-09';
  assert.equal(daysUntilDeadline('2026-12-09', today), 0);
  assert.equal(daysUntilDeadline('2026-12-16', today), 7);
  assert.equal(daysUntilDeadline('2026-12-17', today), 8);
  // 跨年、跨月也以整天計算
  assert.equal(daysUntilDeadline('2027-01-01', today), 23);
  assert.equal(toRegistrationBadge(0), 'CLOSING_SOON');
  assert.equal(toRegistrationBadge(7), 'CLOSING_SOON');
  assert.equal(toRegistrationBadge(8), 'OPEN');
});

test('toEventSummary：前台卡片格式，回傳單一 distanceKm 與 badge', () => {
  const event = buildEvent({ registrationEnd: '2026-12-31' });
  assert.deepEqual(toEventSummary(event, '2026-12-09'), {
    id: 201,
    name: event.name,
    category: event.category,
    county: event.county,
    district: event.district,
    eventDate: event.eventDate,
    registrationEnd: '2026-12-31',
    distanceKm: event.distanceKm,
    badge: 'OPEN',
    coverUrl: event.coverUrl,
  });
});

test('toEventDetail：平面組別欄位、daysUntilDeadline 與 badge，不含管理用欄位', () => {
  const event = buildEvent({ registrationEnd: '2026-12-12', startTime: '06:30:00' });
  const detail = toEventDetail(event, '2026-12-09');
  assert.equal(detail.id, 201);
  assert.equal(detail.daysUntilDeadline, 3);
  assert.equal(detail.badge, 'CLOSING_SOON');
  assert.equal(detail.startTime, '06:30');
  assert.equal(detail.distanceKm, event.distanceKm);
  for (const field of ['divisionName', 'feeNtd', 'venue', 'organizer', 'registrationUrl']) {
    assert.ok(Object.hasOwn(detail, field), field);
  }
  for (const field of ['status', 'source', 'sourceName', 'sourceUrl', 'updatedBy', 'publishedAt', 'divisions', 'distancesKm']) {
    assert.equal(Object.hasOwn(detail, field), false, field);
  }
});
