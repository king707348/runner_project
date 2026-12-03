/**
 * 將回應資料的欄位名稱轉成 camelCase。
 * 資料庫欄位為 snake_case（例如 created_at），原生 SQL 查詢或第三方資料可能直接帶出，
 * 統一在輸出前轉換，確保前端拿到的欄位一律是 camelCase。
 */

/**
 * 將單一名稱轉成 camelCase（例如 created_at、Created-At → createdAt）；已是 camelCase 則原樣回傳。
 * @param {string} key 欄位名稱
 * @returns {string}
 */
function toCamelCase(key) {
  if (!/[_\-\s]/.test(key)) return key;
  return key
    .toLowerCase()
    .replace(/^[_\-\s]+|[_\-\s]+$/g, '')
    .replace(/[_\-\s]+([a-z0-9])/g, (_, char) => char.toUpperCase());
}

/**
 * 是否為一般物件（排除 Date、Buffer、class 實例等，這些交給 JSON.stringify 自行處理）。
 * @param {*} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 遞迴將物件 / 陣列內所有欄位名稱轉成 camelCase，回傳新物件（不修改原資料）。
 * @param {*} value 任意資料
 * @returns {*}
 */
function camelizeKeys(value) {
  if (Array.isArray(value)) return value.map(camelizeKeys);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [toCamelCase(key), camelizeKeys(child)]),
  );
}

module.exports = { toCamelCase, camelizeKeys };
