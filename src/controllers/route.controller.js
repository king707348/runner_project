const { RouteRecommendationService } = require('../services/routes/routeRecommendation.service');
const AppError = require('../utils/app-error');
const response = require('../utils/response');
const { isNonEmptyString } = require('../utils/validators');

const VALIDATION_ERROR_CODE = 'VALIDATION_ERROR';
const MAX_RECOMMENDATION_LIMIT = 20;
const STRICT_DECIMAL_REGEX = /^-?\d+(\.\d+)?$/;
const STRICT_POSITIVE_INT_REGEX = /^[1-9]\d*$/;

/**
 * 嚴格解析一般十進位小數字串（拒絕 0x10、1e2 等格式），不合法時回傳 NaN。
 * @param {*} value
 * @returns {number}
 */
function parseStrictNumber(value) {
  if (!isNonEmptyString(value)) return NaN;
  const trimmed = value.trim();
  if (!STRICT_DECIMAL_REGEX.test(trimmed)) return NaN;
  return Number(trimmed);
}

/**
 * 嚴格解析正整數字串（拒絕 0x10、1e1、小數與 0），不合法時回傳 NaN。
 * @param {*} value
 * @returns {number}
 */
function parseStrictPositiveInt(value) {
  if (!isNonEmptyString(value)) return NaN;
  const trimmed = value.trim();
  if (!STRICT_POSITIVE_INT_REGEX.test(trimmed)) return NaN;
  return Number(trimmed);
}

/**
 * GET /routes/recommendations
 * 依據縣市行政區或經緯度，取得推薦跑步路線清單。
 */
function getRecommendations(req, res, next) {
  try {
    const { county, district, lat, lng, targetDistance, toleranceKm, limit } = req.query;

    const queryValues = { county, district, lat, lng, targetDistance, toleranceKm, limit };
    for (const [key, val] of Object.entries(queryValues)) {
      if (Array.isArray(val)) {
        throw new AppError(`查詢參數（${key}）不可重複提供`, 400, VALIDATION_ERROR_CODE);
      }
    }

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
      parsedLat = hasLat ? parseStrictNumber(lat) : NaN;
      parsedLng = hasLng ? parseStrictNumber(lng) : NaN;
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
      parsedTargetDistance = parseStrictNumber(targetDistance);
      if (!Number.isFinite(parsedTargetDistance) || parsedTargetDistance <= 0) {
        throw new AppError('目標距離（targetDistance）必須為大於 0 之數字', 400, VALIDATION_ERROR_CODE);
      }
    }

    let parsedTolerance;
    if (toleranceKm !== undefined && toleranceKm !== '') {
      parsedTolerance = parseStrictNumber(toleranceKm);
      if (!Number.isFinite(parsedTolerance) || parsedTolerance < 0) {
        throw new AppError('容差範圍（toleranceKm）必須為大於等於 0 之數字', 400, VALIDATION_ERROR_CODE);
      }
    }

    let parsedLimit;
    if (limit !== undefined && limit !== '') {
      parsedLimit = parseStrictPositiveInt(limit);
      if (
        !Number.isInteger(parsedLimit) ||
        parsedLimit < 1 ||
        parsedLimit > MAX_RECOMMENDATION_LIMIT
      ) {
        throw new AppError(
          `回傳筆數（limit）必須為 1～${MAX_RECOMMENDATION_LIMIT} 之整數`,
          400,
          VALIDATION_ERROR_CODE
        );
      }
    }

    const result = RouteRecommendationService.getRecommendations({
      county: hasCounty ? county.trim() : undefined,
      district: isNonEmptyString(district) ? district.trim() : undefined,
      lat: parsedLat,
      lng: parsedLng,
      targetDistance: parsedTargetDistance,
      toleranceKm: parsedTolerance,
      limit: parsedLimit,
    });

    return response.success(res, result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getRecommendations,
};
