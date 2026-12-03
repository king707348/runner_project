/**
 * CORS 設定。
 *
 * 前端 axios 設定了 withCredentials: true，瀏覽器會拒絕 Access-Control-Allow-Origin: *，
 * 因此必須回傳「明確的來源」並加上 Access-Control-Allow-Credentials: true。
 *
 * CORS_ORIGIN 可設定：
 * - 逗號分隔的來源清單，例如 http://localhost:8080,https://pacer.example.com
 * - * 或未設定：允許任何來源（回傳請求本身的 Origin），僅建議本機開發使用
 */

/**
 * 解析 CORS_ORIGIN 環境變數。
 * @param {string | undefined} rawValue 環境變數原始值
 * @returns {true | string[]} true 代表允許任何來源；否則為允許的來源清單
 */
function parseAllowedOrigins(rawValue) {
  const value = (rawValue || '*').trim();
  if (value === '*') return true;
  return value
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

/**
 * 建立 cors 套件的設定物件。
 * @param {string | undefined} [rawValue=process.env.CORS_ORIGIN]
 * @returns {import('cors').CorsOptions}
 */
function buildCorsOptions(rawValue = process.env.CORS_ORIGIN) {
  return {
    // origin 為 true 時，cors 套件會把請求的 Origin 原樣回傳（而不是 *），才能搭配 credentials
    origin: parseAllowedOrigins(rawValue),
    credentials: true,
    // 讓前端可讀取 request id，方便回報問題時對照 log
    exposedHeaders: ['X-Request-Id'],
  };
}

module.exports = { parseAllowedOrigins, buildCorsOptions };
