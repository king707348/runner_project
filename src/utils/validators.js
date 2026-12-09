/**
 * 常用格式檢查工具。
 */

/**
 * 是否為「有內容」的字串（排除 null、數字、空字串、純空白）。
 * @param {*} value
 * @returns {boolean}
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * 密碼規則：8～72 字，至少包含一個英文字母與一個數字。
 * @param {*} value
 * @returns {boolean}
 */
function isValidPassword(value) {
  return typeof value === 'string'
    && value.length >= 8
    && value.length <= 72
    && /[A-Za-z]/.test(value)
    && /\d/.test(value);
}

/** 暱稱長度限制（與前端 SignupView / ProfileView 一致） */
const NICKNAME_MIN_LENGTH = 2;
const NICKNAME_MAX_LENGTH = 20;

/**
 * 暱稱規則：去除前後空白後 2～20 字。
 * @param {*} value
 * @returns {boolean}
 */
function isValidNickname(value) {
  if (typeof value !== 'string') return false;
  const { length } = value.trim();
  return length >= NICKNAME_MIN_LENGTH && length <= NICKNAME_MAX_LENGTH;
}

/**
 * 是否為正整數（接受 "3" 這種數字字串，方便檢查 query string）。
 * @param {*} value
 * @returns {boolean}
 */
function isPositiveInteger(value) {
  const num = Number(value);
  return value !== '' && value !== null && Number.isInteger(num) && num > 0;
}

/**
 * 是否為有效的日期字串（例如 2026-11-10）。
 * @param {*} value
 * @returns {boolean}
 */
function isValidDate(value) {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

/**
 * 是否為真實存在的 YYYY-MM-DD 日期（例如 2026-02-30 會回傳 false）。
 * isValidDate 依賴 Date.parse，會把不存在的日期進位，寫入 DB 前需用此函式嚴格檢查。
 * @param {*} value
 * @returns {boolean}
 */
function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 是否為 UUID。
 * @param {*} value
 * @returns {boolean}
 */
function isUuid(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

/**
 * 解析 query 的分頁參數，不合法時使用預設值，並限制每頁上限。
 * @param {{page?: string, pageSize?: string}} query
 * @param {{defaultPageSize?: number, maxPageSize?: number}} [options]
 * @returns {{page: number, pageSize: number, offset: number}}
 */
function parsePagination(query = {}, options = {}) {
  const { defaultPageSize = 6, maxPageSize = 50 } = options;
  const page = isPositiveInteger(query.page) ? Number(query.page) : 1;
  const rawSize = isPositiveInteger(query.pageSize)
    ? Number(query.pageSize)
    : defaultPageSize;
  const pageSize = Math.min(rawSize, maxPageSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

module.exports = {
  isNonEmptyString,
  isValidPassword,
  NICKNAME_MIN_LENGTH,
  NICKNAME_MAX_LENGTH,
  isValidNickname,
  isPositiveInteger,
  isValidDate,
  isValidDateOnly,
  isUuid,
  parsePagination,
};
