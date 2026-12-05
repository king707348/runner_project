# 後台賽事管理 API（A16～A23）設計

> 日期：2026/12/03
> 範圍：runner_project 後端；A24 手動爬取維持現狀不動
> 依據：docs/10_14 會議紀錄.md（§4 E7 / E9、§8 API 規格）、docs/10_28 會議紀錄.md（資料表精簡、賽事不刪除）、前端合約 runner_frontend/src/api/admin.ts

## 1. 目的

管理員要能在後台依狀態瀏覽所有賽事，審核爬蟲匯入的待審核賽事、編輯、下架、取消，以及手動新增賽事，並在總覽頁看到待處理事項與爬蟲紀錄，確保前台顯示的賽事資料正確。

## 2. 目標 / 非目標

**目標**
- 實作 A16～A23 共 8 支 API，全部需 ADMIN 權限。
- 寫法比照現有手動爬取：controller → service class（constructor 注入依賴）→ repository；錯誤丟 `AppError`；成功回應走 `response.success` / `response.paginated`。
- 補齊 openapi 文件與 `node:test` 測試（unit ＋ integration）。

**非目標**
- 不修改 A24（`POST /admin/crawl-jobs`）的行為與回應格式。
- 不修改前端（前端需配合的項目列在 §9，另行處理）。
- 不做排程爬取、不做前台 A11 / A12。

**反目標（做了反而算失敗）**
- 重複實作 runner_project 已有的模組（見 §4）。
- 實體刪除賽事資料（違反 10/28 決議）。
- 為了這次需求更動 DB schema（`event_status` 已含 `CANCELLED`，不需要 migration）。

## 3. 已定案的決策

| # | 議題 | 決策 |
|---|---|---|
| D1 | 組別格式 | API 改為**單組平面欄位** `divisionName`、`distanceKm`、`feeNtd`、`startTime`，直接對應 `events` 表欄位，不使用 `divisions[]` |
| D2 | A22 刪除 | 保留 `DELETE /admin/events/:id` 路由，內部將 `status` 設為 `CANCELLED`，資料保留；A16 / A17 一律排除 `CANCELLED` |
| D3 | 必填欄位 | DB 為 NOT NULL 的 `venue`、`organizer`、`registrationEnd`、`distanceKm` 改為必填 |
| D4 | 錯誤格式 | 維持現有平面格式 `{ success: false, message, code }`，**不加 `fields`**；驗證採「遇到第一個錯誤就中止」，`message` 指出哪個欄位；欄位下方紅字由前端自行驗證 |
| D5 | A20 可編輯狀態 | 只允許編輯 `PENDING`、`PUBLISHED`；其他狀態回 409 `EVENT_NOT_EDITABLE`（實作者決定，依前端只有 7-7、7-8 兩種編輯頁） |

## 4. 必須沿用的現有模組（不得重複開發）

| 需求 | 沿用 | 位置 |
|---|---|---|
| 必填字串、正整數、日期格式檢查 | `isNonEmptyString`、`isPositiveInteger`、`isValidDate` | `src/utils/validators.js` |
| 分頁參數解析 | `parsePagination(query, { defaultPageSize: 8, maxPageSize: 50 })` | `src/utils/validators.js` |
| 業務錯誤 | `AppError` | `src/utils/app-error.js` |
| 成功回應 / 分頁回應 | `success`、`paginated` | `src/utils/response.js` |
| 權限 | `requireAdmin`（已在 `admin.routes.js` 以 `router.use` 掛上） | `src/middlewares/auth.middleware.js` |
| 賽事讀寫 | `findEventById`、`createEvent`、`updateEvent` | `src/repositories/event.repository.js` |
| 最近爬蟲紀錄 | `findRecentCrawlJobs(limit)` | `src/repositories/crawl_job.repository.js` |
| 台灣時區今天日期 | `getTodayInTaipei` | `src/services/events/eventCrawler.service.js` |
| S3 設定、client、公開網址、副檔名 | `S3StorageService` 的 `getConfig`、`isConfigured`、`getClient`、`buildPublicUrl`；`inferExtension` | `src/services/storage/s3.service.js` |
| 日誌 | `logger`（src 內禁止 `console`） | `src/utils/logger.js` |
| openapi 描述 | `okResponse`、`errorResponse`、`jsonBody` | `src/openapi.js` |

現有模組不足時，**在原檔擴充**（新增方法或選填參數），不另建平行模組。

## 5. 與現有框架衝突的處理（4 點）

1. **`response.paginated()` 放不下 `statusCounts`**：在 `paginated(res, data, pagination, extraMeta)` 新增選填第 4 參數，合併進 `meta`；現有呼叫端不受影響。
2. **TypeORM 1.x 的 where 遇到 `null` / `undefined` 預設會丟錯**（`invalidWhereValuesBehavior` 預設 `throw`，專案未調整）：
   - 路徑參數 `:id` 先以 `isPositiveInteger` 檢查，不合法回 400 `VALIDATION_ERROR`。
   - 列表篩選一律以 QueryBuilder 逐條 `andWhere`，未帶的條件不加入（同現有 `findEvents`）。
3. **`@aws-sdk/s3-request-presigner` 不在 `package.json` / lock**（`node_modules` 殘留 3.1171.0，CI 的 `npm ci` 不會安裝）：以 `npm install @aws-sdk/s3-request-presigner@3.1182.0` 正式加入，版本與 `@aws-sdk/client-s3` 3.1182.0 一致。
4. **開發分支**：在 `feat/admin-events-api` 開發（自 `feature/s3-image-utils` 分出，依賴其 `s3.service` 與 `crawl_jobs`）；待 `feature/s3-image-utils` 併入 `main` 後再發 PR。

## 6. 檔案異動

| 檔案 | 異動 |
|---|---|
| `src/routes/admin.routes.js` | 掛上 A16～A23 路由 |
| `src/controllers/admin-event.controller.js` | 新增：A17～A22 |
| `src/controllers/admin-overview.controller.js` | 新增：A16 |
| `src/controllers/admin-upload.controller.js` | 新增：A23 |
| `src/services/events/adminEvent.service.js` | 新增：`AdminEventService` class，含 `validateEventPayload`、狀態機 |
| `src/services/admin/adminOverview.service.js` | 新增：`AdminOverviewService` class |
| `src/mappers/event.mapper.js` | 新增：`toAdminEventRow`、`toAdminEventDetail`、`toCrawlLog` |
| `src/repositories/event.repository.js` | 擴充：後台列表（含 total）、各狀態筆數、本月發布數、最新待審核、條件式更新狀態 |
| `src/repositories/user.repository.js` | 擴充：會員數、管理員數（BE1 檔案，只新增方法） |
| `src/services/storage/s3.service.js` | 擴充：`createPresignedUploadUrl` |
| `src/utils/response.js` | 擴充：`paginated` 選填 `extraMeta` |
| `src/openapi.js` | 補 A16～A23 |
| `package.json` / `package-lock.json` | 加入 `@aws-sdk/s3-request-presigner@3.1182.0` |
| `tests/unit/*`、`tests/integration/admin-events.test.js` | 新增測試 |

## 7. API 規格

共通：成功 `{ success: true, data, meta? }`；失敗 `{ success: false, message, code }`。`id` 一律回 number；日期 `YYYY-MM-DD`；時間戳 ISO 字串；`startTime` 回 `HH:mm`。

### A16 `GET /admin/overview`
```json
{
  "pendingEvents": { "total": 7, "fromScheduled": 4 },
  "publishedEvents": { "total": 48, "addedThisMonth": 6 },
  "members": { "total": 1284, "admins": 3 },
  "pendingList": [{ "id": 201, "name": "...", "eventDate": "2026-12-27", "county": "宜蘭縣", "source": "MANUAL_CRAWL", "submittedAt": "..." }],
  "crawlLogs": [{ "id": 55, "startedAt": "...", "trigger": "MANUAL", "operator": "林管理", "status": "FAILED", "fetchedCount": 0, "submittedCount": 0, "failureReason": "..." }]
}
```
- `addedThisMonth`：`publishedAt` 落在台灣時區本月（月初以 `getTodayInTaipei()` 推算）。
- `pendingList`：最新 4 筆待審核，依 `submittedAt` 新→舊。
- `crawlLogs`：`findRecentCrawlJobs(6)`；`operator` 為暱稱，無操作者為 `null`；`RUNNING` 原樣輸出。
- 會員數：`users` 全部筆數（10/28 改為硬刪除，無已刪除帳號）。

### A17 `GET /admin/events`
- query：`status`（PENDING / PUBLISHED / REJECTED / CLOSED）、`keyword`（名稱 ILIKE）、`category`、`county`、`source`、`page`、`pageSize`（預設 8、上限 50，用 `parsePagination`）。
- `status` / `category` / `source` 值不在 enum 內 → 400 `VALIDATION_ERROR`。
- 一律排除 `CANCELLED`；依 `updatedAt` 新→舊。
- data 每列：`id, name, category, eventDate, county, source, status, updatedAt, coverUrl`。
- `meta.statusCounts`：`{ ALL, PENDING, PUBLISHED, REJECTED, CLOSED }`，套用 status 以外的同一組篩選條件。

### A18 `GET /admin/events/:id`
回傳單筆完整欄位：
`id, name, category, county, district, venue, organizer, eventDate, registrationStart, registrationEnd, registrationUrl, description, coverUrl, divisionName, distanceKm, feeNtd, startTime, status, source, sourceName, sourceUrl, submittedAt, publishedAt, updatedAt, updatedBy`（`updatedBy` 為暱稱或 `null`）。
查無資料或為 `CANCELLED` → 404 `NOT_FOUND`。

### A19 `POST /admin/events`
- body：同 A18 可編輯欄位（`name` ～ `startTime`）。
- 驗證規則（`validateEventPayload`，依序檢查、遇錯即停）：
  1. 必填：`name`、`category`（enum）、`county`、`district`、`venue`、`organizer`、`eventDate`、`registrationEnd`、`registrationUrl`、`distanceKm`
  2. 格式：`registrationUrl` 以 `https://` 開頭；`distanceKm` > 0 的數字；`feeNtd` ≥ 0 整數（選填）；`startTime` 為 `HH:mm`（選填）；日期欄位通過 `isValidDate`
  3. 日期先後：`registrationStart` ≤ `registrationEnd` ≤ `eventDate`
  4. 長度不超過 DB 欄位上限（name 150、venue / organizer 150、county / district 30、registrationUrl / coverUrl 500、divisionName 100）
- 失敗：400 `VALIDATION_ERROR`，`message` 指出欄位，例如「請輸入活動名稱」。
- 成功 201：`status: PUBLISHED`、`source: MANUAL`、`sourceName: null`、`publishedAt: now`、`creator` / `updater` 為目前管理員；`coverUrl` 空值時給 `/images/cover-meadow.jpg`。回傳 A18 格式。

### A20 `PUT /admin/events/:id`
- 整筆送出，驗證同 A19；不改變 `status`；更新 `updater`。
- 狀態非 `PENDING` / `PUBLISHED` → 409 `EVENT_NOT_EDITABLE`；查無 / `CANCELLED` → 404。
- 回傳 A18 格式。

### A21 `PATCH /admin/events/:id/status`
- body `status` 必須是 `PUBLISHED` / `REJECTED` / `CLOSED`，否則 400。
- 允許轉換：`PENDING→PUBLISHED`、`PENDING→REJECTED`、`PUBLISHED→CLOSED`；其他 409 `INVALID_STATUS_TRANSITION`。
- 以「`WHERE id = :id AND status = 原狀態`」條件式更新；影響 0 筆（被他人搶先變更）→ 409 `INVALID_STATUS_TRANSITION`。
- 發布時寫入 `publishedAt`；一律更新 `updater`。
- 回傳 `{ id, status, publishedAt }`。

### A22 `DELETE /admin/events/:id`
- 將 `status` 設為 `CANCELLED`（任一非 CANCELLED 狀態皆可），更新 `updater`。
- 查無 / 已是 `CANCELLED` → 404。成功回 `data: null`。

### A23 `POST /admin/uploads/event-cover`
- body：`fileName`（必填）、`contentType`（`image/jpeg` | `image/png`）、`fileSize`（正整數，≤ 5MB）；不符 400 `VALIDATION_ERROR`。
- S3 未設定 → 500（error-handler 對前端顯示通用錯誤，並記 log）。
- key：`covers/YYYY/MM/<randomUUID>.<ext>`（ext 由 `inferExtension(contentType)` 取得）；以 `PutObjectCommand`（含 ContentType、ContentLength）產生預簽名網址，300 秒失效。
- 回傳 `{ uploadUrl, fileUrl, expiresIn: 300 }`，`fileUrl` 由 `buildPublicUrl(key)` 產生。

## 8. 測試

- unit：`AdminEventService` 用假 repository 測 `validateEventPayload` 每條規則、所有合法 / 不合法狀態轉換、條件式更新 0 筆、A22；`AdminOverviewService` 統計組裝；`event.mapper`；`paginated` 的 `extraMeta`；`createPresignedUploadUrl`（注入假 client）。
- integration：`tests/integration/admin-events.test.js`，比照 `admin-crawl.test.js` / `me.test.js` 替換 repository 單例方法，測路由、401 / 403、回應格式。
- 實機驗證：`npm run db:up` ＋ `db:migrate` ＋ `db:seed`，實打 A17、A19、A21（條件式更新與 `updater` 關聯寫入）、A22。
- 交付前：`npm run lint`、`npm test` 全綠。

## 9. 前端需配合（不在本次範圍）

- `types/index.ts`：`AdminEventDetail` / `AdminEventPayload` 由 `divisions[]` 改為 `divisionName`、`distanceKm`、`feeNtd`、`startTime`。
- 活動表單（7-6）：組別改單組；`venue`、`organizer`、`registrationEnd`、距離加必填 `*`；前端自行做欄位驗證。
- mock `adapter.ts`：同步改平面欄位、`validateEvent` 不再帶 `fields`、DELETE 改為設 `CANCELLED`。
- 提醒 BE4：前台 A11 / A12 只撈 `PUBLISHED`。
