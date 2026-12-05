# 後台賽事管理 API（A16～A23）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 runner_project 實作後台賽事管理 A16～A23 共 8 支 ADMIN API。

**Architecture:** 比照現有手動爬取：`routes/admin.routes.js` → controller（Express 5，不包 try/catch）→ service class（constructor 注入 repository / s3Service，匯出 class 與單例）→ repository（TypeORM 1.x EntitySchema）。輸出一律經 `mappers/event.mapper.js`，回應走 `utils/response.js`。

**Tech Stack:** Node 24、Express 5.3、TypeORM 1.1.2（PostgreSQL）、@aws-sdk/client-s3 3.1182.0、node:test、ESLint 10。

**Spec:** `docs/superpowers/specs/2026-12-03-admin-events-api-design.md`

## Global Constraints

- 所有註解（含 JSDoc）使用繁體中文；src 內禁止 `console`，用 `src/utils/logger.js`。
- 新 src 檔案比照 `eventCrawler.service.js`：2 空白縮排、分號、CommonJS。
- **沿用現有模組，不得重複開發**（spec §4）；不足時在原檔擴充。
- 錯誤回應維持 `{ success: false, message, code }`，**不加 `fields`**；驗證遇到第一個錯誤就丟 `AppError(message, 400, 'VALIDATION_ERROR')`。
- 不修改 A24、不新增 migration、不修改前端。
- 回應中 `id` 為 number、日期 `YYYY-MM-DD`、時間戳 ISO 字串、`startTime` 為 `HH:mm`。
- `CANCELLED` 賽事在 A16～A22 一律視為不存在（列表排除、單筆 404）。
- 預設封面：`/images/cover-meadow.jpg`；封面上傳網址 300 秒失效；檔案上限 5MB（5 * 1024 * 1024）；只收 `image/jpeg`、`image/png`。
- Commit 訊息依使用者規範：`<prefix>: <中文摘要>`，空一行後以 `--- 類別 ---` 分段條列。

## Review Focus

1. **非數字 / 非正整數的 `:id`（如 `/admin/events/abc`、`0`）**：應回 400 `VALIDATION_ERROR`，不可因 TypeORM 1.x where 收到怪值而變 500。→ Task 4 測試 `parseEventId`。
2. **不存在的日期（`2026-02-30`）或非 `YYYY-MM-DD` 格式（`2026/12/27`）**：`Date.parse('2026-02-30')` 在 V8 會成功，若放行會在 DB 寫入時變 500；應回 400。→ Task 1 測試 `isValidDateOnly`、Task 4 驗證測試。
3. **表單送來的空字串選填欄位**（`registrationStart: ''`、`feeNtd: ''`、`startTime: ''`、`coverUrl: ''`、`description: ''`）：應視為未填（存 `null` / 預設封面），不可回 400。→ Task 4 測試。
4. **兩位管理員同時審核同一筆**：後到者的條件式更新影響 0 筆，應回 409 `INVALID_STATUS_TRANSITION`，不可覆蓋。→ Task 5 測試。
5. **針對 `CANCELLED` 賽事的任何操作**（A17 `?status=CANCELLED`、A18 / A20 / A21 / A22 對 CANCELLED 的 id）：列表參數回 400，單筆操作回 404。→ Task 4、Task 5 測試。

---

## File Structure

| 檔案 | 責任 |
|---|---|
| `src/utils/validators.js`（擴充） | 新增 `isValidDateOnly` |
| `src/utils/response.js`（擴充） | `paginated` 選填 `extraMeta` |
| `src/mappers/user.mapper.js`（擴充） | 匯出既有 `toIsoString` 供 event.mapper 重用 |
| `src/mappers/event.mapper.js`（新增） | entity → 後台回應格式 |
| `src/repositories/event.repository.js`（擴充） | 後台查詢、統計、條件式更新 |
| `src/repositories/user.repository.js`（擴充） | `countUsers` |
| `src/services/storage/s3.service.js`（擴充） | `createPresignedUploadUrl` |
| `src/services/events/adminEvent.service.js`（新增） | A17～A23 業務邏輯、驗證、狀態機 |
| `src/services/admin/adminOverview.service.js`（新增） | A16 |
| `src/controllers/admin-event.controller.js`、`admin-overview.controller.js`、`admin-upload.controller.js`（新增） | 取參數、呼叫 service、回應 |
| `src/routes/admin.routes.js`（擴充） | 掛路由 |
| `src/openapi.js`（擴充） | A16～A23 文件 |

---

### Task 1: 共用工具擴充（日期驗證、分頁 meta、toIsoString 匯出）

**Files:**
- Modify: `src/utils/validators.js`、`src/utils/response.js`、`src/mappers/user.mapper.js`
- Test: `tests/unit/utils.test.js`（既有檔，追加）

**Interfaces:**
- Produces:
  - `isValidDateOnly(value: unknown): boolean` — 必須符合 `/^\d{4}-\d{2}-\d{2}$/` 且為真實存在的日期。
  - `paginated(res, data, { page, pageSize, total }, extraMeta?: object)` — `extraMeta` 展開合併進 `meta`（放在 totalPages 之後）。
  - `user.mapper` 新增匯出 `toIsoString(value): string | null`（函式本體不變）。

- [ ] **Step 1: 寫失敗測試**（追加到 `tests/unit/utils.test.js`）

```js
test('isValidDateOnly：只接受真實存在的 YYYY-MM-DD', () => {
  assert.equal(isValidDateOnly('2026-12-27'), true);
  assert.equal(isValidDateOnly('2028-02-29'), true);
  assert.equal(isValidDateOnly('2026-02-30'), false);
  assert.equal(isValidDateOnly('2026/12/27'), false);
  assert.equal(isValidDateOnly('2026-12-27T00:00:00Z'), false);
  assert.equal(isValidDateOnly(''), false);
  assert.equal(isValidDateOnly(null), false);
});

test('paginated：extraMeta 會合併進 meta，未提供時維持原格式', () => {
  // 以假 res 捕捉 json 內容
  const captured = {};
  const res = { status(code) { captured.status = code; return this; }, json(body) { captured.body = body; return this; } };
  paginated(res, [], { page: 1, pageSize: 8, total: 9 }, { statusCounts: { ALL: 9 } });
  assert.deepEqual(captured.body.meta, { page: 1, pageSize: 8, total: 9, totalPages: 2, statusCounts: { ALL: 9 } });
  paginated(res, [], { page: 1, pageSize: 8, total: 0 });
  assert.deepEqual(captured.body.meta, { page: 1, pageSize: 8, total: 0, totalPages: 0 });
});
```

- [ ] **Step 2: 執行確認失敗**

Run: `node --test tests/unit/utils.test.js`
Expected: FAIL（`isValidDateOnly is not a function`）

- [ ] **Step 3: 實作**
  - `validators.js`：`isValidDateOnly` 先比對正規式，再以 `new Date(\`${value}T00:00:00Z\`).toISOString().slice(0, 10) === value` 確認日期真實存在；加入 `module.exports`。
  - `response.js`：`paginated` 加第 4 參數 `extraMeta = {}`，更新 JSDoc。
  - `user.mapper.js`：`module.exports = { toPublicUser, toIsoString }`。

- [ ] **Step 4: 執行確認通過**

Run: `npm test`
Expected: 全部 PASS（含既有測試）

- [ ] **Step 5: Commit**

```bash
git add src/utils/validators.js src/utils/response.js src/mappers/user.mapper.js tests/unit/utils.test.js
git commit -m "feat: 新增日期格式驗證與分頁額外 meta 支援

--- feat ---
1. 新增 isValidDateOnly 驗證真實存在的 YYYY-MM-DD
2. 擴充 paginated 支援選填 extraMeta
3. 匯出 user.mapper 的 toIsoString 供其他 mapper 重用"
```

---

### Task 2: event.mapper

**Files:**
- Create: `src/mappers/event.mapper.js`
- Test: `tests/unit/event.mapper.test.js`

**Interfaces:**
- Consumes: `toIsoString`（Task 1）
- Produces:
  - `toAdminEventRow(event): { id, name, category, eventDate, county, source, status, updatedAt, coverUrl }`
  - `toAdminEventDetail(event): { id, name, category, county, district, venue, organizer, eventDate, registrationStart, registrationEnd, registrationUrl, description, coverUrl, divisionName, distanceKm, feeNtd, startTime, status, source, sourceName, sourceUrl, submittedAt, publishedAt, updatedAt, updatedBy }`
  - `toCrawlLog(job): { id, startedAt, trigger, operator, status, fetchedCount, submittedCount, failureReason }`
  - 規則：`id` → `Number`；時間戳經 `toIsoString`；`startTime` `'06:30:00'` → `'06:30'`（null 維持 null）；`updatedBy` / `operator` 取關聯的 `nickname`，無關聯為 `null`；可為空欄位一律輸出 `null` 而非 `undefined`。

- [ ] **Step 1: 寫失敗測試**

```js
test('toAdminEventDetail：轉型 id、裁切 startTime、updatedBy 取暱稱', () => {
  const detail = toAdminEventDetail({
    id: '201', name: '冬山河路跑', category: 'ROAD_RUN', county: '宜蘭縣', district: '冬山鄉',
    venue: '親水公園', organizer: '宜蘭縣政府', eventDate: '2026-12-27', registrationStart: null,
    registrationEnd: '2026-11-30', registrationUrl: 'https://a.tw', description: null,
    coverUrl: '/images/cover-meadow.jpg', divisionName: '挑戰組', distanceKm: 10, feeNtd: 800,
    startTime: '07:00:00', status: 'PENDING', source: 'MANUAL_CRAWL', sourceName: '運動筆記',
    sourceUrl: null, submittedAt: new Date('2026-10-09T03:02:00Z'), publishedAt: null,
    updatedAt: new Date('2026-10-09T03:02:00Z'), updater: { id: '1', nickname: '林管理' },
  });
  assert.equal(detail.id, 201);
  assert.equal(detail.startTime, '07:00');
  assert.equal(detail.updatedBy, '林管理');
  assert.equal(detail.submittedAt, '2026-10-09T03:02:00.000Z');
  assert.equal(detail.publishedAt, null);
});

test('toAdminEventDetail：無 updater 時 updatedBy 為 null', () => { /* updater: null → updatedBy === null */ });
test('toAdminEventRow：只輸出列表欄位', () => { /* Object.keys 等於 9 個列表欄位 */ });
test('toCrawlLog：operator 取暱稱，排程無操作者為 null', () => { /* id 為 number、operator null */ });
```

- [ ] **Step 2: 執行確認失敗**

Run: `node --test tests/unit/event.mapper.test.js`
Expected: FAIL（Cannot find module）

- [ ] **Step 3: 實作 `src/mappers/event.mapper.js`**（匯出上述三個函式）

- [ ] **Step 4: 執行確認通過**

Run: `node --test tests/unit/event.mapper.test.js`
Expected: PASS

- [ ] **Step 5: Commit**（`feat: 新增後台賽事與爬蟲紀錄的輸出 mapper`，格式同 Task 1）

---

### Task 3: repository 擴充

**Files:**
- Modify: `src/repositories/event.repository.js`、`src/repositories/user.repository.js`
- Test: `tests/unit/event.repository.test.js`（新增，以假 QueryBuilder 檢查查詢組裝；實際 SQL 結果由 Task 10 實機驗證）

**Interfaces:**
- Produces（皆接受最後一個選用參數 `manager`，比照既有方法）：
  - `eventRepository.findAdminEvents({ status?, keyword?, category?, county?, source?, limit, offset }): Promise<[object[], number]>` — 一律 `event.status != 'CANCELLED'`；`keyword` 以 `event.name ILIKE :keyword`（`%keyword%`）；排序 `event.updatedAt DESC`；`take(limit).skip(offset)`；`getManyAndCount()`。
  - `eventRepository.countAdminEventsByStatus({ keyword?, category?, county?, source? }): Promise<{ PENDING: number, PUBLISHED: number, REJECTED: number, CLOSED: number }>` — 同一組篩選、排除 CANCELLED，`groupBy('event.status')` 的 raw count 轉 `Number`，未出現的狀態補 0。
  - 上兩者共用私有方法 `applyAdminFilters(qb, filters)`（不含 status）。
  - `eventRepository.countEventsBy(where: object): Promise<number>` — `repo.countBy(where)`。
  - `eventRepository.countPublishedSince(since: Date): Promise<number>` — `status = 'PUBLISHED' AND published_at >= :since`。
  - `eventRepository.findLatestPendingEvents(limit: number): Promise<object[]>` — `status = 'PENDING'`，`submittedAt DESC`。
  - `eventRepository.updateEventStatusIf(id, fromStatus: string, fields: object): Promise<boolean>` — `repo.update({ id, status: fromStatus }, fields)`，回傳 `result.affected > 0`。
  - `userRepository.countUsers(where?: object): Promise<number>` — `repo.countBy(where ?? {})`。

- [ ] **Step 1: 寫測試**（`tests/unit/event.repository.test.js`）：以假 QueryBuilder 物件（記錄 `andWhere`、`orderBy`、`take`、`skip` 呼叫）注入 `getRepository` 回傳值，斷言：
  - `findAdminEvents({ status: 'PENDING', keyword: '馬拉松', limit: 8, offset: 8 })` 有呼叫含 `CANCELLED` 排除的 where、`status = :status`、`ILIKE` 參數為 `%馬拉松%`、`orderBy('event.updatedAt', 'DESC')`、`take(8)`、`skip(8)`。
  - 未帶的篩選不產生對應 `andWhere`。
  - `countAdminEventsByStatus` 把 raw `[{ status: 'PENDING', count: '3' }]` 轉成 `{ PENDING: 3, PUBLISHED: 0, REJECTED: 0, CLOSED: 0 }`。
  - `updateEventStatusIf` 在 `affected: 0` 回 `false`、`affected: 1` 回 `true`。

- [ ] **Step 2: 執行確認失敗**

Run: `node --test tests/unit/event.repository.test.js`
Expected: FAIL（方法不存在）

- [ ] **Step 3: 實作上述方法**（JSDoc 繁中；QueryBuilder 一律具名參數）

- [ ] **Step 4: 執行確認通過**

Run: `node --test tests/unit/event.repository.test.js && npm run lint`
Expected: PASS、lint 無 error

- [ ] **Step 5: Commit**（`feat: 擴充賽事與會員 repository 的後台查詢與統計`）

---

### Task 4: AdminEventService — 驗證、列表、單筆、新增、編輯（A17～A20）

**Files:**
- Create: `src/services/events/adminEvent.service.js`
- Test: `tests/unit/adminEvent.service.test.js`

**Interfaces:**
- Consumes: Task 1 `isValidDateOnly`；既有 `isNonEmptyString`、`isPositiveInteger`、`parsePagination`；Task 2 mapper；Task 3 repository 方法；既有 `findEventById`、`createEvent`、`updateEvent`。
- Produces:
  - `class AdminEventService({ eventRepo = eventRepository, s3Service = s3StorageService, nowFn = () => new Date(), todayFn = getTodayInTaipei } = {})`
  - `parseEventId(id): string` — 非正整數丟 `AppError('賽事編號格式錯誤', 400, 'VALIDATION_ERROR')`。
  - `validateEventPayload(body): object` — 回傳正規化欄位（字串 trim；選填空字串 → `null`；`distanceKm` / `feeNtd` 接受數字或數字字串並轉 number；`coverUrl` 空值 → `/images/cover-meadow.jpg`）。
  - `listEvents(query): Promise<{ rows, pagination: { page, pageSize, total }, statusCounts }>` — `statusCounts` 含 `ALL`（四狀態加總）。
  - `getEvent(id): Promise<AdminEventDetail>`
  - `createEvent(body, operator): Promise<AdminEventDetail>`
  - `updateEvent(id, body, operator): Promise<AdminEventDetail>`
  - 私有 `findActiveEvent(id)`：查無或 `CANCELLED` 丟 `AppError('找不到此賽事', 404, 'NOT_FOUND')`。
  - 匯出：`{ AdminEventService, adminEventService: new AdminEventService(), validateEventPayload, parseEventId, DEFAULT_COVER_URL }`
  - enum 來源：`category` / `source` 允許值取自 `EventSchema.options.columns.category.enum`、`.source.enum`（不另寫常數）；A17 可篩選狀態固定 `['PENDING', 'PUBLISHED', 'REJECTED', 'CLOSED']`。

**驗證規則與訊息（依序，遇錯即停）：**

| 順序 | 條件 | message |
|---|---|---|
| 1 | `name` 空 | 請輸入活動名稱 |
| 2 | `category` 不在 enum | 請選擇有效的賽事分類 |
| 3 | `county` 空 | 請選擇縣市 |
| 4 | `district` 空 | 請選擇鄉鎮區 |
| 5 | `venue` 空 | 請輸入集合地點 |
| 6 | `organizer` 空 | 請輸入主辦單位 |
| 7 | `eventDate` 非 `isValidDateOnly` | 請輸入有效的活動日期 |
| 8 | `registrationEnd` 非 `isValidDateOnly` | 請輸入有效的報名截止日期 |
| 9 | `registrationUrl` 空或非 `https://` 開頭 | 請輸入以 https:// 開頭的有效網址 |
| 10 | `distanceKm` 非 > 0 的有限數字 | 請輸入大於 0 的距離（公里） |
| 11 | `registrationStart` 有值但非 `isValidDateOnly` | 請輸入有效的報名開始日期 |
| 12 | `feeNtd` 有值但非 ≥ 0 整數 | 報名費須為 0 以上的整數 |
| 13 | `startTime` 有值但不符 `/^([01]\d|2[0-3]):[0-5]\d$/` | 起跑時間格式須為 HH:mm |
| 14 | `registrationStart > registrationEnd` | 報名開始日期不可晚於報名截止日期 |
| 15 | `registrationEnd > eventDate` | 報名截止日期不可晚於活動日期 |
| 16 | 超過長度（name 150、venue 150、organizer 150、county 30、district 30、registrationUrl 500、coverUrl 500、divisionName 100） | `${欄位中文名}不可超過 ${上限} 字` |

**create / update 寫入欄位：**
- create：正規化欄位 ＋ `status: 'PUBLISHED'`、`source: 'MANUAL'`、`sourceName: null`、`publishedAt: nowFn()`、`creator: { id: operator.id }`、`updater: { id: operator.id }`；存檔後以 `findEventById` 重查再 `toAdminEventDetail`。
- update：先 `findActiveEvent`；狀態非 `PENDING` / `PUBLISHED` 丟 `AppError('此狀態的賽事無法編輯', 409, 'EVENT_NOT_EDITABLE')`；`updateEvent(id, { ...正規化欄位, updater: { id: operator.id } })` 後 `findEventById` 重查。

- [ ] **Step 1: 寫失敗測試**（假 eventRepo 以記憶體 Map 實作 Task 3 與既有方法；測試名稱與斷言）
  - `parseEventId`：`'abc'`、`'0'`、`'-1'`、`'1.5'` 皆丟 400 `VALIDATION_ERROR`；`'12'` 回 `'12'`。
  - `validateEventPayload`：合法完整 payload 通過；表中 16 條各一個案例，斷言 `err.statusCode === 400`、`err.code === 'VALIDATION_ERROR'`、`err.message` 等於表中文字；`eventDate: '2026-02-30'` → 「請輸入有效的活動日期」。
  - `validateEventPayload`：`registrationStart: ''`、`feeNtd: ''`、`startTime: ''`、`description: ''`、`coverUrl: ''` 通過，回傳 `null` / `DEFAULT_COVER_URL`；`distanceKm: '10'` 轉成 `10`。
  - `listEvents({ status: 'CANCELLED' })`、`{ category: 'X' }`、`{ source: 'X' }` 丟 400。
  - `listEvents({})`：預設 `pageSize` 8；`{ pageSize: '100' }` 被限制為 50；`statusCounts.ALL` 等於四狀態加總。
  - `getEvent`：CANCELLED 或不存在 → 404 `NOT_FOUND`。
  - `createEvent`：回傳 `status === 'PUBLISHED'`、`source === 'MANUAL'`、`publishedAt` 等於注入的 `nowFn` 時間、寫入資料含 `creator.id` 與 `updater.id`。
  - `updateEvent`：REJECTED / CLOSED → 409 `EVENT_NOT_EDITABLE`；PENDING 成功後 `status` 仍為 PENDING。

- [ ] **Step 2: 執行確認失敗**

Run: `node --test tests/unit/adminEvent.service.test.js`
Expected: FAIL（Cannot find module）

- [ ] **Step 3: 實作 A17～A20 部分**

- [ ] **Step 4: 執行確認通過**

Run: `node --test tests/unit/adminEvent.service.test.js && npm run lint`
Expected: PASS

- [ ] **Step 5: Commit**（`feat: 新增後台賽事列表、單筆、新增與編輯的業務邏輯`）

---

### Task 5: AdminEventService — 狀態變更與取消（A21、A22）

**Files:**
- Modify: `src/services/events/adminEvent.service.js`
- Test: `tests/unit/adminEvent.service.test.js`（追加）

**Interfaces:**
- Consumes: Task 3 `updateEventStatusIf`；Task 4 `parseEventId`、`findActiveEvent`。
- Produces:
  - `changeStatus(id, status, operator): Promise<{ id: number, status, publishedAt: string | null }>`
  - `cancelEvent(id, operator): Promise<null>`
  - 常數 `STATUS_TRANSITIONS = { PENDING: ['PUBLISHED', 'REJECTED'], PUBLISHED: ['CLOSED'] }`（未列出的狀態不可轉換）。

**規則：**
- `status` 不在 `['PUBLISHED', 'REJECTED', 'CLOSED']` → 400 `VALIDATION_ERROR`「請提供有效的賽事狀態」。
- 不在允許轉換內 → 409 `INVALID_STATUS_TRANSITION`「目前狀態不允許此操作」。
- 以 `updateEventStatusIf(id, 目前狀態, { status, updater: { id: operator.id }, ...(status === 'PUBLISHED' ? { publishedAt: nowFn() } : {}) })`；回傳 `false` → 同上 409。
- `cancelEvent`：`findActiveEvent` 後 `updateEventStatusIf(id, 目前狀態, { status: 'CANCELLED', updater })`；回傳 `false` → 404 `NOT_FOUND`（已被他人取消）。

- [ ] **Step 1: 寫失敗測試**
  - 三條合法轉換各成功；`PENDING→PUBLISHED` 回傳的 `publishedAt` 等於注入時間的 ISO 字串。
  - 不合法：`PENDING→CLOSED`、`PUBLISHED→REJECTED`、`PUBLISHED→PUBLISHED`、`REJECTED→PUBLISHED`、`CLOSED→PUBLISHED` → 409 `INVALID_STATUS_TRANSITION`。
  - `status: 'PENDING'`、`'CANCELLED'`、`undefined` → 400。
  - 競態：假 repo 的 `updateEventStatusIf` 回 `false` → 409。
  - `cancelEvent`：PENDING / PUBLISHED / REJECTED / CLOSED 皆可取消，之後 `getEvent` 回 404；對 CANCELLED 再取消 → 404。

- [ ] **Step 2: 執行確認失敗**

Run: `node --test tests/unit/adminEvent.service.test.js`
Expected: FAIL（`changeStatus is not a function`）

- [ ] **Step 3: 實作**

- [ ] **Step 4: 執行確認通過**

Run: `node --test tests/unit/adminEvent.service.test.js`
Expected: PASS

- [ ] **Step 5: Commit**（`feat: 新增賽事狀態機與取消賽事邏輯`）

---

### Task 6: 封面上傳網址（A23 service 與 S3 擴充）

**Files:**
- Modify: `package.json`、`package-lock.json`、`src/services/storage/s3.service.js`、`src/services/events/adminEvent.service.js`
- Test: `tests/unit/s3.service.test.js`（追加）、`tests/unit/adminEvent.service.test.js`（追加）

**Interfaces:**
- Consumes: 既有 `getConfig`、`isConfigured`、`getClient`、`buildPublicUrl`、`inferExtension`；`getTodayInTaipei`（經 `todayFn` 注入）。
- Produces:
  - `S3StorageService#createPresignedUploadUrl({ key, contentType, contentLength, expiresIn = 300 }): Promise<{ uploadUrl: string, fileUrl: string }>` — 未設定時丟 `Error('AWS S3 尚未設定完整環境變數')`（交由 error-handler 回 500）；以 `getSignedUrl(this.getClient(), new PutObjectCommand({ Bucket, Key, ContentType, ContentLength }), { expiresIn })`。
  - `AdminEventService#createCoverUploadUrl({ fileName, contentType, fileSize }): Promise<{ uploadUrl, fileUrl, expiresIn: 300 }>` — key 為 `covers/${YYYY}/${MM}/${randomUUID()}.${inferExtension(contentType)}`，年月取自 `todayFn()`。

**驗證訊息：** `fileName` 空 →「請提供檔案名稱」；`contentType` 非 jpeg / png →「僅支援 JPG 或 PNG 圖片」；`fileSize` 非正整數或 > 5MB →「圖片大小不可超過 5MB」。皆 400 `VALIDATION_ERROR`。

- [ ] **Step 1: 安裝套件**

Run: `npm install @aws-sdk/s3-request-presigner@3.1182.0`
Expected: `package.json` dependencies 出現該套件、版本 `^3.1182.0`；`git diff package-lock.json` 有對應項目。

- [ ] **Step 2: 寫失敗測試**
  - s3：`new S3StorageService({ config: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret', region: 'ap-northeast-1', bucket: 'pacer-test' } })` 呼叫 `createPresignedUploadUrl({ key: 'covers/2026/12/a.jpg', contentType: 'image/jpeg', contentLength: 1000 })`，斷言 `uploadUrl` 含 `pacer-test.s3.ap-northeast-1.amazonaws.com/covers/2026/12/a.jpg` 與 `X-Amz-Expires=300`；`fileUrl === 'https://pacer-test.s3.ap-northeast-1.amazonaws.com/covers/2026/12/a.jpg'`（離線可執行，不打網路）。
  - s3：`config` 缺 bucket 時 reject。
  - service：注入假 `s3Service`（記錄收到的參數）與 `todayFn: () => '2026-12-03'`，斷言 key 符合 `/^covers\/2026\/12\/[0-9a-f-]{36}\.png$/`、`contentLength` 等於 `fileSize`、回傳 `expiresIn === 300`。
  - service：`image/gif`、`fileSize: 5 * 1024 * 1024 + 1`、`fileSize: 0`、缺 `fileName` → 400 與上列訊息。

- [ ] **Step 3: 執行確認失敗**

Run: `node --test tests/unit/s3.service.test.js tests/unit/adminEvent.service.test.js`
Expected: FAIL

- [ ] **Step 4: 實作**

- [ ] **Step 5: 執行確認通過**

Run: `npm test && npm run lint`
Expected: PASS

- [ ] **Step 6: Commit**（`feat: 新增賽事封面預簽名上傳網址`；條列含「新增 @aws-sdk/s3-request-presigner 相依套件」）

---

### Task 7: AdminOverviewService（A16）

**Files:**
- Create: `src/services/admin/adminOverview.service.js`
- Test: `tests/unit/adminOverview.service.test.js`

**Interfaces:**
- Consumes: Task 3 `countEventsBy`、`countPublishedSince`、`findLatestPendingEvents`、`countUsers`；既有 `findRecentCrawlJobs`；Task 2 `toCrawlLog`；`getTodayInTaipei`。
- Produces:
  - `class AdminOverviewService({ eventRepo, userRepo, crawlJobRepo, todayFn = getTodayInTaipei } = {})`
  - `getOverview(): Promise<AdminOverview>`（格式見 spec §7 A16）；匯出 `{ AdminOverviewService, adminOverviewService }`。
- 規則：月初 = `new Date(\`${todayFn().slice(0, 7)}-01T00:00:00+08:00\`)`；`pendingList` 取 4 筆、每筆 `{ id: Number, name, eventDate, county, source, submittedAt: ISO }`；`crawlLogs` 取 6 筆；各查詢以 `Promise.all` 並行。

- [ ] **Step 1: 寫失敗測試**：假 repo 回固定數字，斷言整體 `deepEqual` 期望物件；`todayFn: () => '2026-12-03'` 時 `countPublishedSince` 收到 `2026-11-30T16:00:00.000Z`；`findLatestPendingEvents` 收到 4、`findRecentCrawlJobs` 收到 6；`countUsers` 被以 `{}` 與 `{ role: 'ADMIN' }` 各呼叫一次。

- [ ] **Step 2: 執行確認失敗** — Run: `node --test tests/unit/adminOverview.service.test.js`，Expected: FAIL

- [ ] **Step 3: 實作**

- [ ] **Step 4: 執行確認通過** — 同上指令，Expected: PASS

- [ ] **Step 5: Commit**（`feat: 新增後台總覽統計邏輯`）

---

### Task 8: Controller、路由與整合測試

**Files:**
- Create: `src/controllers/admin-event.controller.js`、`src/controllers/admin-overview.controller.js`、`src/controllers/admin-upload.controller.js`
- Modify: `src/routes/admin.routes.js`
- Test: `tests/integration/admin-events.test.js`

**Interfaces:**
- Consumes: `adminEventService`、`adminOverviewService` 單例；`success`、`paginated`。
- Produces（路由，皆在既有 `router.use(requireAdmin)` 之後）：

| 路由 | handler | 回應 |
|---|---|---|
| `GET /overview` | `getOverview` | `success(res, data)` |
| `GET /events` | `listEvents` | `paginated(res, rows, pagination, { statusCounts })` |
| `GET /events/:id` | `getEvent` | 200 |
| `POST /events` | `createEvent` | 201 |
| `PUT /events/:id` | `updateEvent` | 200 |
| `PATCH /events/:id/status` | `changeEventStatus` | 200 |
| `DELETE /events/:id` | `deleteEvent` | `success(res, null)` |
| `POST /uploads/event-cover` | `createEventCoverUploadUrl` | 201 |

- controller 寫法比照 `admin-user.controller.js`：async、不包 try/catch；操作者用 `req.user`；body 用 `req.body ?? {}`。

- [ ] **Step 1: 寫失敗整合測試**：比照 `tests/integration/admin-crawl.test.js` 的 server 啟動與 `jwt.sign` 方式（`AppDataSource.isInitialized` 維持 false，讓 authenticate 直接採用 JWT payload）；以記憶體 Map 覆寫 `eventRepository`、`crawlJobRepository`、`userRepository` 單例上 Task 3 與既有方法。測試：
  - 無 token → 401；USER token → 403 `FORBIDDEN`（以 `GET /admin/events` 為例）。
  - `GET /admin/events?pageSize=2` → `meta` 含 `page, pageSize, total, totalPages, statusCounts`，`data[0]` 欄位為 9 個列表欄位、`id` 為 number。
  - `GET /admin/events/abc` → 400；`GET /admin/events/999` → 404。
  - `POST /admin/events` 缺 name → 400，body 為 `{ success: false, message: '請輸入活動名稱', code: 'VALIDATION_ERROR' }`（無 `fields`）；完整 payload → 201、`data.status === 'PUBLISHED'`。
  - `PATCH /admin/events/:id/status` 對 PUBLISHED 送 `REJECTED` → 409 `INVALID_STATUS_TRANSITION`。
  - `DELETE /admin/events/:id` → 200 `data: null`，再 `GET` 同 id → 404。
  - `GET /admin/overview` → `data` 含五個頂層欄位。
  - `POST /admin/uploads/event-cover` 送 `image/gif` → 400。

- [ ] **Step 2: 執行確認失敗** — Run: `node --test tests/integration/admin-events.test.js`，Expected: FAIL（404 路由不存在）

- [ ] **Step 3: 實作 controller 與路由**

- [ ] **Step 4: 執行確認通過** — Run: `npm test && npm run lint`，Expected: 全部 PASS

- [ ] **Step 5: Commit**（`feat: 開放後台賽事管理與總覽 API 路由`）

---

### Task 9: OpenAPI 文件

**Files:**
- Modify: `src/openapi.js`（插在 `'/admin/crawl-jobs'` 之前，標註 `// ===== 後台賽事管理（A16–A23）=====`）

**Interfaces:**
- Consumes: 既有 `jsonBody`、`okResponse`、`errorResponse`；tags 用 `'Admin Overview'`、`'Admin Events'`、`'Admin Uploads'`。

- [ ] **Step 1: 補上 7 個 path**（`/admin/overview`、`/admin/events`、`/admin/events/{id}`（get / put / delete）、`/admin/events/{id}/status`、`/admin/uploads/event-cover`），每個含 `security: [{ bearerAuth: [] }]`、參數、成功 schema（欄位同 spec §7）、400 / 401 / 403 / 404 / 409 中適用者，錯誤範例使用本計畫的 code 與 message。

- [ ] **Step 2: 驗證**

Run: `npm test && npm run lint && node -e "const s=require('./src/openapi');console.log(Object.keys(s.paths).filter(p=>p.startsWith('/admin')).join('\n'))"`
Expected: 測試與 lint 通過；輸出包含上述 5 個 `/admin/...` 新路徑與既有 `/admin/crawl-jobs`。

- [ ] **Step 3: Commit**（`docs: 補充後台賽事管理 API 的 OpenAPI 文件`）

---

### Task 10: 實機驗證（PostgreSQL）

**Files:** 無程式異動（若發現 bug，回到對應 Task 修正並補測試）

- [ ] **Step 1: 起資料庫並灌資料**

Run: `npm run db:up && npm run db:migrate && npm run db:seed`
Expected: migration 與 seed 成功訊息

- [ ] **Step 2: 啟動 API**（背景執行）

Run: `JWT_SECRET=local-verify-secret npm run dev`
Expected: `Server is running at http://localhost:3000`

- [ ] **Step 3: 產生 seed 管理員 token**

Run: `JWT_SECRET=local-verify-secret node -e "console.log(require('jsonwebtoken').sign({id:1,role:'ADMIN',tokenVersion:1},process.env.JWT_SECRET))"`
（先以 `docker compose exec postgres psql ... -c "select id, role from users where role='ADMIN'"` 確認管理員 id）

- [ ] **Step 4: 逐支實打並確認**
  - `GET /admin/events?pageSize=3`：`statusCounts` 數字與 `SELECT status, count(*) FROM events GROUP BY status` 一致（排除 CANCELLED）。
  - `POST /admin/events`（完整 payload）→ 201；DB 該列 `created_by`、`updated_by` 為管理員 id、`source = 'MANUAL'`。
  - 對一筆 PENDING `PATCH .../status {"status":"PUBLISHED"}` → 200；DB `published_at` 有值、`updated_by` 正確；再送一次 → 409。
  - `PUT` 該筆（改名稱）→ `updatedBy` 為管理員暱稱、`startTime` 為 `HH:mm`。
  - `DELETE` 該筆 → DB `status = 'CANCELLED'`，資料仍在。
  - `GET /admin/overview` → 數字與 DB 查詢一致。
  - `POST /admin/uploads/event-cover`：有 S3 環境變數時取得 `uploadUrl` 並用 `curl -X PUT --upload-file` 上傳一張 PNG 成功；無設定時回 500 `INTERNAL_ERROR`。

- [ ] **Step 5: 收尾**

Run: `npm run lint && npm test && npm run db:down`
Expected: 全部通過；停止服務
