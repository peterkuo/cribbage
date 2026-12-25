// Gate 3: L1–L6 Duplicate-Seated Calibration & Tactical Puzzle Regression
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CC = require('../cribbage-core.js');
const CA = require('../cribbage-ai.js');

const PAIRS = 400; // 400 duplicate deals => 800 rounds per adjacent level pair!
const rules = { targetScore: 121, variant: 'six', muggins: false, skunk: true };
const latencies = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };

function playDuplicateRound(seed, dealer, seat0Lv, seat1Lv, rng) {
  let st = CC.startNewRound(null, { rules, dealer, initialScores: [0, 0], seed, freshMatch: true });
  // Discard
  for (const s of [0, 1]) {
    const lv = s === 0 ? seat0Lv : seat1Lv;
    const vis = CC.getVisibleState(st, s);
    const t0 = performance.now();
    const drop = CA.chooseDiscard(vis, lv, rng);
    latencies[lv].push(performance.now() - t0);
    const r = CC.submitDiscard(st, s, drop);
    assert.ok(r.ok, `Illegal discard by L${lv}: ${r.error}`);
    st = r.state;
  }
  // Pegging
  let safety = 0;
  while (st.phase === 'pegging' && safety++ < 60) {
    const s = st.turn;
    const lv = s === 0 ? seat0Lv : seat1Lv;
    const vis = CC.getVisibleState(st, s);
    const t0 = performance.now();
    const card = CA.choosePegCard(vis, lv, rng);
    latencies[lv].push(performance.now() - t0);
    if (card < 0) {
      const r = CC.callGo(st, s);
      assert.ok(r.ok, `Illegal Go by L${lv}`);
      st = r.state;
    } else {
      assert.ok(st.peggingCount + CC.pipValue(card) <= 31, `L${lv} exceeded 31!`);
      const r = CC.playPegCard(st, s, card);
      assert.ok(r.ok, `Illegal peg play by L${lv}`);
      st = r.state;
    }
  }
  // Show all 3 hands (no early win cutoff so raw EV delta is pure!)
  while (st.phase === 'show') {
    const r = CC.scoreShowStep(st);
    assert.ok(r.ok);
    st = r.state;
  }
  return st.scores[0] - st.scores[1];
}

function p95(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

// Adjacent pairwise duplicate calibration: hi vs lo (swap dealer so deal+position luck cancels!)
console.log(`Cribbage L1–L6 Duplicate Calibration (${PAIRS} pairs = ${PAIRS * 2} rounds per adjacent pair):`);
for (let lo = 1; lo <= 5; lo++) {
  const hi = lo + 1;
  const rng = CC.createRng(10000 + lo * 777);
  let totalDelta = 0, wins = 0;
  for (let i = 0; i < PAIRS; i++) {
    const seed = 40000 + lo * 1000 + i;
    const d1 = playDuplicateRound(seed, 1, hi, lo, rng); // hi is pone (seat 0), lo is dealer (seat 1)
    const d2 = -playDuplicateRound(seed, 1, lo, hi, rng); // hi is dealer (seat 1), lo is pone (seat 0) — exact swapped duplicate!
    const pairDiff = d1 + d2;
    totalDelta += pairDiff;
    if (pairDiff > 0) wins++;
  }
  const avgDiffPerRound = totalDelta / (PAIRS * 2);
  const winPct = (wins / PAIRS) * 100;
  console.log(`  L${hi} vs L${lo}: avgDelta=${avgDiffPerRound >= 0 ? '+' : ''}${avgDiffPerRound.toFixed(2)} pts/round | dupWin=${winPct.toFixed(1)}%`);
  assert.ok(avgDiffPerRound > 0, `Monotonicity failed: L${hi} must beat L${lo} (got ${avgDiffPerRound.toFixed(2)})`);
}

// Latency checks
for (let lv = 1; lv <= 6; lv++) {
  const p = p95(latencies[lv]);
  const cap = lv === 6 ? 1000 : 400;
  console.log(`  L${lv} P95=${p.toFixed(2)}ms (cap ${cap}ms)`);
  assert.ok(p <= cap, `L${lv} exceeded latency cap: ${p.toFixed(2)}ms > ${cap}ms`);
}

// Tactical Puzzle Regression checks (all 10 preset puzzles!)
assert.equal(CC.PRESET_PUZZLES.length, 10, 'Must have exactly 10 classic puzzles');
for (const pz of CC.PRESET_PUZZLES) {
  const loaded = CC.createPuzzleState(pz.id);
  assert.ok(loaded, `Failed to load puzzle ${pz.id}`);
  if (pz.kind === 'counting') {
    const info = CC.currentShowStepInfo(loaded.state);
    const ex = CC.scoreHand(info.cards, loaded.state.starter, info.isCrib).total;
    assert.equal(ex, pz.answerScore, `Puzzle ${pz.id} score mismatch`);
  } else if (pz.id === 'discard-double-5') {
    const drop = CA.chooseDiscard(CC.getVisibleState(loaded.state, 0), 6);
    assert.ok(!drop.every(c => CC.faceOf(c) === 4), 'L6 MUST NEVER throw double 5s to opponent crib!');
  } else if (pz.id === 'discard-keep-run') {
    const drop = CA.chooseDiscard(CC.getVisibleState(loaded.state, 0), 6);
    const codes = drop.map(CC.cardCode).sort().join(',');
    assert.equal(codes, 'CK,D9', `Expected L6 to keep 4-4-5-6 and drop CK,D9, got ${codes}`);
  } else if (pz.id === 'peg-lead-safe') {
    const card = CA.choosePegCard(CC.getVisibleState(loaded.state, 0), 6);
    assert.notEqual(CC.faceOf(card), 4, 'L6 MUST NEVER lead a 5!');
  } else if (pz.id === 'peg-triple-run') {
    const card = CA.choosePegCard(CC.getVisibleState(loaded.state, 0), 6);
    assert.equal(CC.cardCode(card), 'H5', 'L6 MUST play H5 to complete unordered 4-card run (+4)!');
  } else if (pz.id === 'peg-31-finish') {
    const card = CA.choosePegCard(CC.getVisibleState(loaded.state, 0), 6);
    assert.equal(CC.cardCode(card), 'S10', 'L6 MUST play S10 to score 31 (+2)!');
  }
}

console.log('PASS Gate 3 Calibration & Tactics: L1<L2<L3<L4<L5<L6 strictly monotonic, 0 illegal plays, latency OK, 10/10 puzzles verified');
