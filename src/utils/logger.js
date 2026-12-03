const path = require('node:path');
const pino = require('pino');

const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

/** log 等級（空字串也視為未設定，因此用 || 而非 ??） */
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';

/** log 檔案存放目錄（可用 LOG_DIR 覆寫，預設為專案根目錄下的 logs/） */
const LOG_DIR = process.env.LOG_DIR ?? path.resolve(__dirname, '../../logs');

/** log 檔案保留天數 */
const LOG_RETENTION_DAYS = 7;

/** 每小時一個檔案；pino-roll 的 count 包含寫入中的檔案，所以 7 天 = 168 + 1 個檔案 */
const LOG_RETENTION_FILE_COUNT = LOG_RETENTION_DAYS * 24 + 1;

/**
 * 輸出到檔案的 transport：每小時輪替、只保留 7 天。
 * 檔名格式：logs/app.yyyy-MM-dd-HH.<序號>.log
 * @type {pino.TransportTargetOptions}
 */
const fileTarget = {
  target: 'pino-roll',
  // 多 target 時每個 target 預設等級為 info，需明確帶入才能讓 LOG_LEVEL=debug 生效
  level: LOG_LEVEL,
  options: {
    file: path.join(LOG_DIR, 'app'),
    frequency: 'hourly',
    // 使用 HH（24 小時制），避免 hh 在上午/下午產生相同檔名
    dateFormat: 'yyyy-MM-dd-HH',
    extension: '.log',
    mkdir: true,
    // removeOtherLogFiles：重啟後也會清除先前程序留下的舊檔，確保總數不超過上限
    limit: { count: LOG_RETENTION_FILE_COUNT, removeOtherLogFiles: true },
  },
};

/**
 * 輸出到終端機的 transport。
 * - 正式環境：單行 JSON 輸出到 stdout，方便 log 平台收集
 * - 開發環境：用 pino-pretty 輸出易讀格式
 * @type {pino.TransportTargetOptions}
 */
const consoleTarget = isProduction
  ? { target: 'pino/file', level: LOG_LEVEL, options: { destination: 1 } }
  : {
      target: 'pino-pretty',
      level: LOG_LEVEL,
      options: { translateTime: 'SYS:yyyy/mm/dd HH:MM:ss', ignore: 'pid,hostname' },
    };

/**
 * 全專案共用的 logger（pino）。
 * - 同時輸出到終端機與 logs/ 檔案（測試環境不輸出檔案）
 * - 等級由 LOG_LEVEL 控制（預設 info；測試可設 silent）
 */
const logger = pino({
  level: LOG_LEVEL,
  // 敏感欄位不寫入 log
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  ...(isTest ? {} : { transport: { targets: [consoleTarget, fileTarget] } }),
});

module.exports = logger;
