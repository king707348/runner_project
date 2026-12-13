/**
 * 距離級距（左開右閉：min < distanceKm ≤ max；null 表示不設限）。
 * 半馬 21.0975 km、全馬 42.195 km 存入 numeric(6,2) 後為 21.10、42.20，分別落在 K11_21、K22_42。
 * A11 賽事篩選與 A13 賽事距離推薦共用此定義。
 */
const DISTANCE_BUCKETS = Object.freeze({
  LE_5K: Object.freeze({ min: null, max: 5 }),
  K6_10: Object.freeze({ min: 5, max: 10 }),
  K11_21: Object.freeze({ min: 10, max: 21.1 }),
  K22_42: Object.freeze({ min: 21.1, max: 42.2 }),
  ULTRA: Object.freeze({ min: 42.2, max: null }),
});

const DISTANCE_BUCKET_KEYS = Object.freeze(Object.keys(DISTANCE_BUCKETS));

module.exports = {
  DISTANCE_BUCKETS,
  DISTANCE_BUCKET_KEYS,
};
