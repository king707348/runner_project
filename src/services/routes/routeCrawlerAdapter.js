const fs = require('fs');
const path = require('path');
const AppError = require('../../utils/app-error');
const logger = require('../../utils/logger');
const { haversineDistance } = require('./routeRecommendation.service');

let cachedCuratedRoutes = null;

function loadCuratedRoutes() {
  if (cachedCuratedRoutes && cachedCuratedRoutes.length > 0) {
    return cachedCuratedRoutes;
  }
  try {
    const dataPath = path.resolve(__dirname, 'data/curatedRoutes.json');
    if (fs.existsSync(dataPath)) {
      const raw = fs.readFileSync(dataPath, 'utf-8');
      cachedCuratedRoutes = JSON.parse(raw);
      return cachedCuratedRoutes;
    }
  } catch (err) {
    logger.warn({ err }, '讀取 curatedRoutes.json 失敗，使用備用資料集');
  }
  return null;
}

const FALLBACK_ROUTES = [
  {
    id: 'r_tp_001',
    name: '大佳河濱—美堤河濱水岸大道',
    distanceKm: 5.2,
    county: '臺北市',
    district: '中山區',
    surface: ['柏油路面', '自行車道'],
    start: { name: '大佳河濱公園', note: '濱江街基9號疏散門', lat: 25.0726, lng: 121.535 },
    end: { name: '美堤河濱公園', note: '美堤停車場旁碼頭', lat: 25.0786, lng: 121.556 },
    loop: false,
    path: [
      [25.0726, 121.535],
      [25.0745, 121.541],
      [25.0762, 121.5458],
      [25.0786, 121.556],
    ],
    coverUrl: '/images/cover-meadow.jpg',
    description: '沿著基隆河水岸一路奔馳，視野開闊，夜間可遠眺大直橋與美麗華摩天輪夜景，全程無任何紅綠燈干擾。',
    source: { name: '運動筆記跑步路線專區', url: 'https://running.biji.co/index.php?q=route' },
  },
  {
    id: 'r_tp_002',
    name: '大安森林公園環園綠蔭跑道',
    distanceKm: 4.95,
    county: '臺北市',
    district: '大安區',
    surface: ['紅土慢跑道', '高透水鋪面'],
    start: { name: '捷運大安森林公園站 2 號出口', note: '新生南路與信義路交叉口', lat: 25.0335, lng: 121.5358 },
    end: { name: '音樂台前林蔭廣場', note: '公園中央林蔭大道', lat: 25.0326, lng: 121.5368 },
    loop: true,
    path: [
      [25.0335, 121.5358],
      [25.0337, 121.5412],
      [25.029, 121.5416],
      [25.0286, 121.5354],
      [25.0335, 121.5358],
    ],
    coverUrl: '/images/cover-trees.jpg',
    description: '全段設有紅土慢跑鋪面與低眩光夜間安全照明，綠樹成蔭隔絕市區噪音，台北市最熱門的都會慢跑聖地。',
    source: { name: '運動筆記跑步路線專區', url: 'https://running.biji.co/index.php?q=route' },
  },
];

class RouteCrawlerAdapter {
  // 10 分鐘記憶體快取
  static memoryCache = new Map();
  static CACHE_TTL_MS = 10 * 60 * 1000;

  // 頻率限制記錄 (IP -> timestamps[])
  static rateLimitMap = new Map();
  static RATE_LIMIT_WINDOW_MS = 60 * 1000;
  static RATE_LIMIT_MAX = 5;

  /**
   * 清除快取 (供測試用)
   */
  static clearCache() {
    this.memoryCache.clear();
  }

  /**
   * 重設頻率限制計數 (供測試用)
   */
  static resetRateLimit() {
    this.rateLimitMap.clear();
  }

  /**
   * 檢查頻率限制：同一客戶端每分鐘最多 5 次
   * @param {string} clientId 客戶端識別標記 (如 IP 或使用者 ID)
   * @returns {boolean} 是否允許通過
   */
  static checkRateLimit(clientId = 'default') {
    const now = Date.now();
    const timestamps = this.rateLimitMap.get(clientId) || [];
    const validTimestamps = timestamps.filter((t) => now - t < this.RATE_LIMIT_WINDOW_MS);

    if (validTimestamps.length >= this.RATE_LIMIT_MAX) {
      return false;
    }

    validTimestamps.push(now);
    this.rateLimitMap.set(clientId, validTimestamps);
    return true;
  }

  /**
   * 依據地區或經緯度取得推薦跑步路線 (GET /routes/recommendations)
   * @param {Object} params
   * @param {string} [params.county] 縣市 (例如: "臺北市")
   * @param {string} [params.district] 行政區 (例如: "中山區")
   * @param {number} [params.lat] 使用者目前位置緯度
   * @param {number} [params.lng] 使用者目前位置經度
   * @param {number} [params.targetDistance=5.0] 目標距離 (預設 5 km)
   * @param {number} [params.toleranceKm=2.0] 容差範圍 (預設 ±2 km)
   * @param {number} [params.limit=4] 最多回傳筆數 (DoD 限制最多 4 筆)
   * @param {string} [params.clientId='anonymous'] 客戶端識別標記
   */
  static async fetchRecommendations({
    county,
    district,
    lat,
    lng,
    targetDistance = 5.0,
    toleranceKm = 2.0,
    limit = 4,
    clientId = 'anonymous',
  }) {
    // 1. 檢查頻率限制 (每分鐘最多 5 次)
    if (!this.checkRateLimit(clientId)) {
      throw new AppError('查詢過於頻繁，每分鐘最多 5 次', 429, 'RATE_LIMITED');
    }

    const normCounty = county ? county.trim() : '';
    const normDistrict = district ? district.trim() : '';
    const resolvedTarget = targetDistance != null ? Number(targetDistance) : 5.0;
    const resolvedTolerance = toleranceKm != null ? Number(toleranceKm) : 2.0;
    const resolvedLimit = limit != null ? Number(limit) : 4;
    const cacheKey = `${normCounty}_${normDistrict}_${lat != null ? Number(lat).toFixed(2) : ''}_${lng != null ? Number(lng).toFixed(2) : ''}_${resolvedTarget}_${resolvedTolerance}_${resolvedLimit}`;
    const now = Date.now();

    // 2. 檢查記憶體快取
    if (this.memoryCache.has(cacheKey)) {
      const cached = this.memoryCache.get(cacheKey);
      if (now - cached.timestamp < this.CACHE_TTL_MS) {
        return {
          origin: {
            county: normCounty || '目前位置',
            district: normDistrict,
          },
          cached: true,
          routes: cached.data,
        };
      }
      this.memoryCache.delete(cacheKey);
    }

    // 3. 執行路線推薦過濾與計算 (含 10 秒逾時保護)
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new AppError('路線外部來源連線逾時 (超過 10 秒)', 504, 'ROUTE_SOURCE_TIMEOUT'));
      }, 10000);
    });

    try {
      const computePromise = this._computeRecommendations({
        county: normCounty,
        district: normDistrict,
        lat: lat != null ? Number(lat) : undefined,
        lng: lng != null ? Number(lng) : undefined,
        targetDistance: resolvedTarget,
        toleranceKm: resolvedTolerance,
        limit: resolvedLimit,
      });

      const sortedRoutes = await Promise.race([computePromise, timeoutPromise]);

      // 4. 寫入快取
      this.memoryCache.set(cacheKey, {
        timestamp: now,
        data: sortedRoutes,
      });

      return {
        origin: {
          county: normCounty || '目前位置',
          district: normDistrict,
        },
        cached: false,
        routes: sortedRoutes,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 推薦運算核心
   */
  static async _computeRecommendations({ county, district, lat, lng, targetDistance, toleranceKm, limit }) {
    const curated = loadCuratedRoutes();
    const allRoutes = curated && curated.length > 0 ? curated : FALLBACK_ROUTES;

    let candidateRoutes = allRoutes;

    if (county) {
      const normalizedCounty = county.replace(/台/g, '臺');
      candidateRoutes = candidateRoutes.filter(
        (r) => r.county && (r.county.includes(normalizedCounty) || r.county.includes(county))
      );
    }

    if (candidateRoutes.length === 0) {
      return [];
    }

    // 若有目標距離，優先過濾容差範圍內的路線；若無符合則保留所有候選路線
    let filteredByDistance = candidateRoutes;
    if (targetDistance != null) {
      const resolvedTolerance = toleranceKm ?? 2.0;
      const withinTol = candidateRoutes.filter(
        (r) => Math.abs(r.distanceKm - targetDistance) <= resolvedTolerance
      );
      if (withinTol.length > 0) {
        filteredByDistance = withinTol;
      }
    }

    // 排序與標準化回傳
    return this._rankAndFormat(filteredByDistance, { district, targetDistance, lat, lng, limit });
  }

  /**
   * 排序並標準化為前端相容格式
   */
  static _rankAndFormat(routes, { district, targetDistance, lat, lng, limit }) {
    return routes
      .map((r) => {
        let distanceFromUser = null;
        if (lat != null && lng != null && r.start && r.start.lat != null && r.start.lng != null) {
          distanceFromUser = haversineDistance(lat, lng, r.start.lat, r.start.lng);
        }

        const distanceDiff = targetDistance ? Math.abs(r.distanceKm - targetDistance) : 0;
        const isSameDistrict = Boolean(district && r.district === district);

        // 判定 loop (起終點直線距離小於 0.2 km 即視為環線)
        let isLoop = false;
        if (r.loop !== undefined) {
          isLoop = Boolean(r.loop);
        } else if (r.start && r.end && r.start.lat != null && r.end.lat != null) {
          isLoop = haversineDistance(r.start.lat, r.start.lng, r.end.lat, r.end.lng) < 0.2;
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
              lat: (r.start && Number(r.start.lat)) || 0,
              lng: (r.start && Number(r.start.lng)) || 0,
            },
            end: {
              name: (r.end && r.end.name) || '終點',
              note: (r.end && r.end.note) || '',
              lat: (r.end && Number(r.end.lat)) || 0,
              lng: (r.end && Number(r.end.lng)) || 0,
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
      .sort((a, b) => {
        // 同行政區優先
        if (a.isSameDistrict !== b.isSameDistrict) {
          return a.isSameDistrict ? -1 : 1;
        }
        // 若有座標，距離使用者起點近的優先
        if (a.distanceFromUser !== null && b.distanceFromUser !== null) {
          return a.distanceFromUser - b.distanceFromUser;
        }
        // 依與目標距離差由小到大排序
        return a.distanceDiff - b.distanceDiff;
      })
      .slice(0, limit)
      .map((item) => item.route);
  }
}

module.exports = RouteCrawlerAdapter;
