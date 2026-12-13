const { DISTANCE_BUCKETS } = require('../../utils/distance-buckets');
const { getTaipeiWeekMondayMs } = require('./googleFit.client');

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const DEFAULT_WEEKS = 8;
const MIN_VALID_RUNS = 3;

const BUCKET_LABELS = Object.freeze({
  LE_5K: '5K 以下',
  K6_10: '10K',
  K11_21: '半馬',
  K22_42: '全馬',
  ULTRA: '超馬',
});

/**
 * 賽事距離推薦規則表（由高到低比對；平均週跑量與最長單次距離皆須達標）。
 * 每個規則對應相鄰的 1～2 個 DISTANCE_BUCKETS 級距。
 */
const RECOMMENDATION_TIERS = Object.freeze([
  { minAvgWeeklyKm: 60, minLongestRunKm: 30, buckets: ['K22_42', 'ULTRA'] },
  { minAvgWeeklyKm: 35, minLongestRunKm: 20, buckets: ['K11_21', 'K22_42'] },
  { minAvgWeeklyKm: 18, minLongestRunKm: 10, buckets: ['K6_10', 'K11_21'] },
  { minAvgWeeklyKm: 8, minLongestRunKm: 5, buckets: ['LE_5K', 'K6_10'] },
  { minAvgWeeklyKm: 0, minLongestRunKm: 0, buckets: ['LE_5K'] },
]);

function round1(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function safeNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function formatBucketsRangeLabel(buckets) {
  const valid = buckets.filter((b) => Object.hasOwn(DISTANCE_BUCKETS, b));
  if (valid.length === 0) return '';
  if (valid.length === 1) return BUCKET_LABELS[valid[0]];
  return `${BUCKET_LABELS[valid[0]]}～${BUCKET_LABELS[valid[valid.length - 1]]}`;
}

/**
 * 依近 N 個「已結束的完整週」（台北時區週一至週日，不含進行中的本週）之純跑步紀錄推薦適合的賽事距離級距。
 * @param {Array<{ startedAt: string, distanceKm: number, durationMin: number }>} runningSessions
 * @param {{ weeks?: number, now?: Date }} [options]
 */
function buildRaceRecommendation(runningSessions = [], { weeks = DEFAULT_WEEKS, now = new Date() } = {}) {
  const currentWeekMondayMs = getTaipeiWeekMondayMs(now.getTime());
  const windowEndMs = currentWeekMondayMs; // 不含進行中的本週
  const windowStartMs = currentWeekMondayMs - weeks * WEEK_MS;

  let totalKm = 0;
  let longestRunKm = 0;
  let validRunCount = 0;

  for (const session of Array.isArray(runningSessions) ? runningSessions : []) {
    const startMs = Date.parse(session?.startedAt || '');
    if (!Number.isFinite(startMs) || startMs < windowStartMs || startMs >= windowEndMs) {
      continue;
    }
    const distanceKm = safeNonNegative(session.distanceKm);
    const durationMin = safeNonNegative(session.durationMin);
    if (distanceKm < 1.0 || durationMin < 10) {
      continue;
    }

    validRunCount += 1;
    totalKm += distanceKm;
    if (distanceKm > longestRunKm) {
      longestRunKm = distanceKm;
    }
  }

  const avgWeeklyKm = round1(weeks > 0 ? totalKm / weeks : 0);
  const roundedLongestKm = round1(longestRunKm);

  if (validRunCount < MIN_VALID_RUNS) {
    return {
      distanceBuckets: [],
      basis: { weeks, avgWeeklyKm, longestRunKm: roundedLongestKm },
      message: `近 ${weeks} 個完整週僅有 ${validRunCount} 筆有效跑步紀錄（至少需 ${MIN_VALID_RUNS} 筆），累積更多跑步紀錄後即可提供賽事距離推薦`,
    };
  }

  const matchedTier = RECOMMENDATION_TIERS.find(
    (tier) => avgWeeklyKm >= tier.minAvgWeeklyKm && roundedLongestKm >= tier.minLongestRunKm,
  ) || RECOMMENDATION_TIERS[RECOMMENDATION_TIERS.length - 1];

  const distanceBuckets = matchedTier.buckets.filter((b) => Object.hasOwn(DISTANCE_BUCKETS, b));
  const label = formatBucketsRangeLabel(distanceBuckets);

  return {
    distanceBuckets,
    basis: { weeks, avgWeeklyKm, longestRunKm: roundedLongestKm },
    message: `近 ${weeks} 週平均週跑量 ${avgWeeklyKm} km、最長單次 ${roundedLongestKm} km，建議 ${label}`,
  };
}

module.exports = {
  DEFAULT_WEEKS,
  MIN_VALID_RUNS,
  RECOMMENDATION_TIERS,
  buildRaceRecommendation,
};
