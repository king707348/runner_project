const { getEventRepository } = require('../../db/data-source');
const { EventSchema } = require('../../db/entities');
const { toContainsPattern } = require('../utils/sql');

/**
 * 賽事資料存取層（Repository）。
 * 所有方法的最後一個參數 manager 為選用：傳入交易中的 EntityManager 時會在同一個交易內執行，
 * 未傳入則使用全域 DataSource。
 */
class EventRepository {
  /**
   * 取得 TypeORM Repository。
   * @param {import('typeorm').EntityManager} [manager] 交易用的 EntityManager（選用）
   * @returns {import('typeorm').Repository} 對應的 Repository
   */
  getRepository(manager) {
    if (manager && typeof manager.getRepository === 'function') {
      return manager.getRepository(EventSchema);
    }
    return getEventRepository();
  }

  /**
   * 新增賽事。
   * @param {object} data 賽事欄位
   * @returns {Promise<object>} 新增後的賽事
   */
  async createEvent(data, manager) {
    const repo = this.getRepository(manager);
    const event = repo.create(data);
    return repo.save(event);
  }

  /**
   * 依 id 查詢賽事，並一併載入建立者與最後更新者。
   */
  async findEventById(id, manager) {
    const repo = this.getRepository(manager);
    return repo.findOne({
      where: { id },
      relations: { creator: true, updater: true },
    });
  }

  /**
   * 依爬蟲指紋（fingerprint）查詢賽事，用來避免重複匯入同一場賽事。
   */
  async findEventByFingerprint(fingerprint, manager) {
    const repo = this.getRepository(manager);
    return repo.findOneBy({ fingerprint });
  }

  /**
   * 依條件查詢賽事列表，依賽事日期由近到遠排序。
   * 所有篩選條件皆為選用，未提供的條件不會加入查詢。
   * @param {object} [filters]
   * @param {string} [filters.category] 賽事類型
   * @param {string} [filters.status] 賽事狀態
   * @param {string} [filters.county] 縣市
   * @param {string} [filters.startDate] 賽事日期起（含）
   * @param {string} [filters.endDate] 賽事日期迄（含）
   * @param {number} [filters.minDistance] 最短距離（公里）
   * @param {number} [filters.maxDistance] 最長距離（公里）
   * @param {string} [filters.search] 關鍵字，模糊比對名稱、場地與主辦單位
   * @param {number} [filters.limit=20] 每頁筆數
   * @param {number} [filters.offset=0] 略過筆數
   */
  async findEvents({
    category,
    status,
    county,
    startDate,
    endDate,
    minDistance,
    maxDistance,
    search,
    limit = 20,
    offset = 0,
  } = {}, manager) {
    const repo = this.getRepository(manager);
    // 使用 QueryBuilder 動態組合條件；一律使用具名參數綁定，避免 SQL injection
    const qb = repo.createQueryBuilder('event');

    if (category) {
      qb.andWhere('event.category = :category', { category });
    }
    if (status) {
      qb.andWhere('event.status = :status', { status });
    }
    if (county) {
      qb.andWhere('event.county = :county', { county });
    }
    if (startDate) {
      qb.andWhere('event.event_date >= :startDate', { startDate });
    }
    if (endDate) {
      qb.andWhere('event.event_date <= :endDate', { endDate });
    }
    // 距離可能為 0，因此用 !== undefined 判斷而非 truthy
    if (minDistance !== undefined) {
      qb.andWhere('event.distance_km >= :minDistance', { minDistance });
    }
    if (maxDistance !== undefined) {
      qb.andWhere('event.distance_km <= :maxDistance', { maxDistance });
    }
    if (search) {
      qb.andWhere(
        '(event.name ILIKE :search OR event.venue ILIKE :search OR event.organizer ILIKE :search)',
        // ILIKE 為 PostgreSQL 不分大小寫的模糊比對
        { search: toContainsPattern(search) },
      );
    }

    // 分頁：take / skip 搭配 QueryBuilder 可正確處理關聯資料
    qb.orderBy('event.event_date', 'ASC')
      .take(limit)
      .skip(offset);

    return qb.getMany();
  }

  /**
   * 更新賽事並回傳更新後的資料。
   */
  async updateEvent(id, fields, manager) {
    const repo = this.getRepository(manager);
    await repo.update(id, fields);
    return repo.findOneBy({ id });
  }

  /**
   * 後台列表與狀態統計共用的篩選條件（不含 status）。
   * 一律排除已取消（CANCELLED）的賽事；未提供的條件不會加入查詢。
   * @param {import('typeorm').SelectQueryBuilder} qb
   * @param {{keyword?: string, category?: string, county?: string, source?: string}} filters
   */
  applyAdminFilters(qb, { keyword, category, county, source } = {}) {
    qb.where('event.status != :cancelled', { cancelled: 'CANCELLED' });
    if (keyword) {
      qb.andWhere('event.name ILIKE :keyword', { keyword: toContainsPattern(keyword) });
    }
    if (category) {
      qb.andWhere('event.category = :category', { category });
    }
    if (county) {
      qb.andWhere('event.county = :county', { county });
    }
    if (source) {
      qb.andWhere('event.source = :source', { source });
    }
    return qb;
  }

  /**
   * 後台賽事列表（排除 CANCELLED），依更新時間由新到舊排序並分頁。
   * @param {object} filters
   * @param {string} [filters.status] 賽事狀態
   * @param {string} [filters.keyword] 名稱關鍵字
   * @param {string} [filters.category] 賽事類型
   * @param {string} [filters.county] 縣市
   * @param {string} [filters.source] 資料來源
   * @param {number} filters.limit 每頁筆數
   * @param {number} filters.offset 略過筆數
   * @returns {Promise<[object[], number]>} [當頁資料, 總筆數]
   */
  async findAdminEvents({ status, limit, offset, ...filters } = {}, manager) {
    const repo = this.getRepository(manager);
    const qb = this.applyAdminFilters(repo.createQueryBuilder('event'), filters);
    if (status) {
      qb.andWhere('event.status = :status', { status });
    }
    // 同一交易寫入的賽事 updatedAt 相同，以 id 作次要排序確保分頁不重複、不遺漏
    qb.orderBy('event.updatedAt', 'DESC')
      .addOrderBy('event.id', 'DESC')
      .take(limit)
      .skip(offset);
    return qb.getManyAndCount();
  }

  /**
   * 依後台篩選條件統計各狀態筆數（排除 CANCELLED，不套用 status 篩選）。
   * @param {{keyword?: string, category?: string, county?: string, source?: string}} [filters]
   * @returns {Promise<{PENDING: number, PUBLISHED: number, REJECTED: number, CLOSED: number}>}
   */
  async countAdminEventsByStatus(filters = {}, manager) {
    const repo = this.getRepository(manager);
    const qb = repo.createQueryBuilder('event')
      .select('event.status', 'status')
      .addSelect('COUNT(*)', 'count');
    this.applyAdminFilters(qb, filters);
    const rows = await qb.groupBy('event.status').getRawMany();

    const counts = { PENDING: 0, PUBLISHED: 0, REJECTED: 0, CLOSED: 0 };
    for (const row of rows) {
      // COUNT(*) 在 PostgreSQL 為 bigint，會以字串回傳
      counts[row.status] = Number(row.count);
    }
    return counts;
  }

  /**
   * 前台列表與分類統計共用的篩選條件（不含分類）。
   * 一律只取 PUBLISHED 且報名截止日（registrationEnd）不早於今天的賽事，CANCELLED、PENDING 等狀態不會出現。
   * @param {import('typeorm').SelectQueryBuilder} qb
   * @param {object} filters
   * @param {string} filters.today 台灣時區的今天（YYYY-MM-DD）
   * @param {string} [filters.keyword] 關鍵字，模糊比對名稱、縣市、鄉鎮區
   * @param {string} [filters.county] 縣市
   * @param {Array<{min: number|null, max: number|null}>} [filters.distanceRanges]
   *   距離區間（左開右閉：min < distance_km ≤ max；null 表示不設限），多個區間以 OR 組合
   * @param {string} [filters.dateFrom] 活動日期起（含）
   * @param {string} [filters.dateTo] 活動日期迄（含）
   */
  applyPublicFilters(qb, { today, keyword, county, distanceRanges = [], dateFrom, dateTo }) {
    qb.where('event.status = :published', { published: 'PUBLISHED' })
      .andWhere('event.registrationEnd >= :today', { today });
    if (keyword) {
      qb.andWhere(
        '(event.name ILIKE :keyword OR event.county ILIKE :keyword OR event.district ILIKE :keyword)',
        { keyword: toContainsPattern(keyword) },
      );
    }
    if (county) {
      qb.andWhere('event.county = :county', { county });
    }
    if (distanceRanges.length > 0) {
      const params = {};
      const clauses = distanceRanges.map(({ min, max }, index) => {
        const parts = [];
        if (min !== null) {
          parts.push(`event.distanceKm > :distMin${index}`);
          params[`distMin${index}`] = min;
        }
        if (max !== null) {
          parts.push(`event.distanceKm <= :distMax${index}`);
          params[`distMax${index}`] = max;
        }
        return `(${parts.join(' AND ')})`;
      });
      qb.andWhere(`(${clauses.join(' OR ')})`, params);
    }
    if (dateFrom) {
      qb.andWhere('event.eventDate >= :dateFrom', { dateFrom });
    }
    if (dateTo) {
      qb.andWhere('event.eventDate <= :dateTo', { dateTo });
    }
    return qb;
  }

  /**
   * A11 前台賽事列表：套用前台篩選與分類，依活動日期排序並分頁。
   * @param {object} filters applyPublicFilters 的條件，另加：
   * @param {string[]} [filters.categories] 賽事分類（可複選）
   * @param {'ASC'|'DESC'} [filters.order='ASC'] 活動日期排序方向
   * @param {number} filters.limit 每頁筆數
   * @param {number} filters.offset 略過筆數
   * @returns {Promise<[object[], number]>} [當頁資料, 總筆數]
   */
  async findPublicEvents({ categories = [], order = 'ASC', limit, offset, ...filters }, manager) {
    const repo = this.getRepository(manager);
    const qb = this.applyPublicFilters(repo.createQueryBuilder('event'), filters);
    if (categories.length > 0) {
      qb.andWhere('event.category IN (:...categories)', { categories });
    }
    // 同一天的賽事以 id 作次要排序，確保分頁不重複、不遺漏
    qb.orderBy('event.eventDate', order)
      .addOrderBy('event.id', 'ASC')
      .take(limit)
      .skip(offset);
    return qb.getManyAndCount();
  }

  /**
   * 依前台篩選條件統計各分類筆數（不套用分類篩選，讓篩選欄的數字不隨勾選分類改變）。
   * @param {object} filters applyPublicFilters 的條件
   * @returns {Promise<{MARATHON: number, ROAD_RUN: number, TRAIL: number, RELAY: number}>}
   */
  async countPublicEventsByCategory(filters, manager) {
    const repo = this.getRepository(manager);
    const qb = repo.createQueryBuilder('event')
      .select('event.category', 'category')
      .addSelect('COUNT(*)', 'count');
    this.applyPublicFilters(qb, filters);
    const rows = await qb.groupBy('event.category').getRawMany();

    const counts = Object.fromEntries(EventSchema.options.columns.category.enum.map((category) => [category, 0]));
    for (const row of rows) {
      // COUNT(*) 在 PostgreSQL 為 bigint，會以字串回傳
      counts[row.category] = Number(row.count);
    }
    return counts;
  }

  /**
   * 依條件計算賽事筆數。
   * @param {object} where TypeORM where 條件（不可含 undefined / null 值）
   * @returns {Promise<number>}
   */
  async countEventsBy(where, manager) {
    const repo = this.getRepository(manager);
    return repo.countBy(where);
  }

  /**
   * 計算指定時間之後發布過的賽事筆數（只看 publishedAt，發布後又下架或刪除的賽事也會計入）。
   * @param {Date} since 起算時間（含）
   * @returns {Promise<number>}
   */
  async countPublishedSince(since, manager) {
    const repo = this.getRepository(manager);
    return repo.createQueryBuilder('event')
      .where('event.publishedAt >= :since', { since })
      .getCount();
  }

  /**
   * 取得最新送審的待審核賽事。
   * @param {number} limit 最多回傳筆數
   * @returns {Promise<object[]>}
   */
  async findLatestPendingEvents(limit, manager) {
    const repo = this.getRepository(manager);
    return repo.find({
      where: { status: 'PENDING' },
      order: { submittedAt: 'DESC' },
      take: limit,
    });
  }

  /**
   * 條件式更新：只有賽事目前狀態仍為 fromStatus 時才更新，避免多位管理員同時操作互相覆蓋。
   * @param {string|number} id 賽事 id
   * @param {string} fromStatus 預期的目前狀態
   * @param {object} fields 要更新的欄位
   * @returns {Promise<boolean>} 是否有更新到資料
   */
  async updateEventStatusIf(id, fromStatus, fields, manager) {
    const repo = this.getRepository(manager);
    const result = await repo.update({ id, status: fromStatus }, fields);
    return result.affected > 0;
  }

  /**
   * 刪除賽事，回傳被刪除的資料；若原本就不存在則回傳 null。
   */
  async deleteEvent(id, manager) {
    const repo = this.getRepository(manager);
    const event = await repo.findOneBy({ id });
    if (event) {
      await repo.delete(id);
    }
    return event;
  }
}

// 同時匯出類別（方便測試替換）與共用單例
module.exports = {
  EventRepository,
  eventRepository: new EventRepository(),
};
