const { eventRepository } = require('../../repositories/event.repository');
const { EventSchema } = require('../../../db/entities');
const AppError = require('../../utils/app-error');
const { isValidDateOnly, parsePagination } = require('../../utils/validators');
const { toEventSummary, toEventDetail } = require('../../mappers/event.mapper');
const { parseEventId } = require('./adminEvent.service');
const { getTodayInTaipei } = require('./eventCrawler.service');

// 賽事分類的允許值直接取自 entity 定義，避免重複維護
const EVENT_CATEGORIES = EventSchema.options.columns.category.enum;

/**
 * 距離級距（左開右閉：min < distanceKm ≤ max；null 表示不設限）。
 * 半馬 21.0975 km、全馬 42.195 km 存入 numeric(6,2) 後為 21.10、42.20，分別落在 K11_21、K22_42。
 */
const DISTANCE_BUCKETS = {
  LE_5K: { min: null, max: 5 },
  K6_10: { min: 5, max: 10 },
  K11_21: { min: 10, max: 21.1 },
  K22_42: { min: 21.1, max: 42.2 },
  ULTRA: { min: 42.2, max: null },
};

// 排序參數 → 活動日期排序方向
const SORT_ORDERS = { eventDate: 'ASC', '-eventDate': 'DESC' };

/**
 * 丟出查詢參數驗證錯誤。
 * @param {string} message
 */
function throwValidation(message) {
  throw new AppError(message, 400, 'VALIDATION_ERROR');
}

/**
 * 單值 query 參數：未帶或空白字串回傳 undefined，否則去除前後空白。
 * 重複帶同名參數（陣列）會轉成以逗號串接的字串，交由後續格式檢查擋下。
 * @param {*} value
 * @returns {string|undefined}
 */
function optionalQuery(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

/**
 * 逗號分隔的 query 參數轉陣列，並檢查每一項都是允許值；未帶或空字串回傳空陣列。
 * @param {*} value 例如 'MARATHON,ROAD_RUN'
 * @param {string[]} allowed 允許值
 * @param {string} message 有不合法值時的錯誤訊息
 * @returns {string[]}
 */
function parseCsvQuery(value, allowed, message) {
  const text = optionalQuery(Array.isArray(value) ? value.join(',') : value);
  if (text === undefined) return [];
  const items = [...new Set(text.split(',').map((item) => item.trim()).filter(Boolean))];
  if (items.some((item) => !allowed.includes(item))) throwValidation(message);
  return items;
}

/**
 * 前台賽事（A11、A12）的業務邏輯：只開放已發布且報名截止日未過的賽事。
 */
class EventService {
  constructor({ eventRepo = eventRepository, todayFn = getTodayInTaipei } = {}) {
    this.eventRepo = eventRepo;
    this.todayFn = todayFn;
  }

  /**
   * A11 前台賽事列表。
   * @param {object} query request query（keyword、categories、county、distance、dateFrom、dateTo、sort、page、pageSize）
   * @returns {Promise<{rows: object[], pagination: {page: number, pageSize: number, total: number},
   *   categoryCounts: object}>}
   */
  async listEvents(query = {}) {
    const categories = parseCsvQuery(query.categories, EVENT_CATEGORIES, '賽事分類篩選值無效');
    const distance = parseCsvQuery(query.distance, Object.keys(DISTANCE_BUCKETS), '距離級距篩選值無效');
    const dateFrom = optionalQuery(query.dateFrom);
    const dateTo = optionalQuery(query.dateTo);
    if (dateFrom !== undefined && !isValidDateOnly(dateFrom)) throwValidation('活動日期起須為 YYYY-MM-DD');
    if (dateTo !== undefined && !isValidDateOnly(dateTo)) throwValidation('活動日期迄須為 YYYY-MM-DD');
    if (dateFrom !== undefined && dateTo !== undefined && dateFrom > dateTo) {
      throwValidation('活動日期起不可晚於活動日期迄');
    }
    const sort = optionalQuery(query.sort) ?? 'eventDate';
    if (!Object.hasOwn(SORT_ORDERS, sort)) throwValidation('排序方式無效');

    const { page, pageSize, offset } = parsePagination(query, { defaultPageSize: 6, maxPageSize: 50 });
    const today = this.todayFn();
    const filters = {
      today,
      keyword: optionalQuery(query.keyword),
      county: optionalQuery(query.county),
      distanceRanges: distance.map((bucket) => DISTANCE_BUCKETS[bucket]),
      dateFrom,
      dateTo,
    };

    const [[events, total], categoryCounts] = await Promise.all([
      this.eventRepo.findPublicEvents({ ...filters, categories, order: SORT_ORDERS[sort], limit: pageSize, offset }),
      this.eventRepo.countPublicEventsByCategory(filters),
    ]);

    return {
      rows: events.map((event) => toEventSummary(event, today)),
      pagination: { page, pageSize, total },
      categoryCounts,
    };
  }

  /**
   * A12 前台賽事詳情：非 PUBLISHED（含 CANCELLED）或報名截止日已過一律視為找不到。
   * @param {*} id 路徑參數
   * @returns {Promise<object>} EventDetail
   */
  async getEvent(id) {
    const event = await this.eventRepo.findEventById(parseEventId(id));
    const today = this.todayFn();
    if (!event || event.status !== 'PUBLISHED' || event.registrationEnd < today) {
      throw new AppError('找不到這場賽事', 404, 'NOT_FOUND');
    }
    return toEventDetail(event, today);
  }
}

module.exports = {
  EventService,
  eventService: new EventService(),
  DISTANCE_BUCKETS,
};
