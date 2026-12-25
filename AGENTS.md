# cribbage 專案開發規範

本專案「克里比奇（Cribbage Classic）」為撲克牌類家族第 16 款作品，遵循 [webapp-kit 共用規範](../webapp-kit/AGENTS.md)、[撲克牌類遊戲共通規範](../webapp-kit/docs/POKER-GAME-SPEC.md) 與 [撲克牌類共享知識庫](../webapp-kit/docs/KNOWLEDGE-POKER.md)。

## 專案定位與邊界
- **純休閒免費娛樂（零賭博邊界）**：僅使用 121 洞 / 61 洞虛擬木栓計分板，不含任何真錢、儲值、兌換或賭博導流。
- **核心標準**：2 人單挑（單人對 AI Lv.1–6 / 2 人同機傳玩防偷窺 / 2 人線上 P2P 4 碼房號＋QR＋最多 8 人唯讀觀戰）。
- **加密與防作弊**：線上 P2P 採 `mental-poker.js`（257-bit SRA：Mode A 一次發 6×2 或 5×2 手牌＋Mode B 翻 1 張 Starter 起牌）疊加同步 FIPS 180-4 SHA-256 Commit-Reveal 保護棄牌進 Crib，頻道前綴 `taione-crb-`。
- **變體選項**：目標分數（121 標準 / 61 快局）、張數變體（6 棄 2 標準 / 5 棄 1 經典）、Muggins 手動報分搶分練習、Skunk / Double Skunk 徽章。
- **共用四件套**：`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（`offline.html` 排除）、`qr.js`（直接呼叫 `QrEncode(url, 'M').toSvg(...)`）。

## 常用指令
```powershell
node tools/gen-icons.mjs          # 重新生成 180/192/512 PNG 圖示
node tools/offline.mjs            # 重建單檔離線版 offline.html
node tools/preview.mjs            # 本機預覽（http://127.0.0.1:4173）
node --test tools/verify.mjs      # webapp-kit 靜態與語系／離線檢查
node tools/test-differential.mjs  # Gate 1: 獨立 Reference Model 差分測試
node tools/test-properties.mjs    # Gate 2: Property-Based 不變量與零洩漏測試
node tools/calibrate-levels.mjs   # Gate 3: L1–L6 Duplicate 校準與 10 題題庫回歸
node tools/test-mutation.mjs      # Gate 4: 12 個 P0/P1 定向突變測試
node tools/test-crypto-p2p.mjs    # Gate 5: SRA 加密＋SHA-256＋P2P 觀戰隔離測試
node tools/test-e2e-edge.mjs      # Gate 6: 無頭 Microsoft Edge CDP 雙視窗 E2E
```

## 發布規範
- 本專案採獨立 Git 儲存庫（`main` 分支），版號格式 `v001`（`version.js`）。
- 未經使用者明確授權，不得執行 `git push` 或 `gh repo create`。
- 公開發布前必確認 `tools/directory-names.json` 18 語系名稱、`verify.mjs` 與 6 道品質驗收全數通過。
