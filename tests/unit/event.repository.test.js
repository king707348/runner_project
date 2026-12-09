const test = require('node:test');
const assert = require('node:assert/strict');
const { EventRepository } = require('../../src/repositories/event.repository');
const { UserRepository } = require('../../src/repositories/user.repository');

/**
 * 建立假的 QueryBuilder：記錄每個方法的呼叫參數，並可指定查詢結果。
 * @param {{ manyAndCount?: Array, rawMany?: Array, count?: number, many?: Array }} [results]
 */
function createFakeQueryBuilder(results = {}) {
  const calls = [];
  const qb = new Proxy({}, {
    get(target, prop) {
      if (prop === 'calls') return calls;
      if (prop === 'getManyAndCount') return async () => results.manyAndCount ?? [[], 0];
      if (prop === 'getRawMany') return async () => results.rawMany ?? [];
      if (prop === 'getCount') return async () => results.count ?? 0;
      if (prop === 'getMany') return async () => results.many ?? [];
      // 其餘方法一律記錄參數並回傳自己，模擬鏈式呼叫
      return (...args) => {
        calls.push([prop, ...args]);
        return qb;
      };
    },
  });
  return qb;
}

/** 以 manager 參數注入假 repository（沿用 repository 既有的交易用 manager 機制） */
function fakeManager(repo) {
  return { getRepository: () => repo };
}

/** 取出某個方法的所有呼叫 */
function callsOf(qb, name) {
  return qb.calls.filter(([prop]) => prop === name);
}

test('findAdminEvents：排除 CANCELLED、套用篩選、依更新時間新到舊並分頁', async () => {
  const qb = createFakeQueryBuilder({ manyAndCount: [[{ id: '1' }], 1] });
  const repo = new EventRepository();
  const result = await repo.findAdminEvents(
    { status: 'PENDING', keyword: '馬拉松', category: 'MARATHON', county: '臺北市', source: 'MANUAL', limit: 8, offset: 8 },
    fakeManager({ createQueryBuilder: () => qb }),
  );

  assert.deepEqual(result, [[{ id: '1' }], 1]);
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, sql, params]) => sql.includes('!=') && params.cancelled === 'CANCELLED'));
  assert.ok(conditions.some(([, sql, params]) => sql.includes('event.status = :status') && params.status === 'PENDING'));
  assert.ok(conditions.some(([, sql, params]) => sql.includes('ILIKE') && params.keyword === '%馬拉松%'));
  assert.ok(conditions.some(([, , params]) => params?.category === 'MARATHON'));
  assert.ok(conditions.some(([, , params]) => params?.county === '臺北市'));
  assert.ok(conditions.some(([, , params]) => params?.source === 'MANUAL'));
  assert.deepEqual(callsOf(qb, 'orderBy')[0], ['orderBy', 'event.updatedAt', 'DESC']);
  // 同一交易寫入的賽事 updatedAt 相同，需以 id 作次要排序確保分頁穩定
  assert.deepEqual(callsOf(qb, 'addOrderBy')[0], ['addOrderBy', 'event.id', 'DESC']);
  assert.deepEqual(callsOf(qb, 'take')[0], ['take', 8]);
  assert.deepEqual(callsOf(qb, 'skip')[0], ['skip', 8]);
});

test('findAdminEvents：未帶的篩選不會加入條件', async () => {
  const qb = createFakeQueryBuilder();
  await new EventRepository().findAdminEvents({ limit: 8, offset: 0 }, fakeManager({ createQueryBuilder: () => qb }));
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  // 只剩排除 CANCELLED 這一條
  assert.equal(conditions.length, 1);
});

test('countAdminEventsByStatus：raw 字串筆數轉 number，未出現的狀態補 0', async () => {
  const qb = createFakeQueryBuilder({ rawMany: [{ status: 'PENDING', count: '3' }, { status: 'CLOSED', count: '1' }] });
  const result = await new EventRepository().countAdminEventsByStatus(
    { keyword: '路跑' },
    fakeManager({ createQueryBuilder: () => qb }),
  );
  assert.deepEqual(result, { PENDING: 3, PUBLISHED: 0, REJECTED: 0, CLOSED: 1 });
  // 統計不可帶 status 篩選，但要套用其他篩選並排除 CANCELLED
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, , params]) => params?.keyword === '%路跑%'));
  assert.ok(conditions.some(([, , params]) => params?.cancelled === 'CANCELLED'));
  assert.equal(callsOf(qb, 'groupBy').length, 1);
});

test('updateEventStatusIf：以 id + 原狀態為條件，回傳是否有更新到資料', async () => {
  const received = [];
  const fakeRepo = {
    update: async (where, fields) => {
      received.push([where, fields]);
      return { affected: where.status === 'PENDING' ? 1 : 0 };
    },
  };
  const repo = new EventRepository();
  assert.equal(await repo.updateEventStatusIf('5', 'PENDING', { status: 'PUBLISHED' }, fakeManager(fakeRepo)), true);
  assert.equal(await repo.updateEventStatusIf('5', 'CLOSED', { status: 'PUBLISHED' }, fakeManager(fakeRepo)), false);
  assert.deepEqual(received[0], [{ id: '5', status: 'PENDING' }, { status: 'PUBLISHED' }]);
});

test('countEventsBy / countPublishedSince / findLatestPendingEvents', async () => {
  const repo = new EventRepository();
  assert.equal(await repo.countEventsBy({ status: 'PENDING' }, fakeManager({ countBy: async (where) => (where.status === 'PENDING' ? 7 : 0) })), 7);

  const countQb = createFakeQueryBuilder({ count: 6 });
  const since = new Date('2026-11-30T16:00:00Z');
  assert.equal(await repo.countPublishedSince(since, fakeManager({ createQueryBuilder: () => countQb })), 6);
  const countConditions = countQb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(countConditions.some(([, , params]) => params?.since === since));
  // 本月發布過即計入（之後下架、刪除也算），不可再限制目前狀態
  assert.equal(countConditions.length, 1);
  assert.ok(countConditions.every(([, sql]) => !sql.includes('status')));

  let findOptions;
  const pending = await repo.findLatestPendingEvents(4, fakeManager({ find: async (options) => { findOptions = options; return [{ id: '1' }]; } }));
  assert.deepEqual(pending, [{ id: '1' }]);
  assert.deepEqual(findOptions, { where: { status: 'PENDING' }, order: { submittedAt: 'DESC' }, take: 4 });
});

test('關鍵字 ILIKE 參數會跳脫 \\、%、_', async () => {
  const eventQb = createFakeQueryBuilder();
  await new EventRepository().findAdminEvents(
    { keyword: '100%_\\', limit: 8, offset: 0 },
    fakeManager({ createQueryBuilder: () => eventQb }),
  );
  assert.ok(eventQb.calls.some(([prop, , params]) => prop === 'andWhere' && params?.keyword === '%100\\%\\_\\\\%'));

  const userQb = createFakeQueryBuilder();
  await new UserRepository().findAdminUsers({ keyword: 'a_b', limit: 8, offset: 0 }, fakeManager({ createQueryBuilder: () => userQb }));
  assert.ok(userQb.calls.some(([prop, , params]) => prop === 'andWhere' && params?.keyword === '%a\\_b%'));
});

test('findPublicEvents：只取 PUBLISHED 且未截止，套用篩選、距離級距 OR 組合，依活動日期排序並分頁', async () => {
  const qb = createFakeQueryBuilder({ manyAndCount: [[{ id: '1' }], 1] });
  const result = await new EventRepository().findPublicEvents({
    today: '2026-12-09',
    keyword: '日月潭',
    county: '南投縣',
    distanceRanges: [{ min: null, max: 5 }, { min: 42.2, max: null }],
    dateFrom: '2026-12-01',
    dateTo: '2027-01-31',
    categories: ['MARATHON', 'TRAIL'],
    order: 'DESC',
    limit: 6,
    offset: 6,
  }, fakeManager({ createQueryBuilder: () => qb }));

  assert.deepEqual(result, [[{ id: '1' }], 1]);
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, sql, params]) => sql === 'event.status = :published' && params.published === 'PUBLISHED'));
  assert.ok(conditions.some(([, sql, params]) => sql === 'event.registrationEnd >= :today' && params.today === '2026-12-09'));
  assert.ok(conditions.some(([, sql, params]) => sql.includes('event.district ILIKE :keyword') && params.keyword === '%日月潭%'));
  assert.ok(conditions.some(([, , params]) => params?.county === '南投縣'));
  assert.ok(conditions.some(([, sql, params]) => sql === '((event.distanceKm <= :distMax0) OR (event.distanceKm > :distMin1))'
    && params.distMax0 === 5 && params.distMin1 === 42.2));
  assert.ok(conditions.some(([, , params]) => params?.dateFrom === '2026-12-01'));
  assert.ok(conditions.some(([, , params]) => params?.dateTo === '2027-01-31'));
  assert.ok(conditions.some(([, sql, params]) => sql.includes('IN (:...categories)') && params.categories.length === 2));
  assert.deepEqual(callsOf(qb, 'orderBy')[0], ['orderBy', 'event.eventDate', 'DESC']);
  assert.deepEqual(callsOf(qb, 'addOrderBy')[0], ['addOrderBy', 'event.id', 'ASC']);
  assert.deepEqual(callsOf(qb, 'take')[0], ['take', 6]);
  assert.deepEqual(callsOf(qb, 'skip')[0], ['skip', 6]);
});

test('findPublicEvents：未帶篩選時只有狀態與截止日兩個條件，預設近到遠', async () => {
  const qb = createFakeQueryBuilder();
  await new EventRepository().findPublicEvents({ today: '2026-12-09', limit: 6, offset: 0 }, fakeManager({ createQueryBuilder: () => qb }));
  assert.equal(qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere').length, 2);
  assert.deepEqual(callsOf(qb, 'orderBy')[0], ['orderBy', 'event.eventDate', 'ASC']);
});

test('countPublicEventsByCategory：不套用分類篩選，未出現的分類補 0', async () => {
  const qb = createFakeQueryBuilder({ rawMany: [{ category: 'MARATHON', count: '18' }, { category: 'RELAY', count: '5' }] });
  const result = await new EventRepository().countPublicEventsByCategory(
    { today: '2026-12-09', county: '南投縣', categories: ['MARATHON'] },
    fakeManager({ createQueryBuilder: () => qb }),
  );
  assert.deepEqual(result, { MARATHON: 18, ROAD_RUN: 0, TRAIL: 0, RELAY: 5 });
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, , params]) => params?.county === '南投縣'));
  assert.ok(conditions.every(([, sql]) => !sql.includes('categories')));
  assert.deepEqual(callsOf(qb, 'groupBy')[0].slice(1), ['event.category']);
});

test('countUsers：可依條件計數，未帶條件為全部', async () => {
  const received = [];
  const fakeRepo = { countBy: async (where) => { received.push(where); return where.role ? 3 : 1284; } };
  const repo = new UserRepository();
  assert.equal(await repo.countUsers(undefined, fakeManager(fakeRepo)), 1284);
  assert.equal(await repo.countUsers({ role: 'ADMIN' }, fakeManager(fakeRepo)), 3);
  assert.deepEqual(received, [{}, { role: 'ADMIN' }]);
});

test('findAdminUsers：keyword 比對暱稱或 Email、依角色篩選、新到舊並分頁', async () => {
  const qb = createFakeQueryBuilder({ manyAndCount: [[{ id: '5' }], 1] });
  const repo = new UserRepository();
  const result = await repo.findAdminUsers(
    { keyword: '阿明', role: 'ADMIN', limit: 8, offset: 16 },
    fakeManager({ createQueryBuilder: () => qb }),
  );

  assert.deepEqual(result, [[{ id: '5' }], 1]);
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, sql, params]) => sql.includes('user.nickname ILIKE :keyword')
    && sql.includes('user.email ILIKE :keyword') && params.keyword === '%阿明%'));
  assert.ok(conditions.some(([, sql, params]) => sql.includes('user.role = :role') && params.role === 'ADMIN'));
  assert.deepEqual(callsOf(qb, 'orderBy')[0].slice(1), ['user.createdAt', 'DESC']);
  assert.deepEqual(callsOf(qb, 'addOrderBy')[0].slice(1), ['user.id', 'DESC']);
  assert.equal(callsOf(qb, 'skip')[0][1], 16);
  assert.equal(callsOf(qb, 'take')[0][1], 8);
});

test('findAdminUsers：未帶 keyword、role 時不加條件', async () => {
  const qb = createFakeQueryBuilder();
  await new UserRepository().findAdminUsers({ limit: 8, offset: 0 }, fakeManager({ createQueryBuilder: () => qb }));
  assert.equal(qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere').length, 0);
});

test('countUsersByRole：字串筆數轉 number，未出現的角色補 0，並套用 keyword', async () => {
  const qb = createFakeQueryBuilder({ rawMany: [{ role: 'ADMIN', count: '3' }] });
  const result = await new UserRepository().countUsersByRole({ keyword: 'a' }, fakeManager({ createQueryBuilder: () => qb }));

  assert.deepEqual(result, { USER: 0, ADMIN: 3 });
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, sql, params]) => sql.includes('ILIKE :keyword') && params.keyword === '%a%'));
  assert.deepEqual(callsOf(qb, 'groupBy')[0].slice(1), ['user.role']);
});

/**
 * 建立假的交易 manager：transaction(cb) 直接以假 tx 執行 cb，並記錄 update 的參數。
 * @param {object[]} admins 鎖定查詢回傳的 ADMIN 列
 */
function fakeTransactionManager(admins) {
  const qb = createFakeQueryBuilder({ many: admins });
  const updates = [];
  const tx = {
    getRepository: () => ({
      createQueryBuilder: () => qb,
      update: async (...args) => { updates.push(args); },
    }),
  };
  return { qb, updates, manager: { transaction: async (cb) => cb(tx) } };
}

test('demoteAdminIfNotLast：依 id 順序鎖住 ADMIN 列，多於 1 位才降級', async () => {
  const { qb, updates, manager } = fakeTransactionManager([{ id: '1' }, { id: '2' }]);
  const result = await new UserRepository().demoteAdminIfNotLast(2, manager);

  assert.equal(result, 'DEMOTED');
  assert.deepEqual(callsOf(qb, 'setLock')[0].slice(1), ['pessimistic_write']);
  // 固定鎖定順序，避免兩筆並發交易以不同順序鎖列而死結
  assert.deepEqual(callsOf(qb, 'orderBy')[0].slice(1), ['user.id', 'ASC']);
  const conditions = qb.calls.filter(([prop]) => prop === 'where' || prop === 'andWhere');
  assert.ok(conditions.some(([, sql, params]) => sql.includes('user.role = :role') && params.role === 'ADMIN'));
  assert.deepEqual(updates, [[2, { role: 'USER' }]]);
});

test('demoteAdminIfNotLast：只剩 1 位 ADMIN 時回 LAST_ADMIN 且不更新', async () => {
  const { updates, manager } = fakeTransactionManager([{ id: '2' }]);
  assert.equal(await new UserRepository().demoteAdminIfNotLast('2', manager), 'LAST_ADMIN');
  assert.deepEqual(updates, []);
});

test('demoteAdminIfNotLast：目標取得鎖時已不是 ADMIN（被並發降級）回 NOT_ADMIN 且不更新', async () => {
  const { updates, manager } = fakeTransactionManager([{ id: '1' }, { id: '3' }]);
  assert.equal(await new UserRepository().demoteAdminIfNotLast('2', manager), 'NOT_ADMIN');
  assert.deepEqual(updates, []);
});
