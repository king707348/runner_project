const express = require('express');
const { rateLimit, MemoryStore } = require('express-rate-limit');
const { getRecommendations } = require('../controllers/route.controller');
const response = require('../utils/response');

const RECOMMENDATION_RATE_LIMIT_MAX = 60;
const RECOMMENDATION_RATE_LIMIT_WINDOW_MS = 60 * 1000;

const recommendationRateLimitStore = new MemoryStore();

const recommendationRateLimiter = rateLimit({
  windowMs: RECOMMENDATION_RATE_LIMIT_WINDOW_MS,
  limit: RECOMMENDATION_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  store: recommendationRateLimitStore,
  handler: (_req, res) =>
    response.fail(
      res,
      `查詢過於頻繁，每分鐘最多 ${RECOMMENDATION_RATE_LIMIT_MAX} 次`,
      429,
      'RATE_LIMITED'
    ),
});

const router = express.Router();

/**
 * GET /routes/recommendations
 * 依據縣市行政區或經緯度，取得推薦跑步路線清單（即時運算/快取，不落 DB）
 */
router.get('/recommendations', recommendationRateLimiter, getRecommendations);

router.resetRateLimit = () => recommendationRateLimitStore.resetAll();
router.RATE_LIMIT_MAX = RECOMMENDATION_RATE_LIMIT_MAX;

module.exports = router;
