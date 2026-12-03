/**
 * 賽事與爬蟲紀錄的輸出轉換：資料表 entity → 後台 API 回應格式（runner_frontend/src/types/index.ts）。
 * 一律經過這裡輸出，避免把 fingerprint、關聯物件等內部欄位回給前端。
 */
const { toIsoString } = require('./user.mapper');

/**
 * 將 TIME 欄位（HH:mm:ss）裁成前端使用的 HH:mm；空值回傳 null。
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function toHourMinute(value) {
  return value ? String(value).slice(0, 5) : null;
}

/**
 * 轉成後台賽事列表的單列格式。
 * @param {object} event events 資料表的 entity
 * @returns {{ id: number, name: string, category: string, eventDate: string, county: string,
 *   source: string, status: string, updatedAt: string | null, coverUrl: string }}
 */
function toAdminEventRow(event) {
  return {
    // PostgreSQL bigint 會以字串讀出，前端需要 number
    id: Number(event.id),
    name: event.name,
    category: event.category,
    eventDate: event.eventDate,
    county: event.county,
    source: event.source,
    status: event.status,
    updatedAt: toIsoString(event.updatedAt),
    coverUrl: event.coverUrl,
  };
}

/**
 * 轉成後台賽事單筆的完整格式（A18～A20 共用）。
 * @param {object} event events 資料表的 entity（需載入 updater 關聯才有 updatedBy）
 * @returns {object} AdminEventDetail
 */
function toAdminEventDetail(event) {
  return {
    id: Number(event.id),
    name: event.name,
    category: event.category,
    county: event.county,
    district: event.district ?? null,
    venue: event.venue,
    organizer: event.organizer,
    eventDate: event.eventDate,
    registrationStart: event.registrationStart ?? null,
    registrationEnd: event.registrationEnd,
    registrationUrl: event.registrationUrl,
    description: event.description ?? null,
    coverUrl: event.coverUrl,
    divisionName: event.divisionName ?? null,
    distanceKm: event.distanceKm,
    feeNtd: event.feeNtd ?? null,
    startTime: toHourMinute(event.startTime),
    status: event.status,
    source: event.source,
    sourceName: event.sourceName ?? null,
    sourceUrl: event.sourceUrl ?? null,
    submittedAt: toIsoString(event.submittedAt),
    publishedAt: toIsoString(event.publishedAt),
    updatedAt: toIsoString(event.updatedAt),
    // 最後更新者顯示暱稱；爬蟲匯入或使用者已刪除時為 null
    updatedBy: event.updater?.nickname ?? null,
  };
}

/**
 * 轉成後台總覽的爬蟲紀錄格式。
 * @param {object} job crawl_jobs 資料表的 entity（需載入 operator 關聯）
 * @returns {{ id: number, startedAt: string | null, trigger: string, operator: string | null,
 *   status: string, fetchedCount: number, submittedCount: number, failureReason: string | null }}
 */
function toCrawlLog(job) {
  return {
    id: Number(job.id),
    startedAt: toIsoString(job.startedAt),
    trigger: job.trigger,
    // 排程觸發或操作者已刪除時為 null
    operator: job.operator?.nickname ?? null,
    status: job.status,
    fetchedCount: job.fetchedCount,
    submittedCount: job.submittedCount,
    failureReason: job.failureReason ?? null,
  };
}

module.exports = { toAdminEventRow, toAdminEventDetail, toCrawlLog };
