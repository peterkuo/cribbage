# 克里比奇（Cribbage Classic）v001 — 6 道品質驗收報告

驗收日期：2026-12-25
版本：`v001`（本機獨立 Git，依建倉冷卻策略暫緩 `gh repo create`）
執行環境：Windows / Node.js v24.20.0 / Microsoft Edge Headless CDP

## 一、撲克家族憲法 10 項核對清單
1. **靈活混搭補位**：2 人桌支援 1 真人＋1 AI（Lv.1–6）、2 真人同機傳玩防偷窺、2 真人線上 P2P（主動離開交出金鑰束由 AI 接手）。✅
2. **悔棋鐵律與統一用語**：對電腦隨時無條件同意；真人之間（同機／P2P）採請求 → 接受／拒絕；按鈕統一為 `↶ 悔棋 │ ↷ 前進`（零「重做」）。✅
3. **Mental Poker 257-bit SRA 加密**：Mode A 發 6×2 / 5×2 手牌＋Mode B `flipNextPublicCard` 翻開 1 張 Starter 起牌＋棄牌進 Crib 同步 FIPS 180-4 SHA-256 Commit-Reveal＋局後驗牌。✅
4. **人類天花板 AI＋嚴禁偷窺＋L1–L6 校準**：`getVisibleState` 嚴格過濾；精確 46 張起牌枚舉（15 組）＋ Colvert/Scheidt 期望表＋真正同組樣本 CRN 2-ply 拼點；`calibrate-levels.mjs` 全線單調遞增且 P95 < 0.1ms。✅
5. **即時輔助評估（「◎ 評估」）**：棄牌前 3 名精確期望淨值（含手牌期望與 Crib 影響）、Pegging 立即得分與風險扣除、攤牌自動展開明細；多人對戰須於 `☰ 模式` 勾選同意（零「讓子」）。✅
6. **變體規則選項化＋全鏈路同步**：目標分數（121 標準 / 61 快局）、張數變體（6 棄 2 / 5 棄 1）、Muggins 手動報分搶分、Skunk / Double Skunk 徽章；同步編入 `CRIBBAGE-RECORD v1`、分享連結、題目連結、P2P 開房與 AI。✅
7. **完整牌譜與 10 題經典題庫**：可捲動出牌紀錄、`#ioDialog` 匯出文字／下載 `.txt`／手動貼上還原、10 題經典題庫（含 29 分、24 分、19 零分手牌、Crib 四張同花陷阱、雙 5 防守、殘局搶先、亂序 4 張順子、31 終結）。✅
8. **桌機單頁雙欄＋手機 4 輕分頁＋同機防偷窺**：桌機 `1280×800` 單頁雙欄；手機 `390×844` 滿版牌桌搭底部 4 分頁（`牌桌 / 記牌 / 紀錄 / 評估`），高頻快捷條留於首屏；同機換手強制全螢幕防偷窺遮罩。✅
9. **純 SVG 121 洞計分板＋牌面＋多局戰績**：內嵌原木風純 SVG 121/61 洞計分板（前後雙木栓＋60/90 Skunk 刻度＋即時加分動畫），零外部 CDN/圖片；經典紅黑／四色花色＋4 款護眼桌布；單／多人分離累計戰績。✅
10. **純休閒零賭博邊界**：僅虛擬木栓分數，無真錢、儲值、兌換或賭博導流。✅

## 二、6 道品質驗收與靜態驗證結果

| 關卡 | 指令 | 結果 | 關鍵數據 |
| --- | --- | --- | --- |
| `webapp-kit` 驗證 | `node --test tools/verify.mjs` | **PASS** | 17/17 通過（18 語系、零重複 id、憲法避坑、單檔離線、SW 快取、GoatCounter、歷史隔離、預覽白名單、QrEncode、29/19 手牌） |
| 靜態穩健掃描 | `node ../webapp-kit/tools/stability-lint.mjs cribbage` | **PASS** | **0 error(s), 0 warn(s)** |
| Gate 1 獨立差分 | `node tools/test-differential.mjs` | **PASS** | 4,000 隨機手牌（29/28/24/0/Crib 同花全吻合，19/25/26/27 零出現）、2,000 Pegging 序列、60×6-card(121)＋60×5-card(61+Muggins) 完整對局、His Heels=65 |
| Gate 2 不變量 | `node tools/test-properties.mjs` | **PASS** | 同步 SHA-256 測試向量吻合、200×52 張守恆、AI 視野零暗牌外洩、`CRIBBAGE-RECORD v1` 往返重建、即勝鎖定（118→121 凍結 120）、Skunk 門檻、`-0` 防護 |
| Gate 3 分級校準 | `node tools/calibrate-levels.mjs` | **PASS** | Duplicate 400 pairs (800 局/組) 嚴格單調：L2>L1 (+2.03)、L3>L2 (+0.14)、L4>L3 (+0.69)、L5>L4 (+0.26)、L6>L5 (+0.08)；L1–L6 P95 皆 ≤ 0.09ms；10/10 題庫全過 |
| Gate 4 突變測試 | `node tools/test-mutation.mjs` | **PASS** | **12/12 (100%)** P0/P1 突變體全數 KILLED |
| Gate 5 加密與 P2P | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit SRA（6×2 & 5×2 + Mode B Starter flip）、SHA-256 Commit-Reveal、8/8 竄改拒絕、金鑰交棒、`taione-crb-`、觀戰零洩漏與 `Array.isArray` 防護 |
| Gate 6 實機 E2E | `node tools/test-e2e-edge.mjs` | **PASS** | 桌機 1280×800（0px 溢出、SVG 4 木栓）、手機 390×844 4 分頁（0px、選牌保留）、AR RTL（0px）、QR `<svg>` 184×184、牌譜還原、29 分題庫、雙分頁 SRA P2P、`offline.html` `file://`、0 errors |

## 三、待補實機與發布項目
- iPhone / iPad Safari 與 Android Chrome 實機「加入主畫面」及觸控手感待測。
- 跨網際網路 WebRTC 雙機實連（受冷卻策略尚未推上 GitHub Pages，目前完成 Local Multi-Tab 實機雙分頁與協議測試）。
- 公開發布前待總控窗口冷卻完成後補執行 `gh repo create`、推送 `main`、啟用 Pages 與同步 `webApps` / Local 清單。
