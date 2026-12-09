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

/** 報名截止前幾天內（含）標示為「即將截止」 */
const CLOSING_SOON_DAYS = 7;

/** 一天的毫秒數 */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 計算距離報名截止還有幾天（只比日期；截止當天為 0）。
 * @param {string} registrationEnd 報名截止日（YYYY-MM-DD）
 * @param {string} today 台灣時區的今天（YYYY-MM-DD，由 getTodayInTaipei 取得）
 * @returns {number}
 */
function daysUntilDeadline(registrationEnd, today) {
  // 兩個日期都以 UTC 00:00 解析，相減後必為整天數，不受伺服器時區影響
  return Math.round((Date.parse(`${registrationEnd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

/**
 * 報名狀態標籤：截止前 7 天內（含截止當天）為 CLOSING_SOON，其餘為 OPEN。
 * @param {number} days daysUntilDeadline 的結果
 * @returns {'OPEN'|'CLOSING_SOON'}
 */
function toRegistrationBadge(days) {
  return days <= CLOSING_SOON_DAYS ? 'CLOSING_SOON' : 'OPEN';
}

/**
 * 轉成前台賽事列表（A11）的卡片格式。
 * @param {object} event events 資料表的 entity
 * @param {string} today 台灣時區的今天（YYYY-MM-DD）
 * @returns {{ id: number, name: string, category: string, county: string, district: string | null,
 *   eventDate: string, registrationEnd: string, distanceKm: number, badge: string, coverUrl: string }}
 */
function toEventSummary(event, today) {
  return {
    id: Number(event.id),
    name: event.name,
    category: event.category,
    county: event.county,
    district: event.district ?? null,
    eventDate: event.eventDate,
    registrationEnd: event.registrationEnd,
    // 賽事維持單一組別，與後台 API 同名回傳 distanceKm
    distanceKm: event.distanceKm,
    badge: toRegistrationBadge(daysUntilDeadline(event.registrationEnd, today)),
    coverUrl: event.coverUrl,
  };
}

/**
 * 轉成前台賽事詳情（A12）格式；組別欄位與後台 A18 相同為平面欄位，不含狀態、來源等管理用欄位。
 * @param {object} event events 資料表的 entity
 * @param {string} today 台灣時區的今天（YYYY-MM-DD）
 * @returns {object} EventDetail
 */
function toEventDetail(event, today) {
  const days = daysUntilDeadline(event.registrationEnd, today);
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
    daysUntilDeadline: days,
    badge: toRegistrationBadge(days),
    registrationUrl: event.registrationUrl,
    description: event.description ?? null,
    coverUrl: event.coverUrl,
    divisionName: event.divisionName ?? null,
    distanceKm: event.distanceKm,
    feeNtd: event.feeNtd ?? null,
    startTime: toHourMinute(event.startTime),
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

module.exports = {
  toAdminEventRow,
  toAdminEventDetail,
  toCrawlLog,
  toEventSummary,
  toEventDetail,
  daysUntilDeadline,
  toRegistrationBadge,
};
