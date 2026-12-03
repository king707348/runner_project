const test = require('node:test');
const assert = require('node:assert/strict');
const { toAdminEventRow, toAdminEventDetail, toCrawlLog } = require('../../src/mappers/event.mapper');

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
