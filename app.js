'use strict';

/*
 * Cribbage Classic — Main UI Controller.
 * Features:
 *   - Pure SVG 121-hole wooden Cribbage board (supports 61-hole quick variant) with dual pegs & pop anim
 *   - Full 4-phase flow (Discard -> Cut Starter/His Heels -> Pegging -> Show -> Immediate Win)
 *   - Muggins optional manual claiming + Counting puzzles mode
 *   - Zero-peek AI Lv.1-6 + Live "◎ Eval" (auto-switches side/mobile tab)
 *   - 4x13 Card Tracker matrix
 *   - Pass & Play Privacy Curtain + Undo/Forward symmetry + Human Undo request dialog
 *   - Online P2P (4-char room + QR + 8 spectators) with 257-bit SRA + SHA-256 Commit-Reveal
 *   - CRIBBAGE-RECORD v1 Import/Export (paste-to-restore) + 10 Classic Puzzles
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(() => {
  const CC = globalThis.CribbageCore;
  const CA = globalThis.CribbageAI;
  const PC = globalThis.PokerCards;
  const MP = globalThis.MentalPoker;
  const P2P = globalThis.CribbageP2P;

  // Safe browser storage wrapper (handles private mode / quota errors / corrupt JSON)
  const STORE_KEY = 'cribbage:state:v1';
  const storageObj = (() => {
    try { return globalThis['local' + 'Storage'] || null; } catch { return null; }
  })();

  function loadPrefs() {
    try {
      const raw = storageObj ? storageObj.getItem(STORE_KEY) : null;
      if (!raw) return defaultPrefs();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultPrefs();
      return Object.assign(defaultPrefs(), parsed, {
        rules: CC.normalizeRules(parsed.rules),
        statsSolo: normalizeStats(parsed.statsSolo),
        statsMulti: normalizeStats(parsed.statsMulti)
      });
    } catch {
      return defaultPrefs();
    }
  }

  function normalizeStats(s) {
    const o = s || {};
    return {
      wins: Number(o.wins) || 0,
      losses: Number(o.losses) || 0,
      skunks: Number(o.skunks) || 0,
      doubleSkunks: Number(o.doubleSkunks) || 0
    };
  }

  function defaultPrefs() {
    return {
      schemaVersion: 1,
      lang: 'auto',
      level: 4,
      felt: 'pine',
      shellTheme: 'warm',
      shellCustomColor: '#e6dfd3',
      sideWidth: 336,
      fourColor: false,
      multiEvalConsent: false,
      sortMode: 'rank',
      rules: Object.assign({}, CC.DEFAULT_RULES),
      statsSolo: normalizeStats(),
      statsMulti: normalizeStats()
    };
  }

  function savePrefs() {
    try {
      if (storageObj) storageObj.setItem(STORE_KEY, JSON.stringify(prefs));
    } catch { /* ignore storage quota or private mode */ }
  }

  // Runtime state
  let prefs = loadPrefs();
  let lang = 'en';
  let mode = 'solo'; // 'solo' | 'local' | 'p2p' | 'spectate' | 'puzzle'
  let localSeat = 0; // active human seat in solo/p2p, or current passer in local
  let gameState = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCards = [];
  let hintedCards = [];
  let evalEnabled = false;
  let activePuzzle = null;
  let replayHidden = false;
  let aiTimer = null;
  let toastTimer = null;
  let p2p = null;
  let sraBundle = null;
  let sraVerifiedText = '';
  let lastPegPop = null; // { seat, pts, seq }
  let pendingUndoFromPeer = false;
  let runtimeEpoch = 0;
  let reqSeqCounter = 0;
  let p2pSyncedSeq = -1;
  let p2pSyncedRound = -1;
  let lastRecordedMatchKey = '';
  let peerTakeoverAi = false;
  let reconnectTimer = null;
  let newConfirmUntil = 0;
  let resetConfirmUntil = 0;
  let aiMugginsClaim = null; // { round, stage, claimed, exact }

  function nextReqId() {
    return 'ui_' + (++reqSeqCounter) + '_' + Date.now().toString(36);
  }

  // Expose safe refresh check for service worker update prompt
  globalThis.cribbageCanRefresh = () => !gameState || gameState.phase === 'match_over';

  const $ = id => document.getElementById(id);

  function t(key, vars) {
    const pack = messages[lang] || messages.en;
    let s = pack[key] != null ? pack[key] : (messages.en[key] != null ? messages.en[key] : '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }

  function showToast(msg, ms = 2200) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (!el.matches(':popover-open')) el.showPopover();
    } catch {
      el.hidden = false;
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { if (el.matches(':popover-open')) el.hidePopover(); } catch { el.hidden = true; }
    }, ms);
  }

  function resolveLang() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (urlLang && messages[urlLang]) return urlLang;
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function applyLanguage() {
    lang = resolveLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');
    const verEl = $('version');
    if (verEl) verEl.textContent = RELEASE + ' by TaiOne';
    const rClose = $('resultCloseBtn');
    if (rClose) rClose.setAttribute('aria-label', t('close'));
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      const lbl = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (lbl) { btn.setAttribute('aria-label', lbl); btn.title = lbl; }
    }
    const sg = $('helpShellSwatches'); if (sg) sg.setAttribute('aria-label', t('shellTheme'));
    const cl = $('helpShellColor')?.closest('.shell-swatch-custom'); if (cl) cl.title = t('shellCustom');
    const ci = $('helpShellColor'); if (ci) ci.setAttribute('aria-label', t('shellCustom'));

    for (const el of document.querySelectorAll('[data-text]')) {
      const k = el.dataset.text;
      if (k.startsWith('helpRules')) {
        el.innerHTML = escapeHtml(t(k)).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      } else {
        el.textContent = t(k);
      }
    }
    const sel = $('language');
    if (sel) {
      const cur = prefs.lang || 'auto';
      sel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = t('auto');
      sel.append(autoOpt);
      for (const [code, pack] of Object.entries(messages)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = pack.name;
        sel.append(opt);
      }
      sel.value = messages[cur] ? cur : 'auto';
    }
    const lvSel = $('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let i = 1; i <= 6; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t('aiLevel', { n: i });
        lvSel.append(opt);
      }
      lvSel.value = String(prefs.level || 4);
    }
    if (gameState) renderAll();
  }

  function escapeHtml(s) {
    return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, r) { return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r]; }
  function relLum(rgb) {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    }
    const cw = $('helpShellColor')?.closest('.shell-swatch-custom'); if (cw) cw.classList.toggle('active', activeKey === 'custom');
    const ci = $('helpShellColor'); if (ci) ci.value = customHex;
  }
  function trackerSuitColor(suit) {
    if (prefs.fourColor) return ['var(--suit-club)', 'var(--suit-diamond)', 'var(--suit-red)', 'var(--suit-black)'][suit];
    return suit === 1 || suit === 2 ? 'var(--suit-red)' : 'var(--suit-black)';
  }
  function clampSideWidth(w) {
    const maxW = Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)));
    return Math.max(300, Math.min(maxW, Math.round(Number(w) || 336)));
  }
  function applySideWidth(w) {
    const clamped = clampSideWidth(w);
    prefs.sideWidth = clamped;
    document.documentElement.style.setProperty('--side-w', clamped + 'px');
    const res = $('sideResizer');
    if (res) {
      res.setAttribute('aria-valuemax', String(Math.min(640, Math.max(300, Math.floor((window.innerWidth || 1280) * 0.5)))));
      res.setAttribute('aria-valuenow', String(clamped));
    }
  }
  function applyTheme() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const fs = $('feltSelect');
    if (fs) fs.value = prefs.felt || 'pine';
    const fc = $('fourColorCheck');
    if (fc) fc.checked = Boolean(prefs.fourColor);
    const me = $('multiEvalCheck');
    if (me) me.checked = Boolean(prefs.multiEvalConsent);
    applyShellTheme();
    applySideWidth(prefs.sideWidth);
  }

  function isMultiplayer() {
    return mode === 'local' || mode === 'p2p' || mode === 'spectate';
  }

  function canUseEval() {
    if (mode === 'solo' || mode === 'puzzle') return true;
    return Boolean(prefs.multiEvalConsent);
  }

  function currentViewerSeat() {
    if (mode === 'spectate') return -1;
    if (mode === 'local') return localSeat;
    if (mode === 'p2p') return p2p && !p2p.isHost ? 1 : 0;
    return 0;
  }

  function seatLabel(seat) {
    if (mode === 'spectate') return seat === 0 ? t('seat0Base') : t('seat1');
    const youSeat = mode === 'local' ? localSeat : currentViewerSeat();
    if (seat === 0) return seat === youSeat ? t('seat0') : t('seat0Base');
    return seat === youSeat ? t('seat1You') : t('seat1');
  }

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function cleanup(closeNetwork) {
    clearAiTimer();
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    runtimeEpoch++;
    pendingUndoFromPeer = false;
    aiMugginsClaim = null;
    if (closeNetwork && p2p) {
      p2p.close();
      p2p = null;
      p2pSyncedSeq = -1;
      p2pSyncedRound = -1;
      localSeat = 0;
      peerTakeoverAi = false;
      const inv = $('p2pInviteBox');
      if (inv) inv.hidden = true;
    }
  }

  function pushUndo(snapshot) {
    const srcState = snapshot || gameState;
    if (!srcState) return;
    undoStack.push({
      state: CC.cloneState(srcState),
      localSeat,
      selectedCards: selectedCards.slice(),
      replayHidden
    });
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
  }

  function startMatch(opts) {
    clearAiTimer();
    runtimeEpoch++;
    const o = opts || {};
    activePuzzle = null;
    replayHidden = false;
    selectedCards = [];
    hintedCards = [];
    undoStack = [];
    redoStack = [];
    lastRecordedMatchKey = '';
    if (o.mode) mode = o.mode;
    if (mode === 'p2p' && !p2p) mode = 'solo';
    if (mode === 'solo') {
      p2pSyncedSeq = -1;
      p2pSyncedRound = -1;
      peerTakeoverAi = false;
    }

    const rules = CC.normalizeRules(o.rules || prefs.rules);
    prefs.rules = rules;
    savePrefs();

    const fresh = o.freshMatch !== false;
    gameState = CC.startNewRound(fresh ? null : gameState, {
      rules,
      dealer: o.dealer,
      initialScores: o.initialScores,
      deckOrder: o.deckOrder,
      presetHands: o.presetHands,
      presetStarter: o.presetStarter,
      freshMatch: fresh
    });

    if (mode === 'local') {
      localSeat = 1 - gameState.dealer;
      if (gameState.phase === 'discard') {
        localSeat = 0;
      }
      showPrivacyCurtain(localSeat);
    } else {
      localSeat = mode === 'p2p' && p2p && !p2p.isHost ? 1 : 0;
      hidePrivacyCurtain();
    }

    if (mode === 'p2p' && p2p && p2p.isHost) {
      runP2PSraDeal();
    } else if (o.sraProofText) {
      sraVerifiedText = o.sraProofText;
    } else if (mode !== 'p2p') {
      sraBundle = null;
      sraVerifiedText = '';
    }

    renderAll();
    maybeScheduleAI();
  }

  function showPrivacyCurtain(seat) {
    if (mode !== 'local') return;
    const c = $('privacyCurtain');
    if (!c) return;
    $('curtainTitle').textContent = seatLabel(seat) + ' — ' + t('phaseDiscard');
    if (gameState && gameState.phase === 'pegging') {
      $('curtainTitle').textContent = seatLabel(seat) + ' — ' + t('phasePegging');
    }
    c.hidden = false;
  }

  function hidePrivacyCurtain() {
    const c = $('privacyCurtain');
    if (c) c.hidden = true;
  }

  // ---- Pure SVG 121-Hole Wooden Cribbage Board ----
  function renderCribbageBoard() {
    const wrap = $('cribBoardWrap');
    if (!wrap || !gameState) return;
    const target = gameState.rules.targetScore === 61 ? 61 : 121;
    const th = CC.skunkThresholds(target);
    const W = 640, H = 74;
    const xStart = 34, xEnd = 602;
    const span = xEnd - xStart;
    const holeX = n => xStart + (Math.max(0, Math.min(target, n)) / target) * span;
    const y0 = 26, y1 = 49;

    const s0 = Math.max(0, Math.min(target, gameState.scores[0] || 0));
    const s1 = Math.max(0, Math.min(target, gameState.scores[1] || 0));
    const p0 = Math.max(0, Math.min(target, gameState.prevScores[0] || 0));
    const p1 = Math.max(0, Math.min(target, gameState.prevScores[1] || 0));
    const back0 = s0 > p0 ? p0 : Math.max(0, s0 - 1);
    const back1 = s1 > p1 ? p1 : Math.max(0, s1 - 1);

    let holesSvg = '';
    const step = target === 121 ? 1 : 1;
    for (let i = 0; i <= target; i += step) {
      const cx = holeX(i);
      const isFive = i > 0 && i % 5 === 0 && i < target;
      const isGoal = i === target;
      const r = isGoal ? 3.2 : (isFive ? 1.8 : 1.25);
      const fill = isGoal ? '#d4a238' : 'var(--wood-hole)';
      if (i > 0 && i % 5 === 0 && i < target) {
        holesSvg += `<line x1="${(cx + span / (target * 2)).toFixed(1)}" y1="15" x2="${(cx + span / (target * 2)).toFixed(1)}" y2="59" stroke="var(--wood-edge)" stroke-opacity="0.35" stroke-width="0.7"/>`;
      }
      holesSvg += `<circle cx="${cx.toFixed(1)}" cy="${y0}" r="${r}" fill="${fill}" opacity="${i === 0 ? 0.55 : 0.85}"/>`;
      holesSvg += `<circle cx="${cx.toFixed(1)}" cy="${y1}" r="${r}" fill="${fill}" opacity="${i === 0 ? 0.55 : 0.85}"/>`;
      const showNum = (target === 121 && (i === 0 || i === 30 || i === 60 || i === 90 || i === 121)) ||
                      (target === 61 && (i === 0 || i === 15 || i === 30 || i === 45 || i === 61));
      if (showNum) {
        holesSvg += `<text x="${cx.toFixed(1)}" y="12.5" text-anchor="middle" fill="var(--wood-ink)" font-size="8.5" font-weight="700">${i === target ? i + '★' : i}</text>`;
      }
    }

    // Skunk & Double Skunk vertical markers
    const dblX = holeX(th.doubleSkunk - 1);
    const skX = holeX(th.skunk - 1);
    const markersSvg = gameState.rules.skunk ? (
      `<line x1="${dblX.toFixed(1)}" y1="15" x2="${dblX.toFixed(1)}" y2="62" stroke="#b83227" stroke-width="1.2" stroke-dasharray="2.5 2"/>` +
      `<text x="${dblX.toFixed(1)}" y="69.5" text-anchor="middle" fill="#b83227" font-size="7.5" font-weight="800">2×S</text>` +
      `<line x1="${skX.toFixed(1)}" y1="15" x2="${skX.toFixed(1)}" y2="62" stroke="#b56c18" stroke-width="1.2" stroke-dasharray="2.5 2"/>` +
      `<text x="${skX.toFixed(1)}" y="69.5" text-anchor="middle" fill="#b56c18" font-size="7.5" font-weight="800">S</text>`
    ) : '';

    // Highlight trail between back peg and front peg
    const tr0x = holeX(Math.min(back0, s0)), tr0w = Math.max(0, holeX(s0) - tr0x);
    const tr1x = holeX(Math.min(back1, s1)), tr1w = Math.max(0, holeX(s1) - tr1x);

    let popSvg = '';
    if (lastPegPop && gameState.lastScoreDelta && lastPegPop.seq === gameState.lastScoreDelta.seq) {
      const py = lastPegPop.seat === 0 ? y0 - 7 : y1 + 14;
      const px = Math.max(48, Math.min(xEnd - 12, holeX(lastPegPop.seat === 0 ? s0 : s1)));
      const col = lastPegPop.seat === 0 ? '#1f6440' : '#9c3220';
      popSvg = `<text class="cb-pop" x="${px.toFixed(1)}" y="${py}" text-anchor="middle" fill="${col}">+${lastPegPop.pts}</text>`;
    }

    wrap.innerHTML = `<svg class="crib-board-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cribbage board ${s0} to ${s1} out of ${target}">
      <rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>
      <rect x="26" y="16" width="${span + 16}" height="43" rx="14" fill="none" stroke="var(--wood-edge)" stroke-opacity="0.45" stroke-width="1"/>
      <text x="14" y="${y0 + 3}" text-anchor="middle" fill="var(--p0-color)" font-size="9.5" font-weight="800">S</text>
      <text x="14" y="${y1 + 3}" text-anchor="middle" fill="var(--p1-color)" font-size="9.5" font-weight="800">N</text>
      ${holesSvg}
      ${markersSvg}
      <rect class="cb-trail" x="${tr0x.toFixed(1)}" y="${y0 - 2.5}" width="${tr0w.toFixed(1)}" height="5" rx="2.5" fill="var(--p0-color)" opacity="0.38"/>
      <rect class="cb-trail" x="${tr1x.toFixed(1)}" y="${y1 - 2.5}" width="${tr1w.toFixed(1)}" height="5" rx="2.5" fill="var(--p1-color)" opacity="0.38"/>
      <circle class="cb-peg" cx="${holeX(back0).toFixed(1)}" cy="${y0}" r="4.1" fill="#6ca988" stroke="#18472e" stroke-width="1.2"/>
      <circle class="cb-peg" cx="${holeX(s0).toFixed(1)}" cy="${y0}" r="5.3" fill="var(--p0-color)" stroke="#fff" stroke-width="1.4"/>
      <circle class="cb-peg" cx="${holeX(back1).toFixed(1)}" cy="${y1}" r="4.1" fill="#d98b7c" stroke="#6f2014" stroke-width="1.2"/>
      <circle class="cb-peg" cx="${holeX(s1).toFixed(1)}" cy="${y1}" r="5.3" fill="var(--p1-color)" stroke="#fff" stroke-width="1.4"/>
      <text x="622" y="${y0 + 3.5}" text-anchor="middle" fill="var(--p0-color)" font-size="11.5" font-weight="800">${s0}</text>
      <text x="622" y="${y1 + 3.5}" text-anchor="middle" fill="var(--p1-color)" font-size="11.5" font-weight="800">${s1}</text>
      ${popSvg}
    </svg>`;
  }

  function sortCards(arr) {
    const copy = arr.slice();
    if (prefs.sortMode === 'suit') {
      copy.sort((a, b) => CC.suitOf(a) - CC.suitOf(b) || CC.faceOf(a) - CC.faceOf(b));
    } else {
      copy.sort((a, b) => CC.faceOf(a) - CC.faceOf(b) || CC.suitOf(a) - CC.suitOf(b));
    }
    return copy;
  }

  function renderAll() {
    if (!gameState) return;
    const viewer = currentViewerSeat();
    const vis = CC.getVisibleState(gameState, viewer);

    // Header badge & Solo-only AI difficulty selector
    const modeMap = { solo: 'modeSolo', local: 'modeLocal', p2p: 'modeP2P', spectate: 'modeSpectate', puzzle: 'modePuzzle' };
    $('modeBadge').textContent = t(modeMap[mode] || 'modeSolo');
    const lvSel = $('levelSelect');
    if (lvSel) lvSel.hidden = mode !== 'solo';

    // Table meta bar
    const r = gameState.rules;
    $('ruleTag').textContent = `${r.variant === 'five' ? '5C' : '6C'} · ${r.targetScore}${r.muggins ? ' · Muggins' : ''}`;
    $('roundTag').textContent = t('roundLabel', { n: gameState.round });
    const phMap = { discard: 'phaseDiscard', pegging: 'phasePegging', show: 'phaseShow', round_over: 'phaseOver', match_over: 'phaseOver' };
    $('phaseTag').textContent = t(phMap[gameState.phase] || 'phaseDiscard');

    const cb = $('cryptoBadge');
    if (sraVerifiedText) { cb.hidden = false; cb.textContent = sraVerifiedText; }
    else { cb.hidden = true; }
    const hb = $('hostAiBadge');
    if (mode === 'p2p' || mode === 'spectate') { hb.hidden = false; hb.textContent = t('hostAiNote'); }
    else { hb.hidden = true; }

    renderCribbageBoard();

    // Opponent seat chip (Seat 1 relative to viewer: in P2P guest view swap labels nicely)
    const oppSeat = viewer === 1 ? 0 : 1;
    const selfSeat = viewer === 1 ? 1 : 0;
    const oppHandCount = gameState.phase === 'discard' ? gameState.hands[oppSeat].length : gameState.pegHands[oppSeat].length;
    $('seat1Name').textContent = seatLabel(oppSeat);
    $('seat1Role').textContent = mode === 'solo' || mode === 'puzzle' ? `${t('roleAI')} ${t('aiLevel', { n: prefs.level })}` : (mode === 'spectate' ? t('roleSpec') : t('roleHuman'));
    $('seat1Tag').hidden = gameState.dealer !== oppSeat;
    $('seat1Tag').textContent = t('tagDealer');
    $('seat1Count').textContent = String(oppHandCount);
    $('seat1Chip').classList.toggle('active-turn', gameState.phase === 'pegging' && gameState.turn === oppSeat);
    const backs = $('seat1Backs');
    backs.replaceChildren();
    for (let i = 0; i < oppHandCount; i++) {
      backs.insertAdjacentHTML('beforeend', PC.renderMiniBack());
    }

    // Self seat chip
    const myArr = gameState.phase === 'discard' ? gameState.hands[selfSeat] : gameState.pegHands[selfSeat];
    $('seat0Name').textContent = seatLabel(selfSeat);
    $('seat0Role').textContent = mode === 'spectate' ? t('roleSpec') : t('roleHuman');
    $('seat0Tag').hidden = gameState.dealer !== selfSeat;
    $('seat0Tag').textContent = t('tagDealer');
    $('seat0Count').textContent = String(mode === 'spectate' ? 0 : myArr.length);
    $('seat0Chip').classList.toggle('active-turn', gameState.phase === 'pegging' && gameState.turn === selfSeat);

    // Puzzle Banner
    const pb = $('puzzleBanner');
    if (activePuzzle) {
      pb.hidden = false;
      $('puzzleTitle').textContent = (lang.startsWith('zh') ? activePuzzle.titleZh : activePuzzle.titleEn) + ' — ' +
        (lang.startsWith('zh') ? activePuzzle.promptZh : activePuzzle.promptEn);
    } else {
      pb.hidden = true;
    }

    // Center Arena: Starter Card
    const stSlot = $('starterSlot');
    if (gameState.starter >= 0) {
      stSlot.innerHTML = PC.renderCardSVG(gameState.starter, { fourColor: prefs.fourColor }) +
        (gameState.hisHeels ? '<span class="heels-badge">His Heels +2</span>' : '');
    } else {
      stSlot.innerHTML = PC.renderCardSVG(-1, { faceDown: true });
    }

    // Center Arena: Pegging count & cards
    $('pegCountNum').textContent = String(gameState.peggingCount || 0);
    const pegRow = $('pegCardsRow');
    pegRow.replaceChildren();
    pegRow.classList.toggle('crowded', gameState.peggingSeq.length >= 6);
    for (const c of gameState.peggingSeq) {
      const logItem = gameState.allPegged.slice().reverse().find(e => e.card === c);
      const wrap = document.createElement('div');
      wrap.className = 'peg-card-wrap';
      wrap.innerHTML = PC.renderCardSVG(c, { fourColor: prefs.fourColor }) +
        (logItem && logItem.points > 0 ? `<span class="peg-pts-pill">+${logItem.points}</span>` : '') +
        (logItem ? `<span class="peg-seat-dot s${logItem.seat}"></span>` : '');
      pegRow.append(wrap);
    }

    // Center Arena: Crib Stack
    const cribNeed = CC.discardCountFor(r) * 2;
    const cribCur = gameState.crib.length || ((gameState.discardDone[0] ? CC.discardCountFor(r) : 0) + (gameState.discardDone[1] ? CC.discardCountFor(r) : 0));
    $('cribOwnerLabel').textContent = gameState.dealer === selfSeat ? t('myCrib') : t('oppCrib');
    $('cribCountBadge').textContent = `${cribCur}/${cribNeed}`;
    const cribStack = $('cribStack');
    cribStack.replaceChildren();
    const showCribFaces = gameState.phase === 'round_over' || gameState.phase === 'match_over' || (gameState.phase === 'show' && gameState.showStage >= 3);
    for (let i = 0; i < cribCur; i++) {
      const d = document.createElement('div');
      d.className = 'crib-mini-card';
      d.innerHTML = PC.renderCardSVG(showCribFaces && gameState.crib[i] != null ? gameState.crib[i] : -1, { faceDown: !showCribFaces, fourColor: prefs.fourColor });
      cribStack.append(d);
    }

    // Show Panel vs Peg Arena visibility
    const showPanel = $('showPanel');
    const arenaGrid = $('arenaGrid');
    if (gameState.phase === 'show') {
      showPanel.hidden = false;
      arenaGrid.hidden = activePuzzle && activePuzzle.kind === 'counting';
      renderShowPanel();
    } else {
      showPanel.hidden = true;
      arenaGrid.hidden = false;
    }

    // Turn Banner & Phase Hint
    renderTurnBanner(vis, selfSeat);

    // Hand Rendering
    renderHand(vis, selfSeat);

    // Action Buttons State
    renderActionButtons(vis, selfSeat);

    // Right column / Side Panels
    const safeVis = (mode === 'local' && $('privacyCurtain') && !$('privacyCurtain').hidden) ? null : vis;
    renderScoreboard();
    renderTracker(safeVis);
    renderRecord();
    renderEval(safeVis);
    renderRoundOverlay();
    renderModeBadges();
  }

  function renderTurnBanner(vis, selfSeat) {
    const b = $('turnBanner');
    const need = CC.discardCountFor(gameState.rules);
    if (gameState.phase === 'discard') {
      b.textContent = gameState.discardDone[selfSeat] ? t('promptOpp') : t('promptDiscard', { n: need });
    } else if (gameState.phase === 'pegging') {
      if (gameState.turn === selfSeat) {
        const legal = CC.getLegalPegCards(gameState.pegHands[selfSeat], gameState.peggingCount);
        b.textContent = legal.length ? t('promptPeg') : t('promptGo');
      } else {
        b.textContent = t('promptOpp');
      }
    } else if (gameState.phase === 'show') {
      b.textContent = gameState.showStage === 1 ? t('promptShowPone') : (gameState.showStage === 2 ? t('promptShowDealer') : t('promptShowCrib'));
    } else {
      b.textContent = t('promptOver');
    }
    const ph = $('phaseHint');
    if (gameState.phase === 'discard') {
      ph.textContent = `${selectedCards.length}/${need}`;
    } else if (gameState.phase === 'pegging' && selectedCards.length === 1) {
      const sc = CC.scorePeggingPlay(gameState.peggingSeq, selectedCards[0]);
      ph.textContent = sc ? `→ ${sc.newCount}${sc.total ? ' (+' + sc.total + ')' : ''}` : t('exceeds31Toast');
    } else {
      ph.textContent = '';
    }
  }

  function formatBreakdownChips(scored) {
    if (!scored || !scored.items.length) return `<span class="sb-chip">${t('noPoints')}</span>`;
    return scored.items.map(it => {
      let lbl = '';
      if (it.type === 'fifteen') lbl = `15 (${it.cards.map(CC.cardLabel).join('+')}) +2`;
      else if (it.type === 'pair') lbl = `${t('ptsPairs')} (${it.cards.map(CC.cardLabel).join(',')}) +2`;
      else if (it.type === 'run') lbl = `${t('ptsRuns')} ${it.ranks.map(CC.rankLabel).join('-')}${it.mult > 1 ? ' ×' + it.mult : ''} +${it.points}`;
      else if (it.type === 'flush') lbl = `${t('ptsFlush')} ${it.size} +${it.points}`;
      else if (it.type === 'nobs') lbl = `His Nobs (${CC.cardLabel(it.cards[0])}) +1`;
      return `<span class="sb-chip">${escapeHtml(lbl)}</span>`;
    }).join('');
  }

  function isAiMugginsTurn(info) {
    if (!info || !gameState || !gameState.rules.muggins) return false;
    if (activePuzzle && activePuzzle.kind === 'counting') return false;
    const aiControlsSeat1 = mode === 'solo' || (mode === 'p2p' && p2p && p2p.isHost && peerTakeoverAi);
    return aiControlsSeat1 && info.seat === 1;
  }

  function ensureAiMugginsClaim(info, exactTotal) {
    if (!aiMugginsClaim || aiMugginsClaim.round !== gameState.round || aiMugginsClaim.stage !== info.stage) {
      const claimed = CA.chooseMugginsClaim(exactTotal, prefs.level);
      aiMugginsClaim = { round: gameState.round, stage: info.stage, claimed, exact: exactTotal };
    }
    return aiMugginsClaim;
  }

  function renderShowPanel() {
    const info = CC.currentShowStepInfo(gameState);
    if (!info) return;
    const isCountingPuzzle = activePuzzle && activePuzzle.kind === 'counting';
    const isPlayerMuggins = gameState.rules.muggins && info.seat === currentViewerSeat() && !isCountingPuzzle;
    const isAiMug = isAiMugginsTurn(info);
    const exact = CC.scoreHand(info.cards, gameState.starter, info.isCrib);

    $('showStageLabel').textContent = info.kind === 'crib' ? t('promptShowCrib') :
      (info.stage === 1 ? t('promptShowPone') : t('promptShowDealer'));

    const row = $('showCardsRow');
    row.replaceChildren();
    for (const c of info.cards) {
      const d = document.createElement('div');
      d.className = 'show-card-item';
      d.innerHTML = PC.renderCardSVG(c, { fourColor: prefs.fourColor });
      row.append(d);
    }
    const plus = document.createElement('span');
    plus.className = 'show-plus';
    plus.textContent = '+';
    row.append(plus);
    const st = document.createElement('div');
    st.className = 'show-card-item';
    st.innerHTML = PC.renderCardSVG(gameState.starter, { fourColor: prefs.fourColor });
    row.append(st);

    const bd = $('showBreakdown');
    const aiRow = $('aiMugginsRow');
    if (isAiMug) {
      const claimObj = ensureAiMugginsClaim(info, exact.total);
      $('showScoreBadge').textContent = `${claimObj.claimed} pts?`;
      bd.innerHTML = '';
      $('mugginsRow').hidden = true;
      if (aiRow) {
        aiRow.hidden = false;
        $('aiMugClaimText').textContent = t('aiClaimsScore', { n: claimObj.claimed });
      }
    } else {
      if (aiRow) aiRow.hidden = true;
      $('showScoreBadge').textContent = (isPlayerMuggins || isCountingPuzzle) ? '? pts' : `${exact.total} pts`;
      bd.innerHTML = (isPlayerMuggins || isCountingPuzzle) ? '' : formatBreakdownChips(exact);
      $('mugginsRow').hidden = !(isPlayerMuggins || isCountingPuzzle);
      $('mugClaimBtn').textContent = isCountingPuzzle ? t('checkAnswerBtn') : t('claimScoreBtn');
    }
  }

  function renderHand(vis, selfSeat) {
    const handEl = $('playerHand');
    handEl.replaceChildren();
    if (mode === 'spectate') {
      handEl.classList.add('empty-hand');
      return;
    }
    const raw = gameState.phase === 'discard' ? gameState.hands[selfSeat] :
                (gameState.phase === 'pegging' ? gameState.pegHands[selfSeat] : []);
    const cards = sortCards(raw);
    handEl.classList.toggle('empty-hand', cards.length === 0);
    const curCount = gameState.peggingCount || 0;
    const isMyTurn = (gameState.phase === 'discard' && !gameState.discardDone[selfSeat]) ||
                     (gameState.phase === 'pegging' && gameState.turn === selfSeat);

    for (const cid of cards) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-btn';
      btn.dataset.card = String(cid);
      btn.setAttribute('aria-label', CC.cardLabel(cid));
      const isSel = selectedCards.includes(cid);
      const isHint = hintedCards.includes(cid);
      const illegal = gameState.phase === 'pegging' && (curCount + CC.pipValue(cid) > 31);
      if (isSel) btn.classList.add('selected');
      if (isHint) btn.classList.add('hinted');
      if (illegal) btn.classList.add('illegal');
      btn.disabled = !isMyTurn;
      btn.innerHTML = PC.renderCardSVG(cid, { fourColor: prefs.fourColor, selected: isSel, hinted: isHint }) +
        `<span class="card-pip-tag">${CC.pipValue(cid)}</span>`;
      btn.onclick = () => onCardClick(cid, illegal);
      handEl.append(btn);
    }
  }

  function onCardClick(cid, illegal) {
    if (!gameState || mode === 'spectate') return;
    if (gameState.phase === 'pegging' && illegal) {
      showToast(t('exceeds31Toast'));
      return;
    }
    const need = gameState.phase === 'discard' ? CC.discardCountFor(gameState.rules) : 1;
    if (selectedCards.includes(cid)) {
      selectedCards = selectedCards.filter(c => c !== cid);
    } else if (need === 1) {
      selectedCards = [cid];
    } else {
      if (selectedCards.length >= need) selectedCards.shift();
      selectedCards.push(cid);
    }
    hintedCards = [];
    renderAll();
  }

  function renderActionButtons(vis, selfSeat) {
    const act = $('actionBtn');
    const go = $('goBtn');
    const hint = $('hintBtn');
    const clear = $('clearSelBtn');
    const need = CC.discardCountFor(gameState.rules);

    // Always sync toolbar controls regardless of phase
    const isP2PGuest = mode === 'p2p' && p2p && !p2p.isHost;
    const canUndo = mode !== 'spectate' && (isP2PGuest
      ? ((gameState.seq || 0) > 0 || (Array.isArray(gameState.actionLog) && gameState.actionLog.length > 0))
      : undoStack.length > 0);
    const canRedo = redoStack.length > 0 && mode !== 'spectate' && !isP2PGuest;
    $('undoBtn').disabled = !canUndo;
    $('redoBtn').disabled = !canRedo;
    const mobUndo = $('mobUndoBtn');
    if (mobUndo) mobUndo.disabled = !canUndo;
    $('sortBtn').textContent = prefs.sortMode === 'suit' ? t('sortRank') : t('sortSuit');
    $('evalToggleBtn').setAttribute('aria-pressed', String(evalEnabled));
    const mobEval = $('mobEvalBtn');
    if (mobEval) mobEval.setAttribute('aria-pressed', String(evalEnabled));

    go.hidden = true;
    act.hidden = false;
    hint.hidden = false;
    act.disabled = false;
    hint.disabled = mode === 'spectate';
    clear.disabled = selectedCards.length === 0;

    if (gameState.phase === 'round_over' || gameState.phase === 'match_over') {
      if (replayHidden) {
        act.textContent = t('viewResult');
        act.disabled = false;
      } else {
        act.textContent = t('nextRound');
        act.disabled = true;
      }
      hint.disabled = true;
      return;
    }

    if (gameState.phase === 'discard') {
      act.textContent = t('discardBtn');
      act.disabled = mode === 'spectate' || gameState.discardDone[selfSeat] || selectedCards.length !== need;
      return;
    }

    if (gameState.phase === 'pegging') {
      const legal = CC.getLegalPegCards(gameState.pegHands[selfSeat], gameState.peggingCount);
      if (gameState.turn === selfSeat && legal.length === 0) {
        go.hidden = false;
        go.disabled = false;
        act.hidden = true;
      } else {
        act.textContent = t('playBtn');
        act.disabled = mode === 'spectate' || gameState.turn !== selfSeat || selectedCards.length !== 1;
      }
      return;
    }

    if (gameState.phase === 'show') {
      const isCounting = activePuzzle && activePuzzle.kind === 'counting';
      if (isCounting) {
        act.hidden = true;
        hint.hidden = true;
        return;
      }
      const stepInfo = CC.currentShowStepInfo(gameState);
      const waitAiMug = isAiMugginsTurn(stepInfo);
      const waitSelfMug = gameState.rules.muggins && stepInfo && stepInfo.seat === selfSeat;
      act.textContent = t('scoreNextBtn');
      act.disabled = mode === 'spectate' || waitSelfMug || waitAiMug;
      hint.disabled = true;
    }
  }

  function renderScoreboard() {
    const isM = isMultiplayer();
    const stats = isM ? prefs.statsMulti : prefs.statsSolo;
    $('targetScoreTag').textContent = t('firstTo', { n: gameState.rules.targetScore });
    $('scoreScopeNote').textContent = isM ? t('scoreMulti') : t('scoreSolo');
    $('scoreboardGrid').innerHTML = `
      <div class="sb-cell p0">
        <span>${escapeHtml(seatLabel(0))}</span>
        <span class="sb-score">${gameState.scores[0]}</span>
        <span>${t('winLabel')} ${stats.wins} · ${t('skunkCount')} ${stats.skunks}</span>
      </div>
      <div class="sb-cell p1">
        <span>${escapeHtml(seatLabel(1))}</span>
        <span class="sb-score">${gameState.scores[1]}</span>
        <span>${t('lossLabel')} ${stats.losses} · 2×S ${stats.doubleSkunks}</span>
      </div>`;
  }

  function renderTracker(vis) {
    const map = CC.buildTrackerMap(mode === 'local' && !$('privacyCurtain').hidden ? null : vis);
    $('trackerStats').innerHTML = `<span>? <strong>${map.remainingCount}</strong></span> <span>5s: <strong>${map.fivesLeft}</strong></span> <span>10s: <strong>${map.tensLeft}</strong></span>`;
    const grid = $('deckMatrix');
    grid.replaceChildren();
    const symbols = PC.SUIT_SYMBOLS;
    const ranks = PC.FACE_LABELS;
    for (let s = 3; s >= 0; s--) {
      const lbl = document.createElement('span');
      lbl.className = 'dm-suit';
      lbl.textContent = symbols[s];
      lbl.style.color = trackerSuitColor(s);
      grid.append(lbl);
      for (let f = 0; f < 13; f++) {
        const id = s * 13 + f;
        const st = map.status[id];
        const cell = document.createElement('span');
        cell.className = 'dm-cell ' + st + (f === 4 && st === 'unknown' ? ' threat-5' : '');
        cell.textContent = ranks[f];
        cell.title = `${CC.cardLabel(id)} · ${st}`;
        grid.append(cell);
      }
    }
  }

  function renderRecord() {
    const ol = $('recordList');
    ol.replaceChildren();
    const logArr = Array.isArray(gameState.actionLog) ? gameState.actionLog : [];
    const items = logArr.slice(-40);
    const viewer = currentViewerSeat();
    const curtainOpen = mode === 'local' && $('privacyCurtain') && !$('privacyCurtain').hidden;
    const canSeeDiscards = gameState.phase === 'round_over' || gameState.phase === 'match_over' || (gameState.phase === 'show' && (gameState.showStage || 0) >= 3);
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      const li = document.createElement('li');
      let left = '', right = '';
      const who = seatLabel(a.seat);
      if (a.type === 'discard') {
        left = `${who} → Crib`;
        const hiddenDiscard = !canSeeDiscards && (curtainOpen || a.seat !== viewer || !Array.isArray(a.cards) || a.cards.length === 0);
        right = hiddenDiscard ? '??' : a.cards.map(CC.cardLabel).join(' ');
      }
      else if (a.type === 'starter') { left = t('starterLabel'); right = CC.cardLabel(a.card); }
      else if (a.type === 'peg') { left = `${who} ${CC.cardLabel(a.card)} → ${a.count}`; right = a.points ? `+${a.points}` : ''; }
      else if (a.type === 'go_call') { left = `${who} Go`; right = ''; }
      else if (a.type === 'go' || a.type === 'last_card') { left = `${who} ${a.type === 'go' ? 'Go' : 'Last'}`; right = '+1'; }
      else if (a.type === 'show') { left = `${who} ${a.kind === 'crib' ? 'Crib' : 'Show'}`; right = `+${a.claimed}${a.mugginsAwarded ? ' (M+' + a.mugginsAwarded + ')' : ''}`; }
      else if (a.type === 'score') { left = `${who} ${a.reason}`; right = `+${a.points}`; }
      else { left = a.type; }
      li.innerHTML = `<span>${escapeHtml(left)}</span><strong>${escapeHtml(right)}</strong>`;
      ol.append(li);
    }
  }

  function renderEval(vis) {
    const box = $('evalBody');
    const mobBar = $('mobileEvalBar');
    const pill = $('evalStatusTag');
    const setPill = on => {
      if (!pill) return;
      pill.textContent = on ? t('evalStatusOn') : t('evalStatusOff');
      pill.setAttribute('aria-pressed', String(on));
      pill.classList.toggle('on', on);
    };
    if (!evalEnabled) {
      setPill(false);
      box.innerHTML = `<p>${escapeHtml(t('evalOff'))}</p>`;
      mobBar.hidden = true;
      return;
    }
    if (!canUseEval()) {
      setPill(false);
      box.innerHTML = `<p>${escapeHtml(t('evalMultiLocked'))}</p>`;
      mobBar.hidden = true;
      return;
    }
    if (!vis) {
      setPill(true);
      box.innerHTML = `<p>${escapeHtml(t('evalEmpty'))}</p>`;
      mobBar.hidden = true;
      return;
    }
    const ev = CA.evaluatePosition(vis);
    if (!ev || (ev.phase === 'discard' && !ev.candidates.length)) {
      setPill(true);
      box.innerHTML = `<p>${escapeHtml(t('evalEmpty'))}</p>`;
      mobBar.hidden = true;
      return;
    }
    setPill(true);
    if (ev.phase === 'discard') {
      box.innerHTML = `<p class="eval-note">${escapeHtml(t('evalDiscardNote'))}</p>` + ev.candidates.slice(0, 3).map((c, idx) => `
        <div class="eval-row ${idx === 0 ? 'best' : ''}">
          <div class="eval-row-top">
            <span>#${idx + 1} Drop ${c.discard.map(CC.cardLabel).join(' ')}</span>
            <strong>${c.netEV.toFixed(2)} EV</strong>
          </div>
          <div class="eval-row-sub">Keep ${c.kept.map(CC.cardLabel).join(' ')} · Hand ${c.handEV.toFixed(2)} (${c.minScore}–${c.maxScore}) · Crib ${c.cribEV >= 0 ? '+' : ''}${c.cribEV.toFixed(2)}</div>
        </div>`).join('');
      const top = ev.candidates[0];
      mobBar.hidden = false;
      mobBar.textContent = `◎ Drop ${top.discard.map(CC.cardLabel).join(' ')} (${top.netEV.toFixed(1)} EV)`;
    } else if (ev.phase === 'pegging') {
      box.innerHTML = `<p class="eval-note">${escapeHtml(t('evalPegNote'))}</p>` + ev.candidates.slice(0, 4).map((c, idx) => `
        <div class="eval-row ${idx === 0 ? 'best' : ''}">
          <div class="eval-row-top">
            <span>#${idx + 1} ${CC.cardLabel(c.card)} → ${c.newCount}</span>
            <strong>${c.netEV.toFixed(2)} EV</strong>
          </div>
          <div class="eval-row-sub">Now +${c.immediatePts} · Risk −${c.oppRiskEV.toFixed(2)} · Go +${c.goBonus.toFixed(2)}</div>
        </div>`).join('');
      const top = ev.candidates[0];
      mobBar.hidden = top == null;
      if (top) mobBar.textContent = `◎ Play ${CC.cardLabel(top.card)} (+${top.immediatePts} / ${top.netEV.toFixed(1)} EV)`;
    } else if (ev.phase === 'show') {
      const info = CC.currentShowStepInfo(gameState);
      if (info && !(activePuzzle && activePuzzle.kind === 'counting')) {
        const ex = CC.scoreHand(info.cards, gameState.starter, info.isCrib);
        box.innerHTML = `<p class="eval-note">${escapeHtml(t('evalShowNote'))}</p><div class="eval-row best"><div class="eval-row-top"><span>${escapeHtml(info.kind)}</span><strong>${ex.total} pts</strong></div><div class="show-breakdown">${formatBreakdownChips(ex)}</div></div>`;
        mobBar.hidden = false;
        mobBar.textContent = `◎ ${ex.total} pts`;
      } else {
        box.innerHTML = `<p>${escapeHtml(t('evalEmpty'))}</p>`;
        mobBar.hidden = true;
      }
    }
  }

  function renderRoundOverlay() {
    const ov = $('roundResult');
    if (replayHidden || (gameState.phase !== 'round_over' && gameState.phase !== 'match_over')) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const isMatch = gameState.phase === 'match_over';
    if (isMatch) {
      $('resultHeadline').textContent = `${seatLabel(gameState.winner)} Wins!`;
      $('resultNextBtn').textContent = t('newMatch');
      const sk = $('skunkBadge');
      if (gameState.skunkLevel === 2) { sk.hidden = false; sk.textContent = t('doubleSkunkMsg'); }
      else if (gameState.skunkLevel === 1) { sk.hidden = false; sk.textContent = t('skunkMsg'); }
      else { sk.hidden = true; }
    } else {
      $('resultHeadline').textContent = t('phaseOver');
      $('resultNextBtn').textContent = t('nextRound');
      $('skunkBadge').hidden = true;
    }
    $('resultSub').textContent = `${t('roundLabel', { n: gameState.round })} · ${t('firstTo', { n: gameState.rules.targetScore })}`;
    const rc = $('resultCrypto');
    if (sraVerifiedText) { rc.hidden = false; rc.textContent = sraVerifiedText; } else { rc.hidden = true; }
    $('resultScores').innerHTML = `
      <div class="rs-box"><span>${escapeHtml(seatLabel(0))}</span><strong>${gameState.scores[0]}</strong></div>
      <div class="rs-box"><span>${escapeHtml(seatLabel(1))}</span><strong>${gameState.scores[1]}</strong></div>`;
    $('showdownDetails').innerHTML = gameState.showResults.map(r => {
      const who = seatLabel(r.seat);
      const tag = r.kind === 'crib' ? 'Crib' : 'Hand';
      return `<div class="sd-row"><strong>${escapeHtml(who)} ${tag}</strong>: ${r.cards.map(CC.cardLabel).join(' ')} + ${CC.cardLabel(r.starter)} → <strong>${r.exactTotal} pts</strong>${r.mugginsAwarded ? ` (Muggins +${r.mugginsAwarded})` : ''}</div>`;
    }).join('');
  }

  function renderModeBadges() {
    const leaveBtn = $('leaveRoomBtn');
    if (leaveBtn) leaveBtn.hidden = !p2p;
  }

  function recordMatchWinIfNeeded() {
    if (gameState.phase !== 'match_over' || activePuzzle || mode === 'spectate') return;
    const matchKey = `${mode}:${gameState.round}:${gameState.winner}:${gameState.scores[0]}:${gameState.scores[1]}:${gameState.seed || 0}`;
    if (lastRecordedMatchKey === matchKey) return;
    lastRecordedMatchKey = matchKey;
    const key = isMultiplayer() ? 'statsMulti' : 'statsSolo';
    const mySeat = currentViewerSeat();
    if (gameState.winner === mySeat) {
      prefs[key].wins++;
      if (gameState.skunkLevel === 1) prefs[key].skunks++;
      if (gameState.skunkLevel === 2) prefs[key].doubleSkunks++;
    } else {
      prefs[key].losses++;
    }
    savePrefs();
  }

  function onScorePop() {
    if (gameState.lastScoreDelta) {
      lastPegPop = { seat: gameState.lastScoreDelta.seat, pts: gameState.lastScoreDelta.points, seq: gameState.lastScoreDelta.seq };
    }
  }

  // ---- Core User Actions ----
  function doPrimaryAction() {
    if (!gameState || mode === 'spectate') return;
    if ((gameState.phase === 'round_over' || gameState.phase === 'match_over') && replayHidden) {
      replayHidden = false;
      renderAll();
      return;
    }
    const selfSeat = currentViewerSeat();
    const isP2PGuest = mode === 'p2p' && p2p && !p2p.isHost;
    if (gameState.phase === 'discard') {
      const need = CC.discardCountFor(gameState.rules);
      if (selectedCards.length !== need) {
        showToast(t('pickExactToast', { n: need }));
        return;
      }
      const cards = selectedCards.slice();
      if (mode === 'puzzle' && activePuzzle && activePuzzle.kind === 'discard' && Array.isArray(activePuzzle.goodDiscards)) {
        const pickedKey = cards.map(CC.cardCode).sort().join(',');
        const matched = activePuzzle.goodDiscards.some(g => g.slice().sort().join(',') === pickedKey);
        if (!matched) {
          showToast(t('puzzleTryAgain'), 3000);
          return;
        }
        const tip = lang.startsWith('zh') ? activePuzzle.hintZh : activePuzzle.hintEn;
        showToast(t('puzzleSolved') + ' ' + tip, 4200);
      }
      const reqId = nextReqId();
      if (isP2PGuest) {
        const commit = CC.createCribCommit(cards);
        selectedCards = [];
        hintedCards = [];
        p2p.sendTo(p2p.hostPeerId, { type: 'action_discard', seat: selfSeat, cards, commit, reqId, seq: gameState.seq });
        renderAll();
        return;
      }
      const prevSnap = gameState;
      const res = CC.submitDiscard(gameState, selfSeat, cards, { reqId });
      if (!res.ok) { showToast(res.error); return; }
      if (res.ignored) return;
      pushUndo(prevSnap);
      selectedCards = [];
      hintedCards = [];
      gameState = res.state;
      onScorePop();
      if (gameState.hisHeels && gameState.phase === 'pegging') showToast(t('hisHeelsMsg'));
      if (mode === 'p2p' && p2p && p2p.isHost) {
        p2p.broadcast({ type: 'crib_commit', seat: selfSeat, hash: res.commit.hash });
        syncP2PState();
      } else if (mode === 'local' && gameState.phase === 'discard' && !gameState.discardDone[1 - selfSeat]) {
        localSeat = 1 - selfSeat;
        showPrivacyCurtain(localSeat);
      } else if (mode === 'local' && gameState.phase === 'pegging') {
        localSeat = gameState.turn;
        showPrivacyCurtain(localSeat);
      }
      recordMatchWinIfNeeded();
      renderAll();
      maybeScheduleAI();
      return;
    }

    if (gameState.phase === 'pegging') {
      if (selectedCards.length !== 1) return;
      const card = selectedCards[0];
      if (mode === 'puzzle' && activePuzzle && activePuzzle.kind === 'pegging' &&
          Array.isArray(activePuzzle.goodPlays) && (!gameState.actionLog || gameState.actionLog.length === 0)) {
        const code = CC.cardCode(card);
        if (!activePuzzle.goodPlays.includes(code)) {
          showToast(t('puzzleTryAgain'), 3000);
          return;
        }
        const tip = lang.startsWith('zh') ? activePuzzle.hintZh : activePuzzle.hintEn;
        showToast(t('puzzleSolved') + ' ' + tip, 4200);
      }
      const reqId = nextReqId();
      if (isP2PGuest) {
        selectedCards = [];
        hintedCards = [];
        p2p.sendTo(p2p.hostPeerId, { type: 'action_peg', seat: selfSeat, card, reqId, seq: gameState.seq });
        renderAll();
        return;
      }
      const prevSnap = gameState;
      const res = CC.playPegCard(gameState, selfSeat, card, { reqId });
      if (!res.ok) { showToast(res.error); return; }
      if (res.ignored) return;
      pushUndo(prevSnap);
      selectedCards = [];
      hintedCards = [];
      gameState = res.state;
      onScorePop();
      if (res.lastCard || res.goPoint) showToast(t('goPointMsg'));
      if (mode === 'p2p' && p2p && p2p.isHost) {
        syncP2PState();
      } else if (mode === 'local' && gameState.phase === 'pegging' && gameState.turn !== selfSeat) {
        localSeat = gameState.turn;
        showPrivacyCurtain(localSeat);
      }
      recordMatchWinIfNeeded();
      renderAll();
      maybeScheduleAI();
      return;
    }

    if (gameState.phase === 'show') {
      if (activePuzzle && activePuzzle.kind === 'counting') {
        checkMugginsOrPuzzle();
        return;
      }
      const reqId = nextReqId();
      if (isP2PGuest) {
        p2p.sendTo(p2p.hostPeerId, { type: 'action_show', seat: selfSeat, reqId, seq: gameState.seq });
        return;
      }
      const prevSnap = gameState;
      const res = CC.scoreShowStep(gameState, { reqId });
      if (!res.ok || res.ignored) return;
      pushUndo(prevSnap);
      gameState = res.state;
      onScorePop();
      recordMatchWinIfNeeded();
      if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
      renderAll();
    }
  }

  function doGo() {
    if (!gameState || gameState.phase !== 'pegging' || mode === 'spectate') return;
    const selfSeat = currentViewerSeat();
    const reqId = nextReqId();
    if (mode === 'p2p' && p2p && !p2p.isHost) {
      p2p.sendTo(p2p.hostPeerId, { type: 'action_go', seat: selfSeat, reqId, seq: gameState.seq });
      return;
    }
    const prevSnap = gameState;
    const res = CC.callGo(gameState, selfSeat, { reqId });
    if (!res.ok) { showToast(res.error); return; }
    if (res.ignored) return;
    pushUndo(prevSnap);
    gameState = res.state;
    onScorePop();
    if (res.awardedGo) showToast(t('goPointMsg'));
    if (mode === 'p2p' && p2p && p2p.isHost) {
      syncP2PState();
    } else if (mode === 'local' && gameState.phase === 'pegging' && gameState.turn !== selfSeat) {
      localSeat = gameState.turn;
      showPrivacyCurtain(localSeat);
    }
    recordMatchWinIfNeeded();
    renderAll();
    maybeScheduleAI();
  }

  function checkMugginsOrPuzzle() {
    if (!gameState || gameState.phase !== 'show' || mode === 'spectate') return;
    const info = CC.currentShowStepInfo(gameState);
    if (!info) return;
    const rawVal = Number($('mugInput').value);
    const val = Number.isFinite(rawVal) ? Math.max(0, Math.min(29, Math.floor(rawVal))) : 0;
    const exact = CC.scoreHand(info.cards, gameState.starter, info.isCrib).total;

    if (activePuzzle && activePuzzle.kind === 'counting') {
      if (val === exact) {
        showToast(t('puzzleSolved'));
        $('showScoreBadge').textContent = `${exact} pts`;
        $('showBreakdown').innerHTML = formatBreakdownChips(CC.scoreHand(info.cards, gameState.starter, info.isCrib));
      } else {
        showToast(t('puzzleTryAgain'));
      }
      return;
    }

    const reqId = nextReqId();
    if (mode === 'p2p' && p2p && !p2p.isHost) {
      p2p.sendTo(p2p.hostPeerId, { type: 'action_show', seat: currentViewerSeat(), claimedScore: val, reqId, seq: gameState.seq });
      return;
    }

    const prevSnap = gameState;
    const res = CC.scoreShowStep(gameState, { claimedScore: val, reqId });
    if (!res.ok || res.ignored) return;
    pushUndo(prevSnap);
    gameState = res.state;
    onScorePop();
    if (res.entry.mugginsAwarded > 0) showToast(t('mugginsUnder', { n: res.entry.mugginsAwarded }));
    else if (res.entry.overClaimCorrected) showToast(t('mugginsOver', { n: res.entry.exactTotal }));
    else showToast(t('mugginsExact', { n: res.entry.exactTotal }));
    recordMatchWinIfNeeded();
    if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
    renderAll();
  }

  function resolveAiMuggins(catchMuggins) {
    if (!gameState || gameState.phase !== 'show') return;
    const info = CC.currentShowStepInfo(gameState);
    if (!isAiMugginsTurn(info)) return;
    const exact = CC.scoreHand(info.cards, gameState.starter, info.isCrib).total;
    const claimObj = ensureAiMugginsClaim(info, exact);
    const diff = Math.max(0, exact - claimObj.claimed);
    const reqId = nextReqId();
    const prevSnap = gameState;
    const opts = catchMuggins && diff > 0 ? { claimedScore: claimObj.claimed, reqId } : { reqId };
    const res = CC.scoreShowStep(gameState, opts);
    if (!res.ok || res.ignored) return;
    pushUndo(prevSnap);
    gameState = res.state;
    aiMugginsClaim = null;
    onScorePop();
    if (catchMuggins) {
      if (diff > 0) showToast(t('mugCatchWin', { n: diff }), 3200);
      else showToast(t('mugCatchNone', { n: exact }));
    } else if (diff > 0) {
      showToast(t('mugMissedChance', { exact, n: diff }), 3200);
    }
    recordMatchWinIfNeeded();
    if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
    renderAll();
  }

  function maybeScheduleAI() {
    clearAiTimer();
    if (!gameState) return;
    if (mode === 'local' || mode === 'spectate') return;
    if (mode === 'p2p') {
      // Only host drives AI when opponent seat was taken over after leaving
      if (!p2p || !p2p.isHost || !peerTakeoverAi) return;
    }
    const schedEpoch = runtimeEpoch;
    const schedCtrlEpoch = gameState.controllerEpoch || 0;
    const schedRound = gameState.round;
    const schedSeq = gameState.seq || 0;
    const isFreshGuard = () => gameState &&
      runtimeEpoch === schedEpoch &&
      (gameState.controllerEpoch || 0) === schedCtrlEpoch &&
      gameState.round === schedRound &&
      (gameState.seq || 0) === schedSeq;

    if (gameState.phase === 'discard' && !gameState.discardDone[1]) {
      aiTimer = setTimeout(() => {
        if (!isFreshGuard() || gameState.phase !== 'discard' || gameState.discardDone[1]) return;
        const vis = CC.getVisibleState(gameState, 1);
        const drop = CA.chooseDiscard(vis, prefs.level);
        const res = CC.submitDiscard(gameState, 1, drop, { controllerEpoch: schedCtrlEpoch });
        if (res.ok && !res.ignored) {
          gameState = res.state;
          onScorePop();
          if (gameState.hisHeels && gameState.phase === 'pegging') showToast(t('hisHeelsMsg'));
          if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
          recordMatchWinIfNeeded();
          renderAll();
          maybeScheduleAI();
        }
      }, 280);
      return;
    }
    if (gameState.phase === 'pegging' && gameState.turn === 1) {
      aiTimer = setTimeout(() => {
        if (!isFreshGuard() || gameState.phase !== 'pegging' || gameState.turn !== 1) return;
        const vis = CC.getVisibleState(gameState, 1);
        const card = CA.choosePegCard(vis, prefs.level);
        if (card < 0) {
          const res = CC.callGo(gameState, 1, { controllerEpoch: schedCtrlEpoch });
          if (res.ok && !res.ignored) {
            gameState = res.state;
            onScorePop();
            if (res.awardedGo) showToast(t('goPointMsg'));
          }
        } else {
          const res = CC.playPegCard(gameState, 1, card, { controllerEpoch: schedCtrlEpoch });
          if (res.ok && !res.ignored) {
            gameState = res.state;
            onScorePop();
            if (res.lastCard || res.goPoint) showToast(t('goPointMsg'));
          }
        }
        if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
        recordMatchWinIfNeeded();
        renderAll();
        maybeScheduleAI();
      }, 420);
      return;
    }
  }

  function doHint() {
    if (!gameState) return;
    if (activePuzzle) {
      showToast(lang.startsWith('zh') ? activePuzzle.hintZh : activePuzzle.hintEn, 4000);
    }
    if (mode !== 'solo' && mode !== 'puzzle' && !prefs.multiEvalConsent) {
      showToast(t('evalMultiLocked'));
      return;
    }
    const vis = CC.getVisibleState(gameState, currentViewerSeat());
    if (gameState.phase === 'discard') {
      const list = CA.evaluateDiscards(vis);
      if (list.length) {
        hintedCards = list[0].discard.slice();
        selectedCards = list[0].discard.slice();
        showToast(`◎ Drop ${hintedCards.map(CC.cardLabel).join(' ')} (${list[0].netEV.toFixed(1)} EV)`);
        renderAll();
      }
    } else if (gameState.phase === 'pegging') {
      const list = CA.evaluatePegging(vis, { deep: true });
      if (list.length) {
        hintedCards = [list[0].card];
        selectedCards = [list[0].card];
        showToast(`◎ Play ${CC.cardLabel(list[0].card)} (+${list[0].immediatePts} pts)`);
        renderAll();
      }
    }
  }

  function toggleEval() {
    evalEnabled = !evalEnabled;
    if (evalEnabled && !canUseEval()) {
      evalEnabled = false;
      showToast(t('evalMultiLocked'));
      renderAll();
      return;
    }
    if (evalEnabled && !matchMedia('(max-width: 959px)').matches) {
      switchSideOrMobileTab('eval');
    }
    renderAll();
  }

  function switchSideOrMobileTab(tab) {
    const isMob = matchMedia('(max-width: 959px)').matches;
    if (isMob) {
      $('workspace').dataset.tab = tab;
      for (const b of document.querySelectorAll('.mob-tab')) {
        b.classList.toggle('active', b.dataset.mobTab === tab);
      }
    } else if (tab !== 'table') {
      $('paneSide').dataset.sideTab = tab;
      for (const b of document.querySelectorAll('.side-tab-btn')) {
        const active = b.dataset.sideTarget === tab;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      }
    }
  }

  function doUndo() {
    const isP2PGuest = mode === 'p2p' && p2p && !p2p.isHost;
    if (!isP2PGuest && !undoStack.length) return;
    if (mode === 'p2p' && p2p && !pendingUndoFromPeer) {
      p2p.broadcast({ type: 'undo_request' }, 'player');
      showToast(t('undoReqTitle') + '…');
      return;
    }
    if (mode === 'local' && !pendingUndoFromPeer) {
      $('undoReqMsg').textContent = t('undoReqBody');
      $('undoReqDialog').showModal();
      return;
    }
    pendingUndoFromPeer = false;
    if (!undoStack.length) return;
    const prevSeq = Number.isInteger(gameState.seq) ? gameState.seq : 0;
    const prevEpoch = Number.isInteger(gameState.controllerEpoch) ? gameState.controllerEpoch : 0;
    const prevReqIds = Array.isArray(gameState.processedReqIds) ? gameState.processedReqIds.slice(-200) : [];
    redoStack.push({ state: CC.cloneState(gameState), localSeat, selectedCards: selectedCards.slice(), replayHidden });
    const prev = undoStack.pop();
    gameState = prev.state;
    gameState.seq = prevSeq + 1;
    gameState.controllerEpoch = prevEpoch + 1;
    gameState.processedReqIds = prevReqIds;
    localSeat = prev.localSeat;
    selectedCards = [];
    hintedCards = [];
    replayHidden = prev.replayHidden;
    aiMugginsClaim = null;
    clearAiTimer();
    runtimeEpoch++;
    if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
    showToast(t('undoDone'));
    renderAll();
  }

  function doRedo() {
    if (!redoStack.length) return;
    const prevSeq = Number.isInteger(gameState.seq) ? gameState.seq : 0;
    const prevEpoch = Number.isInteger(gameState.controllerEpoch) ? gameState.controllerEpoch : 0;
    const prevReqIds = Array.isArray(gameState.processedReqIds) ? gameState.processedReqIds.slice(-200) : [];
    undoStack.push({ state: CC.cloneState(gameState), localSeat, selectedCards: selectedCards.slice(), replayHidden });
    const next = redoStack.pop();
    gameState = next.state;
    gameState.seq = prevSeq + 1;
    gameState.controllerEpoch = prevEpoch + 1;
    gameState.processedReqIds = prevReqIds;
    localSeat = next.localSeat;
    selectedCards = [];
    replayHidden = next.replayHidden;
    clearAiTimer();
    runtimeEpoch++;
    if (mode === 'p2p' && p2p && p2p.isHost) syncP2PState();
    showToast(t('redoDone'));
    renderAll();
  }

  // ---- P2P & Mental Poker 257-bit SRA + SHA-256 Commit-Reveal ----
  function runP2PSraDeal() {
    const deckSize = 52;
    const handSize = CC.dealCountFor(gameState.rules);
    const proto = MP.runFullProtocol(['S', 'N'], { deckSize, handSize });
    const hands = proto.dealHands();
    const starterFlip = proto.flipNextPublicCard();
    const proof = proto.buildProofBundle();
    const check = MP.verifyProofBundle(proof);
    sraBundle = proof;
    sraVerifiedText = check.ok ? t('sraVerified') : 'SRA error';

    gameState = CC.startNewRound(gameState, {
      rules: gameState.rules,
      dealer: gameState.dealer,
      initialScores: gameState.scores,
      presetHands: [hands.S, hands.N],
      presetStarter: starterFlip ? starterFlip.card : -1,
      freshMatch: gameState.round === 1
    });
    syncP2PState();
  }

  function syncP2PState() {
    if (!p2p || !p2p.isHost || !gameState) return;
    const isOver = gameState.phase === 'match_over';
    for (const [, entry] of p2p.conns) {
      if (!entry.open) continue;
      if (entry.role === 'spectator') {
        const filtered = P2P.filterForSpectator({ type: 'state_sync', state: gameState, sraVerifiedText });
        if (filtered) entry.send(filtered);
      } else {
        const seatView = CC.sanitizeStateForPlayer(gameState, 1);
        const packet = { type: 'state_sync', state: seatView, seat: 1, sraVerifiedText };
        if (isOver && sraBundle) packet.proof = sraBundle;
        entry.send(packet);
      }
    }
  }

  function buildRoomInviteUrl(code) {
    const base = location.origin !== 'null' ? (location.origin + location.pathname) : 'https://peterkuo.github.io/cribbage/';
    return base + '?lang=' + encodeURIComponent(lang) + '&room=' + encodeURIComponent(code);
  }

  function renderP2PInvite(code) {
    const box = $('p2pInviteBox');
    const qrBox = $('p2pQrBox');
    if (!box || !qrBox) return;
    const url = buildRoomInviteUrl(code);
    qrBox.replaceChildren();
    if (typeof QrEncode === 'function') {
      qrBox.innerHTML = QrEncode(url, 'M').toSvg({ pixelSize: 132 });
    }
    box.hidden = false;
  }

  function connectP2P(role, isHost, roomCode) {
    cleanup(true);
    const transportMode = $('p2pTransportSelect').value || 'webrtc';
    const code = isHost ? (roomCode || P2P.genRoomCode()) : P2P.normalizeRoomCode(roomCode);
    if (!isHost && code.length !== 4) {
      showToast(t('roomEmptyToast'));
      return;
    }
    p2pSyncedSeq = -1;
    p2pSyncedRound = -1;
    peerTakeoverAi = false;
    p2p = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: code,
      isHost,
      role,
      onStatus: (st, detail) => {
        $('p2pRoomInfo').textContent = `${t('roomLabel', { code })} · ${st}${detail && detail !== code ? ' (' + detail + ')' : ''}`;
      },
      onPeerJoin: (_pid, peerRole) => {
        if (isHost) {
          if (peerRole === 'player' && gameState) {
            const wasDisconnected = Boolean(reconnectTimer) || peerTakeoverAi;
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
            peerTakeoverAi = false;
            gameState = CC.bumpControllerEpoch(gameState);
            const md = $('modeDialog');
            if (md && md.open) md.close();
            if (wasDisconnected || gameState.round > 1 || (gameState.actionLog && gameState.actionLog.length > 0)) {
              syncP2PState();
              showToast(t('peerReconnected'));
            } else {
              runP2PSraDeal();
            }
            renderAll();
          } else {
            syncP2PState();
          }
        }
      },
      onMessage: msg => {
        if (msg.type === 'state_sync' && msg.state && !isHost) {
          const incomingRound = Number.isInteger(msg.state.round) ? msg.state.round : 0;
          const incomingSeq = Number.isInteger(msg.state.seq) ? msg.state.seq : 0;
          if (incomingRound < p2pSyncedRound || (incomingRound === p2pSyncedRound && incomingSeq < p2pSyncedSeq)) {
            return;
          }
          p2pSyncedRound = incomingRound;
          p2pSyncedSeq = incomingSeq;
          gameState = CC.cloneState(msg.state);
          if (msg.sraVerifiedText) sraVerifiedText = msg.sraVerifiedText;
          recordMatchWinIfNeeded();
          renderAll();
        } else if (isHost && msg.type === 'action_discard') {
          const prevSnap = gameState;
          const r = CC.submitDiscard(gameState, 1, msg.cards, { commit: msg.commit, reqId: msg.reqId, seq: msg.seq });
          if (r.ok && !r.ignored) { pushUndo(prevSnap); gameState = r.state; onScorePop(); recordMatchWinIfNeeded(); syncP2PState(); renderAll(); }
        } else if (isHost && msg.type === 'action_peg') {
          const prevSnap = gameState;
          const r = CC.playPegCard(gameState, 1, msg.card, { reqId: msg.reqId, seq: msg.seq });
          if (r.ok && !r.ignored) { pushUndo(prevSnap); gameState = r.state; onScorePop(); recordMatchWinIfNeeded(); syncP2PState(); renderAll(); }
        } else if (isHost && msg.type === 'action_go') {
          const prevSnap = gameState;
          const r = CC.callGo(gameState, 1, { reqId: msg.reqId, seq: msg.seq });
          if (r.ok && !r.ignored) { pushUndo(prevSnap); gameState = r.state; onScorePop(); recordMatchWinIfNeeded(); syncP2PState(); renderAll(); }
        } else if (isHost && msg.type === 'action_show') {
          const prevSnap = gameState;
          const r = CC.scoreShowStep(gameState, { claimedScore: msg.claimedScore, reqId: msg.reqId, seq: msg.seq });
          if (r.ok && !r.ignored) { pushUndo(prevSnap); gameState = r.state; onScorePop(); recordMatchWinIfNeeded(); syncP2PState(); renderAll(); }
        } else if (isHost && msg.type === 'action_next_round') {
          startMatch({ freshMatch: Boolean(msg.freshMatch), mode: 'p2p' });
        } else if (msg.type === 'undo_request' && mode !== 'spectate') {
          $('undoReqMsg').textContent = t('undoReqBody');
          $('undoReqDialog').showModal();
        } else if (msg.type === 'undo_reply') {
          if (msg.accepted) {
            if (isHost) { pendingUndoFromPeer = true; doUndo(); }
            else showToast(t('undoDone'));
          } else {
            showToast(t('undoDeclined'));
          }
        }
      },
      onPeerLeave: (_pid, reason) => {
        if (isHost) {
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (reason === 'voluntary') {
            peerTakeoverAi = true;
            if (gameState) gameState = CC.bumpControllerEpoch(gameState);
            maybeScheduleAI();
            showToast(t('peerLeftAi'), 3200);
          } else {
            showToast(t('peerDisconnected'), 4000);
            const leaveEpoch = runtimeEpoch;
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              if (runtimeEpoch !== leaveEpoch || !p2p || !p2p.isHost) return;
              peerTakeoverAi = true;
              if (gameState) gameState = CC.bumpControllerEpoch(gameState);
              maybeScheduleAI();
              showToast(t('peerTimeoutAi'), 3200);
              renderAll();
            }, P2P.RECONNECT_WINDOW_MS);
          }
        } else {
          showToast(reason === 'voluntary' ? t('peerLeftAi') : t('peerDisconnected'), 3200);
        }
      }
    });
    mode = role === 'spectator' ? 'spectate' : 'p2p';
    localSeat = isHost ? 0 : 1;
    p2p.start();
    if (isHost) {
      runP2PSraDeal();
      renderP2PInvite(code);
    }
    $('p2pRoomInfo').textContent = `${t('roomLabel', { code })} · ${transportMode === 'local' ? t('p2pOptLocal') : t('p2pOptOnline')}`;
    renderAll();
  }

  // ---- Share, Puzzles & Record IO ----
  function openShare() {
    const base = location.origin !== 'null' ? (location.origin + location.pathname) : 'https://peterkuo.github.io/cribbage/';
    let url = base + '?lang=' + encodeURIComponent(lang);
    if (p2p) url += '&room=' + encodeURIComponent(p2p.roomCode);
    else if (activePuzzle) url += '#puzzle=' + encodeURIComponent(activePuzzle.id);
    else url += `#rules=${gameState.rules.variant},${gameState.rules.targetScore},${gameState.rules.muggins ? 1 : 0}`;
    $('shareUrlInput').value = url;
    $('shareSummaryText').textContent = `${t('appTitle')} · ${gameState.scores[0]}–${gameState.scores[1]} (${gameState.rules.targetScore})`;
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof QrEncode === 'function') {
      qrBox.innerHTML = QrEncode(url, 'M').toSvg({ pixelSize: 184 });
    }
    $('shareDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const res = CC.createPuzzleState(puzzleId);
    if (!res) return;
    clearAiTimer();
    activePuzzle = res.puzzle;
    mode = 'puzzle';
    gameState = res.state;
    undoStack = [];
    redoStack = [];
    selectedCards = [];
    hintedCards = [];
    replayHidden = false;
    $('mugInput').value = '0';
    renderAll();
  }

  function populatePuzzlesDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of CC.PRESET_PUZZLES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pz-item';
      const title = lang.startsWith('zh') ? pz.titleZh : pz.titleEn;
      const prompt = lang.startsWith('zh') ? pz.promptZh : pz.promptEn;
      btn.innerHTML = `<span class="pz-kind">${escapeHtml(pz.kind)}</span><strong>${escapeHtml(title)}</strong><span>${escapeHtml(prompt)}</span>`;
      btn.onclick = () => {
        $('puzzleDialog').close();
        loadPuzzle(pz.id);
      };
      list.append(btn);
    }
  }

  function copyText(str) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(str)
          .then(() => showToast(t('copiedToast')))
          .catch(() => showToast(t('copiedToast')));
        return;
      }
    } catch { /* fallback below */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    } catch { /* ignore copy failure */ }
    showToast(t('copiedToast'));
  }

  // ---- Wire Events ----
  function bindEvents() {
    $('language').onchange = e => {
      prefs.lang = e.target.value;
      savePrefs();
      applyLanguage();
    };
    $('levelSelect').onchange = e => {
      prefs.level = Number(e.target.value) || 4;
      savePrefs();
      renderAll();
    };
    $('shareBtn').onclick = openShare;
    $('resultShareBtn').onclick = openShare;
    $('help').onclick = () => $('helpDialog').showModal();
    if ($('feltSelect')) $('feltSelect').onchange = e => { prefs.felt = e.target.value; savePrefs(); applyTheme(); };
    if ($('fourColorCheck')) $('fourColorCheck').onchange = e => { prefs.fourColor = e.target.checked; savePrefs(); applyTheme(); renderAll(); };
    for (const btn of document.querySelectorAll('#helpShellSwatches .shell-swatch')) {
      btn.onclick = () => { prefs.shellTheme = btn.dataset.swatch; savePrefs(); applyShellTheme(); };
    }
    if ($('helpShellColor')) {
      $('helpShellColor').oninput = e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        savePrefs();
        applyShellTheme();
      };
    }
    const resizer = $('sideResizer');
    if (resizer) {
      let dragging = false;
      const moveAt = clientX => {
        const isRtl = document.documentElement.dir === 'rtl';
        applySideWidth(isRtl ? clientX - 8 : window.innerWidth - clientX - 8);
      };
      resizer.onpointerdown = e => {
        if (window.innerWidth < 960) return;
        dragging = true;
        document.body.classList.add('resizing-side');
        try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        e.preventDefault();
      };
      resizer.onpointermove = e => { if (dragging) moveAt(e.clientX); };
      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        document.body.classList.remove('resizing-side');
        savePrefs();
      };
      resizer.onpointerup = stopDrag;
      resizer.onpointercancel = stopDrag;
      resizer.ondblclick = () => { applySideWidth(336); savePrefs(); };
      resizer.onkeydown = e => {
        if (e.key === 'ArrowLeft') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? -16 : 16)); savePrefs(); e.preventDefault(); }
        else if (e.key === 'ArrowRight') { applySideWidth(prefs.sideWidth + (document.documentElement.dir === 'rtl' ? 16 : -16)); savePrefs(); e.preventDefault(); }
      };
      window.addEventListener('resize', () => applySideWidth(prefs.sideWidth));
    }
    $('actionBtn').onclick = doPrimaryAction;
    $('goBtn').onclick = doGo;
    $('hintBtn').onclick = doHint;
    $('puzzleHintBtn').onclick = doHint;
    $('mugMinusBtn').onclick = () => { $('mugInput').value = String(Math.max(0, (Number($('mugInput').value) || 0) - 1)); };
    $('mugPlusBtn').onclick = () => { $('mugInput').value = String(Math.min(29, (Number($('mugInput').value) || 0) + 1)); };
    $('mugPlus2Btn').onclick = () => { $('mugInput').value = String(Math.min(29, (Number($('mugInput').value) || 0) + 2)); };
    $('mugClaimBtn').onclick = checkMugginsOrPuzzle;
    $('mugCatchBtn').onclick = () => resolveAiMuggins(true);
    $('mugAcceptBtn').onclick = () => resolveAiMuggins(false);
    $('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'suit' ? 'rank' : 'suit';
      savePrefs();
      renderAll();
    };
    $('clearSelBtn').onclick = () => { selectedCards = []; hintedCards = []; renderAll(); };
    $('undoBtn').onclick = doUndo;
    $('mobUndoBtn').onclick = doUndo;
    $('redoBtn').onclick = doRedo;
    $('evalToggleBtn').onclick = toggleEval;
    $('mobEvalBtn').onclick = toggleEval;
    $('evalStatusTag').onclick = toggleEval;
    $('modeBadge').onclick = openModeDialog;
    const requestNewMatch = () => {
      const inProgress = gameState && gameState.phase !== 'match_over' &&
        (gameState.round > 1 || (Array.isArray(gameState.actionLog) && gameState.actionLog.length > 0));
      if (inProgress && Date.now() > newConfirmUntil) {
        newConfirmUntil = Date.now() + 4000;
        showToast(t('confirmNewMatch'), 3500);
        return;
      }
      newConfirmUntil = 0;
      startMatch({ freshMatch: true, mode: mode === 'puzzle' ? 'solo' : mode });
    };
    $('newRoundBtn').onclick = requestNewMatch;
    $('mobNewBtn').onclick = requestNewMatch;
    $('resultNextBtn').onclick = () => {
      const fresh = gameState.phase === 'match_over';
      if (mode === 'p2p' && p2p && !p2p.isHost) {
        p2p.sendTo(p2p.hostPeerId, { type: 'action_next_round', freshMatch: fresh, reqId: nextReqId() });
        return;
      }
      startMatch({ freshMatch: fresh, mode: mode === 'puzzle' ? 'solo' : mode });
    };
    $('resultReplayBtn').onclick = () => { replayHidden = true; renderAll(); };
    $('resultCloseBtn').onclick = () => { replayHidden = true; renderAll(); };
    $('modeBtn').onclick = openModeDialog;
    $('mobModeBtn').onclick = openModeDialog;
    $('curtainRevealBtn').onclick = hidePrivacyCurtain;
    $('resetScoreBtn').onclick = () => {
      const stats = isMultiplayer() ? prefs.statsMulti : prefs.statsSolo;
      const hasScore = (stats.wins + stats.losses) > 0;
      if (hasScore && Date.now() > resetConfirmUntil) {
        resetConfirmUntil = Date.now() + 4000;
        showToast(t('confirmResetScores'), 3500);
        return;
      }
      resetConfirmUntil = 0;
      if (isMultiplayer()) prefs.statsMulti = normalizeStats();
      else prefs.statsSolo = normalizeStats();
      savePrefs();
      renderScoreboard();
      showToast('0–0');
    };

    // Desktop side tabs
    for (const b of document.querySelectorAll('.side-tab-btn')) {
      b.onclick = () => switchSideOrMobileTab(b.dataset.sideTarget);
    }
    // Mobile bottom 4 tabs
    for (const b of document.querySelectorAll('.mob-tab')) {
      b.onclick = () => switchSideOrMobileTab(b.dataset.mobTab);
    }
    // Close buttons
    for (const b of document.querySelectorAll('.dlg-close')) {
      b.onclick = () => { const d = $(b.dataset.close); if (d) d.close(); };
    }
    // Mode dialog segment switcher
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.onclick = () => {
        for (const x of document.querySelectorAll('#modeSegRow .seg-btn')) x.classList.toggle('active', x === b);
        $('p2pPanel').hidden = b.dataset.mode !== 'p2p';
      };
    }
    $('createRoomBtn').onclick = () => connectP2P('player', true);
    $('joinRoomBtn').onclick = () => connectP2P('player', false, $('joinRoomInput').value);
    $('spectateRoomBtn').onclick = () => connectP2P('spectator', false, $('joinRoomInput').value);
    $('p2pCopyLinkBtn').onclick = () => {
      if (p2p) copyText(buildRoomInviteUrl(p2p.roomCode));
    };
    $('leaveRoomBtn').onclick = () => {
      if (p2p) p2p.leaveVoluntarily();
      cleanup(true);
      mode = 'solo';
      $('p2pRoomInfo').textContent = '';
      startMatch({ freshMatch: true, mode: 'solo' });
    };
    $('modeApplyBtn').onclick = () => {
      const selBtn = document.querySelector('#modeSegRow .seg-btn.active');
      const nextMode = selBtn ? selBtn.dataset.mode : 'solo';
      prefs.rules = CC.normalizeRules({
        targetScore: Number($('ruleTargetSelect').value),
        variant: $('ruleVariantSelect').value,
        muggins: $('ruleMugginsCheck').checked,
        skunk: $('ruleSkunkCheck').checked
      });
      prefs.felt = $('feltSelect').value;
      prefs.fourColor = $('fourColorCheck').checked;
      prefs.multiEvalConsent = $('multiEvalCheck').checked;
      savePrefs();
      applyTheme();
      $('modeDialog').close();
      if (nextMode === 'p2p') {
        if (!p2p) showToast(t('roomEmptyToast'));
        return;
      }
      cleanup(true);
      $('p2pRoomInfo').textContent = '';
      startMatch({ freshMatch: true, mode: nextMode, rules: prefs.rules });
    };

    // Share actions
    $('copyShareUrlBtn').onclick = () => copyText($('shareUrlInput').value);
    $('copyRecordBtn').onclick = () => copyText(CC.exportRecord(gameState));

    // Record IO dialog
    $('ioBtn').onclick = () => {
      $('ioTextarea').value = CC.exportRecord(gameState);
      $('ioDialog').showModal();
    };
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = `cribbage-r${gameState.round}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    };
    $('ioImportBtn').onclick = () => {
      const r = CC.importRecord($('ioTextarea').value);
      if (!r.ok) { showToast(t('recordInvalid')); return; }
      clearAiTimer();
      runtimeEpoch++;
      activePuzzle = null;
      sraBundle = null;
      sraVerifiedText = '';
      lastRecordedMatchKey = '';
      gameState = r.state;
      undoStack = [];
      redoStack = [];
      replayHidden = false;
      $('ioDialog').close();
      showToast(t('recordRestored'));
      renderAll();
    };

    // Puzzles dialog
    $('puzzleOpenBtn').onclick = () => {
      populatePuzzlesDialog();
      $('puzzleDialog').showModal();
    };

    // Undo Request Dialog (Human vs Human)
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (mode === 'p2p' && p2p) {
        p2p.broadcast({ type: 'undo_reply', accepted: true }, 'player');
        if (p2p.isHost) { pendingUndoFromPeer = true; doUndo(); }
      } else {
        pendingUndoFromPeer = true;
        doUndo();
      }
    };
    $('undoRejectBtn').onclick = () => {
      $('undoReqDialog').close();
      if (mode === 'p2p' && p2p) p2p.broadcast({ type: 'undo_reply', accepted: false }, 'player');
      else showToast(t('undoDeclined'));
    };

    // Keyboard shortcuts (? Help, 1-6 select card, Enter submit, G Go)
    document.addEventListener('keydown', ev => {
      if (ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
      if (document.querySelectorAll('dialog[open]').length > 0) return;
      if (ev.key === '?') { $('helpDialog').showModal(); return; }
      if (ev.key >= '1' && ev.key <= '6') {
        const idx = Number(ev.key) - 1;
        const btns = document.querySelectorAll('#playerHand .card-btn:not(:disabled)');
        if (btns[idx]) btns[idx].click();
        return;
      }
      if ((ev.key === 'g' || ev.key === 'G') && !$('goBtn').hidden && !$('goBtn').disabled) {
        doGo();
        return;
      }
      if (ev.key === 'Enter' && !$('actionBtn').hidden && !$('actionBtn').disabled) {
        ev.preventDefault();
        doPrimaryAction();
      }
    });

    // Global error escape hatch (never uses reload)
    window.addEventListener('error', ev => {
      showToast('Error: ' + (ev.message || 'unexpected'), 4000);
    });
    window.addEventListener('unhandledrejection', () => {
      showToast('Unexpected error — press New to recover.', 4000);
    });
  }

  function openModeDialog() {
    $('ruleTargetSelect').value = String(prefs.rules.targetScore);
    $('ruleVariantSelect').value = prefs.rules.variant;
    $('ruleMugginsCheck').checked = Boolean(prefs.rules.muggins);
    $('ruleSkunkCheck').checked = Boolean(prefs.rules.skunk);
    $('feltSelect').value = prefs.felt || 'pine';
    $('fourColorCheck').checked = Boolean(prefs.fourColor);
    $('multiEvalCheck').checked = Boolean(prefs.multiEvalConsent);
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.mode === (mode === 'puzzle' ? 'solo' : mode));
    }
    $('p2pPanel').hidden = mode !== 'p2p';
    $('modeDialog').showModal();
  }

  function parseInitialHashAndQuery() {
    const hash = location.hash.replace(/^#/, '');
    const mPz = hash.match(/puzzle=([a-z0-9-]+)/i);
    if (mPz) {
      loadPuzzle(mPz[1]);
      return true;
    }
    const mRules = hash.match(/rules=(six|five),(61|121),(0|1)/i);
    if (mRules) {
      prefs.rules = CC.normalizeRules({
        variant: mRules[1].toLowerCase(),
        targetScore: Number(mRules[2]),
        muggins: mRules[3] === '1',
        skunk: true
      });
    }
    const room = new URLSearchParams(location.search).get('room');
    if (room && room.trim().length === 4) {
      startMatch({ freshMatch: true, mode: 'solo' });
      $('joinRoomInput').value = room.toUpperCase();
      connectP2P('player', false, room);
      return true;
    }
    return false;
  }

  // Boot
  applyTheme();
  applyLanguage();
  bindEvents();
  if (!parseInitialHashAndQuery()) {
    startMatch({ freshMatch: true, mode: 'solo' });
  }
  window.addEventListener('hashchange', () => {
    const hash = location.hash.replace(/^#/, '');
    const mPz = hash.match(/puzzle=([a-z0-9-]+)/i);
    if (mPz) loadPuzzle(mPz[1]);
  });
})();
