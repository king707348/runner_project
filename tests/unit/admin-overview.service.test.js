const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  AdminOverviewService,
  getTaipeiMonthRange,
} = require('../../src/services/admin-overview.service');

test('getTaipeiMonthRange：一般日期計算當月與次月起始時間（UTC+8）', () => {
  const { monthStart, nextMonthStart } = getTaipeiMonthRange(new Date('2026-05-15T04:00:00.000Z'));
  assert.equal(monthStart.toISOString(), '2026-04-30T16:00:00.000Z');
  assert.equal(nextMonthStart.toISOString(), '2026-05-31T16:00:00.000Z');
});

test('getTaipeiMonthRange：處理跨年邊界（12 月 → 隔年 1 月）', () => {
  const dec = getTaipeiMonthRange(new Date('2026-12-15T00:00:00.000Z'));
  assert.equal(dec.monthStart.toISOString(), '2026-11-30T16:00:00.000Z');
  assert.equal(dec.nextMonthStart.toISOString(), '2026-12-31T16:00:00.000Z');

  const newYearTaipei = getTaipeiMonthRange(new Date('2026-12-31T16:00:00.000Z'));
  assert.equal(newYearTaipei.monthStart.toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(newYearTaipei.nextMonthStart.toISOString(), '2027-01-31T16:00:00.000Z');
});

test('getTaipeiMonthRange：處理 UTC 16:00（台北午夜 00:00）換月邊界', () => {
  const beforeTaipeiMidnight = getTaipeiMonthRange(new Date('2026-04-30T15:59:59.999Z'));
  assert.equal(beforeTaipeiMidnight.monthStart.toISOString(), '2026-03-31T16:00:00.000Z');
  assert.equal(beforeTaipeiMidnight.nextMonthStart.toISOString(), '2026-04-30T16:00:00.000Z');

  const atTaipeiMidnight = getTaipeiMonthRange(new Date('2026-04-30T16:00:00.000Z'));
  assert.equal(atTaipeiMidnight.monthStart.toISOString(), '2026-04-30T16:00:00.000Z');
  assert.equal(atTaipeiMidnight.nextMonthStart.toISOString(), '2026-05-31T16:00:00.000Z');
});

test('getOverview：彙整統計並正確轉換欄位格式（bigint ID、operator、submittedAt fallback）', async () => {
  let receivedRange = null;
  let receivedPendingLimit = null;
  let receivedCrawlLimit = null;

  const service = new AdminOverviewService({
    nowFn: () => new Date('2026-05-10T00:00:00.000Z'),
    eventRepo: {
      async getAdminOverviewStats(range) {
        receivedRange = range;
        return {
          pendingTotal: 5,
          pendingFromScheduled: 2,
          publishedTotal: 30,
          publishedAddedThisMonth: 4,
        };
      },
      async findPendingEventsForOverview(limit) {
        receivedPendingLimit = limit;
        return [
          {
            id: '101',
            name: '2026 臺北馬拉松',
            eventDate: '2026-12-20',
            county: '臺北市',
            source: 'SCHEDULED_CRAWL',
            submittedAt: new Date('2026-05-09T08:00:00.000Z'),
            updatedAt: new Date('2026-05-09T09:00:00.000Z'),
          },
          {
            id: '102',
            name: '2026 河濱路跑',
            eventDate: '2026-11-01',
            county: '新北市',
            source: 'MANUAL',
            submittedAt: null,
            updatedAt: '2026-05-08T12:30:00.000Z',
          },
        ];
      },
    },
    userRepo: {
      async getMemberStats() {
        return { total: 88, admins: 3 };
      },
    },
    crawlJobRepo: {
      async findRecentCompletedCrawlJobs(limit) {
        receivedCrawlLimit = limit;
        return [
          {
            id: '55',
            startedAt: new Date('2026-05-09T02:00:00.000Z'),
            trigger: 'MANUAL',
            operator: { id: '1', nickname: '系統管理員' },
            status: 'SUCCESS',
            fetchedCount: 12,
            submittedCount: 3,
            failureReason: null,
          },
          {
            id: '54',
            startedAt: '2026-05-08T02:00:00.000Z',
            trigger: 'SCHEDULED',
            operator: null,
            status: 'FAILED',
            fetchedCount: 0,
            submittedCount: 0,
            failureReason: '連線逾時',
          },
        ];
      },
    },
  });

  const overview = await service.getOverview({ pendingLimit: 8, crawlLogLimit: 6 });

  assert.equal(receivedRange.monthStart.toISOString(), '2026-04-30T16:00:00.000Z');
  assert.equal(receivedRange.nextMonthStart.toISOString(), '2026-05-31T16:00:00.000Z');
  assert.equal(receivedPendingLimit, 8);
  assert.equal(receivedCrawlLimit, 6);

  assert.deepEqual(overview, {
    pendingEvents: { total: 5, fromScheduled: 2 },
    publishedEvents: { total: 30, addedThisMonth: 4 },
    members: { total: 88, admins: 3 },
    pendingList: [
      {
        id: 101,
        name: '2026 臺北馬拉松',
        eventDate: '2026-12-20',
        county: '臺北市',
        source: 'SCHEDULED_CRAWL',
        submittedAt: '2026-05-09T08:00:00.000Z',
      },
      {
        id: 102,
        name: '2026 河濱路跑',
        eventDate: '2026-11-01',
        county: '新北市',
        source: 'MANUAL',
        submittedAt: '2026-05-08T12:30:00.000Z',
      },
    ],
    crawlLogs: [
      {
        id: 55,
        startedAt: '2026-05-09T02:00:00.000Z',
        trigger: 'MANUAL',
        operator: '系統管理員',
        status: 'SUCCESS',
        fetchedCount: 12,
        submittedCount: 3,
        failureReason: null,
      },
      {
        id: 54,
        startedAt: '2026-05-08T02:00:00.000Z',
        trigger: 'SCHEDULED',
        operator: null,
        status: 'FAILED',
        fetchedCount: 0,
        submittedCount: 0,
        failureReason: '連線逾時',
      },
    ],
  });
});

test('getOverview：空列表與零統計皆正常回傳', async () => {
  const service = new AdminOverviewService({
    nowFn: () => new Date('2026-05-10T00:00:00.000Z'),
    eventRepo: {
      async getAdminOverviewStats() {
        return {
          pendingTotal: 0,
          pendingFromScheduled: 0,
          publishedTotal: 0,
          publishedAddedThisMonth: 0,
        };
      },
      async findPendingEventsForOverview() {
        return [];
      },
    },
    userRepo: {
      async getMemberStats() {
        return { total: 0, admins: 0 };
      },
    },
    crawlJobRepo: {
      async findRecentCompletedCrawlJobs() {
        return [];
      },
    },
  });

  const overview = await service.getOverview();
  assert.deepEqual(overview, {
    pendingEvents: { total: 0, fromScheduled: 0 },
    publishedEvents: { total: 0, addedThisMonth: 0 },
    members: { total: 0, admins: 0 },
    pendingList: [],
    crawlLogs: [],
  });
});
