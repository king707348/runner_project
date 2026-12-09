const test = require('node:test');
const assert = require('node:assert/strict');
const { AdminOverviewService } = require('../../src/services/admin/adminOverview.service');

/** 建立記錄呼叫參數的假 repository */
function createFakeRepos() {
  const calls = { countEventsBy: [], countPublishedSince: [], findLatestPendingEvents: [], countUsers: [], findRecentCrawlJobs: [] };
  const eventRepo = {
    async countEventsBy(where) {
      calls.countEventsBy.push(where);
      if (where.status === 'PENDING' && where.source === 'SCHEDULED_CRAWL') return 4;
      if (where.status === 'PENDING') return 7;
      if (where.status === 'PUBLISHED') return 48;
      return 0;
    },
    async countPublishedSince(since) {
      calls.countPublishedSince.push(since);
      return 6;
    },
    async findLatestPendingEvents(limit) {
      calls.findLatestPendingEvents.push(limit);
      return [{
        id: '201',
        name: '2026 宜蘭冬山河路跑',
        eventDate: '2026-12-27',
        county: '宜蘭縣',
        source: 'SCHEDULED_CRAWL',
        submittedAt: new Date('2026-10-08T19:00:00Z'),
        status: 'PENDING',
      }];
    },
  };
  const userRepo = {
    async countUsers(where) {
      calls.countUsers.push(where);
      return where?.role === 'ADMIN' ? 3 : 1284;
    },
  };
  const crawlJobRepo = {
    async findRecentCrawlJobs(limit) {
      calls.findRecentCrawlJobs.push(limit);
      return [{
        id: '55',
        startedAt: new Date('2026-10-09T07:40:00Z'),
        trigger: 'MANUAL',
        operator: { nickname: '林管理' },
        status: 'FAILED',
        fetchedCount: 0,
        submittedCount: 0,
        failureReason: '連線逾時，未抓取任何活動',
      }];
    },
  };
  return { calls, eventRepo, userRepo, crawlJobRepo };
}

test('getOverview：組出總覽五大區塊', async () => {
  const { eventRepo, userRepo, crawlJobRepo } = createFakeRepos();
  const service = new AdminOverviewService({ eventRepo, userRepo, crawlJobRepo, todayFn: () => '2026-12-03' });

  assert.deepEqual(await service.getOverview(), {
    pendingEvents: { total: 7, fromScheduled: 4 },
    publishedEvents: { total: 48, addedThisMonth: 6 },
    members: { total: 1284, admins: 3 },
    pendingList: [{
      id: 201,
      name: '2026 宜蘭冬山河路跑',
      eventDate: '2026-12-27',
      county: '宜蘭縣',
      source: 'SCHEDULED_CRAWL',
      submittedAt: '2026-10-08T19:00:00.000Z',
    }],
    crawlLogs: [{
      id: 55,
      startedAt: '2026-10-09T07:40:00.000Z',
      trigger: 'MANUAL',
      operator: '林管理',
      status: 'FAILED',
      fetchedCount: 0,
      submittedCount: 0,
      failureReason: '連線逾時，未抓取任何活動',
    }],
  });
});

test('getOverview：本月以台灣時區月初起算，待審核取 4 筆、爬蟲紀錄取 6 筆', async () => {
  const { calls, eventRepo, userRepo, crawlJobRepo } = createFakeRepos();
  const service = new AdminOverviewService({ eventRepo, userRepo, crawlJobRepo, todayFn: () => '2026-12-03' });
  await service.getOverview();

  // 台灣 2026/12/01 00:00 = UTC 2026/11/30 16:00
  assert.equal(calls.countPublishedSince[0].toISOString(), '2026-11-30T16:00:00.000Z');
  assert.deepEqual(calls.findLatestPendingEvents, [4]);
  assert.deepEqual(calls.findRecentCrawlJobs, [6]);
  assert.deepEqual(calls.countUsers, [{}, { role: 'ADMIN' }]);
  assert.deepEqual(calls.countEventsBy, [
    { status: 'PENDING' },
    { status: 'PENDING', source: 'SCHEDULED_CRAWL' },
    { status: 'PUBLISHED' },
  ]);
});
