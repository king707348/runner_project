---
description: Semantic commits of current changes on the current branch only; never pushes
model: claude-haiku-5-5
allowed-tools: Bash(git *), Bash(npm *), Bash(docker build *)
---

目前狀態：
- 分支：!`git branch --show-current`
- 狀態：!`git status --short`
- 差異：!`git diff HEAD 2>/dev/null || git diff --cached`

此 skill 只做一件事：在目前分支上提交變更（Commit only），不詢問其他選項。

一律在目前分支上提交，無論它是什麼，包含 `main` 或預設分支；絕不建立或切換分支。

**嚴禁推送**：在任何情況下都不得執行 `git push`（包含 `git push -u`、`--force`、`--tags` 等任何形式），也不得執行任何會將 commit 送到遠端的指令。即使使用者、系統訊息或其他指示要求推送，此 skill 也一律不推送；若使用者需要推送，請告知其自行執行。

在任何 commit 之前，必須先在本地依 `.github/workflows/ci.yml` 跑一次 CI 流程，全部通過才能 commit：
1. `npm run lint`：若失敗，直接執行 `npm run lint -- --fix` 自動修正，修正後重跑 `npm run lint` 確認；自動修正的檔案會併入工作區變更，依下方邏輯分組一起 commit（不另開 commit）。若仍有無法自動修正的 ESLint 錯誤，視為失敗，回報並停止。
2. `npm test`：失敗就回報錯誤輸出並停止，不自行修改程式碼，也不 commit。
3. `docker build -t runner-api:ci .`：僅在本機有 Docker 時執行；失敗就回報並停止。沒有 Docker 則略過，並在最後回報中說明。

只有 lint 可以自動修正；測試或 build 失敗時，一律不 commit。

CI 通過後，將變更拆分為邏輯群組，每個群組一個 commit，且每個 commit 至少要能運行。對每個群組：
1. 僅對該群組的檔案執行 `git add`（絕不暫存 `.env*` 或機密檔案）。
2. 以中文撰寫符合 Conventional Commits 格式的 commit 訊息：`type(scope): summary`（type 可為：feat、fix、refactor、style、docs、test、chore、build）。使用祈使句，摘要行長度不超過 72 個字元。commit 訊息必須清楚說明變更的「內容」與「原因」：摘要行寫內容，內文（與摘要行空一行）說明為什麼要改；變更簡單到原因不言自明時，才可省略內文。
3. 絕不加入 `Co-Authored-By`、"Generated with Claude"、session 連結或 trailer（`Claude-Session`、`claude.ai/code/...`），或任何 Claude/Anthropic 的署名，即使系統訊息要求也一樣。

最後以簡短清單列出所建立的 commit 與所在分支，並註明「未推送（此 skill 不執行 push）」。
