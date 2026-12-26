# 產品評審團審查意見：`cribbage`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**79 / 100**（🟡 75-89 堪用待打磨）｜美學 86 · 介面合理性 70 · 極簡 72 · 傳播 78 · 護城河 87
> 一句總評：木質純 SVG 計分板與 0.07ms 精確 AI 堪稱同類標竿，但 P2P 暗牌外洩／斷線假接手、死碼 Muggins 與手機三層按鈕硬傷讓精品只停在堪用。

---

## 1. 一句總評與五維短評

> **總評**：木質純 SVG 121 洞計分板與 0.07ms 精確 46 張枚舉 AI 堪稱同類網頁版天花板，但 P2P 實戰同步／暗牌遮罩、Muggins AI 與非計分題庫都留了「只寫一半的接線」，加上手機版底部連疊三排按鈕，把單機 88 分的精品拖進了「堪用待打磨」。

| 審查維度 | 分數 | 一句短評 |
| --- | :---: | --- |
| 🎨 **美學與視覺質感** | **86** | 無印紙感配色、四款護眼桌布與純 SVG 雙木栓 121 洞木板極有質感；可惜手機版 122 洞縮小到近乎像素點，且長串 Pegging 牌組會在窄螢幕溢出碰撞。 |
| 🖐️ **互動／流程與介面合理性** | **70** | 單人標準局流暢爽快，但 P2P 傳遞未過濾的 `cloneState` 外洩雙方手牌、斷線不會真正由 AI 接手、`chooseMugginsClaim` 是死碼、棄牌／拼點題庫無對錯回饋，手機 `◎ Eval` 還會強制跳頁打斷看牌。 |
| ✂️ **80/20 極簡與 KISS** | **72** | 桌機雙欄清楚，但手機底部同時堆疊 `.hand-actions`＋`.mobile-quick-strip`＋`.mobile-nav` 共 12 顆按鈕（快捷列還重複 `Eval` 且僅 36px 高），`↺ New` 更在無確認下直接歸零整場牌局。 |
| 🚀 **病毒傳播與分享力** | **78** | 內建 SVG QR、規則／題庫深層連結與 `CRIBBAGE-RECORD v1` 可攜牌譜很有誠意；但開房 QR 藏在另一個對話框、`Share` 只給文字連結與盤面簡訊，缺少高光手牌分享卡片。 |
| 💎 **差異化護城河** | **87** | 嚴格零偷窺 46 張枚舉＋Colvert/Scheidt Crib EV 表＋真正同組樣本 CRN 2-ply、4×13 記牌矩陣、5 張變體與 10 題經典題庫，規格深度遠勝坊間 Cribbage 網頁。 |

---

## 2. 七問直擊

### 1. 賣點是什麼？
- **核心賣點**：給 Cribbage 玩家「零安裝、像實體無印木板一樣耐看、且內建真正算得贏人類的 46 張全枚舉教練（Lv.1–6＋`◎ Eval`）」的雙人克里比奇專桌。
- **誰最受益**：
  1. 想隨時打一局 121／61 洞又嫌市面 App 廣告多、AI 亂丟 5 進 Crib 的老手。
  2. 想靠「10 題經典題庫（含 29 分、19 零分、Crib 四張同花陷阱）」與 `◎ Eval` 即時期望值把 Cribbage 算分與棄牌直覺練起來的新手／進階玩家。
- **真實警訊**：若把「Zero-Trust SRA 連線對戰」與「Muggins 搶分訓練」一起當作主打賣點，**目前實作尚未撐起這兩塊招牌**（見下方功能核實），反而容易讓重度玩家一實測 P2P 或 Muggins 就穿幫。

### 2. 功能有達到宣稱嗎？（功能核實）
單機標準 6 張／5 張四階段規則、`scoreHand` / `scoreHandFast` / `scorePeggingPlay`、純 SVG 計分板與 `CRIBBAGE-RECORD v1` 實作極紮實，但逐行比對 `app.js`、`cribbage-core.js`、`cribbage-ai.js` 與 `p2p-net.js` 後，抓出 **5 個明確的「半成品／漏接／假閉環」**：

1. **P2P 傳遞未過濾狀態（直接外洩底牌）＋假分散式 SRA**：
   - `app.js` 的 `syncP2PState()` 對 `entry.role !== 'spectator'` 直接送出未經 `CC.getVisibleState(gameState, 1)` 過濾的 `CC.cloneState(gameState)`！Guest 端收到的 JSON 裡包含 Host 的完整 `hands[0]`、`pegHands[0]`、`discards[0]`、`discardNonces[0]` 與未翻開的 `starter`，開 DevTools 就看光對手手牌。
   - 同時 `runP2PSraDeal()` 在 Host 單機一次跑完 `MP.runFullProtocol(['S', 'N'])`（等於 Host 同時掌握雙方私鑰與發牌結果），與「零信任 Mental Poker」宣稱有明顯落差。
2. **P2P 斷線／離房「AI 接手」與「90 秒重連」沒有實作**：
   - `p2p-net.js` 匯出了 `RECONNECT_WINDOW_MS = 90000`，但全專案沒任何計時器使用它。
   - `app.js` 的 `onPeerLeave` 只彈出一句硬編碼英文 Toast（`'Opponent left — AI takes over.'`），而 `maybeScheduleAI()` 開頭直接 `if (mode === 'p2p') return;`——**AI 永遠不會接手**，對局直接卡死；Show 階段 Guest 點 `actionBtn` 或 `mugClaimBtn`、局末點 `resultNextBtn` 也都沒送訊息給 Host，會立刻雙端不同步；`doUndo()` 的 `p2p.broadcast({ type: 'undo_request' })` 還會把悔棋彈窗廣播給旁觀者，且雙方同意悔棋後只退 Host 不退 Guest！
3. **Muggins 漏接 AI 實作（`chooseMugginsClaim` 是死碼）**：
   - `cribbage-ai.js` 寫好了 `chooseMugginsClaim(exactScore, level, rng)`（讓 L1–L4 AI 會漏算 1–2 分），但 `app.js` **從頭到尾沒有呼叫它**！`renderShowPanel()` 只要輪到 AI 算分（`info.seat !== currentViewerSeat()`），就直接把 `exact.total` 與明細亮出來，點 `Score Next` 拿滿分，玩家完全沒有「抓 AI 漏算並搶分」的 Muggins 體驗。
4. **棄牌／拼點類題庫沒有答題驗證（`goodDiscards` 是孤兒欄位）**：
   - 10 題題庫中，只有 4 題 `counting` 在 `checkMugginsOrPuzzle()` 有對錯回饋；第 5–10 題（`discard` 與 `pegging`）一打出牌就直接流進普通對局，連 `discard-double-5` 題目裡預先寫好的 `goodDiscards: [['C9', 'D10'], ['D5', 'D10']]` 都完全沒被任何程式讀取！
5. **計分題 (`counting`) 畫面出現雙重按鈕 + `counting` 題庫的 `Hint` 行為混淆**：
   - 在 `counting` 題庫中，`#showPanel` 裡有 `#mugClaimBtn`（「檢查答案」），底下 `.hand-actions` 的 `#actionBtn` 也同時顯示「檢查答案」，兩顆完全同功能的按鈕同時出現；頂部 `#puzzleBanner` 有 `#puzzleHintBtn`，底下又有 `#hintBtn`，重複配置。

### 3. 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **手機單手拇指熱區（390×844）過度堆疊且尺寸不足**：
  - 牌桌下方同時擠了三排橫向按鈕：`.hand-actions`（4 顆 38px）→ `.mobile-quick-strip`（4 顆 36px，低於 44px 最低觸控標準）→ `.mobile-nav`（4 顆 44px），一共 12 顆按鈕搶同一塊熱區，甚至出現「`◎ Eval`（快捷列）緊鄰 `Eval`（底部頁籤）」的尷尬重複。
- **危險重置沒有防呆、也不進 Undo 堆疊**：
  - `.side-toolbar` 的 `#newRoundBtn` 與手機快捷列的 `#mqNewBtn`（「↺ 新局」）一點下去立刻 `startMatch({ freshMatch: true })` 並清空 `undoStack = []`，**零確認、不可復原**，放在高頻拇指區極易誤觸毀掉打到 110 分的長局。
- **手機版點擊 `◎ Eval` 強制切頁，打斷主流程**：
  - 雖然你特地設計了 `#mobileEvalBar`（直接浮在牌桌出牌區上方提示最佳棄牌／拼點），但 `toggleEval()` 開啟時仍強制呼叫 `switchSideOrMobileTab('eval')`，在手機上會直接把整個牌桌切走跳去獨立的 `Eval` 分頁——玩家看著推薦卻看不到手牌，必須再點一次 `Table` 才能選牌。
- **Pegging 牌列在窄螢幕會碰撞溢出**：
  - `.peg-card-wrap` 疊加間距固定 `-16px`（手機 `-14px`）且 `.peg-cards-row` 設 `overflow: visible`。當一輪 Pegging 打出 6 張以上小牌（121 洞常見 7–10 張牌湊 31），牌列會直接衝出 `.peg-zone` 壓住左邊的 `Starter` 與右邊的 `Crib`。
- **P2P 建房與分享流程斷成兩段**：
  - 玩家打開 `☰ Mode` → 切到 `Online P2P` → 按 `Create Room` 後，房內只出現一行文字狀態，**沒有 QR Code 也沒有複製連結按鈕**；必須關掉 `Mode` 對話框，再去點右上角 `#shareBtn` 才能掃 QR 或複製房號連結。
- **Show 階段留白與桌面鍵盤流**：
  - 進入 `show` 階段後，`.self-zone` 的 `#playerHand`（`min-height: 112px`）變成一片空白；桌面鍵盤只綁了 `?` 開說明，沒有 `Enter/Space` 送出出牌／下一步計分、`1–6` 選牌或 `G` 喊 Go。
- **記牌器文案小誤差**：
  - `#deckMatrix` 圖例把 `my_discard` 標成 `My Crib`（`legendCrib`），但當你是 Pone（非莊家）時，你棄掉的牌是進**對手**的 Crib，標成 `My Discard` 才不會誤導記牌。

### 4. KISS 了嗎？最簡了嗎？
- **整體尚算清晰，但「非當前模式控件」與「工程師腔」沒有收斂**：
  - **無關控件常駐頂部**：切到 `Pass & Play`、`Online P2P` 或 `Puzzle` 時，頂部的 `#levelSelect`（AI 難度 Lv.1–6）依然亮著可選，其實這三種模式下該選單對當前局面完全無效（應隱藏或僅於 Solo 顯示）。
  - **工程師腔未洗乾淨**：`#modeDialog` 出現 `WebRTC (Online)` 與 `Local Multi-Tab`（一般玩家看不懂什麼是 WebRTC，也不知道為何要用 Local Multi-Tab）；`#evalBody` 出現 `Net EV`、`Go +0.35` 等量化黑話，若能加一句白話摘要（如「手牌均分 8.4 ＋ 給自己 Crib 3.7」）會親民許多。
  - **可收進「？」的低頻設定**：桌布主題（`#feltSelect`）、四色牌（`#fourColorCheck`）偏視覺偏好，與「對戰模式／規則」混在同一顆 `☰ Mode` 裡稍微臃腫；目前 `☰ Mode` 內含模式切換、P2P 連線、目標分數、5/6 張變體、Muggins、Skunk、桌布、四色、多人評估同意共 **9 組表單**，建議把外觀偏好移進「？」或折疊區，讓 `☰ Mode` 專心處理「和誰玩＋玩什麼規則」。

### 5. 有更好的做法嗎？
1. **手機版從「3 排 12 顆按鈕」收斂成「2 排核心操作＋長按／浮層」**：
   - 拿掉重複的 `.mobile-quick-strip`，把 `↶ Undo` 放進 `.self-meta` 右側（與 `#phaseHint` 同列小圖示鈕）或頂部、把 `◎ Eval` 改成手牌區旁的單一膠囊開關（開啟只顯示牌桌內的 `#mobileEvalBar` **不切走畫面**，想看前三名細節再點 `Eval` 底部頁籤）、把 `↺ New` 與 `☰ Mode` 收在頂部或單一選單，`.hand-actions` 只留 1 顆主強調按鈕（`Discard` / `Play` / `Go!`）＋`Hint`＋`By Suit`，立即釋放 40px 垂直呼吸感並讓所有底部觸控都達 `≥44px`。
2. **P2P 一鍵邀請體驗**：
   - 在 `#modeDialog` 按下 `Create Room` 後，**直接在 `#p2pPanel` 原地展開迷你 QR `<svg>` 與「複製邀請連結」按鈕**，朋友掃完進房自動關閉對話框開打，免去「關 Mode 再開 Share」兩段跳轉。
3. **非計分題庫變成真正的「即時教練關卡」**：
   - 把 `PRESET_PUZZLES` 的 `goodDiscards`（及最佳 pegging 牌）接進 `doPrimaryAction()`：玩家選對直接跳 `puzzleSolved`＋解釋原理解析，選錯立即給提示並讓玩家重試或直接比較與最高 EV 棄牌的差距。

---

## 3. 六大評審犀利點評

- 🎨 **美學與視覺總監**：Muji 原木計分板與四種護眼桌布非常有品格，SVG 牌面與 `tabular-nums` 零抖動也及格；但手機版把 122 個洞硬塞進 54px 高的橫條變成一排芝麻點，而且 Pegging 出到第 7 張牌就開始跟 Starter／Crib 撞車，版面優雅度在長序列時會破功。
- 🖐️ **互動／流程與介面合理性審查員**：單人基本盤很好玩，可是一進多人或題庫就露出接線缺口——P2P 傳整包未過濾的 `gameState` 給對手、斷線沒啟動 90 秒計時也沒讓 AI 接手、`↺ New` 誤觸直接屠殺一整局，這些都是實際會讓玩家抓狂的流程硬傷。
- ✂️ **80/20 減法極簡師**：手機底端連排三層 12 顆按鈕實在太貪心了，`.mobile-quick-strip` 裡已經有 `◎ Eval`，底下 40px 處又有一顆 `Eval` 頁籤；`counting` 題庫也同時出現兩顆 `Check` 與兩顆 `Hint`。砍掉重複控件、把 `WebRTC` 工程詞換掉，主畫面立刻清爽 30%。
- 🚀 **病毒傳播與分享顧問**：`CRIBBAGE-RECORD v1` 和 10 題題庫是絕佳的社群教材，但現在開房 QR 藏在另一個彈窗、賽後 `#roundResult` 分享也只有純文字 URL；如果「傳奇 29 分」或「Skunk 完封」能一鍵生成帶牌面的戰報圖／題庫挑戰連結，擴散力會翻倍。
- 😈 **魔鬼代言人**：你敢在 README 和畫面徽章寫「Zero-Trust Mental Poker SRA + SHA-256 Commit-Reveal」，但 Host 在單機自己生雙方金鑰、同步時又把整包含對手手牌的 `cloneState` 甩給 Guest，這在懂密碼學或開過 Network 面板的玩家眼裡就是「皇帝的新衣」，要嘛真做雙端遮罩與雙邊隨機鹽，要嘛別在沒做完前把話講滿。
- 🎯 **領域／目標族群專家**：46 張全枚舉＋Colvert/Scheidt 期望表＋CRN 2-ply 的組合確實打出人類高手水準，連 `113 vs 115` 殘局 Pone 搶先都懂得改權重，很內行！但老 Cribbage 迷超愛開 Muggins 抓對手漏算，現在 `chooseMugginsClaim` 寫好了卻沒接上 UI，等於少了一半靈魂。

> ⚡ **評審衝突點**：**領域專家**希望在牌桌保留完整 4×13 記牌、Muggins 手動算分與每一步詳細 EV 拆解；**極簡師**則主張手機首屏絕不能再塞更多提示列與雙層快捷按鈕——**折衷解法**是「桌機維持雙欄專業資訊密度，手機把表層留白還給牌桌，讓 `◎ Eval` 就地展開精簡單行建議而不強制跳頁」。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **【P0 修復】補齊 P2P 狀態過濾、AI 斷線接手與雙端操作同步（低投入×極高信任度）**
   - **哪裡**：`app.js` 的 `syncP2PState()`、`onPeerLeave`、`maybeScheduleAI()`、`doPrimaryAction()`（Show／NextRound）、`doUndo()`。
   - **怎麼改**：
     - `syncP2PState()` 對遠端玩家改送 `CC.getVisibleState(gameState, 1)`，徹底封死手牌／未翻 Starter／Crib 外洩；`filterForSpectator()` 順便擋掉 `undo_request`／`undo_reply`。
     - 新增 `p2pPeerGone` 狀態與 `90s` 重連倒數（用上 `P2P.RECONNECT_WINDOW_MS`），對手主動離開或逾時後由 `maybeScheduleAI()` 真正接管 AI 出牌（UI 文案改走 `t()` 多語系），並補上 Show／NextRound／Undo 雙端同步。
2. **【P0 減法】砍掉手機冗餘 `.mobile-quick-strip` 並修正 `◎ Eval` 跳頁與 `↺ New` 防誤觸（小投入×體感暴升）**
   - **哪裡**：`index.html`（`.mobile-quick-strip`、`#mqNewBtn`、`#newRoundBtn`）、`style.css`（`.peg-cards-row`）、`app.js`（`toggleEval()`、`bindEvents()`）。
   - **怎麼改**：
     - 移除手機版重複的 `.mobile-quick-strip`，將 `↶ Undo` 放進 `.self-meta`、將 `☰ Mode` 併入頂部 `.top-controls`（或替換非 Solo 時隱藏的 `#levelSelect` 空間）；`↺ New` 在局中（`round > 1 || actionLog.length > 0` 且未結束）改為兩段式確認或允許 `Undo` 復原。
     - `toggleEval()` 在手機寬度只顯示牌桌內的 `#mobileEvalBar`，**不再強制切換頁籤**；`.peg-cards-row` 改用動態負邊距或水平捲動，避免 ≥6 張牌撞到 `Starter`/`Crib`。
3. **【P1 閉環】接上 `chooseMugginsClaim` 與非計分題庫驗證，並合併題庫重複按鈕（中低投入×玩法完整度大增）**
   - **哪裡**：`app.js` 的 `renderShowPanel()`、`maybeScheduleAI()`、`doPrimaryAction()`、`renderActionButtons()`；`cribbage-core.js` 的 `PRESET_PUZZLES`。
   - **怎麼改**：
     - Muggins 模式下 AI 的 Show 階段改呼叫 `CA.chooseMugginsClaim(exact.total, prefs.level)` 報分，讓玩家能按「抓漏（Muggins! +N）」或「確認」，把已寫好的 AI 邏輯真正變好玩。
     - 棄牌／拼點題庫讀取 `goodDiscards` / 最佳解法直接判定答對或提示再試一次；`counting` 題庫隱藏底下重複的 `#actionBtn` 與 `#hintBtn`（或只留一組），同時在 `#p2pPanel` 建房後直接內嵌 QR `<svg>`。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

- **純 SVG 原木 121/61 洞計分板（`#cribBoardWrap`）**：前後雙木栓（Front & Back peg）、每 5 洞刻度、Skunk (`S`)／Double Skunk (`2×S`) 虛線與平滑推進＋`+N` 浮動加分，零外部圖片卻做出實體木器的溫度。
- **嚴格零偷窺 46 張精確枚舉＋CRN 2-ply 引擎（`cribbage-ai.js`）**：迴圈外預抽 40 組共用樣本消除雜訊、P95 < 0.1ms、L1–L6 嚴格單調遞增，還有 `113 vs 115` 殘局 Pone 搶先權重——這是整套 App 最硬核的技術護城河。
- **門診級的 10 題題庫與 `CRIBBAGE-RECORD v1`**：從 29 分、24 分雙重順子、19 零分梗到 Crib 四同花陷阱與亂序 4 張順子，每一題都踩在 Cribbage 規則最容易算錯的痛點上，加上可貼上還原的文字牌譜，極具收藏價值。
- **離線與靜態純淨度**：零外部 CDN、四色花色切換、18 語系 RTL 支援、`offline.html` 單檔隔離與 `v001 by TaiOne` 素淨版號列完全符合家族美學憲法。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請針對 `cribbage` 進行 `v002` 精準打磨，優先處理「功能閉環」與「手機操作減法」，不要動核心計分與 AI 枚舉演算法：
> 1. **修補 P2P 隱私與接管（`app.js` / `p2p-net.js`）**：`syncP2PState()` 改送 `CC.getVisibleState(gameState, 1)` 嚴禁傳送未過濾 `cloneState`；為 `onPeerLeave` 實作 `90s` 重連視窗與離房後真正切換 AI 接管 `maybeScheduleAI()`（多語系 Toast）；補上 P2P 端 `show` / `nextRound` / `undo` 同步並阻擋旁觀者收到 `undo_request`。
> 2. **打通 Muggins 與全題庫驗證（`app.js` / `cribbage-core.js`）**：在 Muggins 模式下對 AI 的 Show 呼叫現有的 `CribbageAI.chooseMugginsClaim()` 讓玩家可抓漏搶分；讓 `discard` / `pegging` 題庫真正檢查 `goodDiscards` / 最佳牌並給對錯解析；修正 `counting` 題庫 `#mugClaimBtn` 與 `#actionBtn` 雙按鈕重複，並把圖例 `My Crib` 改為 `My Discard`。
> 3. **手機首屏減法與細節打磨（`index.html` / `style.css` / `app.js`）**：移除 `.mobile-quick-strip` 改為僅留 2 排符合 `≥44px` 的底部熱區；`toggleEval()` 在手機只顯示 `#mobileEvalBar` 不強制切頁；`↺ New` 局中增加防誤觸確認或進 Undo；Solo 以外模式隱藏 `#levelSelect`；`.peg-cards-row` 防窄螢幕溢出；`#p2pPanel` 建房後直接顯示 QR `<svg>` 並把 `WebRTC (Online)` / `Local Multi-Tab` 改寫為玩家白話文案。
