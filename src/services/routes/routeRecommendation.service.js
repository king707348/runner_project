const fs = require('fs');
const path = require('path');

let cachedCuratedRoutes = null;
const DISTANCE_EPSILON = 1e-9;

/**
 * 統一將台灣行政區／縣市名稱中的「台」轉為「臺」並去除前後空白。
 * @param {string} [name]
 * @returns {string}
 */
function normalizeTaiwanName(name) {
  return name ? name.trim().replace(/台/g, '臺') : '';
}

/**
 * 將座標值轉為有限數字，缺漏或非法時回傳 null（保留合法的 0）。
 * @param {*} value
 * @returns {number|null}
 */
function toValidCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Haversine 公式計算地球兩點經緯度球面大圓距離 (公里)
 * @param {number} lat1 第一點緯度
 * @param {number} lon1 第一點經度
 * @param {number} lat2 第二點緯度
 * @param {number} lon2 第二點經度
 * @returns {number} 距離 (公里)
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const rawA =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const a = Math.min(1, Math.max(0, rawA));
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * 依據有序 GPS 座標節點計算累積總長度 (公里)
 * @param {Array<[number, number]>} coordinates 有序座標陣列 [[lat, lng], ...]
 * @returns {number} 精確至小數點後兩位之總公里數
 */
function calculatePathDistance(coordinates) {
  if (!coordinates || coordinates.length < 2) return 0;
  let totalKm = 0;
  for (let i = 0; i < coordinates.length - 1; i++) {
    const [lat1, lon1] = coordinates[i];
    const [lat2, lon2] = coordinates[i + 1];
    totalKm += haversineDistance(lat1, lon1, lat2, lon2);
  }
  return Number(totalKm.toFixed(2));
}

function loadCuratedRoutes() {
  if (cachedCuratedRoutes && cachedCuratedRoutes.length > 0) {
    return cachedCuratedRoutes;
  }

  const dataPath = path.resolve(__dirname, 'data/curatedRoutes.json');
  const raw = fs.readFileSync(dataPath, 'utf-8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`路線資料集為空或格式錯誤: ${dataPath}`);
  }
  cachedCuratedRoutes = parsed;
  return cachedCuratedRoutes;
}

class RouteRecommendationService {
  static memoryCache = new Map();
  static CACHE_TTL_MS = 10 * 60 * 1000;
  static MAX_CACHE_ENTRIES = 1000;
  static DEFAULT_SEARCH_RADIUS_KM = 30;

  static clearCache() {
    this.memoryCache.clear();
  }

  static _getFromCache(cacheKey, now) {
    if (!this.memoryCache.has(cacheKey)) {
      return null;
    }
    const entry = this.memoryCache.get(cacheKey);
    if (now - entry.timestamp >= this.CACHE_TTL_MS) {
      this.memoryCache.delete(cacheKey);
      return null;
    }
    // LRU：命中時移至最尾端
    this.memoryCache.delete(cacheKey);
    this.memoryCache.set(cacheKey, entry);
    return entry.data;
  }

  static _setInCache(cacheKey, data, now) {
    if (this.memoryCache.has(cacheKey)) {
      this.memoryCache.delete(cacheKey);
    }
    while (this.memoryCache.size >= this.MAX_CACHE_ENTRIES) {
      const oldestKey = this.memoryCache.keys().next().value;
      this.memoryCache.delete(oldestKey);
    }
    this.memoryCache.set(cacheKey, { timestamp: now, data });
  }

  /**
   * 依據地區或經緯度取得推薦跑步路線
   * @param {Object} params
   * @param {string} [params.county] 縣市 (例如: "臺北市")
   * @param {string} [params.district] 行政區 (例如: "文山區")
   * @param {number} [params.lat] 使用者目前位置緯度
   * @param {number} [params.lng] 使用者目前位置經度
   * @param {number} [params.targetDistance] 目標距離 (未提供時不依距離篩選)
   * @param {number} [params.toleranceKm=2.0] 容差範圍 (預設 ±2 km，搭配 targetDistance 使用)
   * @param {number} [params.limit=4] 最多回傳筆數
   * @param {number} [params.radiusKm=30] 經緯度查詢之最大搜尋半徑 (公里)
   */
  static getRecommendations({
    county,
    district,
    lat,
    lng,
    targetDistance,
    toleranceKm = 2.0,
    limit = 4,
    radiusKm = this.DEFAULT_SEARCH_RADIUS_KM,
  }) {
    const normCounty = normalizeTaiwanName(county);
    const normDistrict = normalizeTaiwanName(district);
    const hasCoords = lat != null && lng != null;
    const resolvedLat = hasCoords ? Number(lat) : null;
    const resolvedLng = hasCoords ? Number(lng) : null;
    const resolvedTarget = targetDistance != null ? Number(targetDistance) : null;
    const resolvedTolerance = toleranceKm != null ? Number(toleranceKm) : 2.0;
    const resolvedLimit = limit != null ? Number(limit) : 4;
    const resolvedRadius = radiusKm != null ? Number(radiusKm) : this.DEFAULT_SEARCH_RADIUS_KM;

    const origin = {
      county: normCounty || null,
      district: normDistrict || null,
      lat: resolvedLat,
      lng: resolvedLng,
    };

    const cacheKey = JSON.stringify([
      normCounty,
      normDistrict,
      hasCoords ? resolvedLat.toFixed(4) : null,
      hasCoords ? resolvedLng.toFixed(4) : null,
      resolvedTarget,
      resolvedTolerance,
      resolvedLimit,
      resolvedRadius,
    ]);
    const now = Date.now();

    const cachedRoutes = this._getFromCache(cacheKey, now);
    if (cachedRoutes !== null) {
      return {
        origin,
        cached: true,
        routes: cachedRoutes,
      };
    }

    const sortedRoutes = this._computeRecommendations({
      county: normCounty,
      district: normDistrict,
      lat: resolvedLat,
      lng: resolvedLng,
      targetDistance: resolvedTarget,
      toleranceKm: resolvedTolerance,
      limit: resolvedLimit,
      radiusKm: resolvedRadius,
    });

    this._setInCache(cacheKey, sortedRoutes, now);

    return {
      origin,
      cached: false,
      routes: sortedRoutes,
    };
  }

  static _computeRecommendations({
    county,
    district,
    lat,
    lng,
    targetDistance,
    toleranceKm,
    limit,
    radiusKm,
  }) {
    let candidateRoutes = loadCuratedRoutes();

    if (county) {
      candidateRoutes = candidateRoutes.filter(
        (r) => r.county && normalizeTaiwanName(r.county) === county
      );
    }

    if (targetDistance != null) {
      const resolvedTolerance = toleranceKm ?? 2.0;
      candidateRoutes = candidateRoutes.filter(
        (r) => Math.abs(r.distanceKm - targetDistance) <= resolvedTolerance + DISTANCE_EPSILON
      );
    }

    if (candidateRoutes.length === 0) {
      return [];
    }

    return this._rankAndFormat(candidateRoutes, {
      district,
      targetDistance,
      lat,
      lng,
      limit,
      radiusKm,
    });
  }

  static _rankAndFormat(routes, { district, targetDistance, lat, lng, limit, radiusKm }) {
    const hasCoords = lat != null && lng != null;

    const mapped = routes
      .map((r) => {
        const startLat = toValidCoord(r.start?.lat);
        const startLng = toValidCoord(r.start?.lng);
        const endLat = toValidCoord(r.end?.lat);
        const endLng = toValidCoord(r.end?.lng);

        let distanceFromUser = null;
        if (hasCoords && startLat !== null && startLng !== null) {
          distanceFromUser = haversineDistance(lat, lng, startLat, startLng);
        }

        const distanceDiff = targetDistance != null ? Math.abs(r.distanceKm - targetDistance) : 0;
        const isSameDistrict = Boolean(
          district && r.district && normalizeTaiwanName(r.district) === district
        );

        let isLoop = false;
        if (r.loop !== undefined) {
          isLoop = Boolean(r.loop);
        } else if (startLat !== null && startLng !== null && endLat !== null && endLng !== null) {
          isLoop = haversineDistance(startLat, startLng, endLat, endLng) < 0.2;
        }

        return {
          route: {
            id: String(r.id),
            name: String(r.name),
            distanceKm: Number(r.distanceKm),
            county: String(r.county || ''),
            district: String(r.district || ''),
            surface: Array.isArray(r.surface) ? r.surface : ['一般路面'],
            start: {
              name: (r.start && r.start.name) || '起點',
              note: (r.start && r.start.note) || '',
              lat: startLat,
              lng: startLng,
            },
            end: {
              name: (r.end && r.end.name) || '終點',
              note: (r.end && r.end.note) || '',
              lat: endLat,
              lng: endLng,
            },
            loop: isLoop,
            path: Array.isArray(r.path) ? r.path : [],
            description: String(r.description || ''),
            coverUrl: String(r.coverUrl || '/images/cover-meadow.jpg'),
            source: {
              name: (r.source && r.source.name) || '運動筆記跑步路線專區',
              url: (r.source && r.source.url) || 'https://running.biji.co/index.php?q=route',
            },
          },
          distanceFromUser,
          distanceDiff,
          isSameDistrict,
        };
      })
      .filter((item) => {
        if (!hasCoords) return true;
        return item.distanceFromUser !== null && item.distanceFromUser <= radiusKm;
      });

    return mapped
      .sort((a, b) => {
        if (a.isSameDistrict !== b.isSameDistrict) {
          return a.isSameDistrict ? -1 : 1;
        }
        if (
          a.distanceFromUser !== null &&
          b.distanceFromUser !== null &&
          a.distanceFromUser !== b.distanceFromUser
        ) {
          return a.distanceFromUser - b.distanceFromUser;
        }
        return a.distanceDiff - b.distanceDiff;
      })
      .slice(0, limit)
      .map((item) => item.route);
  }
}

module.exports = {
  RouteRecommendationService,
  haversineDistance,
  calculatePathDistance,
  normalizeCounty: normalizeTaiwanName,
  normalizeTaiwanName,
  toValidCoord,
};
