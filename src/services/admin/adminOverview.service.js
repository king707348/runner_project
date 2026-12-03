const { eventRepository, userRepository, crawlJobRepository } = require('../../repositories');
const { toIsoString } = require('../../mappers/user.mapper');
const { toCrawlLog } = require('../../mappers/event.mapper');
const { getTodayInTaipei } = require('../events/eventCrawler.service');

// 總覽頁顯示的待審核筆數與爬蟲紀錄筆數（對應圖稿【後台｜總覽】）
const PENDING_LIST_LIMIT = 4;
const CRAWL_LOG_LIMIT = 6;

/**
 * 後台總覽（A16）的業務邏輯。
 */
class AdminOverviewService {
  constructor({
    eventRepo = eventRepository,
    userRepo = userRepository,
    crawlJobRepo = crawlJobRepository,
    todayFn = getTodayInTaipei,
  } = {}) {
    this.eventRepo = eventRepo;
    this.userRepo = userRepo;
    this.crawlJobRepo = crawlJobRepo;
    this.todayFn = todayFn;
  }

  /**
   * 取得總覽數據：待審核數、已發布數、會員數、最新待審核清單、最近爬蟲紀錄。
   * @returns {Promise<object>} AdminOverview
   */
  async getOverview() {
    // 本月以台灣時區的月初 00:00 起算
    const monthStart = new Date(`${this.todayFn().slice(0, 7)}-01T00:00:00+08:00`);

    const [
      pendingTotal,
      pendingFromScheduled,
      publishedTotal,
      publishedThisMonth,
      memberTotal,
      adminTotal,
      pendingEvents,
      crawlJobs,
    ] = await Promise.all([
      this.eventRepo.countEventsBy({ status: 'PENDING' }),
      this.eventRepo.countEventsBy({ status: 'PENDING', source: 'SCHEDULED_CRAWL' }),
      this.eventRepo.countEventsBy({ status: 'PUBLISHED' }),
      this.eventRepo.countPublishedSince(monthStart),
      this.userRepo.countUsers({}),
      this.userRepo.countUsers({ role: 'ADMIN' }),
      this.eventRepo.findLatestPendingEvents(PENDING_LIST_LIMIT),
      this.crawlJobRepo.findRecentCrawlJobs(CRAWL_LOG_LIMIT),
    ]);

    return {
      pendingEvents: { total: pendingTotal, fromScheduled: pendingFromScheduled },
      publishedEvents: { total: publishedTotal, addedThisMonth: publishedThisMonth },
      members: { total: memberTotal, admins: adminTotal },
      pendingList: pendingEvents.map((event) => ({
        id: Number(event.id),
        name: event.name,
        eventDate: event.eventDate,
        county: event.county,
        source: event.source,
        submittedAt: toIsoString(event.submittedAt),
      })),
      crawlLogs: crawlJobs.map(toCrawlLog),
    };
  }
}

module.exports = {
  AdminOverviewService,
  adminOverviewService: new AdminOverviewService(),
};
