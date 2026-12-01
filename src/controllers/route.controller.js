const RouteCrawlerAdapter = require('../services/routes/routeCrawlerAdapter');
const AppError = require('../utils/app-error');
const response = require('../utils/response');
const { isNonEmptyString, isPositiveInteger } = require('../utils/validators');

const VALIDATION_ERROR_CODE = 'VALIDATION_ERROR';
const MAX_RECOMMENDATION_LIMIT = 20;

/**
 * 解析非空字串為有限數字，不合法時回傳 NaN。
 * @param {*} value
 * @returns {number}
 */
function parseFiniteNumber(value) {
  return isNonEmptyString(value) ? Number(value) : NaN;
}

/**
 * GET /api/v1/routes/recommendations (及 /routes/recommendations)
 * 依據縣市行政區或經緯度，取得推薦跑步路線清單。
 */
async function getRecommendations(req, res, next) {
  try {
    const { county, district, lat, lng, targetDistance, toleranceKm, limit } = req.query;

    const hasCounty = isNonEmptyString(county);
    const hasLat = lat !== undefined && lat !== '';
    const hasLng = lng !== undefined && lng !== '';

    if (!hasCounty && !(hasLat && hasLng)) {
      throw new AppError(
        '請提供縣市（county）或提供經緯度座標（lat 與 lng）',
        400,
        VALIDATION_ERROR_CODE
      );
    }

    let parsedLat;
    let parsedLng;
    if (hasLat || hasLng) {
      parsedLat = hasLat ? parseFiniteNumber(lat) : NaN;
      parsedLng = hasLng ? parseFiniteNumber(lng) : NaN;
      const isValidLat = Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90;
      const isValidLng = Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180;

      if (!isValidLat || !isValidLng) {
        throw new AppError(
          '經緯度格式錯誤，lat 須介於 -90～90、lng 須介於 -180～180',
          400,
          VALIDATION_ERROR_CODE
        );
      }
    }

    let parsedTargetDistance;
    if (targetDistance !== undefined && targetDistance !== '') {
      parsedTargetDistance = parseFiniteNumber(targetDistance);
      if (!Number.isFinite(parsedTargetDistance) || parsedTargetDistance <= 0) {
        throw new AppError('目標距離（targetDistance）必須為大於 0 之數字', 400, VALIDATION_ERROR_CODE);
      }
    }

    let parsedTolerance;
    if (toleranceKm !== undefined && toleranceKm !== '') {
      parsedTolerance = parseFiniteNumber(toleranceKm);
      if (!Number.isFinite(parsedTolerance) || parsedTolerance < 0) {
        throw new AppError('容差範圍（toleranceKm）必須為大於等於 0 之數字', 400, VALIDATION_ERROR_CODE);
      }
    }

    let parsedLimit;
    if (limit !== undefined && limit !== '') {
      if (!isNonEmptyString(limit) || !isPositiveInteger(limit)) {
        throw new AppError('回傳筆數（limit）必須為大於 0 之整數', 400, VALIDATION_ERROR_CODE);
      }
      parsedLimit = Math.min(Number(limit), MAX_RECOMMENDATION_LIMIT);
    }

    const clientId =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      'anonymous';

    const result = await RouteCrawlerAdapter.fetchRecommendations({
      county: hasCounty ? county.trim() : undefined,
      district: isNonEmptyString(district) ? district.trim() : undefined,
      lat: parsedLat,
      lng: parsedLng,
      targetDistance: parsedTargetDistance,
      toleranceKm: parsedTolerance,
      limit: parsedLimit,
      clientId,
    });

    return response.success(res, result);
  } catch (err) {
    if (err.code === 'ROUTE_SOURCE_TIMEOUT') {
      return response.fail(
        res,
        err.message || '路線外部來源連線逾時 (超過 10 秒)',
        504,
        'ROUTE_SOURCE_TIMEOUT'
      );
    }
    return next(err);
  }
}

module.exports = {
  getRecommendations,
};
