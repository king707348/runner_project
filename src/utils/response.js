/**
 * 統一回覆格式。
 *
 * 成功：{ success: true, data, meta? }（data 的欄位名稱一律轉成 camelCase）
 * 失敗：{ success: false, message, code? }（沒有錯誤代碼時省略 code）
 *
 * 賽事列表等需要分頁的 API，從資料庫取完資料後，請呼叫 paginated()。
 */
const { camelizeKeys } = require('./camel-case');

/**
 * 回覆一般成功結果。
 * @param {import('express').Response} res
 * @param {*} data 回傳資料
 * @param {number} [statusCode=200]
 */
function success(res, data = null, statusCode = 200) {
  return res.status(statusCode).json({ success: true, data: camelizeKeys(data) });
}

/**
 * 回覆分頁成功結果。
 * @param {import('express').Response} res
 * @param {Array} data 當頁資料
 * @param {{page: number, pageSize: number, total: number}} pagination 分頁資訊
 * @param {object} [extraMeta] 額外要合併進 meta 的欄位（例如後台列表的 statusCounts）
 */
function paginated(res, data, { page, pageSize, total }, extraMeta = {}) {
  return res.status(200).json({
    success: true,
    data: camelizeKeys(data),
    meta: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      ...extraMeta,
    },
  });
}

/**
 * 回覆失敗結果。
 * @param {import('express').Response} res
 * @param {string} message 錯誤訊息
 * @param {number} [statusCode=400]
 * @param {string} [code] 錯誤代碼；未提供時不輸出 code 欄位
 */
function fail(res, message, statusCode = 400, code) {
  return res.status(statusCode).json({ success: false, message, ...(code ? { code } : {}) });
}

module.exports = { success, paginated, fail };
