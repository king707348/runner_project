const { eventRepository, userRepository, crawlJobRepository } = require('../repositories');

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 將日期轉為 ISO-8601 字串；空值回傳 null。
 * @param {Date | string | null | undefined} value
 * @returns {string | null}
 */
function toIsoString(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * 以 Asia/Taipei（UTC+08:00）計算指定時間所屬月份的起迄區間 [monthStart, nextMonthStart)。
 * @param {Date} [now=new Date()]
 * @returns {{monthStart: Date, nextMonthStart: Date}}
 */
function getTaipeiMonthRange(now = new Date()) {
  const shifted = new Date(now.getTime() + TAIPEI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();

  const monthStart = new Date(Date.UTC(year, month, 1) - TAIPEI_OFFSET_MS);
  const nextMonthStart = new Date(Date.UTC(year, month + 1, 1) - TAIPEI_OFFSET_MS);

  return { monthStart, nextMonthStart };
}

class AdminOverviewService {
  constructor({
    eventRepo = eventRepository,
    userRepo = userRepository,
    crawlJobRepo = crawlJobRepository,
    nowFn = () => new Date(),
  } = {}) {
    this.eventRepo = eventRepo;
    this.userRepo = userRepo;
    this.crawlJobRepo = crawlJobRepo;
    this.nowFn = nowFn;
  }

  /**
   * 彙整後台總覽統計數字、待審核賽事列表與近期爬蟲紀錄。
   * @param {{pendingLimit?: number, crawlLogLimit?: number}} [options]
   */
  async getOverview({ pendingLimit = 10, crawlLogLimit = 10 } = {}) {
    const { monthStart, nextMonthStart } = getTaipeiMonthRange(this.nowFn());

    const [eventStats, memberStats, pendingRows, crawlJobRows] = await Promise.all([
      this.eventRepo.getAdminOverviewStats({ monthStart, nextMonthStart }),
      this.userRepo.getMemberStats(),
      this.eventRepo.findPendingEventsForOverview(pendingLimit),
      this.crawlJobRepo.findRecentCompletedCrawlJobs(crawlLogLimit),
    ]);

    return {
      pendingEvents: {
        total: Number(eventStats.pendingTotal),
        fromScheduled: Number(eventStats.pendingFromScheduled),
      },
      publishedEvents: {
        total: Number(eventStats.publishedTotal),
        addedThisMonth: Number(eventStats.publishedAddedThisMonth),
      },
      members: {
        total: Number(memberStats.total),
        admins: Number(memberStats.admins),
      },
      pendingList: pendingRows.map((event) => ({
        id: Number(event.id),
        name: event.name,
        eventDate: event.eventDate,
        county: event.county,
        source: event.source,
        submittedAt: toIsoString(event.submittedAt ?? event.updatedAt),
      })),
      crawlLogs: crawlJobRows.map((job) => ({
        id: Number(job.id),
        startedAt: toIsoString(job.startedAt),
        trigger: job.trigger,
        operator: job.operator?.nickname ?? null,
        status: job.status,
        fetchedCount: Number(job.fetchedCount),
        submittedCount: Number(job.submittedCount),
        failureReason: job.failureReason ?? null,
      })),
    };
  }
}

module.exports = {
  AdminOverviewService,
  adminOverviewService: new AdminOverviewService(),
  getTaipeiMonthRange,
};
