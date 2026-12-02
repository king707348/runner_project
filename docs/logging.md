# Log 查看與備份

> 最後更新：2026/11/18
> 對應檔案：[src/utils/logger.js](../src/utils/logger.js)、[src/middlewares/request-logger.js](../src/middlewares/request-logger.js)、[docker-compose.yml](../docker-compose.yml)、[Dockerfile](../Dockerfile)

## 1. 概覽

本專案使用 **pino** 記錄 log，同時輸出到兩個地方：

| 輸出 | 開發環境 | 正式環境（Docker） |
|------|----------|--------------------|
| 終端機 | `pino-pretty` 易讀格式 | 單行 JSON 輸出到 stdout |
| 檔案 | `logs/` | 容器內 `/app/logs`，掛載到 volume `pacer_api_logs` |

測試環境（`NODE_ENV=test`）不會寫入檔案。

```mermaid
flowchart LR
    A[logger / requestLogger] --> B{NODE_ENV}
    B -->|development| C[終端機：pino-pretty]
    B -->|production| D[stdout：JSON]
    A --> E[pino-roll]
    E --> F["logs/app.yyyy-MM-dd-HH.N.log<br/>每小時輪替、保留 168 檔"]
    F -->|Docker| G[(volume：pacer_api_logs)]
```

## 2. 檔案規則

| 項目 | 說明 |
|------|------|
| 檔名 | `app.yyyy-MM-dd-HH.<序號>.log`，例如 `app.2026-11-18-16.1.log` |
| 時區 | 依 `TZ` 環境變數；Docker 內設為 `Asia/Taipei` |
| 輪替 | 每小時開一個新檔；同一小時內重啟會繼續寫入該小時的檔案 |
| 保留 | 最多保留 **169 個檔案**（7 天 × 24 小時 + 1 個寫入中的檔案），超過時從最舊的開始刪除 |
| 格式 | 每行一筆 JSON |
| 目錄 | 預設為專案根目錄的 `logs/`，可用環境變數 `LOG_DIR` 覆寫 |

> ⚠️ 保留規則依**檔案數量**計算，不是依日期計算。服務停機期間不會產生檔案，所以舊檔可能保留超過 7 天。

### 2.1 單筆 log 範例

```json
{"level":30,"time":1794990995514,"pid":1,"hostname":"a1b2c3","req":{"id":"9f1c…","method":"GET","url":"/api/runs"},"res":{"statusCode":200},"responseTime":12,"msg":"request completed"}
```

### 2.2 等級對照

| 數值 | 等級 | 說明 |
|------|------|------|
| 10 | trace | 最細的追蹤資訊 |
| 20 | debug | 除錯資訊 |
| 30 | info | 一般請求、流程資訊 |
| 40 | warn | 4xx 請求 |
| 50 | error | 5xx 請求、未預期錯誤 |
| 60 | fatal | 服務無法繼續運作 |

等級門檻由環境變數 `LOG_LEVEL` 控制，預設為 `info`。

## 3. 查看 Log

### 3.1 本機開發

```bash
# 列出 log 檔（最新的在最上面）
ls -lt logs/

# 即時追蹤最新的檔案，並轉成易讀格式
tail -f "logs/$(ls -t logs | grep '^app\.' | head -1)" | npx pino-pretty

# 用易讀格式查看某個小時的檔案
npx pino-pretty < logs/app.2026-11-18-16.1.log
```

### 3.2 Docker 容器

容器內只安裝了正式環境套件，**沒有 `pino-pretty`**，所以要先在容器內輸出內容，再交給主機上的 `pino-pretty` 或 `jq` 處理。

```bash
# 即時追蹤 stdout（跟終端機輸出相同）
docker compose logs -f api

# 列出 log 檔
docker compose exec api ls -lt /app/logs

# 即時追蹤最新的檔案
docker compose exec api sh -c 'tail -f /app/logs/$(ls -t /app/logs | grep "^app\." | head -1)'

# 在主機上用易讀格式查看
docker compose exec -T api cat /app/logs/app.2026-11-18-16.1.log | npx pino-pretty
```

### 3.3 常用篩選（jq）

```bash
# 只看 warn 以上（level >= 40）
jq -c 'select(.level >= 40)' logs/app.*.log

# 用 request id 追查單一請求（id 也會放在回應的 X-Request-Id header）
jq -c 'select(.req.id == "9f1c...")' logs/app.*.log

# 找出回應時間超過 1 秒的請求
jq -c 'select(.responseTime > 1000) | {time, url: .req.url, ms: .responseTime}' logs/app.*.log

# 統計各狀態碼的數量
jq -r '.res.statusCode // empty' logs/app.*.log | sort | uniq -c
```

如果要查 Docker 內的檔案，先用 `docker compose exec -T api cat /app/logs/<檔名>` 輸出內容，再接 `| jq ...`。

## 4. 備份 Log

Docker 會在 volume 名稱前加上 Compose 專案名稱（預設為資料夾名稱），所以實際名稱是 **`runner_project_pacer_api_logs`**。可用以下指令確認：

```bash
docker volume ls | grep pacer_api_logs
```

### 4.1 方法一：從容器複製（容器需在執行中）

```bash
docker compose cp api:/app/logs "./logs-backup-$(date +%Y%m%d-%H%M)"
```

### 4.2 方法二：把 volume 打包成 tar.gz（容器停止時也能使用）

```bash
docker run --rm \
  -v runner_project_pacer_api_logs:/logs:ro \
  -v "$PWD":/backup \
  alpine tar czf "/backup/logs-$(date +%Y%m%d-%H%M).tar.gz" -C /logs .
```

### 4.3 還原

```bash
docker compose stop api

docker run --rm \
  -v runner_project_pacer_api_logs:/logs \
  -v "$PWD":/backup \
  alpine sh -c 'tar xzf /backup/logs-20261118-1600.tar.gz -C /logs && chown -R 1000:1000 /logs'

docker compose start api
```

> `chown 1000:1000` 會把檔案擁有者設為容器內的 `node` 使用者，否則 API 可能無法寫入或刪除舊檔。

### 4.4 定期備份（選用）

log 只保留 7 天。如果需要保存更久，可以在主機用 crontab 每天備份一次：

```bash
# 每天 03:00 備份到 /data/backup，並刪除超過 30 天的備份
0 3 * * * cd /path/to/runner_project && docker run --rm -v runner_project_pacer_api_logs:/logs:ro -v /data/backup:/backup alpine tar czf /backup/logs-$(date +\%Y\%m\%d).tar.gz -C /logs . && find /data/backup -name 'logs-*.tar.gz' -mtime +30 -delete
```

## 5. 注意事項

- **`docker compose down -v` 會刪掉 volume，log 也會一起消失**；平常停止服務只用 `docker compose down`。
- `authorization`、`cookie` header 已在 logger 中遮蔽，不會寫入 log。
- `/health` 健康檢查請求不會記錄。
- 如果想直接在主機看到檔案，可以把 volume 改成 bind mount（`- ./logs:/app/logs`），但主機資料夾的 UID 必須是 1000，否則容器無法寫入。
