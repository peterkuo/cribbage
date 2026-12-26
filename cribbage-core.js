/*
 * Cribbage Classic — Complete Rules Engine, Scoring, SHA-256 Commit-Reveal,
 * Record Format (CRIBBAGE-RECORD v1), Visibility Filter, and 10 Classic Puzzles.
 * Uses standard 52-card IDs from PokerCards (0..51: suit = floor(id/13), face = id%13).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);
  const DECK_SIZE = 52;
  const PEG_LIMIT = 31;

  const DEFAULT_RULES = {
    targetScore: 121, // 121 standard or 61 quick
    variant: 'six',   // 'six' (deal 6, discard 2 -> crib 4) | 'five' (deal 5, discard 1 -> crib 2)
    muggins: false,   // optional manual score claiming + steal missed points
    skunk: true       // Skunk (<91 / <46) & Double Skunk (<61 / <31) badges
  };

  function normalizeRules(rules) {
    const r = rules || {};
    const targetScore = Number(r.targetScore) === 61 ? 61 : 121;
    const variant = r.variant === 'five' ? 'five' : 'six';
    return {
      targetScore,
      variant,
      muggins: Boolean(r.muggins),
      skunk: r.skunk === undefined ? true : Boolean(r.skunk)
    };
  }

  function dealCountFor(rules) {
    return normalizeRules(rules).variant === 'five' ? 5 : 6;
  }

  function discardCountFor(rules) {
    return normalizeRules(rules).variant === 'five' ? 1 : 2;
  }

  function skunkThresholds(targetScore) {
    if (Number(targetScore) === 61) return { skunk: 46, doubleSkunk: 31 };
    return { skunk: 91, doubleSkunk: 61 };
  }

  function getSkunkLevel(winnerScore, loserScore, rules) {
    const norm = normalizeRules(rules);
    if (!norm.skunk) return 0;
    const th = skunkThresholds(norm.targetScore);
    if (loserScore < th.doubleSkunk) return 2;
    if (loserScore < th.skunk) return 1;
    return 0;
  }

  function suitOf(id) { return (id / 13) | 0; }
  function faceOf(id) { return id % 13; }
  function pipValue(id) {
    const f = id % 13;
    return f >= 9 ? 10 : f + 1;
  }
  function rankLabel(f) { return PC ? PC.FACE_LABELS[f] : ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][f]; }
  function cardLabel(id) { return PC ? PC.cardLabel(id) : String(id); }
  function cardCode(id) { return PC ? PC.cardCode(id) : String(id); }
  function parseCard(s) {
    if (typeof s === 'number') return Number.isInteger(s) && s >= 0 && s < 52 ? s : -1;
    const norm = String(s || '').trim().replace(/^([♣♦♥♠CDHS])T$/i, '$110').replace(/^T([♣♦♥♠CDHS])$/i, '10$1');
    const id = PC ? PC.parseCard(norm) : -1;
    return id >= 0 && id < 52 ? id : -1;
  }

  function safeNegZero(n) { return n === 0 ? 0 : -n; }

  // Deterministic Mulberry32 PRNG for reproducible tests, seeds, and AI CRN
  function createRng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildDeck() {
    const d = new Array(DECK_SIZE);
    for (let i = 0; i < DECK_SIZE; i++) d[i] = i;
    return d;
  }

  function shuffleDeck(deck, rng) {
    const copy = deck.slice();
    const r = rng || Math.random;
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = copy[i]; copy[i] = copy[j]; copy[j] = t;
    }
    return copy;
  }

  // ---- Pure JS Synchronous FIPS 180-4 SHA-256 (works on file:// & LAN HTTP) ----
  const SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256Sync(input) {
    const str = String(input);
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

    const H = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const W = new Uint32Array(64);
    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        W[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + SHA_K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++) out += H[i].toString(16).padStart(8, '0');
    return out;
  }

  function genNonce() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      const b = new Uint8Array(12);
      globalThis.crypto.getRandomValues(b);
      return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(16).slice(2) + Date.now().toString(16);
  }

  function canonicalDiscardPayload(cards, nonce) {
    const sorted = cards.slice().sort((a, b) => a - b);
    return 'CRIB-COMMIT-v1|' + sorted.join(',') + '|' + String(nonce || '');
  }

  function createCribCommit(cards, nonce) {
    const n = nonce || genNonce();
    return {
      hash: sha256Sync(canonicalDiscardPayload(cards, n)),
      nonce: n
    };
  }

  function verifyCribCommit(commitHash, cards, nonce) {
    if (!commitHash || !Array.isArray(cards) || !nonce) return false;
    return sha256Sync(canonicalDiscardPayload(cards, nonce)) === commitHash;
  }

  // ---- Exact Cribbage Hand / Crib Scorer ----
  // Supports 4-card hand + starter (standard 5 cards), or 2-card crib + starter (5-card variant).
  function scoreHand(handCards, starter, isCrib) {
    const all = handCards.slice();
    if (starter != null && starter >= 0) all.push(starter);
    const n = all.length;
    const pips = new Array(n);
    const faces = new Array(n);
    for (let i = 0; i < n; i++) {
      pips[i] = pipValue(all[i]);
      faces[i] = faceOf(all[i]);
    }

    const items = [];
    let fifteens = 0, pairs = 0, runs = 0, flush = 0, nobs = 0;

    // 1. All non-empty subsets summing to 15 (each +2)
    const maxMask = 1 << n;
    for (let mask = 1; mask < maxMask; mask++) {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i)) {
          sum += pips[i];
          cnt++;
        }
      }
      if (cnt >= 2 && sum === 15) {
        const subset = [];
        for (let i = 0; i < n; i++) if (mask & (1 << i)) subset.push(all[i]);
        fifteens += 2;
        items.push({ type: 'fifteen', cards: subset, points: 2 });
      }
    }

    // 2. All pairs of equal face rank (each +2; 3 of a kind = 6; 4 of a kind = 12)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (faces[i] === faces[j]) {
          pairs += 2;
          items.push({ type: 'pair', cards: [all[i], all[j]], points: 2 });
        }
      }
    }

    // 3. Runs (including double/triple/quadruple runs via rank multiplicity)
    const rankCounts = new Int8Array(13);
    for (let i = 0; i < n; i++) rankCounts[faces[i]]++;
    let rStart = -1;
    for (let f = 0; f <= 13; f++) {
      if (f < 13 && rankCounts[f] > 0) {
        if (rStart === -1) rStart = f;
      } else if (rStart !== -1) {
        const len = f - rStart;
        if (len >= 3) {
          let mult = 1;
          const runCards = [];
          for (let r = rStart; r < f; r++) {
            mult *= rankCounts[r];
          }
          for (let i = 0; i < n; i++) {
            if (faces[i] >= rStart && faces[i] < f) runCards.push(all[i]);
          }
          const pts = len * mult;
          runs += pts;
          items.push({
            type: 'run',
            cards: runCards,
            points: pts,
            runLen: len,
            mult,
            ranks: Array.from({ length: len }, (_, k) => rStart + k)
          });
        }
        rStart = -1;
      }
    }

    // 4. Flush (standard 4-card hand + starter: 4 in hand = +4; +starter = +5; crib requires ALL 5)
    if (handCards.length === 4) {
      const s0 = suitOf(handCards[0]);
      if (handCards.every(c => suitOf(c) === s0)) {
        if (starter != null && starter >= 0 && suitOf(starter) === s0) {
          flush = 5;
          items.push({ type: 'flush', cards: all.slice(), points: 5, size: 5 });
        } else if (!isCrib) {
          flush = 4;
          items.push({ type: 'flush', cards: handCards.slice(), points: 4, size: 4 });
        }
      }
    }

    // 5. His Nobs (Jack in handCards matching starter's suit = +1)
    if (starter != null && starter >= 0) {
      const ss = suitOf(starter);
      const nobCard = handCards.find(c => faceOf(c) === 10 && suitOf(c) === ss);
      if (nobCard !== undefined) {
        nobs = 1;
        items.push({ type: 'nobs', cards: [nobCard, starter], points: 1 });
      }
    }

    return {
      total: fifteens + pairs + runs + flush + nobs,
      items,
      breakdown: { fifteens, pairs, runs, flush, nobs }
    };
  }

  // Fast numeric-only scorer for AI exact 46-card cut enumeration (zero object allocation!)
  function scoreHandFast(c0, c1, c2, c3, s, isCrib) {
    const p0 = (c0 % 13) >= 9 ? 10 : (c0 % 13) + 1;
    const p1 = (c1 % 13) >= 9 ? 10 : (c1 % 13) + 1;
    const p2 = (c2 % 13) >= 9 ? 10 : (c2 % 13) + 1;
    const p3 = (c3 % 13) >= 9 ? 10 : (c3 % 13) + 1;
    const p4 = (s % 13) >= 9 ? 10 : (s % 13) + 1;
    let total = 0;

    // 15s (unrolled pairs, triples, quads, 5-card sum)
    if (p0 + p1 === 15) total += 2;
    if (p0 + p2 === 15) total += 2;
    if (p0 + p3 === 15) total += 2;
    if (p0 + p4 === 15) total += 2;
    if (p1 + p2 === 15) total += 2;
    if (p1 + p3 === 15) total += 2;
    if (p1 + p4 === 15) total += 2;
    if (p2 + p3 === 15) total += 2;
    if (p2 + p4 === 15) total += 2;
    if (p3 + p4 === 15) total += 2;

    if (p0 + p1 + p2 === 15) total += 2;
    if (p0 + p1 + p3 === 15) total += 2;
    if (p0 + p1 + p4 === 15) total += 2;
    if (p0 + p2 + p3 === 15) total += 2;
    if (p0 + p2 + p4 === 15) total += 2;
    if (p0 + p3 + p4 === 15) total += 2;
    if (p1 + p2 + p3 === 15) total += 2;
    if (p1 + p2 + p4 === 15) total += 2;
    if (p1 + p3 + p4 === 15) total += 2;
    if (p2 + p3 + p4 === 15) total += 2;

    const sAll = p0 + p1 + p2 + p3 + p4;
    if (sAll - p4 === 15) total += 2;
    if (sAll - p3 === 15) total += 2;
    if (sAll - p2 === 15) total += 2;
    if (sAll - p1 === 15) total += 2;
    if (sAll - p0 === 15) total += 2;
    if (sAll === 15) total += 2;

    const f0 = c0 % 13, f1 = c1 % 13, f2 = c2 % 13, f3 = c3 % 13, f4 = s % 13;
    // Pairs
    if (f0 === f1) total += 2;
    if (f0 === f2) total += 2;
    if (f0 === f3) total += 2;
    if (f0 === f4) total += 2;
    if (f1 === f2) total += 2;
    if (f1 === f3) total += 2;
    if (f1 === f4) total += 2;
    if (f2 === f3) total += 2;
    if (f2 === f4) total += 2;
    if (f3 === f4) total += 2;

    // Runs via sorted tiny array + bitmask/counts
    let mask = (1 << f0) | (1 << f1) | (1 << f2) | (1 << f3) | (1 << f4);
    let rStart = -1;
    let cur = mask;
    let f = 0;
    while (f <= 13) {
      if (f < 13 && (cur & 1)) {
        if (rStart === -1) rStart = f;
      } else if (rStart !== -1) {
        const len = f - rStart;
        if (len >= 3) {
          let mult = 1;
          for (let r = rStart; r < f; r++) {
            let cnt = 0;
            if (f0 === r) cnt++;
            if (f1 === r) cnt++;
            if (f2 === r) cnt++;
            if (f3 === r) cnt++;
            if (f4 === r) cnt++;
            mult *= cnt;
          }
          total += len * mult;
        }
        rStart = -1;
      }
      cur >>= 1;
      f++;
    }

    // Flush
    const s0 = (c0 / 13) | 0;
    if (((c1 / 13) | 0) === s0 && ((c2 / 13) | 0) === s0 && ((c3 / 13) | 0) === s0) {
      if (((s / 13) | 0) === s0) total += 5;
      else if (!isCrib) total += 4;
    }

    // His Nobs
    const ss = (s / 13) | 0;
    if ((f0 === 10 && ((c0 / 13) | 0) === ss) ||
        (f1 === 10 && ((c1 / 13) | 0) === ss) ||
        (f2 === 10 && ((c2 / 13) | 0) === ss) ||
        (f3 === 10 && ((c3 / 13) | 0) === ss)) {
      total += 1;
    }
    return total;
  }

  // ---- Exact Pegging Scoring ----
  // Returns { total, items: [{ type, points, runLen?, count? }] } for playing `card` onto `seq` (current segment <= 31).
  function scorePeggingPlay(seq, card) {
    let prevSum = 0;
    for (let i = 0; i < seq.length; i++) prevSum += pipValue(seq[i]);
    const newCount = prevSum + pipValue(card);
    if (newCount > PEG_LIMIT) return null; // illegal

    const items = [];
    let total = 0;

    if (newCount === 15) {
      total += 2;
      items.push({ type: 'fifteen', points: 2 });
    } else if (newCount === 31) {
      total += 2;
      items.push({ type: 'thirtyone', points: 2 });
    }

    const fullLen = seq.length + 1;
    const fNew = faceOf(card);

    // Consecutive equal ranks from tail
    let pairCount = 1;
    for (let i = seq.length - 1; i >= 0; i--) {
      if (faceOf(seq[i]) === fNew) pairCount++;
      else break;
    }
    if (pairCount === 2) { total += 2; items.push({ type: 'pair', points: 2 }); }
    else if (pairCount === 3) { total += 6; items.push({ type: 'trips', points: 6 }); }
    else if (pairCount === 4) { total += 12; items.push({ type: 'quads', points: 12 }); }

    // Longest trailing run of k >= 3 distinct consecutive ranks (any order)
    for (let k = fullLen; k >= 3; k--) {
      let seenMask = 0;
      let minF = 13, maxF = -1;
      let dup = false;
      for (let j = fullLen - k; j < fullLen; j++) {
        const fj = j === seq.length ? fNew : faceOf(seq[j]);
        const bit = 1 << fj;
        if (seenMask & bit) { dup = true; break; }
        seenMask |= bit;
        if (fj < minF) minF = fj;
        if (fj > maxF) maxF = fj;
      }
      if (!dup && (maxF - minF === k - 1)) {
        total += k;
        items.push({ type: 'run', points: k, runLen: k });
        break;
      }
    }

    return { total, newCount, items };
  }

  function peggingSum(seq) {
    let s = 0;
    for (let i = 0; i < seq.length; i++) s += pipValue(seq[i]);
    return s;
  }

  function getLegalPegCards(hand, currentCount) {
    const out = [];
    for (let i = 0; i < hand.length; i++) {
      if (currentCount + pipValue(hand[i]) <= PEG_LIMIT) out.push(hand[i]);
    }
    return out;
  }

  // ---- State Machine ----
  function cloneState(s) {
    if (!s) return null;
    const deck = Array.isArray(s.deck) ? s.deck.slice() : [];
    return {
      rules: normalizeRules(s.rules),
      phase: s.phase, // 'discard' | 'pegging' | 'show' | 'round_over' | 'match_over'
      round: s.round,
      dealer: s.dealer,
      turn: s.turn,
      initialScores: Array.isArray(s.initialScores) ? s.initialScores.slice() : [0, 0],
      scores: Array.isArray(s.scores) ? s.scores.slice() : [0, 0],
      prevScores: Array.isArray(s.prevScores) ? s.prevScores.slice() : [0, 0],
      lastScoreDelta: s.lastScoreDelta ? Object.assign({}, s.lastScoreDelta, { cards: Array.isArray(s.lastScoreDelta.cards) ? s.lastScoreDelta.cards.slice() : [] }) : null,
      deck,
      deckCount: Array.isArray(s.deck) ? s.deck.length : (Number.isInteger(s.deckCount) ? s.deckCount : 0),
      dealCards: Array.isArray(s.dealCards) ? s.dealCards.map(h => Array.isArray(h) ? h.slice() : []) : [[], []],
      hands: Array.isArray(s.hands) ? s.hands.map(h => Array.isArray(h) ? h.slice() : []) : [[], []],
      origHands: Array.isArray(s.origHands) ? s.origHands.map(h => Array.isArray(h) ? h.slice() : []) : [[], []],
      pegHands: Array.isArray(s.pegHands) ? s.pegHands.map(h => Array.isArray(h) ? h.slice() : []) : [[], []],
      discards: Array.isArray(s.discards) ? s.discards.map(h => Array.isArray(h) ? h.slice() : []) : [[], []],
      discardDone: Array.isArray(s.discardDone) ? s.discardDone.slice() : [false, false],
      discardCommits: Array.isArray(s.discardCommits) ? s.discardCommits.slice() : [null, null],
      discardNonces: Array.isArray(s.discardNonces) ? s.discardNonces.slice() : [null, null],
      crib: Array.isArray(s.crib) ? s.crib.slice() : [],
      starter: s.starter != null ? s.starter : -1,
      presetStarter: Number.isInteger(s.presetStarter) ? s.presetStarter : -1,
      hisHeels: Boolean(s.hisHeels),
      peggingSeq: Array.isArray(s.peggingSeq) ? s.peggingSeq.slice() : [],
      peggingLog: Array.isArray(s.peggingLog) ? s.peggingLog.map(e => Object.assign({}, e)) : [],
      peggingCount: Number(s.peggingCount) || 0,
      allPegged: Array.isArray(s.allPegged) ? s.allPegged.map(e => Object.assign({}, e)) : [],
      goCalled: Array.isArray(s.goCalled) ? s.goCalled.slice() : [false, false],
      lastPlayedSeat: s.lastPlayedSeat != null ? s.lastPlayedSeat : -1,
      showStage: Number(s.showStage) || 0, // 0=none, 1=pone hand ready, 2=dealer hand ready, 3=crib ready, 4=done
      showResults: Array.isArray(s.showResults) ? s.showResults.map(r => r ? Object.assign({}, r, { cards: r.cards.slice(), items: r.items.map(it => Object.assign({}, it, { cards: it.cards.slice(), ...(Array.isArray(it.ranks) ? { ranks: it.ranks.slice() } : {}) })), ...(r.breakdown ? { breakdown: Object.assign({}, r.breakdown) } : {}) }) : null) : [],
      pendingClaim: s.pendingClaim ? Object.assign({}, s.pendingClaim) : null,
      winner: s.winner != null ? s.winner : -1,
      skunkLevel: Number(s.skunkLevel) || 0,
      actionLog: Array.isArray(s.actionLog) ? s.actionLog.map(a => Object.assign({}, a, Array.isArray(a.cards) ? { cards: a.cards.slice() } : {})) : [],
      seed: s.seed != null ? s.seed : 0,
      seq: Number.isInteger(s.seq) && s.seq >= 0 ? s.seq : 0,
      controllerEpoch: Number.isInteger(s.controllerEpoch) && s.controllerEpoch >= 0 ? s.controllerEpoch : 0,
      processedReqIds: Array.isArray(s.processedReqIds) ? s.processedReqIds.slice(-200) : []
    };
  }

  function checkActionGuard(state, opts) {
    if (!opts) return null;
    if (opts.reqId != null && opts.reqId !== '' && Array.isArray(state.processedReqIds) && state.processedReqIds.includes(String(opts.reqId))) {
      return 'duplicate_req';
    }
    if (Number.isInteger(opts.seq) && opts.seq < (Number.isInteger(state.seq) ? state.seq : 0)) {
      return 'stale_seq';
    }
    if (Number.isInteger(opts.controllerEpoch) && opts.controllerEpoch < (Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0)) {
      return 'stale_epoch';
    }
    return null;
  }

  function commitActionMeta(next, opts) {
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    if (!Array.isArray(next.processedReqIds)) next.processedReqIds = [];
    if (opts && opts.reqId != null && opts.reqId !== '') {
      next.processedReqIds.push(String(opts.reqId));
      if (next.processedReqIds.length > 200) next.processedReqIds.splice(0, next.processedReqIds.length - 200);
    }
    next.deckCount = Array.isArray(next.deck) ? next.deck.length : 0;
  }

  function bumpControllerEpoch(state) {
    const next = cloneState(state);
    next.controllerEpoch = (Number.isInteger(next.controllerEpoch) ? next.controllerEpoch : 0) + 1;
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    return next;
  }

  function awardPoints(state, seat, pts, reason, cards) {
    if (!Number.isFinite(pts) || pts <= 0) return false;
    const intPts = Math.floor(pts);
    if (intPts <= 0) return false;
    state.prevScores = state.scores.slice();
    state.scores[seat] = Math.min(state.rules.targetScore, state.scores[seat] + intPts);
    state.lastScoreDelta = {
      seat,
      points: intPts,
      reason,
      from: state.prevScores[seat],
      to: state.scores[seat],
      cards: Array.isArray(cards) ? cards.slice() : [],
      seq: (state.lastScoreDelta?.seq || 0) + 1
    };
    if (state.scores[seat] >= state.rules.targetScore) {
      state.phase = 'match_over';
      state.winner = seat;
      state.skunkLevel = getSkunkLevel(state.scores[seat], state.scores[1 - seat], state.rules);
      return true;
    }
    return false;
  }

  function safeScoreValue(val, cap) {
    if (val === null || val === '' || typeof val === 'boolean') return 0;
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(cap, Math.floor(n)));
  }

  function startNewRound(prevState, opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules || (prevState && prevState.rules));
    const isFreshMatch = !prevState || prevState.phase === 'match_over' || Boolean(o.freshMatch);
    const round = isFreshMatch ? 1 : prevState.round + 1;
    const dealer = (o.dealer === 0 || o.dealer === 1) ? o.dealer : (isFreshMatch ? 1 : 1 - prevState.dealer);
    const initScores = Array.isArray(o.initialScores)
      ? [safeScoreValue(o.initialScores[0], rules.targetScore), safeScoreValue(o.initialScores[1], rules.targetScore)]
      : (isFreshMatch ? [0, 0] : prevState.scores.slice());
    const seed = o.seed != null ? o.seed : ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0);
    const rng = createRng(seed);

    let deck;
    let dealCards;
    let starter = -1;

    if (o.presetHands) {
      dealCards = [o.presetHands[0].slice(), o.presetHands[1].slice()];
      const used = new Set([...dealCards[0], ...dealCards[1]]);
      if (o.presetStarter != null && o.presetStarter >= 0) {
        starter = o.presetStarter;
        used.add(starter);
      }
      deck = shuffleDeck(buildDeck().filter(c => !used.has(c)), rng);
      if (starter >= 0) deck.unshift(starter);
    } else {
      deck = Array.isArray(o.deckOrder) && o.deckOrder.length === DECK_SIZE
        ? o.deckOrder.slice()
        : shuffleDeck(buildDeck(), rng);
      const nDeal = dealCountFor(rules);
      const pone = 1 - dealer;
      dealCards = [[], []];
      let idx = 0;
      for (let i = 0; i < nDeal; i++) {
        dealCards[pone].push(deck[idx++]);
        dealCards[dealer].push(deck[idx++]);
      }
      deck = deck.slice(idx); // remaining cut pool
    }

    return {
      rules,
      phase: 'discard',
      round,
      dealer,
      turn: 1 - dealer,
      initialScores: initScores.slice(),
      scores: initScores.slice(),
      prevScores: initScores.slice(),
      lastScoreDelta: null,
      deck,
      deckCount: deck.length,
      dealCards: dealCards.map(h => h.slice()),
      hands: dealCards.map(h => h.slice().sort((a, b) => faceOf(a) - faceOf(b) || suitOf(a) - suitOf(b))),
      origHands: [[], []],
      pegHands: [[], []],
      discards: [[], []],
      discardDone: [false, false],
      discardCommits: [null, null],
      discardNonces: [null, null],
      crib: [],
      starter: -1,
      presetStarter: o.presetStarter != null ? o.presetStarter : -1,
      hisHeels: false,
      peggingSeq: [],
      peggingLog: [],
      peggingCount: 0,
      allPegged: [],
      goCalled: [false, false],
      lastPlayedSeat: -1,
      showStage: 0,
      showResults: [],
      pendingClaim: null,
      winner: -1,
      skunkLevel: 0,
      actionLog: [],
      seed,
      seq: prevState ? (Number.isInteger(prevState.seq) ? prevState.seq + 1 : 1) : 0,
      controllerEpoch: prevState && Number.isInteger(prevState.controllerEpoch) ? prevState.controllerEpoch : 0,
      processedReqIds: prevState && Array.isArray(prevState.processedReqIds) ? prevState.processedReqIds.slice(-200) : []
    };
  }

  function submitDiscard(state, seat, cards, opts) {
    const guard = checkActionGuard(state, opts);
    if (guard) return { ok: true, state, ignored: guard };
    if (state.phase !== 'discard') return { ok: false, error: 'not_discard_phase' };
    if (seat !== 0 && seat !== 1) return { ok: false, error: 'invalid_seat' };
    if (state.discardDone[seat]) return { ok: false, error: 'already_discarded' };
    const need = discardCountFor(state.rules);
    if (!Array.isArray(cards) || cards.length !== need) return { ok: false, error: 'wrong_discard_count' };
    if (new Set(cards).size !== need) return { ok: false, error: 'duplicate_discard' };
    for (const c of cards) {
      if (!state.hands[seat].includes(c)) return { ok: false, error: 'card_not_in_hand' };
    }

    const next = cloneState(state);
    const commit = opts && opts.commit ? opts.commit : createCribCommit(cards, opts?.nonce);
    next.hands[seat] = next.hands[seat].filter(c => !cards.includes(c));
    next.discards[seat] = cards.slice();
    next.discardDone[seat] = true;
    next.discardCommits[seat] = commit.hash;
    next.discardNonces[seat] = commit.nonce;
    next.actionLog.push({ type: 'discard', seat, cards: cards.slice(), commit: commit.hash });

    if (next.discardDone[0] && next.discardDone[1]) {
      next.crib = [...next.discards[0], ...next.discards[1]];
      next.origHands = [next.hands[0].slice(), next.hands[1].slice()];
      next.pegHands = [next.hands[0].slice(), next.hands[1].slice()];
      // Auto-cut starter unless explicitly deferred for P2P Mode B SRA flip
      if (!opts || !opts.deferStarter) {
        const cutIdx = opts && Number.isInteger(opts.starterCard) ? opts.starterCard :
          (Number.isInteger(state.presetStarter) && state.presetStarter >= 0 ? state.presetStarter : next.deck[0]);
        if (Number.isInteger(cutIdx) && cutIdx >= 0 && cutIdx < DECK_SIZE &&
            !next.hands[0].includes(cutIdx) && !next.hands[1].includes(cutIdx) && !next.crib.includes(cutIdx)) {
          applyStarter(next, cutIdx);
        } else if (next.deck.length > 0) {
          applyStarter(next, next.deck[0]);
        }
      }
    }
    commitActionMeta(next, opts);
    return { ok: true, state: next, commit };
  }

  function applyStarter(state, starterCard) {
    state.starter = starterCard;
    state.deck = state.deck.filter(c => c !== starterCard);
    state.actionLog.push({ type: 'starter', card: starterCard });
    state.phase = 'pegging';
    state.peggingSeq = [];
    state.peggingCount = 0;
    state.goCalled = [false, false];
    state.lastPlayedSeat = -1;
    state.turn = 1 - state.dealer; // Pone leads pegging!

    if (faceOf(starterCard) === 10) {
      state.hisHeels = true;
      awardPoints(state, state.dealer, 2, 'his_heels', [starterCard]);
      state.actionLog.push({ type: 'score', seat: state.dealer, points: 2, reason: 'his_heels' });
    }
  }

  function cutStarter(state, starterCard, opts) {
    const guard = checkActionGuard(state, opts);
    if (guard) return { ok: true, state, ignored: guard };
    if (state.phase !== 'discard' || !state.discardDone[0] || !state.discardDone[1]) {
      return { ok: false, error: 'not_ready_for_starter' };
    }
    if (!Number.isInteger(starterCard) || starterCard < 0 || starterCard >= DECK_SIZE) {
      return { ok: false, error: 'invalid_starter' };
    }
    const next = cloneState(state);
    applyStarter(next, starterCard);
    commitActionMeta(next, opts);
    return { ok: true, state: next };
  }

  function enterShowPhase(state) {
    state.phase = 'show';
    state.showStage = 1; // Ready to score pone hand -> dealer hand -> crib
    state.showResults = [];
    state.turn = 1 - state.dealer;
    state.pendingClaim = null;
  }

  function resetPegSegment(state, nextLeadSeat) {
    state.peggingSeq = [];
    state.peggingCount = 0;
    state.goCalled = [false, false];
    state.lastPlayedSeat = -1;
    const totalLeft = state.pegHands[0].length + state.pegHands[1].length;
    if (totalLeft === 0) {
      enterShowPhase(state);
      return;
    }
    if (state.pegHands[nextLeadSeat].length > 0) state.turn = nextLeadSeat;
    else state.turn = 1 - nextLeadSeat;
  }

  function playPegCard(state, seat, card, opts) {
    const guard = checkActionGuard(state, opts);
    if (guard) return { ok: true, state, ignored: guard };
    if (state.phase !== 'pegging') return { ok: false, error: 'not_pegging_phase' };
    if (seat !== state.turn) return { ok: false, error: 'not_your_turn' };
    if (!state.pegHands[seat].includes(card)) return { ok: false, error: 'card_not_in_hand' };
    const scored = scorePeggingPlay(state.peggingSeq, card);
    if (!scored) return { ok: false, error: 'exceeds_31' };

    const next = cloneState(state);
    next.pegHands[seat] = next.pegHands[seat].filter(c => c !== card);
    next.peggingSeq.push(card);
    next.peggingCount = scored.newCount;
    next.lastPlayedSeat = seat;
    const entry = { seat, card, count: scored.newCount, points: scored.total, items: scored.items, type: 'play' };
    next.peggingLog.push(entry);
    next.allPegged.push(entry);
    next.actionLog.push({ type: 'peg', seat, card, count: scored.newCount, points: scored.total });

    if (scored.total > 0) {
      const won = awardPoints(next, seat, scored.total, scored.items.map(it => it.type).join('+'), next.peggingSeq.slice());
      if (won) {
        commitActionMeta(next, opts);
        return { ok: true, state: next, scored, won: true };
      }
    }

    const opp = 1 - seat;
    const bothEmpty = next.pegHands[0].length === 0 && next.pegHands[1].length === 0;

    if (scored.newCount === PEG_LIMIT) {
      resetPegSegment(next, opp);
      commitActionMeta(next, opts);
      return { ok: true, state: next, scored, won: false };
    }

    if (bothEmpty) {
      // Very last card played under 31 awards +1 Last Card!
      next.peggingLog.push({ seat, card: -1, count: scored.newCount, points: 1, items: [{ type: 'last_card', points: 1 }], type: 'last_card' });
      next.actionLog.push({ type: 'last_card', seat, points: 1 });
      const won = awardPoints(next, seat, 1, 'last_card', [card]);
      if (won) {
        commitActionMeta(next, opts);
        return { ok: true, state: next, scored, won: true, lastCard: true };
      }
      enterShowPhase(next);
      commitActionMeta(next, opts);
      return { ok: true, state: next, scored, won: false, lastCard: true };
    }

    // Decide next turn
    const oppLegal = getLegalPegCards(next.pegHands[opp], next.peggingCount);
    const selfLegal = getLegalPegCards(next.pegHands[seat], next.peggingCount);

    if (oppLegal.length > 0 && !next.goCalled[opp]) {
      next.turn = opp;
    } else if (oppLegal.length === 0 && next.pegHands[opp].length > 0 && !next.goCalled[opp]) {
      // Opponent has cards but none legal -> give opponent explicit Go turn!
      next.turn = opp;
    } else if (selfLegal.length > 0) {
      next.turn = seat;
    } else {
      // Neither side can play -> lastPlayedSeat gets Go / Last Card +1
      const isLast = next.pegHands[0].length === 0 && next.pegHands[1].length === 0;
      const reason = isLast ? 'last_card' : 'go';
      next.peggingLog.push({ seat, card: -1, count: next.peggingCount, points: 1, items: [{ type: reason, points: 1 }], type: reason });
      next.actionLog.push({ type: reason, seat, points: 1 });
      const won = awardPoints(next, seat, 1, reason, [card]);
      if (won) {
        commitActionMeta(next, opts);
        return { ok: true, state: next, scored, won: true, goPoint: true };
      }
      resetPegSegment(next, opp);
    }

    commitActionMeta(next, opts);
    return { ok: true, state: next, scored, won: false };
  }

  function callGo(state, seat, opts) {
    const guard = checkActionGuard(state, opts);
    if (guard) return { ok: true, state, ignored: guard };
    if (state.phase !== 'pegging') return { ok: false, error: 'not_pegging_phase' };
    if (seat !== state.turn) return { ok: false, error: 'not_your_turn' };
    const legal = getLegalPegCards(state.pegHands[seat], state.peggingCount);
    if (legal.length > 0) return { ok: false, error: 'has_legal_card' };

    const next = cloneState(state);
    next.goCalled[seat] = true;
    next.peggingLog.push({ seat, card: -1, count: next.peggingCount, points: 0, items: [{ type: 'go_call', points: 0 }], type: 'go_call' });
    next.actionLog.push({ type: 'go_call', seat });

    const opp = 1 - seat;
    const oppLegal = getLegalPegCards(next.pegHands[opp], next.peggingCount);
    if (oppLegal.length > 0) {
      next.turn = opp;
      commitActionMeta(next, opts);
      return { ok: true, state: next, awardedGo: false };
    }

    // Both stuck -> award +1 to lastPlayedSeat!
    const last = next.lastPlayedSeat >= 0 ? next.lastPlayedSeat : opp;
    const isLastCard = next.pegHands[0].length === 0 && next.pegHands[1].length === 0;
    const reason = isLastCard ? 'last_card' : 'go';
    next.peggingLog.push({ seat: last, card: -1, count: next.peggingCount, points: 1, items: [{ type: reason, points: 1 }], type: reason });
    next.actionLog.push({ type: reason, seat: last, points: 1 });
    const won = awardPoints(next, last, 1, reason, []);
    if (won) {
      commitActionMeta(next, opts);
      return { ok: true, state: next, awardedGo: true, winner: last, won: true };
    }
    resetPegSegment(next, 1 - last);
    commitActionMeta(next, opts);
    return { ok: true, state: next, awardedGo: true, goWinner: last, won: false };
  }

  function currentShowStepInfo(state) {
    if (state.phase !== 'show') return null;
    const pone = 1 - state.dealer;
    if (state.showStage === 1) {
      return { stage: 1, kind: 'pone_hand', seat: pone, cards: state.origHands[pone], isCrib: false };
    }
    if (state.showStage === 2) {
      return { stage: 2, kind: 'dealer_hand', seat: state.dealer, cards: state.origHands[state.dealer], isCrib: false };
    }
    if (state.showStage === 3) {
      return { stage: 3, kind: 'crib', seat: state.dealer, cards: state.crib, isCrib: true };
    }
    return null;
  }

  // Advance Show scoring step (exact auto score, or optional Muggins claimed score!)
  function scoreShowStep(state, opts) {
    const guard = checkActionGuard(state, opts);
    if (guard) return { ok: true, state, ignored: guard };
    const info = currentShowStepInfo(state);
    if (!info) return { ok: false, error: 'not_in_show' };
    const next = cloneState(state);
    const exact = scoreHand(info.cards, next.starter, info.isCrib);
    const o = opts || {};
    let claimed = exact.total;
    let mugginsAwarded = 0;
    let overClaimCorrected = false;

    if (next.rules.muggins && o.claimedScore != null) {
      if (o.claimedScore === '' || typeof o.claimedScore === 'boolean' || !Number.isFinite(Number(o.claimedScore))) {
        return { ok: false, error: 'invalid_claim' };
      }
      const c = Math.max(0, Math.min(29, Math.floor(Number(o.claimedScore))));
      if (c <= exact.total) {
        claimed = c;
        mugginsAwarded = exact.total - c;
      } else {
        // Over-claim cannot award phantom points; record correction at exact.total or reject if strict
        if (o.strictOverClaim) {
          return { ok: false, error: 'overclaim', exact: exact.total, claimed: c };
        }
        claimed = exact.total;
        overClaimCorrected = true;
      }
    }

    const resultEntry = {
      stage: info.stage,
      kind: info.kind,
      seat: info.seat,
      isCrib: info.isCrib,
      cards: info.cards.slice(),
      starter: next.starter,
      exactTotal: exact.total,
      claimed,
      mugginsAwarded,
      overClaimCorrected,
      items: exact.items,
      breakdown: exact.breakdown
    };
    next.showResults.push(resultEntry);
    next.actionLog.push({
      type: 'show',
      kind: info.kind,
      seat: info.seat,
      exact: exact.total,
      claimed,
      mugginsAwarded
    });

    if (claimed > 0) {
      const won = awardPoints(next, info.seat, claimed, info.kind, info.cards);
      if (won) {
        commitActionMeta(next, opts);
        return { ok: true, state: next, entry: resultEntry, won: true };
      }
    }
    if (mugginsAwarded > 0) {
      const opp = 1 - info.seat;
      const won = awardPoints(next, opp, mugginsAwarded, 'muggins', info.cards);
      if (won) {
        commitActionMeta(next, opts);
        return { ok: true, state: next, entry: resultEntry, won: true };
      }
    }

    if (next.showStage < 3) {
      next.showStage++;
      const nxtInfo = currentShowStepInfo(next);
      next.turn = nxtInfo ? nxtInfo.seat : next.dealer;
    } else {
      next.showStage = 4;
      next.phase = 'round_over';
    }
    commitActionMeta(next, opts);
    return { ok: true, state: next, entry: resultEntry, won: false };
  }

  // Unified authoritative action dispatcher (guards reqId/seq/controllerEpoch BEFORE terminal phase checks)
  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') return { ok: false, error: 'invalid_action', state };
    const guard = checkActionGuard(state, action);
    if (guard) return { ok: true, state, ignored: guard };
    switch (action.type) {
      case 'discard':
        return submitDiscard(state, action.seat, action.cards, action);
      case 'cut_starter':
        return cutStarter(state, action.starterCard, action);
      case 'peg':
        return playPegCard(state, action.seat, action.card, action);
      case 'go':
        return callGo(state, action.seat, action);
      case 'show':
        return scoreShowStep(state, action);
      case 'next_round': {
        if (state.phase !== 'round_over') return { ok: false, error: 'not_round_over', state };
        const next = startNewRound(state, { seed: action.seed, freshMatch: false });
        if (action.reqId != null && action.reqId !== '') {
          next.processedReqIds.push(String(action.reqId));
          if (next.processedReqIds.length > 200) next.processedReqIds.splice(0, next.processedReqIds.length - 200);
        }
        return { ok: true, state: next };
      }
      default:
        return { ok: false, error: 'unknown_action', state };
    }
  }

  // Strictly filtered public/player view — ZERO leaking of opponent hidden cards or unflipped starter!
  function getVisibleState(state, viewerSeat) {
    const canSeeAll = state.phase === 'round_over' || state.phase === 'match_over';
    const showStage = state.showStage || 0;
    const pone = 1 - state.dealer;
    const hands = [
      viewerSeat === 0 || canSeeAll ? state.hands[0].slice() : state.hands[0].map(() => -1),
      viewerSeat === 1 || canSeeAll ? state.hands[1].slice() : state.hands[1].map(() => -1)
    ];
    const pegHands = [
      viewerSeat === 0 || canSeeAll ? state.pegHands[0].slice() : state.pegHands[0].map(() => -1),
      viewerSeat === 1 || canSeeAll ? state.pegHands[1].slice() : state.pegHands[1].map(() => -1)
    ];
    const origHands = [[], []];
    if (canSeeAll || viewerSeat === 0 || (state.phase === 'show' && ((pone === 0 && showStage >= 1) || (state.dealer === 0 && showStage >= 2)))) {
      origHands[0] = state.origHands[0].slice();
    }
    if (canSeeAll || viewerSeat === 1 || (state.phase === 'show' && ((pone === 1 && showStage >= 1) || (state.dealer === 1 && showStage >= 2)))) {
      origHands[1] = state.origHands[1].slice();
    }
    const cribVisible = canSeeAll || (state.phase === 'show' && showStage >= 3);
    const myDiscard = viewerSeat === 0 || viewerSeat === 1 ? state.discards[viewerSeat].slice() : [];

    return {
      rules: normalizeRules(state.rules),
      phase: state.phase,
      round: state.round,
      dealer: state.dealer,
      turn: state.turn,
      scores: state.scores.slice(),
      prevScores: state.prevScores.slice(),
      mySeat: viewerSeat,
      myHand: viewerSeat === 0 || viewerSeat === 1 ? state.hands[viewerSeat].slice() : [],
      myPegHand: viewerSeat === 0 || viewerSeat === 1 ? state.pegHands[viewerSeat].slice() : [],
      myDiscard,
      oppHandCount: viewerSeat === 0 || viewerSeat === 1 ? (state.phase === 'discard' ? state.hands[1 - viewerSeat].length : state.pegHands[1 - viewerSeat].length) : 0,
      hands,
      pegHands,
      origHands,
      crib: cribVisible ? state.crib.slice() : state.crib.map(() => -1),
      cribCount: state.crib.length,
      discardDone: state.discardDone.slice(),
      discardCommits: state.discardCommits.slice(),
      starter: state.starter,
      hisHeels: state.hisHeels,
      peggingSeq: state.peggingSeq.slice(),
      peggingCount: state.peggingCount,
      allPegged: state.allPegged.map(e => ({ seat: e.seat, card: e.card, count: e.count, points: e.points, type: e.type })),
      peggingLog: state.peggingLog.map(e => Object.assign({}, e)),
      goCalled: state.goCalled.slice(),
      lastPlayedSeat: state.lastPlayedSeat,
      showStage,
      showResults: state.showResults.slice(),
      winner: state.winner,
      skunkLevel: state.skunkLevel
    };
  }

  // Canonical player/spectator state sanitizer for P2P & isolation checks (strips ALL secret/side-channel fields).
  function sanitizeStateForPlayer(state, viewerSeat) {
    const vis = getVisibleState(state, viewerSeat);
    const canSeeCrib = state.phase === 'round_over' || state.phase === 'match_over' || (state.phase === 'show' && (state.showStage || 0) >= 3);
    const safeDiscards = [
      (viewerSeat === 0 || canSeeCrib) && Array.isArray(state.discards?.[0]) ? state.discards[0].slice() : [],
      (viewerSeat === 1 || canSeeCrib) && Array.isArray(state.discards?.[1]) ? state.discards[1].slice() : []
    ];
    const safeLog = Array.isArray(state.actionLog) ? state.actionLog.map(a => {
      if (!a || typeof a !== 'object') return a;
      if (a.type === 'discard' && !canSeeCrib && a.seat !== viewerSeat) {
        return { type: 'discard', seat: a.seat, cards: [], commit: a.commit };
      }
      return Object.assign({}, a, Array.isArray(a.cards) ? { cards: a.cards.slice() } : {});
    }) : [];
    const safeDelta = state.lastScoreDelta ? Object.assign({}, state.lastScoreDelta, {
      cards: state.phase === 'discard' ? [] : (Array.isArray(state.lastScoreDelta.cards) ? state.lastScoreDelta.cards.slice() : [])
    }) : null;
    return Object.assign({}, vis, {
      initialScores: Array.isArray(state.initialScores) ? state.initialScores.slice() : [0, 0],
      lastScoreDelta: safeDelta,
      deck: [],
      deckCount: Array.isArray(state.deck) ? state.deck.length : (Number.isInteger(state.deckCount) ? state.deckCount : 0),
      dealCards: [[], []],
      discards: safeDiscards,
      discardNonces: [null, null],
      presetStarter: -1,
      pendingClaim: null,
      actionLog: safeLog,
      seed: 0,
      seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0,
      processedReqIds: []
    });
  }

  // ---- Card Tracker Matrix Helper (4x13 known vs unknown) ----
  function buildTrackerMap(vis) {
    // Status: 'unknown' | 'mine' | 'my_discard' | 'starter' | 'pegged_0' | 'pegged_1' | 'revealed'
    const status = new Array(52).fill('unknown');
    if (!vis) return { status, remainingCount: 52, fivesLeft: 4, tensLeft: 16 };
    if (Array.isArray(vis.myHand)) {
      for (const c of vis.myHand) if (c >= 0 && c < 52) status[c] = 'mine';
    }
    if (Array.isArray(vis.myPegHand)) {
      for (const c of vis.myPegHand) if (c >= 0 && c < 52) status[c] = 'mine';
    }
    if (Array.isArray(vis.myDiscard)) {
      for (const c of vis.myDiscard) if (c >= 0 && c < 52) status[c] = 'my_discard';
    }
    if (Array.isArray(vis.origHands)) {
      for (let s = 0; s < 2; s++) {
        for (const c of vis.origHands[s]) {
          if (c >= 0 && c < 52 && status[c] === 'unknown') status[c] = 'revealed';
        }
      }
    }
    if (Array.isArray(vis.crib)) {
      for (const c of vis.crib) if (c >= 0 && c < 52 && status[c] === 'unknown') status[c] = 'revealed';
    }
    if (Array.isArray(vis.allPegged)) {
      for (const e of vis.allPegged) {
        if (e.card >= 0 && e.card < 52) status[e.card] = e.seat === 0 ? 'pegged_0' : 'pegged_1';
      }
    }
    if (vis.starter >= 0 && vis.starter < 52) status[vis.starter] = 'starter';

    let remainingCount = 0, fivesLeft = 0, tensLeft = 0;
    for (let id = 0; id < 52; id++) {
      if (status[id] === 'unknown') {
        remainingCount++;
        const f = faceOf(id);
        if (f === 4) fivesLeft++;
        if (f >= 9) tensLeft++;
      }
    }
    return { status, remainingCount, fivesLeft, tensLeft };
  }

  // ---- Record Format: CRIBBAGE-RECORD v1 ----
  function exportRecord(state) {
    const payload = {
      format: 'CRIBBAGE-RECORD v1',
      rules: normalizeRules(state.rules),
      round: state.round,
      dealer: state.dealer,
      initialScores: state.initialScores.slice(),
      finalScores: state.scores.slice(),
      seed: state.seed,
      deal: [
        state.dealCards[0].map(cardCode),
        state.dealCards[1].map(cardCode)
      ],
      starter: state.starter >= 0 ? cardCode(state.starter) : null,
      actions: state.actionLog.map(a => {
        if (a.type === 'discard') return { type: 'discard', seat: a.seat, cards: a.cards.map(cardCode) };
        if (a.type === 'peg') return { type: 'peg', seat: a.seat, card: cardCode(a.card), count: a.count, points: a.points };
        if (a.type === 'starter') return { type: 'starter', card: cardCode(a.card) };
        return Object.assign({}, a);
      })
    };
    return 'CRIBBAGE-RECORD v1\n' + JSON.stringify(payload, null, 2);
  }

  function importRecord(text) {
    const raw = String(text || '').trim();
    if (!raw.startsWith('CRIBBAGE-RECORD v1')) {
      return { ok: false, error: 'missing_header' };
    }
    const jsonPart = raw.slice('CRIBBAGE-RECORD v1'.length).trim();
    let data;
    try { data = JSON.parse(jsonPart); } catch { return { ok: false, error: 'invalid_json' }; }
    if (!data || !Array.isArray(data.deal) || data.deal.length !== 2) {
      return { ok: false, error: 'invalid_deal' };
    }
    const h0 = data.deal[0].map(parseCard);
    const h1 = data.deal[1].map(parseCard);
    if (h0.includes(-1) || h1.includes(-1)) return { ok: false, error: 'invalid_card' };
    const starter = data.starter ? parseCard(data.starter) : -1;
    let st = startNewRound(null, {
      rules: normalizeRules(data.rules),
      dealer: data.dealer === 0 ? 0 : 1,
      initialScores: Array.isArray(data.initialScores) ? data.initialScores : [0, 0],
      presetHands: [h0, h1],
      presetStarter: starter >= 0 ? starter : -1,
      seed: data.seed || 1,
      freshMatch: true
    });
    if (Array.isArray(data.actions)) {
      for (const act of data.actions) {
        if (st.phase === 'match_over') break;
        if (act.type === 'discard') {
          const cards = (act.cards || []).map(parseCard);
          if (cards.includes(-1)) return { ok: false, error: 'invalid_discard_card' };
          const r = submitDiscard(st, act.seat, cards, { starterCard: starter >= 0 ? starter : undefined });
          if (!r.ok) return { ok: false, error: 'replay_discard_' + r.error };
          st = r.state;
        } else if (act.type === 'peg') {
          const c = parseCard(act.card);
          const r = playPegCard(st, act.seat, c);
          if (!r.ok) return { ok: false, error: 'replay_peg_' + r.error };
          st = r.state;
        } else if (act.type === 'go_call') {
          const r = callGo(st, act.seat);
          if (!r.ok) return { ok: false, error: 'replay_go_' + r.error };
          st = r.state;
        } else if (act.type === 'show') {
          const r = scoreShowStep(st, { claimedScore: act.claimed });
          if (!r.ok) return { ok: false, error: 'replay_show_' + r.error };
          st = r.state;
        }
      }
    }
    return { ok: true, state: st, meta: data };
  }

  // ---- 10 Classic Cribbage Puzzles ----
  const PRESET_PUZZLES = [
    {
      id: 'hand-29',
      kind: 'counting',
      titleEn: 'The Legendary 29 Hand',
      titleZh: '傳奇 29 分最高手牌',
      promptEn: 'Three 5s + Jack matching starter 5♥. What is the exact hand score?',
      promptZh: '三張 5 配同花色 J♥，起牌為第四張 5♥。請計算精確得分！',
      hintEn: 'Count 8 fifteens (16) + four 5s (12) + His Nobs (1) = 29!',
      hintZh: '8 組 15（16）＋ 四條 5（12）＋ His Nobs 同花 J（1）＝ 29！',
      hand: ['C5', 'D5', 'S5', 'HJ'],
      starter: 'H5',
      isCrib: false,
      answerScore: 29
    },
    {
      id: 'hand-24-double-run',
      kind: 'counting',
      titleEn: '24-Point Double-Double Run',
      titleZh: '24 分雙重雙順子精算',
      promptEn: '4♣ 4♦ 5♠ 6♥ with starter 5♣. Count every 15, pair, and run!',
      promptZh: '4♣ 4♦ 5♠ 6♥ 配起牌 5♣。請精算 15、對子與四倍順子總分！',
      hintEn: '4 fifteens (8) + 2 pairs (4) + 4×3 runs (12) = 24.',
      hintZh: '4 組 15（8）＋ 兩對（4）＋ 4×3 四重順子（12）＝ 24。',
      hand: ['C4', 'D4', 'S5', 'H6'],
      starter: 'C5',
      isCrib: false,
      answerScore: 24
    },
    {
      id: 'hand-19-zero',
      kind: 'counting',
      titleEn: 'The Impossible "19" (Zero Hand)',
      titleZh: '經典「19 分」零分手牌',
      promptEn: '2♣ 4♦ 6♥ 8♠ with starter K♣. Why do players call this a "19"?',
      promptZh: '2♣ 4♦ 6♥ 8♠ 配起牌 K♣。克里比奇中「喊 19 分」是什麼意思？',
      hintEn: '19 is mathematically impossible to score in cribbage, so players say 19 to mean 0!',
      hintZh: '因為克里比奇沒有任何牌組能剛好算到 19，玩家常戲稱 0 分手牌為「19 分」！',
      hand: ['C2', 'D4', 'H6', 'S8'],
      starter: 'CK',
      isCrib: false,
      answerScore: 0
    },
    {
      id: 'crib-flush-trap',
      kind: 'counting',
      titleEn: 'Crib 4-Flush Trap',
      titleZh: 'Crib 四張同花陷阱',
      promptEn: 'Dealer Crib: 2♥ 4♥ 6♥ 9♥ with starter K♣. Does the flush count?',
      promptZh: '莊家 Crib：2♥ 4♥ 6♥ 9♥ 配起牌 K♣。這手 Crib 的同花計分嗎？',
      hintEn: 'Crib requires ALL 5 cards (including starter) to be the same suit! Only 4+6+... 15s count.',
      hintZh: 'Crib 必須 5 張全同花才 +5，缺起牌同花是 0 分！這手只有 2+4+9=15 (+2) 與 6+9=15 (+2)。',
      hand: ['H2', 'H4', 'H6', 'H9'],
      starter: 'CK',
      isCrib: true,
      answerScore: 4
    },
    {
      id: 'discard-double-5',
      kind: 'discard',
      titleEn: 'Never Feed Opponent 5-5',
      titleZh: '切忌餵莊家雙 5！',
      promptEn: 'Pone (non-dealer): discard 2 cards to opponent’s crib without throwing 5-5.',
      promptZh: '你是非莊家（Pone），選 2 張丟給對手 Crib，保護好你的核心點數並避免餵 5！',
      hintEn: 'Throwing 5-5 averages ~8.6 pts for the dealer! Keep 5-5-7-8 instead.',
      hintZh: '丟 5-5 給對手平均奉送約 8.6 分！保留 5♣ 5♦ 7♠ 8♥，丟出高張雜牌 9-10 遠更划算。',
      dealer: 1,
      initialScores: [40, 40],
      hand: ['C5', 'D5', 'S7', 'H8', 'C9', 'D10'],
      oppHand: ['C2', 'D3', 'H4', 'S6', 'HA', 'SK'],
      starter: 'CJ',
      goodDiscards: [['C9', 'D10']]
    },
    {
      id: 'discard-keep-run',
      kind: 'discard',
      titleEn: 'Dealer Discard: Keep the Double Run',
      titleZh: '莊家棄牌：鎖住雙重順子',
      promptEn: 'Dealer: choose the best 2 discards into your own crib.',
      promptZh: '你是莊家，選出期望淨得分最高的 2 張棄牌進自己 Crib！',
      hintEn: 'Keep 4♣ 4♦ 5♥ 6♠ (guaranteed 12 pts) and send 9♦ K♣ to your crib.',
      hintZh: '穩保 4♣ 4♦ 5♥ 6♠（至少 12 分起跳），將 9♦ K♣ 送進自己的 Crib！',
      dealer: 0,
      initialScores: [50, 50],
      hand: ['C4', 'D4', 'H5', 'S6', 'D9', 'CK'],
      oppHand: ['C2', 'D7', 'H8', 'S9', 'HA', 'SJ'],
      starter: 'D5',
      goodDiscards: [['D9', 'CK']]
    },
    {
      id: 'discard-endgame-pone',
      kind: 'discard',
      titleEn: 'Endgame 113 vs 115 (Pone)',
      titleZh: '121 門前殘局：非莊家搶先！',
      promptEn: 'You lead the Show at 113 vs 115. Ignore crib defense and guarantee ≥8 pts!',
      promptZh: '比數 113–115，你是非莊家先攤牌！此刻不需防對手 Crib，全力保底 ≥8 分先達 121！',
      hintEn: 'Keep a guaranteed 8-point hand (5-5-10-J gives 8+ on almost every cut!).',
      hintZh: '保留 5♣ 5♦ 10♠ J♥（保底 8+ 分，起牌後先算立刻直衝 121 搶勝！）。',
      dealer: 1,
      initialScores: [113, 115],
      hand: ['C5', 'D5', 'S10', 'HJ', 'C2', 'D8'],
      oppHand: ['C3', 'D4', 'H6', 'S7', 'HA', 'SK'],
      starter: 'H3',
      goodDiscards: [['C2', 'D8']]
    },
    {
      id: 'peg-lead-safe',
      kind: 'pegging',
      titleEn: 'Pegging Lead: Never Lead a 5',
      titleZh: '拼點領出鐵律：別首出 5',
      promptEn: 'Leading pegging at count 0. Avoid exposing a 5 to a 10-card reply!',
      promptZh: '開局計數 0 由你領出。避開危險的 5，選一張最安全的好領出牌！',
      hintEn: 'Leading 4♥ prevents an instant 15 (16 cards are tens!).',
      hintZh: '牌堆有 16 張 10 點牌，首出 5 立刻被吃 15！首出 4♥ 或小牌最穩健。',
      dealer: 1,
      initialScores: [30, 30],
      seq: [],
      hand: ['H4', 'C5', 'S9', 'DK'],
      oppHand: ['C10', 'D10', 'H7', 'SA'],
      starter: 'C2',
      goodPlays: ['H4', 'S9', 'DK']
    },
    {
      id: 'peg-triple-run',
      kind: 'pegging',
      titleEn: 'Unordered Run of 4 in Pegging!',
      titleZh: 'Pegging 亂序四張順子！',
      promptEn: 'Count is 13 after 4♣ 6♦ 3♠. Play the card that scores a 4-card Run!',
      promptZh: '當前序列 4♣ 6♦ 3♠（計數 13）。打出一張牌湊出亂序四張順子拿 +4！',
      hintEn: 'Playing 5♥ makes {4,6,3,5} — four consecutive ranks, +4 points!',
      hintZh: '打出 5♥ 讓尾部形成 {4, 6, 3, 5}，亂序依然算 4 張順子直接 +4！',
      dealer: 1,
      initialScores: [42, 40],
      seq: ['C4', 'D6', 'S3'],
      hand: ['H5', 'C2', 'D9', 'SK'],
      oppHand: ['CA', 'D7', 'H8', 'S10'],
      starter: 'H2',
      goodPlays: ['H5']
    },
    {
      id: 'peg-31-finish',
      kind: 'pegging',
      titleEn: 'Hit 31 for +2 (Not Go +1)',
      titleZh: '直取 31 分拿 +2 終結本段',
      promptEn: 'Count is 21. Score 31 immediately to bank +2 and shut down the segment!',
      promptZh: '當前計數 21。直接打出 10 點牌精準踩上 31 拿 +2（取代 Go 的 +1）！',
      hintEn: '10♠ hits 31 exactly (+2 pts) and immediately resets the count!',
      hintZh: '打出 10♠ 剛好 31 得 +2 分（不會再疊加 Last Card +1），並立刻重開新段！',
      dealer: 0,
      initialScores: [78, 80],
      seq: ['C7', 'D4', 'HK'],
      hand: ['S10', 'C2', 'D3', 'H8'],
      oppHand: ['C5', 'D6', 'H9', 'SA'],
      starter: 'C3',
      goodPlays: ['S10']
    }
  ];

  function createPuzzleState(puzzleId) {
    const pz = PRESET_PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    if (pz.kind === 'counting') {
      const h = pz.hand.map(parseCard);
      const stCard = parseCard(pz.starter);
      const st = startNewRound(null, {
        rules: DEFAULT_RULES,
        dealer: pz.isCrib ? 0 : 1,
        initialScores: [0, 0],
        presetHands: [h.slice(), [parseCard('C2'), parseCard('D3'), parseCard('H4'), parseCard('S6')]],
        presetStarter: stCard,
        seed: 29,
        freshMatch: true
      });
      st.phase = 'show';
      st.starter = stCard;
      st.origHands = [pz.isCrib ? [] : h.slice(), []];
      st.crib = pz.isCrib ? h.slice() : [];
      st.showStage = pz.isCrib ? 3 : 1;
      st.hands = [[], []];
      st.pegHands = [[], []];
      st.discardDone = [true, true];
      st.puzzleId = pz.id;
      return { puzzle: pz, state: st };
    }
    if (pz.kind === 'discard') {
      const h = pz.hand.map(parseCard);
      const opp = pz.oppHand.map(parseCard);
      const stCard = parseCard(pz.starter);
      const st = startNewRound(null, {
        rules: DEFAULT_RULES,
        dealer: pz.dealer,
        initialScores: pz.initialScores || [0, 0],
        presetHands: [h, opp],
        presetStarter: stCard,
        seed: 101,
        freshMatch: true
      });
      st.puzzleId = pz.id;
      return { puzzle: pz, state: st };
    }
    // pegging puzzle
    const seq = pz.seq.map(parseCard);
    const h = pz.hand.map(parseCard);
    const opp = pz.oppHand.map(parseCard);
    const stCard = parseCard(pz.starter);
    const st = startNewRound(null, {
      rules: DEFAULT_RULES,
      dealer: pz.dealer,
      initialScores: pz.initialScores || [0, 0],
      presetHands: [h, opp],
      presetStarter: stCard,
      seed: 202,
      freshMatch: true
    });
    st.phase = 'pegging';
    st.discardDone = [true, true];
    st.hands = [[], []];
    st.origHands = [h.slice(), opp.slice()];
    st.pegHands = [h.slice(), opp.slice()];
    st.starter = stCard;
    st.peggingSeq = seq.slice();
    st.peggingCount = peggingSum(seq);
    st.allPegged = seq.map((c, idx) => ({ seat: idx % 2 === 0 ? 1 : 0, card: c, count: peggingSum(seq.slice(0, idx + 1)), points: 0, type: 'play' }));
    st.turn = 0;
    st.lastPlayedSeat = seq.length ? (seq.length % 2 === 1 ? 1 : 0) : -1;
    st.puzzleId = pz.id;
    return { puzzle: pz, state: st };
  }

  const api = {
    DECK_SIZE,
    PEG_LIMIT,
    DEFAULT_RULES,
    normalizeRules,
    dealCountFor,
    discardCountFor,
    skunkThresholds,
    getSkunkLevel,
    suitOf,
    faceOf,
    pipValue,
    rankLabel,
    cardLabel,
    cardCode,
    parseCard,
    safeNegZero,
    createRng,
    buildDeck,
    shuffleDeck,
    sha256Sync,
    createCribCommit,
    verifyCribCommit,
    scoreHand,
    scoreHandFast,
    scorePeggingPlay,
    peggingSum,
    getLegalPegCards,
    cloneState,
    bumpControllerEpoch,
    startNewRound,
    submitDiscard,
    cutStarter,
    playPegCard,
    callGo,
    currentShowStepInfo,
    scoreShowStep,
    applyAction,
    getVisibleState,
    sanitizeStateForPlayer,
    buildTrackerMap,
    exportRecord,
    importRecord,
    PRESET_PUZZLES,
    createPuzzleState
  };

  root.CribbageCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
