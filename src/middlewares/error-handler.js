const { fail } = require('../utils/response');
const logger = require('../utils/logger');

/** 非 AppError（例如 express.json 解析失敗）時，依狀態碼給前端一個預設的錯誤代碼 */
const DEFAULT_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
};

/**
 * 全域錯誤處理（必須有 4 個參數 Express 才會視為錯誤處理 middleware）。
 * 必須註冊在 404 之後、所有 middleware 的最後面。
 */
function errorHandler(err, req, res, next) {
  // 回應已送出一半時，交給 Express 預設處理
  if (res.headersSent) {
    return next(err);
  }

  // AppError 或套件（如 express.json 解析失敗）帶的 4xx 狀態碼
  const statusCode = err.statusCode || err.status || 500;
  const isClientError = statusCode >= 400 && statusCode < 500;
  const isAppError = err.name === 'AppError';

  if (!isClientError) {
    // 優先用 req.log，log 會帶有 request id
    (req.log || logger).error({ err }, '未預期的伺服器錯誤');
    // 5xx 不把內部訊息與錯誤代號暴露給前端
    return fail(res, '伺服器發生錯誤，請稍後再試', 500, 'INTERNAL_ERROR');
  }

  // 只有自行定義的 AppError 才回傳自訂訊息與 code，避免洩漏資料庫等內部錯誤代號
  const message = isAppError ? err.message : '請求格式錯誤';
  const code = (isAppError && err.code) || DEFAULT_CODES[statusCode] || 'BAD_REQUEST';
  const fields = isAppError ? err.fields : undefined;
  return fail(res, message, statusCode, code, fields);
}

module.exports = errorHandler;
