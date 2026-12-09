const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AdminEventService,
  validateEventPayload,
  parseEventId,
  DEFAULT_COVER_URL,
} = require('../../src/services/events/adminEvent.service');

const NOW = new Date('2026-12-03T06:00:00Z');
const OPERATOR = { id: '9', nickname: '林管理' };

/** 合法的手動新增 payload（前端表單送出的格式） */
function validPayload(overrides = {}) {
  return {
    name: '2027 花蓮太平洋路跑',
    category: 'ROAD_RUN',
    county: '花蓮縣',
    district: '花蓮市',
    venue: '花蓮港',
    organizer: '花蓮縣政府',
    eventDate: '2027-03-01',
    registrationStart: '2026-12-01',
    registrationEnd: '2027-01-31',
    registrationUrl: 'https://hualien-run.tw',
    description: '沿著太平洋海岸奔跑',
    coverUrl: 'https://cdn.example.com/a.jpg',
    divisionName: '挑戰組',
    distanceKm: 10,
    feeNtd: 800,
    startTime: '06:30',
    ...overrides,
  };
}

/**
 * 以記憶體 Map 實作的假 eventRepository，提供 service 會用到的方法。
 * @param {object[]} seed 初始賽事
 */
function createFakeEventRepo(seed = []) {
  const db = new Map(seed.map((event) => [String(event.id), { ...event }]));
  let nextId = 100;
  return {
    db,
    lastCreated: null,
    lastUpdated: null,
    lastListFilters: null,
    async findEventById(id) {
      return db.has(String(id)) ? { ...db.get(String(id)) } : null;
    },
    async createEvent(data) {
      const saved = { id: String(nextId++), ...data, updatedAt: NOW };
      db.set(saved.id, saved);
      this.lastCreated = data;
      return { ...saved };
    },
    async updateEvent(id, fields) {
      const updated = { ...db.get(String(id)), ...fields };
      db.set(String(id), updated);
      this.lastUpdated = fields;
      return { ...updated };
    },
    async findAdminEvents(filters) {
      this.lastListFilters = filters;
      const rows = [...db.values()].filter((e) => e.status !== 'CANCELLED' && (!filters.status || e.status === filters.status));
      return [rows.slice(filters.offset, filters.offset + filters.limit), rows.length];
    },
    async countAdminEventsByStatus() {
      const counts = { PENDING: 0, PUBLISHED: 0, REJECTED: 0, CLOSED: 0 };
      for (const e of db.values()) {
        if (e.status in counts) counts[e.status] += 1;
      }
      return counts;
    },
    async updateEventStatusIf(id, fromStatus, fields) {
      const current = db.get(String(id));
      if (!current || current.status !== fromStatus) return false;
      db.set(String(id), { ...current, ...fields });
      this.lastUpdated = fields;
      return true;
    },
  };
}

/** 建立一筆既有賽事（模擬 DB 讀出的資料） */
function storedEvent(id, status, overrides = {}) {
  return {
    ...validPayload(),
    id: String(id),
    status,
    source: 'MANUAL_CRAWL',
    sourceName: '運動筆記',
    startTime: '06:30:00',
    submittedAt: NOW,
    publishedAt: null,
    updatedAt: NOW,
    updater: null,
    ...overrides,
  };
}

function createService(seed) {
  const eventRepo = createFakeEventRepo(seed);
  const service = new AdminEventService({ eventRepo, nowFn: () => NOW, todayFn: () => '2026-12-03' });
  return { service, eventRepo };
}

/** 斷言 promise / 函式丟出指定的 AppError */
async function assertAppError(fn, statusCode, code, message) {
  await assert.rejects(async () => fn(), (err) => {
    assert.equal(err.statusCode, statusCode);
    assert.equal(err.code, code);
    if (message) assert.equal(err.message, message);
    return true;
  });
}

// ===== parseEventId =====

test('parseEventId：非正整數一律 400 VALIDATION_ERROR', async () => {
  // 1.0、1e3、0x1F 等 Number() 可轉換但 PostgreSQL bigint 不接受的寫法也要擋下
  for (const id of ['abc', '0', '-1', '1.5', '', undefined, '1.0', '1e3', '0x1F', '012', '9223372036854775808', '99999999999999999999']) {
    await assertAppError(() => parseEventId(id), 400, 'VALIDATION_ERROR', '賽事編號格式錯誤');
  }
  assert.equal(parseEventId('12'), '12');
  assert.equal(parseEventId('9223372036854775807'), '9223372036854775807');
});

// ===== validateEventPayload =====

test('validateEventPayload：合法 payload 通過並回傳正規化欄位', () => {
  const result = validateEventPayload(validPayload({ name: '  2027 花蓮太平洋路跑  ', status: 'CLOSED', id: 999 }));
  assert.equal(result.name, '2027 花蓮太平洋路跑');
  assert.equal(result.distanceKm, 10);
  // 不接受 payload 夾帶的 status / id
  assert.equal(Object.hasOwn(result, 'status'), false);
  assert.equal(Object.hasOwn(result, 'id'), false);
});

const INVALID_CASES = [
  [{ name: '   ' }, '請輸入活動名稱'],
  [{ category: 'SWIM' }, '請選擇有效的賽事分類'],
  [{ county: '' }, '請選擇縣市'],
  [{ district: undefined }, '請選擇鄉鎮區'],
  [{ venue: '' }, '請輸入集合地點'],
  [{ organizer: null }, '請輸入主辦單位'],
  [{ eventDate: '2026-02-30' }, '請輸入有效的活動日期'],
  [{ registrationEnd: '' }, '請輸入有效的報名截止日期'],
  [{ registrationUrl: 'http://hualien-run.tw' }, '請輸入以 https:// 開頭的有效網址'],
  [{ registrationUrl: '' }, '請輸入以 https:// 開頭的有效網址'],
  [{ distanceKm: 0 }, '請輸入大於 0 的距離（公里）'],
  [{ distanceKm: 'abc' }, '請輸入大於 0 的距離（公里）'],
  [{ distanceKm: true }, '請輸入大於 0 的距離（公里）'],
  [{ distanceKm: 10000 }, '距離須介於 0.01 至 9999.99 公里'],
  [{ distanceKm: 0.001 }, '距離須介於 0.01 至 9999.99 公里'],
  [{ registrationStart: '2026/12/01' }, '請輸入有效的報名開始日期'],
  [{ feeNtd: -1 }, '報名費須為 0 以上的整數'],
  [{ feeNtd: 1.5 }, '報名費須為 0 以上的整數'],
  [{ feeNtd: true }, '報名費須為 0 以上的整數'],
  [{ feeNtd: 2147483648 }, '報名費不可超過 2147483647 元'],
  [{ startTime: '25:00' }, '起跑時間格式須為 HH:mm'],
  [{ registrationStart: '2027-02-01' }, '報名開始日期不可晚於報名截止日期'],
  [{ registrationEnd: '2027-03-02' }, '報名截止日期不可晚於活動日期'],
  [{ name: 'a'.repeat(151) }, '活動名稱不可超過 150 字'],
  [{ venue: 'a'.repeat(151) }, '集合地點不可超過 150 字'],
  [{ county: 'a'.repeat(31) }, '縣市不可超過 30 字'],
  [{ coverUrl: `https://${'a'.repeat(500)}` }, '封面圖片網址不可超過 500 字'],
  [{ divisionName: 'a'.repeat(101) }, '組別名稱不可超過 100 字'],
  // 封面網址會直接放進前台 <img src>，只接受 https:// 或 /images/ 開頭
  [{ coverUrl: 'javascript:alert(1)' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: 'JAVASCRIPT:alert(1)' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: 'data:image/png;base64,AAAA' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: 'http://cdn.example.com/a.jpg' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: '//evil.example.com/a.jpg' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: 'https://' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: 'https://cdn.example.com/a b.jpg' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: '/images/../admin' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
  [{ coverUrl: '/uploads/a.jpg' }, '封面圖片網址須以 https:// 或 /images/ 開頭'],
];

for (const [overrides, message] of INVALID_CASES) {
  test(`validateEventPayload：${JSON.stringify(overrides).slice(0, 40)} → ${message}`, async () => {
    await assertAppError(() => validateEventPayload(validPayload(overrides)), 400, 'VALIDATION_ERROR', message);
  });
}

test('validateEventPayload：選填欄位送空字串視為未填', () => {
  const result = validateEventPayload(validPayload({
    registrationStart: '',
    feeNtd: '',
    startTime: '',
    description: '',
    coverUrl: '',
    divisionName: '',
  }));
  assert.equal(result.registrationStart, null);
  assert.equal(result.feeNtd, null);
  assert.equal(result.startTime, null);
  assert.equal(result.description, null);
  assert.equal(result.divisionName, null);
  assert.equal(result.coverUrl, DEFAULT_COVER_URL);
  assert.equal(DEFAULT_COVER_URL, '/images/cover-meadow.jpg');
});

test('validateEventPayload：封面接受 S3、爬蟲保留的外部 https 網址與站內 /images/ 預設圖', () => {
  for (const coverUrl of [
    'https://pacer-covers.s3.ap-northeast-1.amazonaws.com/covers/2026/12/uuid.jpg',
    'https://running.biji.co/static/default_jpg/competition_470x246.jpg',
    '/images/cover-meadow.jpg',
  ]) {
    assert.equal(validateEventPayload(validPayload({ coverUrl })).coverUrl, coverUrl);
  }
  // 前後空白會先去除再檢查
  assert.equal(validateEventPayload(validPayload({ coverUrl: '  /images/cover-meadow.jpg ' })).coverUrl, '/images/cover-meadow.jpg');
});

test('validateEventPayload：數字欄位接受數字字串', () => {
  const result = validateEventPayload(validPayload({ distanceKm: '21.0975', feeNtd: '1200' }));
  assert.equal(result.distanceKm, 21.0975);
  assert.equal(result.feeNtd, 1200);
});

test('validateEventPayload：body 不是物件時回 400', async () => {
  await assertAppError(() => validateEventPayload(undefined), 400, 'VALIDATION_ERROR', '請輸入活動名稱');
});

// ===== listEvents =====

test('listEvents：不合法的 status / category / source 回 400', async () => {
  const { service } = createService();
  for (const query of [{ status: 'CANCELLED' }, { category: 'SWIM' }, { source: 'UNKNOWN' }]) {
    await assertAppError(() => service.listEvents(query), 400, 'VALIDATION_ERROR');
  }
});

test('listEvents：預設每頁 8 筆、上限 50，statusCounts 含 ALL', async () => {
  const seed = [
    storedEvent(1, 'PENDING'),
    storedEvent(2, 'PUBLISHED'),
    storedEvent(3, 'REJECTED'),
    storedEvent(4, 'CANCELLED'),
  ];
  const { service, eventRepo } = createService(seed);

  const result = await service.listEvents({});
  assert.deepEqual(result.pagination, { page: 1, pageSize: 8, total: 3 });
  assert.deepEqual(result.statusCounts, { ALL: 3, PENDING: 1, PUBLISHED: 1, REJECTED: 1, CLOSED: 0 });
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[0].id, 1);

  await service.listEvents({ pageSize: '100', keyword: '  花蓮 ' });
  assert.equal(eventRepo.lastListFilters.limit, 50);
  assert.equal(eventRepo.lastListFilters.keyword, '花蓮');
});

test('listEvents：status / category / source / county 送空字串視為未帶', async () => {
  const { service, eventRepo } = createService([storedEvent(1, 'PENDING'), storedEvent(2, 'PUBLISHED')]);
  const result = await service.listEvents({ status: '', category: '', source: '  ', county: '' });
  assert.equal(result.pagination.total, 2);
  assert.equal(eventRepo.lastListFilters.status, undefined);
  assert.equal(eventRepo.lastListFilters.category, undefined);
  assert.equal(eventRepo.lastListFilters.source, undefined);
  assert.equal(eventRepo.lastListFilters.county, undefined);
});

// ===== getEvent =====

test('getEvent：不存在或已取消回 404 NOT_FOUND', async () => {
  const { service } = createService([storedEvent(1, 'CANCELLED')]);
  await assertAppError(() => service.getEvent('1'), 404, 'NOT_FOUND', '找不到此賽事');
  await assertAppError(() => service.getEvent('999'), 404, 'NOT_FOUND');
  await assertAppError(() => service.getEvent('abc'), 400, 'VALIDATION_ERROR');
});

test('getEvent：回傳後台單筆格式', async () => {
  const { service } = createService([storedEvent(1, 'PENDING')]);
  const detail = await service.getEvent('1');
  assert.equal(detail.id, 1);
  assert.equal(detail.startTime, '06:30');
  assert.equal(detail.status, 'PENDING');
});

// ===== createEvent =====

test('createEvent：直接發布、來源 MANUAL，並記錄建立者與更新者', async () => {
  const { service, eventRepo } = createService();
  const detail = await service.createEvent(validPayload({ coverUrl: '' }), OPERATOR);

  assert.equal(detail.status, 'PUBLISHED');
  assert.equal(detail.source, 'MANUAL');
  assert.equal(detail.sourceName, null);
  assert.equal(detail.publishedAt, NOW.toISOString());
  assert.equal(detail.coverUrl, DEFAULT_COVER_URL);
  assert.deepEqual(eventRepo.lastCreated.creator, { id: '9' });
  assert.deepEqual(eventRepo.lastCreated.updater, { id: '9' });
});

test('createEvent：驗證失敗不會寫入', async () => {
  const { service, eventRepo } = createService();
  await assertAppError(() => service.createEvent(validPayload({ name: '' }), OPERATOR), 400, 'VALIDATION_ERROR');
  assert.equal(eventRepo.db.size, 0);
});

// ===== updateEvent =====

test('updateEvent：已棄用 / 已下架回 409 EVENT_NOT_EDITABLE', async () => {
  const { service } = createService([storedEvent(1, 'REJECTED'), storedEvent(2, 'CLOSED')]);
  await assertAppError(() => service.updateEvent('1', validPayload(), OPERATOR), 409, 'EVENT_NOT_EDITABLE', '此狀態的賽事無法編輯');
  await assertAppError(() => service.updateEvent('2', validPayload(), OPERATOR), 409, 'EVENT_NOT_EDITABLE');
});

test('updateEvent：已取消或不存在回 404', async () => {
  const { service } = createService([storedEvent(1, 'CANCELLED')]);
  await assertAppError(() => service.updateEvent('1', validPayload(), OPERATOR), 404, 'NOT_FOUND');
});

test('updateEvent：待審核賽事更新內容後狀態不變，並記錄更新者', async () => {
  const { service, eventRepo } = createService([storedEvent(1, 'PENDING')]);
  const detail = await service.updateEvent('1', validPayload({ name: '改過的名稱', status: 'PUBLISHED' }), OPERATOR);
  assert.equal(detail.name, '改過的名稱');
  assert.equal(detail.status, 'PENDING');
  assert.deepEqual(eventRepo.lastUpdated.updater, { id: '9' });
  assert.equal(Object.hasOwn(eventRepo.lastUpdated, 'status'), false);
});

// ===== changeStatus（A21）=====

test('changeStatus：三條合法轉換都成功，發布時寫入 publishedAt', async () => {
  const { service, eventRepo } = createService([
    storedEvent(1, 'PENDING'),
    storedEvent(2, 'PENDING'),
    storedEvent(3, 'PUBLISHED', { publishedAt: new Date('2026-11-01T00:00:00Z') }),
  ]);

  assert.deepEqual(await service.changeStatus('1', 'PUBLISHED', OPERATOR), {
    id: 1, status: 'PUBLISHED', publishedAt: NOW.toISOString(),
  });
  assert.deepEqual(eventRepo.lastUpdated.updater, { id: '9' });

  assert.deepEqual(await service.changeStatus('2', 'REJECTED', OPERATOR), { id: 2, status: 'REJECTED', publishedAt: null });
  assert.equal(Object.hasOwn(eventRepo.lastUpdated, 'publishedAt'), false);

  // 下架保留原本的發布時間
  assert.deepEqual(await service.changeStatus('3', 'CLOSED', OPERATOR), {
    id: 3, status: 'CLOSED', publishedAt: '2026-11-01T00:00:00.000Z',
  });
});

test('changeStatus：不允許的轉換回 409 INVALID_STATUS_TRANSITION', async () => {
  const cases = [['PENDING', 'CLOSED'], ['PUBLISHED', 'REJECTED'], ['PUBLISHED', 'PUBLISHED'], ['REJECTED', 'PUBLISHED'], ['CLOSED', 'PUBLISHED']];
  for (const [from, to] of cases) {
    const { service } = createService([storedEvent(1, from)]);
    await assertAppError(() => service.changeStatus('1', to, OPERATOR), 409, 'INVALID_STATUS_TRANSITION', '目前狀態不允許此操作');
  }
});

test('changeStatus：目標狀態不合法回 400', async () => {
  const { service } = createService([storedEvent(1, 'PENDING')]);
  for (const status of ['PENDING', 'CANCELLED', undefined]) {
    await assertAppError(() => service.changeStatus('1', status, OPERATOR), 400, 'VALIDATION_ERROR', '請提供有效的賽事狀態');
  }
});

test('changeStatus：已被其他管理員搶先變更（條件式更新 0 筆）回 409', async () => {
  const { service, eventRepo } = createService([storedEvent(1, 'PENDING')]);
  eventRepo.updateEventStatusIf = async () => false;
  await assertAppError(() => service.changeStatus('1', 'PUBLISHED', OPERATOR), 409, 'INVALID_STATUS_TRANSITION');
});

test('changeStatus：已取消的賽事回 404', async () => {
  const { service } = createService([storedEvent(1, 'CANCELLED')]);
  await assertAppError(() => service.changeStatus('1', 'PUBLISHED', OPERATOR), 404, 'NOT_FOUND');
});

// ===== cancelEvent（A22）=====

test('cancelEvent：任一未取消狀態都可取消，之後查不到但資料仍在', async () => {
  const statuses = ['PENDING', 'PUBLISHED', 'REJECTED', 'CLOSED'];
  const { service, eventRepo } = createService(statuses.map((status, i) => storedEvent(i + 1, status)));
  for (let i = 1; i <= statuses.length; i += 1) {
    assert.equal(await service.cancelEvent(String(i), OPERATOR), null);
    await assertAppError(() => service.getEvent(String(i)), 404, 'NOT_FOUND');
    assert.equal(eventRepo.db.get(String(i)).status, 'CANCELLED');
  }
  assert.deepEqual(eventRepo.lastUpdated.updater, { id: '9' });
});

test('cancelEvent：已取消或被搶先取消回 404', async () => {
  const { service, eventRepo } = createService([storedEvent(1, 'CANCELLED'), storedEvent(2, 'PENDING')]);
  await assertAppError(() => service.cancelEvent('1', OPERATOR), 404, 'NOT_FOUND');
  eventRepo.updateEventStatusIf = async () => false;
  await assertAppError(() => service.cancelEvent('2', OPERATOR), 404, 'NOT_FOUND');
});

// ===== createCoverUploadUrl（A23）=====

/** 建立記錄收到參數的假 s3Service */
function createFakeS3() {
  return {
    received: null,
    async createPresignedUploadUrl(params) {
      this.received = params;
      return { uploadUrl: `https://upload/${params.key}`, fileUrl: `https://file/${params.key}` };
    },
  };
}

test('createCoverUploadUrl：依年月與 UUID 產生 key，回傳 300 秒有效網址', async () => {
  const s3Service = createFakeS3();
  const service = new AdminEventService({ eventRepo: createFakeEventRepo(), s3Service, todayFn: () => '2026-12-03' });
  const result = await service.createCoverUploadUrl({ fileName: 'cover.png', contentType: 'image/png', fileSize: 2048 });

  assert.match(s3Service.received.key, /^covers\/2026\/12\/[0-9a-f-]{36}\.png$/);
  assert.equal(s3Service.received.contentType, 'image/png');
  assert.equal(s3Service.received.contentLength, 2048);
  assert.equal(result.expiresIn, 300);
  assert.equal(result.fileUrl, `https://file/${s3Service.received.key}`);
  assert.equal(result.uploadUrl, `https://upload/${s3Service.received.key}`);
});

test('createCoverUploadUrl：檔名、類型、大小不符回 400', async () => {
  const service = new AdminEventService({ eventRepo: createFakeEventRepo(), s3Service: createFakeS3() });
  const base = { fileName: 'cover.jpg', contentType: 'image/jpeg', fileSize: 1000 };
  const cases = [
    [{ fileName: '' }, '請提供檔案名稱'],
    [{ contentType: 'image/gif' }, '僅支援 JPG 或 PNG 圖片'],
    [{ fileSize: 5 * 1024 * 1024 + 1 }, '圖片大小不可超過 5MB'],
    [{ fileSize: 0 }, '圖片大小不可超過 5MB'],
  ];
  for (const [overrides, message] of cases) {
    await assertAppError(() => service.createCoverUploadUrl({ ...base, ...overrides }), 400, 'VALIDATION_ERROR', message);
  }
  // 剛好 5MB 可以通過
  const ok = await service.createCoverUploadUrl({ ...base, fileSize: 5 * 1024 * 1024 });
  assert.equal(ok.expiresIn, 300);
});
