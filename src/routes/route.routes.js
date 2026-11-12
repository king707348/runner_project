const express = require('express');
const RouteCrawlerAdapter = require('../services/routes/routeCrawlerAdapter');
const response = require('../utils/response');

const router = express.Router();

/**
 * GET /recommendations (掛載於 /api/v1/routes 或 /routes)
 * 依據縣市行政區或經緯度，取得推薦跑步路線清單（即時運算/快取，不落 DB）
 */
router.get('/recommendations', async (req, res, next) => {
  try {
    const { county, district, lat, lng, targetDistance, toleranceKm, limit } = req.query;

    const hasCounty = typeof county === 'string' && county.trim().length > 0;
    const hasLat = lat !== undefined && lat !== '';
    const hasLng = lng !== undefined && lng !== '';

    // 邊界檢查：county 與 lat+lng 二擇一
    if (!hasCounty && !(hasLat && hasLng)) {
      return response.fail(res, '請提供縣市（county）或提供經緯度座標（lat 與 lng）', 400, 'VALIDATION_ERROR');
    }

    let parsedLat;
    let parsedLng;
    if (hasLat || hasLng) {
      parsedLat = parseFloat(lat);
      parsedLng = parseFloat(lng);
      if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) {
        return response.fail(res, '經緯度格式錯誤，lat 與 lng 必須為有效數字', 400, 'VALIDATION_ERROR');
      }
    }

    let parsedTargetDistance;
    if (targetDistance !== undefined && targetDistance !== '') {
      parsedTargetDistance = parseFloat(targetDistance);
      if (Number.isNaN(parsedTargetDistance) || parsedTargetDistance <= 0) {
        return response.fail(res, '目標距離（targetDistance）必須為大於 0 之數字', 400, 'VALIDATION_ERROR');
      }
    }

    let parsedTolerance;
    if (toleranceKm !== undefined && toleranceKm !== '') {
      parsedTolerance = parseFloat(toleranceKm);
      if (Number.isNaN(parsedTolerance) || parsedTolerance < 0) {
        return response.fail(res, '容差範圍（toleranceKm）必須為大於等於 0 之數字', 400, 'VALIDATION_ERROR');
      }
    }

    let parsedLimit;
    if (limit !== undefined && limit !== '') {
      parsedLimit = parseInt(limit, 10);
      if (Number.isNaN(parsedLimit) || parsedLimit <= 0) {
        return response.fail(res, '回傳筆數（limit）必須為大於 0 之整數', 400, 'VALIDATION_ERROR');
      }
    }

    const clientId =
      req.headers['x-forwarded-for'] ||
      req.socket.remoteAddress ||
      'anonymous';

    const result = await RouteCrawlerAdapter.fetchRecommendations({
      county: hasCounty ? county.trim() : undefined,
      district: typeof district === 'string' ? district.trim() : undefined,
      lat: parsedLat,
      lng: parsedLng,
      targetDistance: parsedTargetDistance,
      toleranceKm: parsedTolerance,
      limit: parsedLimit,
      clientId,
    });

    return response.success(res, result);
  } catch (error) {
    if (error.code === 'RATE_LIMITED') {
      return response.fail(res, error.message || '查詢過於頻繁，每分鐘最多 5 次', 429, 'RATE_LIMITED');
    }

    if (error.code === 'ROUTE_SOURCE_TIMEOUT') {
      return response.fail(res, error.message || '路線外部來源連線逾時 (超過 10 秒)', 504, 'ROUTE_SOURCE_TIMEOUT');
    }

    next(error);
  }
});

module.exports = router;
