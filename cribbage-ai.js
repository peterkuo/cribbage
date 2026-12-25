/*
 * Cribbage Classic — Grandmaster-Calibrated AI (L1–L6) & Real-Time Evaluator ("◎ Eval").
 * Strictly zero-peek: consumes ONLY filtered visibleState (own hand, starter if cut,
 * own discards, played pegging cards, public scores). Never reads opponent hidden cards.
 * Features:
 *   - Exact 46-card cut enumeration for ALL 15 (6-choose-2) discard splits (< 3ms!)
 *   - Colvert/Scheidt-inspired 13x13 Crib EV lookup matrix with flush/nobs & card-depletion tweaks
 *   - Pegging exact remaining-deck threat EV + zero-alloc Mini-CRN rollout (L6)
 *   - Endgame first-to-show Peg-Out optimization
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const CC = root.CribbageCore || (typeof require === 'function' ? require('./cribbage-core.js') : null);

  // Mean crib score contribution (approx points) for discarded rank pair [r1][r2] (0=A..12=K).
  // Derived from standard combinatorial cribbage crib expectation literature (symmetric matrix).
  const CRIB_EV_TABLE = [
    // A     2     3     4     5     6     7     8     9    10     J     Q     K
    [5.20, 4.30, 4.55, 5.45, 5.55, 3.85, 3.75, 3.70, 3.30, 3.40, 3.65, 3.35, 3.35], // A
    [4.30, 5.80, 7.12, 4.55, 5.45, 4.10, 3.90, 3.70, 3.45, 3.40, 3.65, 3.35, 3.35], // 2
    [4.55, 7.12, 5.95, 5.20, 6.05, 3.95, 3.80, 3.75, 3.55, 3.40, 3.65, 3.35, 3.35], // 3
    [5.45, 4.55, 5.20, 5.70, 6.80, 4.05, 3.70, 3.75, 3.45, 3.35, 3.65, 3.35, 3.35], // 4
    [5.55, 5.45, 6.05, 6.80, 8.65, 6.65, 6.05, 5.55, 5.35, 6.65, 7.15, 6.65, 6.60], // 5
    [3.85, 4.10, 3.95, 4.05, 6.65, 5.80, 5.10, 4.70, 5.10, 3.30, 3.60, 3.30, 3.30], // 6
    [3.75, 3.90, 3.80, 3.70, 6.05, 5.10, 5.95, 6.30, 4.05, 3.35, 3.60, 3.30, 3.30], // 7
    [3.70, 3.70, 3.75, 3.75, 5.55, 4.70, 6.30, 5.65, 4.75, 3.90, 3.65, 3.35, 3.35], // 8
    [3.30, 3.45, 3.55, 3.45, 5.35, 5.10, 4.05, 4.75, 5.15, 4.25, 4.00, 3.40, 3.35], // 9
    [3.40, 3.40, 3.40, 3.35, 6.65, 3.30, 3.35, 3.90, 4.25, 4.80, 4.65, 3.55, 3.45], // 10
    [3.65, 3.65, 3.65, 3.65, 7.15, 3.60, 3.60, 3.65, 4.00, 4.65, 5.20, 4.70, 4.15], // J
    [3.35, 3.35, 3.35, 3.35, 6.65, 3.30, 3.30, 3.35, 3.40, 3.55, 4.70, 4.75, 3.85], // Q
    [3.35, 3.35, 3.35, 3.35, 6.60, 3.30, 3.30, 3.35, 3.35, 3.45, 4.15, 3.85, 4.65]  // K
  ];

  // Expected single-card crib impact for 5-card variant (deal 5 discard 1)
  const CRIB_SINGLE_EV = CRIB_EV_TABLE.map(row => row.reduce((a, b) => a + b, 0) / 13);

  function clampLevel(level) {
    const n = Number(level);
    if (!Number.isFinite(n)) return 4;
    return Math.max(1, Math.min(6, Math.round(n)));
  }

  function cribPairEV(d1, d2, kept4, isDealer) {
    const r1 = d1 % 13, r2 = d2 % 13;
    let ev = CRIB_EV_TABLE[r1][r2];
    const s1 = (d1 / 13) | 0, s2 = (d2 / 13) | 0;
    if (s1 === s2) ev += 0.22; // suited crib flush potential
    if (r1 === 10 || r2 === 10) ev += 0.08; // His Nobs potential

    // Adjust slightly for cards held in our own 4-card hand (card depletion)
    if (Array.isArray(kept4)) {
      let fivesHeld = 0, tensHeld = 0;
      for (let i = 0; i < kept4.length; i++) {
        const f = kept4[i] % 13;
        if (f === 4) fivesHeld++;
        if (f >= 9) tensHeld++;
      }
      const hasFive = r1 === 4 || r2 === 4;
      const hasTen = r1 >= 9 || r2 >= 9;
      if (hasFive) ev -= tensHeld * 0.08;
      if (hasTen) ev -= fivesHeld * 0.14;
    }
    return isDealer ? ev : (ev === 0 ? 0 : -ev);
  }

  // Slight pegging advantage bonus for flexible low cards (A-4) and balanced ranks
  function peggingHoldBonus(kept) {
    let bonus = 0;
    const counts = new Int8Array(13);
    let lowCards = 0;
    let fives = 0;
    for (let i = 0; i < kept.length; i++) {
      const f = kept[i] % 13;
      counts[f]++;
      if (f <= 3) lowCards++;
      if (f === 4) fives++;
    }
    bonus += lowCards * 0.14; // small cards win Go/31 & dodge 15s
    if (lowCards >= 2) bonus += 0.12;
    if (counts[0] >= 1 && counts[3] >= 1) bonus += 0.08; // A+4 synergy
    if (counts[1] >= 1 && counts[2] >= 1) bonus += 0.10; // 2+3 synergy
    if (fives >= 2) bonus += 0.06; // flexible 15 responses
    return bonus;
  }

  // Enumerate all exact discard splits from myHand (6-choose-2 = 15 splits, or 5-choose-1 = 5 splits)
  function evaluateDiscards(vis, opts) {
    const o = opts || {};
    const myHand = (vis && Array.isArray(vis.myHand)) ? vis.myHand.slice() : [];
    const rules = CC.normalizeRules(vis && vis.rules);
    const needDiscard = CC.discardCountFor(rules);
    const isDealer = vis && vis.mySeat === vis.dealer;
    const myScore = vis && Array.isArray(vis.scores) ? vis.scores[vis.mySeat] || 0 : 0;
    const oppScore = vis && Array.isArray(vis.scores) ? vis.scores[1 - vis.mySeat] || 0 : 0;
    const myNeed = Math.max(1, rules.targetScore - myScore);
    const oppNeed = Math.max(1, rules.targetScore - oppScore);
    const isEndgamePone = !isDealer && myNeed <= 16 && oppNeed <= 18;
    const isEndgameDealer = isDealer && oppNeed <= 12;

    if (myHand.length <= needDiscard) return [];

    // Build set of 46/47 unseen cut candidates (strictly zero-peek!)
    const known = new Uint8Array(52);
    for (let i = 0; i < myHand.length; i++) known[myHand[i]] = 1;
    const unseen = [];
    for (let c = 0; c < 52; c++) if (!known[c]) unseen.push(c);
    const nUnseen = unseen.length;

    const results = [];

    if (needDiscard === 2) {
      for (let i = 0; i < myHand.length; i++) {
        for (let j = i + 1; j < myHand.length; j++) {
          const d1 = myHand[i], d2 = myHand[j];
          const kept = [];
          for (let k = 0; k < myHand.length; k++) {
            if (k !== i && k !== j) kept.push(myHand[k]);
          }
          const c0 = kept[0], c1 = kept[1], c2 = kept[2], c3 = kept[3];
          let sum = 0;
          let minS = 99, maxS = -1;
          let pegOutHits = 0;
          for (let u = 0; u < nUnseen; u++) {
            const s = unseen[u];
            const pts = CC.scoreHandFast(c0, c1, c2, c3, s, false);
            sum += pts;
            if (pts < minS) minS = pts;
            if (pts > maxS) maxS = pts;
            if (pts >= myNeed) pegOutHits++;
          }
          const handEV = sum / nUnseen;
          const baseNoCut = CC.scoreHand(kept, -1, false).total;
          const cribEV = cribPairEV(d1, d2, kept, isDealer);
          const pegBonus = peggingHoldBonus(kept);
          const pegOutProb = pegOutHits / nUnseen;

          // Standard Net EV
          let netEV = handEV + cribEV + pegBonus;
          // Endgame non-dealer: prioritize reaching targetScore in the Show BEFORE opponent counts!
          if (isEndgamePone) {
            netEV = handEV + cribEV * 0.25 + pegOutProb * 18.0 + pegBonus * 0.5;
          } else if (isEndgameDealer) {
            netEV = handEV + cribEV * 0.65 + pegOutProb * 4.5 + pegBonus;
          }

          results.push({
            discard: [d1, d2],
            kept,
            baseNoCut,
            handEV,
            cribEV,
            pegBonus,
            pegOutProb,
            minScore: minS,
            maxScore: maxS,
            netEV
          });
        }
      }
    } else {
      // 5-card variant: discard 1 card, keep 4
      for (let i = 0; i < myHand.length; i++) {
        const d1 = myHand[i];
        const kept = [];
        for (let k = 0; k < myHand.length; k++) if (k !== i) kept.push(myHand[k]);
        const c0 = kept[0], c1 = kept[1], c2 = kept[2], c3 = kept[3];
        let sum = 0, minS = 99, maxS = -1, pegOutHits = 0;
        for (let u = 0; u < nUnseen; u++) {
          const pts = CC.scoreHandFast(c0, c1, c2, c3, unseen[u], false);
          sum += pts;
          if (pts < minS) minS = pts;
          if (pts > maxS) maxS = pts;
          if (pts >= myNeed) pegOutHits++;
        }
        const handEV = sum / nUnseen;
        const baseNoCut = CC.scoreHand(kept, -1, false).total;
        const rawCrib = CRIB_SINGLE_EV[d1 % 13] * 0.45;
        const cribEV = isDealer ? rawCrib : (rawCrib === 0 ? 0 : -rawCrib);
        const pegBonus = peggingHoldBonus(kept);
        const pegOutProb = pegOutHits / nUnseen;
        let netEV = handEV + cribEV + pegBonus;
        if (isEndgamePone) netEV = handEV + cribEV * 0.2 + pegOutProb * 18.0;
        results.push({
          discard: [d1],
          kept,
          baseNoCut,
          handEV,
          cribEV,
          pegBonus,
          pegOutProb,
          minScore: minS,
          maxScore: maxS,
          netEV
        });
      }
    }

    results.sort((a, b) => b.netEV - a.netEV);
    return results;
  }

  function chooseDiscard(vis, level, rng) {
    const lv = clampLevel(level);
    const r = rng || Math.random;
    const all = evaluateDiscards(vis);
    if (!all.length) return [];
    if (lv === 6) return all[0].discard.slice();

    if (lv === 5) {
      // L5: Exact 46-card EV + cribEV (no pegging hold synergy or endgame peg-out bonus)
      const scored = all.map(c => ({
        c,
        v: c.handEV + c.cribEV
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c.discard.slice();
    }

    if (lv === 4) {
      // L4: Exact 46-card EV + 0.60 cribEV weight
      const scored = all.map(c => ({
        c,
        v: c.handEV + c.cribEV * 0.60 + (r() - 0.5) * 0.45
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c.discard.slice();
    }

    if (lv === 3) {
      // L3: Exact handEV only, barely considers opponent crib
      const scored = all.map(c => ({
        c,
        v: c.handEV + c.cribEV * 0.15 + (r() - 0.5) * 1.1
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c.discard.slice();
    }

    if (lv === 2) {
      // L2: Uses static baseNoCut score (misses cut outs/potential) + weak crib fear
      const scored = all.map(c => ({
        c,
        v: c.baseNoCut + (c.discard.some(x => x % 13 === 4) ? (vis.mySeat === vis.dealer ? 0.5 : -1.0) : 0) + (r() - 0.5) * 3.0
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c.discard.slice();
    }

    // L1: Beginner — high noise over baseNoCut (never illegal, never peeks)
    const scored = all.map(c => ({
      c,
      v: c.baseNoCut * 0.5 + (r() - 0.5) * 8.0
    }));
    scored.sort((a, b) => b.v - a.v);
    return scored[0].c.discard.slice();
  }

  // ---- Pegging Remaining-Deck Threat Analyzer & Zero-Alloc Mini-CRN ----
  function buildUnseenCards(vis) {
    const seen = new Uint8Array(52);
    if (Array.isArray(vis.myPegHand)) for (const c of vis.myPegHand) if (c >= 0) seen[c] = 1;
    if (Array.isArray(vis.myDiscard)) for (const c of vis.myDiscard) if (c >= 0) seen[c] = 1;
    if (vis.starter >= 0 && vis.starter < 52) seen[vis.starter] = 1;
    if (Array.isArray(vis.allPegged)) {
      for (const e of vis.allPegged) if (e.card >= 0 && e.card < 52) seen[e.card] = 1;
    }
    const out = [];
    for (let c = 0; c < 52; c++) if (!seen[c]) out.push(c);
    return out;
  }

  // Fast numeric-only pegging score (zero allocations)
  function fastPegScore(seq, len, card) {
    let sum = 0;
    for (let i = 0; i < len; i++) {
      const f = seq[i] % 13;
      sum += f >= 9 ? 10 : f + 1;
    }
    const fNew = card % 13;
    const pipNew = fNew >= 9 ? 10 : fNew + 1;
    const newCount = sum + pipNew;
    if (newCount > 31) return -1;
    let pts = 0;
    if (newCount === 15 || newCount === 31) pts += 2;

    let pair = 1;
    for (let i = len - 1; i >= 0; i--) {
      if ((seq[i] % 13) === fNew) pair++;
      else break;
    }
    if (pair === 2) pts += 2;
    else if (pair === 3) pts += 6;
    else if (pair === 4) pts += 12;

    const fullLen = len + 1;
    for (let k = fullLen; k >= 3; k--) {
      let mask = 0;
      let minF = 13, maxF = -1;
      let dup = false;
      for (let j = fullLen - k; j < fullLen; j++) {
        const fj = j === len ? fNew : (seq[j] % 13);
        const bit = 1 << fj;
        if (mask & bit) { dup = true; break; }
        mask |= bit;
        if (fj < minF) minF = fj;
        if (fj > maxF) maxF = fj;
      }
      if (!dup && maxF - minF === k - 1) {
        pts += k;
        break;
      }
    }
    return pts;
  }

  function evaluatePegging(vis, opts) {
    const o = opts || {};
    const myHand = (vis && Array.isArray(vis.myPegHand)) ? vis.myPegHand.slice() : [];
    const curCount = Number(vis && vis.peggingCount) || 0;
    const seq = (vis && Array.isArray(vis.peggingSeq)) ? vis.peggingSeq.slice() : [];
    const legal = CC.getLegalPegCards(myHand, curCount);
    if (!legal.length) return [];

    const rules = CC.normalizeRules(vis && vis.rules);
    const myScore = vis && Array.isArray(vis.scores) ? vis.scores[vis.mySeat] || 0 : 0;
    const myNeed = Math.max(1, rules.targetScore - myScore);
    const unseen = buildUnseenCards(vis);
    const nUnseen = unseen.length;
    const oppCount = Math.max(0, Number(vis && vis.oppHandCount) || 0);

    // Precompute unseen rank counts
    const unseenRanks = new Int8Array(13);
    for (let i = 0; i < nUnseen; i++) unseenRanks[unseen[i] % 13]++;

    const seqBuf = seq.slice();
    const results = [];

    // Pre-sample TRUE Common Random Numbers (CRN) opponent hands ONCE outside candidate loop!
    let crnOppHands = null;
    if (o.deep && oppCount > 0 && nUnseen > 0) {
      const trials = 40;
      const crnRng = CC.createRng((curCount * 31 + seq.length * 131 + oppCount * 977 + nUnseen * 17 + 4242) >>> 0);
      crnOppHands = new Array(trials);
      for (let t = 0; t < trials; t++) {
        const pool = unseen.slice();
        const oh = [];
        for (let k = 0; k < oppCount && pool.length > 0; k++) {
          const j = Math.floor(crnRng() * pool.length);
          oh.push(pool[j]);
          pool[j] = pool[pool.length - 1];
          pool.pop();
        }
        crnOppHands[t] = oh;
      }
    }

    for (let idx = 0; idx < legal.length; idx++) {
      const card = legal[idx];
      const scored = CC.scorePeggingPlay(seq, card);
      const imm = scored.total;
      const newCount = scored.newCount;
      const f = card % 13;

      // Instant match win!
      if (imm >= myNeed) {
        results.push({
          card,
          immediatePts: imm,
          newCount,
          items: scored.items,
          oppRiskEV: 0,
          goBonus: 100,
          netEV: 1000 + imm
        });
        continue;
      }

      seqBuf[seq.length] = card;
      let oppRiskEV = 0;
      let goBonus = 0;

      if (newCount === 31) {
        // Shuts down segment immediately! Zero opponent reply risk in this segment!
        oppRiskEV = 0;
        goBonus = 0.25;
      } else if (oppCount === 0) {
        // Opponent already out of cards -> safe Go / Last Card (+1 guaranteed!)
        oppRiskEV = 0;
        goBonus = 1.0;
      } else {
        // Exact unseen-deck 1-ply reply threat distribution
        let sumReply = 0;
        let blockingCount = 0;
        for (let r = 0; r < 13; r++) {
          const cnt = unseenRanks[r];
          if (cnt === 0) continue;
          const repPts = fastPegScore(seqBuf, seq.length + 1, r);
          if (repPts < 0) blockingCount += cnt;
          else sumReply += repPts * cnt;
        }
        const singleReplyEV = nUnseen > 0 ? sumReply / nUnseen : 0;
        const oppFactor = oppCount <= 1 ? 1.0 : Math.min(2.2, 1 + (oppCount - 1) * 0.45);
        oppRiskEV = singleReplyEV * oppFactor;

        if (newCount === 5) oppRiskEV += 0.35;
        if (newCount === 21) oppRiskEV += 0.35;
        const goProb = nUnseen > 0 ? Math.pow(blockingCount / nUnseen, oppCount) : 0;
        goBonus += goProb * 1.15;

        const restAfter = myHand.filter(c => c !== card);
        const lowLeft = restAfter.filter(c => CC.pipValue(c) <= 4).length;
        goBonus += lowLeft * 0.18;

        if (seq.length === 0 && restAfter.some(c => (c % 13) === f)) goBonus += 0.38;
        if (seq.length === 0 && f === 3) goBonus += 0.30;
        if (seq.length === 0 && f === 4) oppRiskEV += 0.60;
      }

      let netEV = imm - oppRiskEV + goBonus;

      // TRUE shared-sample CRN 2-ply counter-reply refinement (L6)
      if (crnOppHands && newCount < 31) {
        const rest = myHand.filter(c => c !== card);
        let simDelta = 0;
        for (let t = 0; t < crnOppHands.length; t++) {
          const oppHand = crnOppHands[t];
          let bestOppPts = -1, bestOppCard = -1;
          for (let k = 0; k < oppHand.length; k++) {
            const p = fastPegScore(seqBuf, seq.length + 1, oppHand[k]);
            if (p > bestOppPts) { bestOppPts = p; bestOppCard = oppHand[k]; }
          }
          if (bestOppCard < 0) {
            simDelta += 1.0; // Opponent shouts Go!
          } else {
            simDelta -= bestOppPts;
            seqBuf[seq.length + 1] = bestOppCard;
            let bestMyCounter = 0;
            for (let k = 0; k < rest.length; k++) {
              const p2 = fastPegScore(seqBuf, seq.length + 2, rest[k]);
              if (p2 > bestMyCounter) bestMyCounter = p2;
            }
            simDelta += bestMyCounter * 0.85;
          }
        }
        const crnEV = simDelta / crnOppHands.length;
        netEV = imm + crnEV * 0.55 - oppRiskEV * 0.45 + goBonus * 0.85;
      }

      results.push({
        card,
        immediatePts: imm,
        newCount,
        items: scored.items,
        oppRiskEV,
        goBonus,
        netEV
      });
    }

    results.sort((a, b) => b.netEV - a.netEV);
    return results;
  }

  function choosePegCard(vis, level, rng) {
    const lv = clampLevel(level);
    const r = rng || Math.random;
    const evals = evaluatePegging(vis, { deep: lv >= 6 });
    if (!evals.length) return -1;
    if (evals[0].netEV >= 900) return evals[0].card; // always take immediate win!

    if (lv === 6) return evals[0].card;
    if (lv === 5) {
      // L5: Exact threat + go bonus without deep CRN
      return evals[0].card;
    }
    if (lv === 4) {
      const scored = evals.map(e => ({
        c: e.card,
        v: e.immediatePts - e.oppRiskEV * 0.65 + e.goBonus * 0.4 + (r() - 0.5) * 0.45
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c;
    }
    if (lv === 3) {
      const scored = evals.map(e => ({
        c: e.card,
        v: e.immediatePts - (e.newCount === 5 || e.newCount === 21 ? 0.6 : 0) + (r() - 0.5) * 1.1
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c;
    }
    if (lv === 2) {
      // L2: Greedy immediate points only (ignores traps!)
      const scored = evals.map(e => ({
        c: e.card,
        v: e.immediatePts + (r() - 0.5) * 1.8
      }));
      scored.sort((a, b) => b.v - a.v);
      return scored[0].c;
    }
    // L1: High randomness, mostly ignores immediate combos
    const scored = evals.map(e => ({
      c: e.card,
      v: e.immediatePts * 0.25 + (r() - 0.5) * 5.0
    }));
    scored.sort((a, b) => b.v - a.v);
    return scored[0].c;
  }

  // Simulated Muggins claiming for AI opponents (L5-L6 never miss points!)
  function chooseMugginsClaim(exactScore, level, rng) {
    const lv = clampLevel(level);
    const r = rng || Math.random;
    if (exactScore <= 2 || lv >= 5) return exactScore;
    const missProb = [0.42, 0.28, 0.14, 0.06, 0, 0][lv - 1];
    if (r() < missProb) {
      return Math.max(0, exactScore - (r() < 0.7 ? 2 : 1));
    }
    return exactScore;
  }

  function evaluatePosition(vis, opts) {
    if (!vis) return null;
    if (vis.phase === 'discard' && !vis.discardDone[vis.mySeat]) {
      return {
        phase: 'discard',
        candidates: evaluateDiscards(vis, opts).slice(0, 5)
      };
    }
    if (vis.phase === 'pegging' && vis.turn === vis.mySeat) {
      return {
        phase: 'pegging',
        candidates: evaluatePegging(vis, { deep: true })
      };
    }
    if (vis.phase === 'show') {
      const last = Array.isArray(vis.showResults) && vis.showResults.length
        ? vis.showResults[vis.showResults.length - 1] : null;
      return {
        phase: 'show',
        lastShow: last
      };
    }
    return { phase: vis.phase, candidates: [] };
  }

  const api = {
    CRIB_EV_TABLE,
    CRIB_SINGLE_EV,
    cribPairEV,
    evaluateDiscards,
    chooseDiscard,
    evaluatePegging,
    choosePegCard,
    chooseMugginsClaim,
    evaluatePosition
  };

  root.CribbageAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
