/**
 * 路線推薦純計算服務 (Route Recommendation Service)
 * 包含 Haversine 經緯度距離計算與有序 GPS 節點路徑總長計算。
 */

/**
 * Haversine 公式計算地球兩點經緯度球面大圓距離 (公里)
 * @param {number} lat1 第一點緯度
 * @param {number} lon1 第一點經度
 * @param {number} lat2 第二點緯度
 * @param {number} lon2 第二點經度
 * @returns {number} 距離 (公里)
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // 地球半徑 (km)
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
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

module.exports = {
  haversineDistance,
  calculatePathDistance,
};
