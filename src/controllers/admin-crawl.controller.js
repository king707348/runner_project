const { eventCrawlerService } = require('../services/events/eventCrawler.service');
const response = require('../utils/response');
const AppError = require('../utils/app-error');
const { isPositiveInteger } = require('../utils/validators');

const MAX_CRAWL_ITEMS_LIMIT = 50;

/**
 * POST /admin/crawl-jobs
 * 管理者手動觸發賽事爬蟲並匯入 events table（一律未審核 PENDING）
 */
async function triggerManualCrawl(req, res, next) {
  try {
    let maxItems = 10;
    if (req.body?.maxItems !== undefined && req.body?.maxItems !== null && req.body?.maxItems !== '') {
      if (!isPositiveInteger(req.body.maxItems)) {
        throw new AppError('maxItems 必須為正整數', 400, 'VALIDATION_ERROR');
      }
      maxItems = Math.min(Number(req.body.maxItems), MAX_CRAWL_ITEMS_LIMIT);
    }

    const result = await eventCrawlerService.runManualCrawl({
      operator: req.user,
      maxItems,
    });

    return response.success(res, result, 201);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  triggerManualCrawl,
};
