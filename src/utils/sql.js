/**
 * SQL 查詢輔助工具。
 */

/**
 * 組出 LIKE / ILIKE「包含關鍵字」的參數值：先跳脫 \、%、_，再前後加上 %。
 * PostgreSQL 的 LIKE 預設以反斜線為跳脫字元，因此不需另外加 ESCAPE 子句。
 * 例如搜尋 "100%" 只會比對到含「100%」的資料，而不是所有以 100 開頭的資料。
 * @param {string} keyword 使用者輸入的關鍵字
 * @returns {string} 例如 "%100\\%%"
 */
function toContainsPattern(keyword) {
  return `%${String(keyword).replace(/[\\%_]/g, '\\$&')}%`;
}

module.exports = { toContainsPattern };
