const { AppDataSource, getUserRepository } = require('../../db/data-source');
const { UserSchema } = require('../../db/entities');
const { toContainsPattern } = require('../utils/sql');

/**
 * 使用者資料存取層（Repository）。
 * 所有方法的最後一個參數 manager 為選用：傳入交易中的 EntityManager 時會在同一個交易內執行，
 * 未傳入則使用全域 DataSource。
 */
class UserRepository {
  /**
   * 取得 TypeORM Repository。
   * @param {import('typeorm').EntityManager} [manager] 交易用的 EntityManager（選用）
   * @returns {import('typeorm').Repository} 對應的 Repository
   */
  getRepository(manager) {
    if (manager && typeof manager.getRepository === 'function') {
      return manager.getRepository(UserSchema);
    }
    return getUserRepository();
  }

  /**
   * 新增使用者。
   * @param {object} data 使用者欄位
   * @returns {Promise<object>} 新增後的使用者
   */
  async createUser(data, manager) {
    const repo = this.getRepository(manager);
    const user = repo.create(data);
    return repo.save(user);
  }

  /**
   * 依 id 查詢使用者，找不到時回傳 null。
   */
  async findUserById(id, manager) {
    const repo = this.getRepository(manager);
    return repo.findOneBy({ id });
  }

  /**
   * 依 Email 查詢使用者，找不到時回傳 null。
   * 注意：passwordHash 欄位預設不會被選出（select: false）。
   */
  async findUserByEmail(email, manager) {
    const repo = this.getRepository(manager);
    return repo.findOneBy({ email });
  }

  /**
   * 依 id 查詢使用者，並額外取出 passwordHash（預設 select: false），供密碼比對使用。
   * 回傳資料含密碼雜湊，切勿直接回給前端。
   */
  async findUserWithPasswordById(id, manager) {
    const repo = this.getRepository(manager);
    return repo
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id })
      .getOne();
  }

  /**
   * 依 id 查詢使用者，並額外取出 encryptedRefreshToken（預設 select: false），供第三方 OAuth 換發存取權杖使用。
   * 回傳資料含加密後的 refresh token，切勿直接回給前端。
   */
  async findUserWithOAuthTokenById(id, manager) {
    const repo = this.getRepository(manager);
    return repo
      .createQueryBuilder('user')
      .addSelect('user.encryptedRefreshToken')
      .where('user.id = :id', { id })
      .getOne();
  }

  /**
   * 依 Email 查詢登入所需資料，額外選取預設隱藏的密碼雜湊。
   */
  async findUserByEmailForLogin(email, manager) {
    const repo = this.getRepository(manager);
    return repo
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email })
      .getOne();
  }

  /**
   * 依第三方登入（OAuth）供應商與帳號 id 查詢使用者。
   */
  async findUserByOAuth(oauthProvider, oauthId, manager) {
    const repo = this.getRepository(manager);
    return repo.findOneBy({ oauthProvider, oauthId });
  }

  /**
   * 查詢使用者列表，可依角色篩選，依建立時間由新到舊排序。
   * @param {{role?: 'USER'|'ADMIN'}} [filters]
   */
  async getUsers({ role } = {}, manager) {
    const repo = this.getRepository(manager);
    const where = {};
    if (role) {
      where.role = role;
    }
    return repo.find({
      where,
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * 依條件計算使用者筆數；未帶條件時為全部會員數。
   * @param {{role?: 'USER'|'ADMIN'}} [where]
   * @returns {Promise<number>}
   */
  async countUsers(where, manager) {
    const repo = this.getRepository(manager);
    return repo.countBy(where ?? {});
  }

  /**
   * 套用後台會員列表的關鍵字條件：以 ILIKE（不分大小寫）模糊比對暱稱或 Email。
   * @param {import('typeorm').SelectQueryBuilder} qb
   * @param {string} [keyword]
   */
  applyKeyword(qb, keyword) {
    if (keyword) {
      qb.andWhere('(user.nickname ILIKE :keyword OR user.email ILIKE :keyword)', { keyword: toContainsPattern(keyword) });
    }
    return qb;
  }

  /**
   * A25 後台會員列表：依關鍵字、角色篩選，依建立時間新到舊（同時間再依 id）排序並分頁。
   * @param {{keyword?: string, role?: 'USER'|'ADMIN', limit: number, offset: number}} filters
   * @returns {Promise<[object[], number]>} [該頁資料, 符合條件的總筆數]
   */
  async findAdminUsers({ keyword, role, limit, offset }, manager) {
    const qb = this.getRepository(manager).createQueryBuilder('user');
    this.applyKeyword(qb, keyword);
    if (role) {
      qb.andWhere('user.role = :role', { role });
    }
    return qb
      .orderBy('user.createdAt', 'DESC')
      // 建立時間相同時以 id 排序，避免換頁時資料重複或遺漏
      .addOrderBy('user.id', 'DESC')
      .skip(offset)
      .take(limit)
      .getManyAndCount();
  }

  /**
   * 依角色統計會員數（只套用關鍵字，不套用角色篩選）。
   * @param {{keyword?: string}} [filters]
   * @returns {Promise<{USER: number, ADMIN: number}>}
   */
  async countUsersByRole({ keyword } = {}, manager) {
    const qb = this.getRepository(manager)
      .createQueryBuilder('user')
      .select('user.role', 'role')
      .addSelect('COUNT(*)', 'count');
    this.applyKeyword(qb, keyword);
    const rows = await qb.groupBy('user.role').getRawMany();

    const counts = { USER: 0, ADMIN: 0 };
    for (const row of rows) {
      // COUNT(*) 在 PostgreSQL 為 bigint，會以字串回傳
      counts[row.role] = Number(row.count);
    }
    return counts;
  }

  /**
   * 將管理員降級為一般會員，但至少保留 1 位管理員。
   * 在交易中以 SELECT ... FOR UPDATE 鎖住所有 ADMIN 列後再計數與更新，
   * 兩位管理員同時互相降級時，後到的請求會等前一個交易結束並看到最新人數，不會變成 0 位管理員。
   * 鎖定時依 id 排序，讓並發交易以相同順序取得鎖，避免死結。
   * @param {number|string} id 要降級的會員 id
   * @param {import('typeorm').EntityManager} [manager] 選用；未傳入時使用全域 DataSource 開交易
   * @returns {Promise<'DEMOTED'|'LAST_ADMIN'|'NOT_ADMIN'>}
   *   DEMOTED：已降級；LAST_ADMIN：只剩這 1 位管理員，未更新；
   *   NOT_ADMIN：取得鎖時目標已不是管理員（被並發降級），未更新
   */
  async demoteAdminIfNotLast(id, manager) {
    const runner = manager ?? AppDataSource;
    return runner.transaction(async (tx) => {
      const repo = this.getRepository(tx);
      const admins = await repo
        .createQueryBuilder('user')
        .setLock('pessimistic_write')
        .where('user.role = :role', { role: 'ADMIN' })
        .orderBy('user.id', 'ASC')
        .getMany();
      if (!admins.some((admin) => String(admin.id) === String(id))) {
        return 'NOT_ADMIN';
      }
      if (admins.length <= 1) {
        return 'LAST_ADMIN';
      }
      await repo.update(id, { role: 'USER' });
      return 'DEMOTED';
    });
  }

  /**
   * 更新使用者並回傳更新後的資料（update 本身不回傳資料，故需再查一次）。
   */
  async updateUser(id, fields, manager) {
    const repo = this.getRepository(manager);
    await repo.update(id, fields);
    return repo.findOneBy({ id });
  }

  /**
   * 刪除使用者，回傳被刪除的資料；若原本就不存在則回傳 null。
   */
  async deleteUser(id, manager) {
    const repo = this.getRepository(manager);
    const user = await repo.findOneBy({ id });
    if (user) {
      await repo.delete(id);
    }
    return user;
  }
}

// 同時匯出類別（方便測試替換）與共用單例
module.exports = {
  UserRepository,
  userRepository: new UserRepository(),
};
