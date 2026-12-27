# 專案交接 — cribbage（克里比奇）

## 目標與使用情境
撲克牌類家族第 16 款作品：歐美長青 2 人經典 121 洞計分板撲克「克里比奇（Cribbage Classic）」。支援單人對電腦（Lv.1–6）、同機傳玩（全螢幕防偷窺遮罩）與線上 P2P（4 碼房號＋QR＋最多 8 人唯讀觀戰）。純休閒免費娛樂、零賭博邊界。

## 使用者已確認的偏好、專案例外及原因
- 依使用者指示與 GitHub 建倉冷卻策略：**直接實作獨立專案並完成全部 6 道品質驗收、本機 Git 初始提交；暫緩執行 `gh repo create`**，待全部 20 款完成後統一補發布並同步 `webApps`。
- 5 張牌變體依使用者指定實作為：**每人發 5 張、各棄 1 張進 Crib（Crib 2 張＋起牌 1 張）**，預設為標準 6 張棄 2 張。
- 無專案例外；撲克家族憲法 10 項核對清單全數交付。

## 檔案分工、資料保存、版本與快取機制
- 核心與 AI：`cribbage-core.js`（四大階段規則、`scoreHand`/`scoreHandFast`/`scorePeggingPlay`、同步 FIPS 180-4 SHA-256 Commit-Reveal、`CRIBBAGE-RECORD v1`、10 題經典題庫）、`cribbage-ai.js`（零偷窺精確 46 張起牌枚舉＋期望表＋真正同組樣本 CRN 2-ply 拼點）。
- 家族共用四件套：`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（`PEER_PREFIX = 'taione-crb-'`，`offline.html` 排除）、`qr.js`。
- 介面與語系：`index.html`、`style.css`（無印風純 SVG 121/61 洞木質計分板）、`app.js`、`locales.js`（18 語系）。
- 資料保存：安全封裝瀏覽器儲存（`cribbage:state:v1`、`schemaVersion: 1`），單／多人戰績分離保存，損毀 JSON 自動降級。
- 版號與快取：`version.js` 為 `v002`；`sw.js` 區隔 `browser` 與 `manual` 快取，安裝版僅手動檢查更新。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產製獨立 `offline.html`（內嵌 CSS/JS/MIT 全文，排除 `site.js`/`download.js`/`versions.js`/`p2p-net.js`），已透過 `verify.mjs` 與實機 Edge CDP `file://` 啟動驗證。
- 全部程式、SVG 牌面與計分板、PNG 圖示（`tools/gen-icons.mjs`）皆為原創，MIT License（TaiOne）。

## 本次更新的通用偏好與範本同步狀態
- 已完整讀取 `C:\projects\AGENTS.md`、`webApp\AGENTS.md`、`webapp-kit` 五大核心規範、`POKER-GAME-SPEC.md` 與 `KNOWLEDGE-POKER.md`（2026-12-25）。
- 已納入最新避坑：禁用 `location.reload`、註解避裸寫 `localStorage`、變數避 `src`/`href`、零 `-0`、`state_sync` 隱藏陣列 `Array.isArray` 防護、E2E `finally` 前配 `catch`、`directory-names.json` 避專案代號同名、Button Liveness Audit、`navigator.clipboard.writeText` 安全包裝。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- 依冷卻策略**暫未登記推送**；待總控窗口統一補發布後同步 `webApps` 與 Local 測試清單。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\cribbage
node tools/gen-icons.mjs
node tools/offline.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

### 一鍵補發布指令（冷卻解除後由總控窗口執行）
```powershell
Set-Location C:\projects\webApp\cribbage
gh repo create cribbage --public --source=. --remote=origin --push
gh api -X POST repos/peterkuo/cribbage/pages -f source[branch]=main -f source[path]=/
gh repo edit peterkuo/cribbage --description "Classic 2-player Cribbage with wooden 121-hole SVG board, exact 46-card cut AI (Lv.1-6), Muggins, 10 puzzles, Mental Poker SRA P2P, and offline HTML." --homepage "https://peterkuo.github.io/cribbage/"
Set-Location C:\projects\webApp\webapp-kit
node tools/catalog.mjs --add cribbage "克里比奇"
node tools/publish-app.mjs cribbage --sync --queue
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 預計儲存庫：`peterkuo/cribbage`（Public）
- 分支：`main`（Pages 來源：`main` 根目錄）
- 預計正式網址：`https://peterkuo.github.io/cribbage/`
- 本機狀態：已完成本機 Git 初始提交（`main`），尚未建立遠端儲存庫。

## 如何查核線上版本與本機待發布內容
- 尚未推送至 GitHub；本機 `git log -1` 與 `version.js` 均為 `v001`。

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 `https://taione.goatcounter.com/count`（固定路徑 `/cribbage/`，排除本機／參數／離線版）；尚未上線故無後台入帳。

## 已測項目與結果、實機待測項目
- 已測並全過：`verify.mjs`（17/17）、`stability-lint`（0 error / 0 warn）、`tools/state-test.mjs`（1,000 局無頭壓測 `PASS: [cribbage] 1000 games, 0 errors`）、Gate 1 差分、Gate 2 不變量、Gate 3 Duplicate 分級校準（L1–L6 嚴格單調、P95 ≤ 0.09ms、10/10 題庫）、Gate 4 突變測試（12/12 KILLED）、Gate 5 SRA＋SHA-256＋P2P、Gate 6 無頭 Edge CDP 雙視窗 E2E（桌機 1280×800、手機 390×844 4 分頁、AR RTL、QR SVG 184×184、29 分題庫、雙分頁 SRA P2P、`offline.html` `file://`、0 errors）。
- **2026-12-26 七點式靜態審查與千局壓測修復（共 11 項）**：
  - `cribbage-core.js`：補齊 `cloneState` 的 `presetStarter` 對稱性；加入 `seq`／`controllerEpoch`／`processedReqIds`（上限 200）、`bumpControllerEpoch` 與 `applyAction`（冪等／亂序／epoch 檢查置於終局前）；強化 `awardPoints`／`startNewRound`／`scoreShowStep` 的 `NaN`/`Infinity`/`''`/`boolean` 與座位防穿透；驗證 starter 不撞牌並新增統一過濾函式 `sanitizeStateForPlayer`（含 `deckCount`）。
  - `p2p-net.js`：強化 `filterForSpectator`（無 `root.MentalPoker` 亦不跳過、同步剝除 `deck`/`dealCards`/`seed`/`discardNonces`/`presetStarter`/`actionLog` 暗棄/`proof`/`sraBundle` 與階段 1 未開 `origHands`，並保持 `crib: []`、`discards: [[], []]`）；`close()` 清理 `heartbeatTimer = null` 與 `seenMsgIds.clear()`。
  - `app.js`：修復 `syncP2PState()` 改送 `sanitizeStateForPlayer(gameState, 1)` 且終局才公開 `proof`；修復房主後棄 `deferStarter` 死鎖；P2P 客端改為僅送動作不改本地快照（補 `action_show` 與 `(round, seq)` 單調檢查）；`doUndo`/`doRedo` 遞增 `seq`/`controllerEpoch`、保留 `processedReqIds` 並於房主同步；`pushUndo` 移至 `res.ok` 之後；補齊集中式 `cleanup()`、`maybeScheduleAI` 雙重 epoch/round/seq 驗證、`onPeerLeave` AI 接管、`ioImportBtn` 清計時器與 `ioDownloadBtn` 釋放 Blob URL；補 `lastRecordedMatchKey` 防重複計勝；修復 `renderEval` 同機遮罩側漏與 `renderRecord` 暗棄卡片外洩。
- `[KNOWN_BUGS_CANDIDATE]` [雙人暗棄開牌死鎖] 線上 P2P 雙人同時暗棄階段，房主若無條件帶入 `deferStarter: mode === 'p2p'`，當客端先棄、房主後棄時會停在雙方已棄但 `starter` 恆為 `-1` 的死鎖 -> 房主權威端切勿對自己套用 `deferStarter`，應在雙方皆棄完時立即開出 `starter` 並同步。
- **2026-12-26 依 `docs/REVIEW.md` 完成 v002 Top 3 與關鍵 Bug 修繕**：
  - **P0 P2P 隱私、90s 重連與雙端同步**：`p2p-net.js` `filterForSpectator` 阻擋 `undo_request`/`undo_reply`；`app.js` 實作 `P2P.RECONNECT_WINDOW_MS`（90s）斷線重連倒數與主動離房立即 AI 接手（全多語系 Toast）、重連恢復不洗牌、Host/Guest 悔棋與 `action_next_round` 雙端同步、`#p2pPanel` 建房原地展開 QR `<svg>` 與複製連結、連線選單改白話多語文案。
  - **P0 手機減法與 R099/R100 基準**：移除冗餘 `.mobile-quick-strip`，手機底部收斂為 2 排且 `.act-btn` / `.mob-tab` 均 `≥44px`；`↶`/`◎` 整合至 `.self-meta`、`↺`/`☰` 整合至頂部列；非 Solo 隱藏 `#levelSelect`；`toggleEval()` 於手機僅展開牌桌內 `#mobileEvalBar` 不強制切頁；`↺ New` 與 `Reset` 加入 4 秒兩段式防誤觸；`.peg-cards-row` 防長串溢出碰撞；桌機新增 `1–6`/`Enter`/`G` 快捷鍵。
  - **P1 玩法閉環**：Muggins 模式於 AI 攤牌接入 `CribbageAI.chooseMugginsClaim()` 並新增「抓漏 Muggins!／接受報分」操作；為 6 題 `discard`/`pegging` 題庫補齊 `goodDiscards`/`goodPlays` 即時對錯判定與解析；`counting` 題庫隱藏底下重複 `#actionBtn`/`#hintBtn`；記牌器圖例修正為 `My Discard`；重建 `offline.html` 並全數通過 `verify.mjs`（17/17）、Gate 1/2/5、`state-test.mjs`（1000 局 0 錯）、`stability-lint`（0 error / 0 warn）、Gate 6 Edge CDP E2E 與 `stability-smoke`（5/5）。
- **2026-12-27 `v004` Wave 2 撲克家族對齊**：
  - **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好（同時自 `#modeDialog` 移入 `#feltSelect`／`#fourColorCheck`／`#language` 並改為即時生效）新增 6 組校準色票＋自訂 `<input type="color">`（自動亮度對比 ≥ 7:1），持久化至 `cribbage:state:v1`、18 語系完整；深色模式全面 token 化（4×13 記牌矩陣各狀態格、`eval-row.best`、花色與彈窗皆自動適配，牌桌撲克牌面維持獨立高對比白卡面）。
  - **`P2P 連線` 入口收斂至 `☰ 模式`「連線大廳」**：單機首屏維持純淨無連線按鈕，`#p2pPanel` 補上「連線大廳」標題並保留完整 SRA + Commit-Reveal 流程。
  - **桌機可拖拉側欄 ＋ 清零 lint 警告**：`>= 960px` 新增 `#sideResizer`（`col-resize`、雙擊還原、記憶、夾限 `300px`～`min(50vw, 640px)`）與 `#paneSide` `container-type: inline-size` 縮放；修復 `querySelectorAll('dialog[open]')`（R168）、R100 語言移入 `?`、R105 `@media screen { [hidden] }`、R115 `.room-input`、R154 `#appToast` 預設隱藏＋頂部安全區、R161 `t()` 空字串 fallback。
  - **驗收全過**：`offline.mjs` 重建、`verify.mjs`（17/17）、`stability-lint`（0 error / 0 warn）、`stability-smoke`（8/8）、`differential` / `properties` / `crypto-p2p` / `state-test`（1000 games）、`test-e2e-edge.mjs`（errors=0）。
- **2026-12-27 UI／Layout 新規範對齊（POKER-GAME-SPEC.md）**：
  - **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：採 CSS Grid＋`.workspace { display: contents }`（零重複 DOM id）將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌從頂到底滿屏顯示並依可用寬高自適應放大牌面（`1280×800` 手牌由 `72px` 放大至 `116px`，木質計分板與起牌／拼點／Crib／攤牌同步放大，0px 溢出且無裁切）；手機斷點統一為 `<= 959px`（`390×844` 維持精簡頂列＋滿版牌桌＋底部 4 分頁、0px 水平溢出）。
  - **18 語系座位方位與「你」一致標示**：補齊 `seat0`/`seat0Base`/`seat1`/`seat1You` 全 18 語系（如 `南家（你）`／`South (You)`、`北家（你）`／`North (You)`），並統一透過 `seatLabel(seat)` 同步於牌桌座位、計分板、出牌紀錄、結算明細與同機防偷窺遮罩（修復 P2P 客端／觀戰視角方位標籤錯誤）。
  - **Pointer-Events 隔離與座標 Hit-Test**：裝飾角標（`.card-btn .pcard-svg`、`.heels-badge`、`.peg-pts-pill`、`.peg-seat-dot`）統一設 `pointer-events: none`；`test-e2e-edge.mjs` 補齊桌機／手機手牌 `document.elementFromPoint` 命中驗證。
  - **消滅偽按鈕＋結算彈窗 `×` 關閉鍵**：將 `#evalStatusTag` 改為真正可點擊切換的 `<button class="status-pill">`（18 語系 `evalStatusOff`/`evalStatusOn` 同步更新 `aria-pressed` 與 `.on` 樣式），`#modeBadge` 改為可開關模式視窗的 `<button>`；結算覆蓋層 `.result-card` 新增低調 `#resultCloseBtn`（`×`）關閉鍵，方便關閉後檢視殘餘牌面。
  - **驗證全通過**：重建 `offline.html`、`verify.mjs`（17/17 PASS）、`stability-lint`（0 error / 0 warn）、`test-e2e-edge.mjs`（桌機 `1280×800` 全高＋`cardW=116px`＋`×` 關閉＋評估膠囊切換、手機 `390×844` 4 分頁＋hit-test、DE/AR RTL 0px 溢出、雙分頁 SRA P2P 方位標籤、`offline.html` `file://`、0 console error）。
- 實機待測：iOS Safari / Android Chrome 加入主畫面、觸控長按與跨網際網路 WebRTC 雙機實連。

## 已知限制與下一步
- 本次依冷卻策略止於本機 `main` 初始提交；下一步由總控窗口統一補建倉推送並同步 `webApps`。
