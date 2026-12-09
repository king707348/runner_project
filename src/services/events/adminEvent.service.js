const { randomUUID } = require('node:crypto');
const { eventRepository } = require('../../repositories/event.repository');
const { s3StorageService, inferExtension } = require('../storage/s3.service');
const { EventSchema } = require('../../../db/entities');
const AppError = require('../../utils/app-error');
const {
  isNonEmptyString,
  isPositiveInteger,
  isValidDateOnly,
  parsePagination,
} = require('../../utils/validators');
const { toAdminEventRow, toAdminEventDetail } = require('../../mappers/event.mapper');
const { toIsoString } = require('../../mappers/user.mapper');
const { getTodayInTaipei } = require('./eventCrawler.service');

// 手動新增時未提供封面所使用的預設圖（與前端 mock 一致）
const DEFAULT_COVER_URL = '/images/cover-meadow.jpg';

// 賽事分類與來源的允許值直接取自 entity 定義，避免重複維護
const EVENT_CATEGORIES = EventSchema.options.columns.category.enum;
const EVENT_SOURCES = EventSchema.options.columns.source.enum;

// 後台列表可篩選的狀態（CANCELLED 視為已刪除，不開放查詢）
const ADMIN_LIST_STATUSES = ['PENDING', 'PUBLISHED', 'REJECTED', 'CLOSED'];

// 可編輯內容的狀態（對應前端【活動編輯與審核】與【編輯已發布活動】兩種頁面）
const EDITABLE_STATUSES = ['PENDING', 'PUBLISHED'];

// 狀態機：目前狀態 → 允許變更成的狀態（未列出的狀態不可再變更）
const STATUS_TRANSITIONS = {
  PENDING: ['PUBLISHED', 'REJECTED'],
  PUBLISHED: ['CLOSED'],
};

// A21 可指定的目標狀態
const TARGET_STATUSES = ['PUBLISHED', 'REJECTED', 'CLOSED'];

// 封面上傳限制：只收 JPG / PNG、最大 5MB，上傳網址 300 秒後失效
const COVER_CONTENT_TYPES = ['image/jpeg', 'image/png'];
const COVER_MAX_BYTES = 5 * 1024 * 1024;
const COVER_UPLOAD_EXPIRES_IN = 300;

// 文字欄位：[欄位, 中文名稱, DB 長度上限]，順序即檢查順序
const TEXT_LENGTH_LIMITS = [
  ['name', '活動名稱', 150],
  ['county', '縣市', 30],
  ['district', '鄉鎮區', 30],
  ['venue', '集合地點', 150],
  ['organizer', '主辦單位', 150],
  ['registrationUrl', '官方報名連結', 500],
  ['coverUrl', '封面圖片網址', 500],
  ['divisionName', '組別名稱', 100],
];

const START_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// 封面網址只接受 https:// 外部圖片（含 S3 與爬蟲上傳 S3 失敗時保留的原始網址）或 /images/ 開頭的站內預設圖，
// 前台會直接放進 <img src>，擋下 javascript:、data:、http:// 等其他寫法
const SITE_IMAGE_PATTERN = /^\/images\/[\w.-]+(\/[\w.-]+)*$/;

// 賽事 id 為 PostgreSQL bigint：十進位、不可有前導 0，且不超過上限
const BIGINT_ID_PATTERN = /^[1-9]\d{0,18}$/;
const BIGINT_MAX = 9223372036854775807n;

// 數值欄位的資料庫範圍：distance_km numeric(6,2)、fee_ntd int
const DISTANCE_KM_MIN = 0.01;
const DISTANCE_KM_MAX = 9999.99;
const FEE_NTD_MAX = 2147483647;

/**
 * 丟出欄位驗證錯誤（錯誤格式維持 { success, message, code }，不帶 fields）。
 * @param {string} message
 */
function throwValidation(message) {
  throw new AppError(message, 400, 'VALIDATION_ERROR');
}

/**
 * 是否為「未填」：undefined、null 或只含空白的字串（表單清空欄位時會送空字串）。
 * @param {*} value
 * @returns {boolean}
 */
function isBlank(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * 數值欄位轉換：只接受數字或數字字串，布林、物件等其他型別一律回傳 NaN（避免 true 被轉成 1）。
 * @param {*} value
 * @returns {number}
 */
function toNumberOrNaN(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

/**
 * 選填字串：未填回傳 null，否則去除前後空白。
 * @param {*} value
 * @returns {string|null}
 */
function optionalText(value) {
  return isBlank(value) ? null : String(value).trim();
}

/**
 * 是否為可放進 <img src> 的封面網址：https:// 開頭且可解析的網址，或 /images/ 開頭的站內圖片路徑。
 * @param {string} value 已去除前後空白的網址
 * @returns {boolean}
 */
function isValidCoverUrl(value) {
  if (SITE_IMAGE_PATTERN.test(value)) return !value.split('/').includes('..');
  if (!value.startsWith('https://') || /\s/.test(value)) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 檢查路徑參數的賽事 id，避免把非法值傳進 TypeORM 查詢造成 500。
 * @param {*} id
 * @returns {string} 原始 id 字串
 */
function parseEventId(id) {
  // 只接受十進位正整數且不超過 PostgreSQL bigint 上限（1.0、1e3、0x1F 等寫法會讓 DB 報錯成 500）
  const text = typeof id === 'string' ? id : String(id ?? '');
  if (!BIGINT_ID_PATTERN.test(text) || BigInt(text) > BIGINT_MAX) {
    throwValidation('賽事編號格式錯誤');
  }
  return String(id);
}

/**
 * 驗證並正規化手動新增 / 編輯賽事的欄位（A19、A20 共用）。
 * 依序檢查：必填 → 格式 → 日期先後 → 長度，遇到第一個錯誤就中止。
 * @param {object} body request body
 * @returns {object} 可直接寫入 events 的欄位（不含 status、source 等系統欄位）
 */
function validateEventPayload(body) {
  const data = body && typeof body === 'object' ? body : {};

  // 1. 必填欄位
  if (!isNonEmptyString(data.name)) throwValidation('請輸入活動名稱');
  if (!EVENT_CATEGORIES.includes(data.category)) throwValidation('請選擇有效的賽事分類');
  if (!isNonEmptyString(data.county)) throwValidation('請選擇縣市');
  if (!isNonEmptyString(data.district)) throwValidation('請選擇鄉鎮區');
  if (!isNonEmptyString(data.venue)) throwValidation('請輸入集合地點');
  if (!isNonEmptyString(data.organizer)) throwValidation('請輸入主辦單位');
  if (!isValidDateOnly(data.eventDate)) throwValidation('請輸入有效的活動日期');
  if (!isValidDateOnly(data.registrationEnd)) throwValidation('請輸入有效的報名截止日期');
  if (!isNonEmptyString(data.registrationUrl) || !data.registrationUrl.trim().startsWith('https://')) {
    throwValidation('請輸入以 https:// 開頭的有效網址');
  }
  const distanceKm = toNumberOrNaN(data.distanceKm);
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) throwValidation('請輸入大於 0 的距離（公里）');
  // distance_km 為 numeric(6,2)：小於 0.01 會被存成 0，超過 9999.99 會溢位
  if (distanceKm < DISTANCE_KM_MIN || distanceKm > DISTANCE_KM_MAX) throwValidation('距離須介於 0.01 至 9999.99 公里');

  // 2. 選填欄位格式
  const registrationStart = optionalText(data.registrationStart);
  if (registrationStart !== null && !isValidDateOnly(registrationStart)) {
    throwValidation('請輸入有效的報名開始日期');
  }
  const feeNtd = isBlank(data.feeNtd) ? null : toNumberOrNaN(data.feeNtd);
  if (feeNtd !== null && (!Number.isInteger(feeNtd) || feeNtd < 0)) {
    throwValidation('報名費須為 0 以上的整數');
  }
  // fee_ntd 為 int，超過上限會溢位
  if (feeNtd !== null && feeNtd > FEE_NTD_MAX) throwValidation('報名費不可超過 2147483647 元');
  const startTime = optionalText(data.startTime);
  if (startTime !== null && !START_TIME_PATTERN.test(startTime)) {
    throwValidation('起跑時間格式須為 HH:mm');
  }
  const coverUrl = optionalText(data.coverUrl);
  if (coverUrl !== null && !isValidCoverUrl(coverUrl)) {
    throwValidation('封面圖片網址須以 https:// 或 /images/ 開頭');
  }

  // 3. 日期先後：報名開始 ≤ 報名截止 ≤ 活動日期（YYYY-MM-DD 可直接以字串比較）
  if (registrationStart !== null && registrationStart > data.registrationEnd) {
    throwValidation('報名開始日期不可晚於報名截止日期');
  }
  if (data.registrationEnd > data.eventDate) {
    throwValidation('報名截止日期不可晚於活動日期');
  }

  const normalized = {
    name: data.name.trim(),
    category: data.category,
    county: data.county.trim(),
    district: data.district.trim(),
    venue: data.venue.trim(),
    organizer: data.organizer.trim(),
    eventDate: data.eventDate,
    registrationStart,
    registrationEnd: data.registrationEnd,
    registrationUrl: data.registrationUrl.trim(),
    description: optionalText(data.description),
    coverUrl: coverUrl ?? DEFAULT_COVER_URL,
    divisionName: optionalText(data.divisionName),
    distanceKm,
    feeNtd,
    startTime,
  };

  // 4. 長度不可超過 DB 欄位上限，避免寫入時變成 500
  for (const [field, label, max] of TEXT_LENGTH_LIMITS) {
    if (normalized[field] !== null && normalized[field].length > max) {
      throwValidation(`${label}不可超過 ${max} 字`);
    }
  }

  return normalized;
}

/**
 * 後台賽事管理（A17～A23）的業務邏輯。
 */
class AdminEventService {
  constructor({
    eventRepo = eventRepository,
    s3Service = s3StorageService,
    nowFn = () => new Date(),
    todayFn = getTodayInTaipei,
  } = {}) {
    this.eventRepo = eventRepo;
    this.s3Service = s3Service;
    this.nowFn = nowFn;
    this.todayFn = todayFn;
  }

  /**
   * 查詢未取消的賽事；不存在或已取消（CANCELLED）一律視為找不到。
   * @param {*} id 路徑參數
   * @returns {Promise<object>} 賽事 entity
   */
  async findActiveEvent(id) {
    const event = await this.eventRepo.findEventById(parseEventId(id));
    if (!event || event.status === 'CANCELLED') {
      throw new AppError('找不到此賽事', 404, 'NOT_FOUND');
    }
    return event;
  }

  /**
   * A17 後台賽事列表。
   * @param {object} query request query
   * @returns {Promise<{rows: object[], pagination: {page: number, pageSize: number, total: number},
   *   statusCounts: object}>}
   */
  async listEvents(query = {}) {
    // 空字串的篩選（例如 ?status=）一律視為未帶，與後台會員列表的 role 篩選一致
    const status = optionalText(query.status) ?? undefined;
    const category = optionalText(query.category) ?? undefined;
    const source = optionalText(query.source) ?? undefined;
    if (status !== undefined && !ADMIN_LIST_STATUSES.includes(status)) throwValidation('賽事狀態篩選值無效');
    if (category !== undefined && !EVENT_CATEGORIES.includes(category)) throwValidation('賽事分類篩選值無效');
    if (source !== undefined && !EVENT_SOURCES.includes(source)) throwValidation('資料來源篩選值無效');

    const { page, pageSize, offset } = parsePagination(query, { defaultPageSize: 8, maxPageSize: 50 });
    // 空字串的篩選視為未帶，避免產生無意義的查詢條件
    const filters = {
      keyword: optionalText(query.keyword) ?? undefined,
      category,
      county: optionalText(query.county) ?? undefined,
      source,
    };

    const [[events, total], counts] = await Promise.all([
      this.eventRepo.findAdminEvents({ ...filters, status, limit: pageSize, offset }),
      this.eventRepo.countAdminEventsByStatus(filters),
    ]);

    const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
    return {
      rows: events.map(toAdminEventRow),
      pagination: { page, pageSize, total },
      statusCounts: { ALL: all, ...counts },
    };
  }

  /**
   * A18 後台賽事單筆。
   * @param {*} id
   * @returns {Promise<object>} AdminEventDetail
   */
  async getEvent(id) {
    return toAdminEventDetail(await this.findActiveEvent(id));
  }

  /**
   * A19 手動新增賽事：送出即發布。
   * @param {object} body request body
   * @param {{id: string|number}} operator 目前管理員
   * @returns {Promise<object>} AdminEventDetail
   */
  async createEvent(body, operator) {
    const fields = validateEventPayload(body);
    const saved = await this.eventRepo.createEvent({
      ...fields,
      status: 'PUBLISHED',
      source: 'MANUAL',
      sourceName: null,
      publishedAt: this.nowFn(),
      creator: { id: operator.id },
      updater: { id: operator.id },
    });
    // 重新查詢以載入 updater 關聯（updatedBy 需要暱稱）
    return toAdminEventDetail(await this.eventRepo.findEventById(saved.id));
  }

  /**
   * A20 編輯賽事內容：不改變狀態。
   * @param {*} id
   * @param {object} body request body
   * @param {{id: string|number}} operator 目前管理員
   * @returns {Promise<object>} AdminEventDetail
   */
  async updateEvent(id, body, operator) {
    const event = await this.findActiveEvent(id);
    if (!EDITABLE_STATUSES.includes(event.status)) {
      throw new AppError('此狀態的賽事無法編輯', 409, 'EVENT_NOT_EDITABLE');
    }
    const fields = validateEventPayload(body);
    await this.eventRepo.updateEvent(event.id, { ...fields, updater: { id: operator.id } });
    return toAdminEventDetail(await this.eventRepo.findEventById(event.id));
  }

  /**
   * A21 變更賽事狀態（通過並發布 / 棄用 / 下架）。
   * 以「目前狀態」為條件更新，若已被其他管理員搶先變更則視為不合法轉換。
   * @param {*} id
   * @param {*} status 目標狀態
   * @param {{id: string|number}} operator 目前管理員
   * @returns {Promise<{id: number, status: string, publishedAt: string|null}>}
   */
  async changeStatus(id, status, operator) {
    if (!TARGET_STATUSES.includes(status)) throwValidation('請提供有效的賽事狀態');
    const event = await this.findActiveEvent(id);
    const invalidTransition = new AppError('目前狀態不允許此操作', 409, 'INVALID_STATUS_TRANSITION');
    if (!(STATUS_TRANSITIONS[event.status] ?? []).includes(status)) {
      throw invalidTransition;
    }

    const publishedAt = status === 'PUBLISHED' ? this.nowFn() : event.publishedAt;
    const updated = await this.eventRepo.updateEventStatusIf(event.id, event.status, {
      status,
      updater: { id: operator.id },
      ...(status === 'PUBLISHED' ? { publishedAt } : {}),
    });
    if (!updated) {
      throw invalidTransition;
    }
    return { id: Number(event.id), status, publishedAt: toIsoString(publishedAt) };
  }

  /**
   * A22 刪除賽事：依 10/28 決議不實體刪除，改將狀態設為 CANCELLED 並保留資料。
   * @param {*} id
   * @param {{id: string|number}} operator 目前管理員
   * @returns {Promise<null>}
   */
  async cancelEvent(id, operator) {
    const event = await this.findActiveEvent(id);
    const updated = await this.eventRepo.updateEventStatusIf(event.id, event.status, {
      status: 'CANCELLED',
      updater: { id: operator.id },
    });
    if (!updated) {
      // 已被其他管理員搶先變更（例如同時取消），視為找不到
      throw new AppError('找不到此賽事', 404, 'NOT_FOUND');
    }
    return null;
  }

  /**
   * A23 取得封面圖 S3 預簽名上傳網址；前端拿到後直接 PUT 檔案，再把 fileUrl 填進 A19 / A20 的 coverUrl。
   * @param {{fileName?: *, contentType?: *, fileSize?: *}} body request body
   * @returns {Promise<{uploadUrl: string, fileUrl: string, expiresIn: number}>}
   */
  async createCoverUploadUrl({ fileName, contentType, fileSize } = {}) {
    if (!isNonEmptyString(fileName)) throwValidation('請提供檔案名稱');
    if (!COVER_CONTENT_TYPES.includes(contentType)) throwValidation('僅支援 JPG 或 PNG 圖片');
    if (!isPositiveInteger(fileSize) || Number(fileSize) > COVER_MAX_BYTES) {
      throwValidation('圖片大小不可超過 5MB');
    }

    // 依台灣時區年月分資料夾，檔名用 UUID 避免覆蓋
    const [year, month] = this.todayFn().split('-');
    const key = `covers/${year}/${month}/${randomUUID()}.${inferExtension(contentType)}`;
    const { uploadUrl, fileUrl } = await this.s3Service.createPresignedUploadUrl({
      key,
      contentType,
      contentLength: Number(fileSize),
      expiresIn: COVER_UPLOAD_EXPIRES_IN,
    });
    return { uploadUrl, fileUrl, expiresIn: COVER_UPLOAD_EXPIRES_IN };
  }
}

module.exports = {
  AdminEventService,
  adminEventService: new AdminEventService(),
  validateEventPayload,
  parseEventId,
  DEFAULT_COVER_URL,
};
