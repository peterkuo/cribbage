# Cribbage Classic

Live site (planned): `https://peterkuo.github.io/cribbage/`

A minimalist, zero-dependency 2-player **Cribbage** web app featuring an embedded **Muji wooden 121-hole SVG cribbage board** (also supports 61-hole quick games), exact 46-card cut discard AI (Lv.1–6), optional **Muggins** scoring drill, 5-card variant, 4×13 card tracker, 10 classic puzzles, and zero-trust **Mental Poker SRA + SHA-256 Commit-Reveal** online P2P.

> Pure free-to-play entertainment only. Uses virtual wooden peg scoring only — no real money, wagers, or gambling links.

## Key Features
- **Full 4-Phase Cribbage Engine**:
  1. **Discard to Crib**: Deal 6 discard 2 (standard) or deal 5 discard 1 (classic 5-card variant) face-down into the Dealer's Crib.
  2. **Cut / Starter Card**: Flip 1 public starter card — a Jack awards **His Heels (+2)** immediately.
  3. **Pegging (count ≤ 31)**: Instant scoring for **15 (+2)**, **31 (+2)**, consecutive pairs/trips/quads (**+2/+6/+12**), unordered trailing runs (**+k**), and **Go / Last Card (+1)**.
  4. **Show (exact order)**: Non-Dealer hand → Dealer hand → Dealer Crib, scoring 15s, pairs, runs (including double/triple/quadruple multiplicity), flush (4/5 for hands, 5-only for Crib), and His Nobs (+1). **Immediate peg-out win** the instant any score hits 121 (or 61), with **Skunk (<91 / <46)** and **Double Skunk (<61 / <31)** badges.
- **Wooden Pure-SVG 121-Hole Board**: Shows both Front & Back pegs, 5-hole ticks, Skunk (`S`) / Double Skunk (`2×S`) markers, and animated `+N` score pops.
- **Zero-Peek AI (Lv.1–6) & `◎ Eval`**: Exact 46-card cut enumeration for all 15 discard splits + Colvert/Scheidt-inspired crib EV table + shared-sample CRN 2-ply pegging lookahead (`L1 < L2 < L3 < L4 < L5 < L6` verified monotonically via Duplicate calibration, P95 < 1ms).
- **10 Classic Puzzles & `CRIBBAGE-RECORD v1`**: Includes the legendary **29-point hand**, **24-point double-double run**, **19 (zero) hand**, crib flush trap, endgame Pone discard, unordered pegging run of 4, and paste-to-restore play records.
- **Pass & Play + Online P2P**: Privacy curtain for same-device play; 4-character room code + QR `<svg>` + up to 8 read-only spectators; **257-bit SRA** (Mode A deal + Mode B starter flip) + synchronous **SHA-256 Commit-Reveal** for simultaneous crib discards; 90-second reconnect window and AI takeover on voluntary leave.
- **Offline & 18 Languages**: Zero external CDNs or images, `offline.html` standalone export (`Ctrl+S` / `⌘+S`), 18 localized UI languages with Arabic RTL support, and 4 eye-care table felt themes plus 4-color suit toggle.

## Add to Home Screen & Offline Use
- **iOS / iPadOS (Safari)**: Tap **Share → Add to Home Screen → Add**.
- **Android (Chrome)**: Open **⋮ → Install app / Add to Home screen**.
- **Standalone Offline File**: Open **? Help → Download offline HTML** or press **Ctrl+S / ⌘S**. The offline file never auto-updates.

## Privacy & Analytics
- All game records, preferences, and win/loss counters stay locally in your browser.
- Online page views on the published GitHub Pages site send one anonymous view ping to `https://taione.goatcounter.com/count` (fixed path `/cribbage/`, excluding query strings, room codes, fragments, local previews, and `offline.html`).

## Development & Verification
```sh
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

## Author & License
I write under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](./LICENSE).
