// Gate 1: Independent Reference Model Differential Test (zero shared scoring code with cribbage-core.js)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CC = require('../cribbage-core.js');

// ---- Completely Independent Reference Scorer ----
const refSuit = c => Math.floor(c / 13);
const refFace = c => c % 13;
const refPip = c => Math.min(10, (c % 13) + 1);

function refScoreHand(hand, starter, isCrib) {
  const all = starter >= 0 ? [...hand, starter] : [...hand];
  let pts = 0;

  // Fifteens via recursive subset enumeration
  function dfs(i, sum, picked) {
    if (i === all.length) {
      if (picked >= 2 && sum === 15) pts += 2;
      return;
    }
    dfs(i + 1, sum, picked);
    dfs(i + 1, sum + refPip(all[i]), picked + 1);
  }
  dfs(0, 0, 0);

  // Pairs via frequency n*(n-1)
  const counts = Array(13).fill(0);
  for (const c of all) counts[refFace(c)]++;
  for (const k of counts) pts += k * (k - 1); // C(k,2)*2 == k*(k-1)

  // Runs via maximal contiguous blocks
  let i = 0;
  while (i < 13) {
    if (counts[i] === 0) { i++; continue; }
    let j = i;
    let mult = 1;
    while (j < 13 && counts[j] > 0) { mult *= counts[j]; j++; }
    if (j - i >= 3) pts += (j - i) * mult;
    i = j;
  }

  // Flush (only 4-card hand)
  if (hand.length === 4) {
    const firstSuit = refSuit(hand[0]);
    if (hand.every(c => refSuit(c) === firstSuit)) {
      if (starter >= 0 && refSuit(starter) === firstSuit) pts += 5;
      else if (!isCrib) pts += 4;
    }
  }

  // His Nobs (Jack in hand matching starter suit)
  if (starter >= 0) {
    for (const c of hand) {
      if (refFace(c) === 10 && refSuit(c) === refSuit(starter)) { pts += 1; break; }
    }
  }
  return pts;
}

function refScorePeg(seq, card) {
  const sum = seq.reduce((a, c) => a + refPip(c), 0) + refPip(card);
  if (sum > 31) return null;
  let pts = 0;
  if (sum === 15 || sum === 31) pts += 2;
  const full = [...seq, card];
  let same = 1;
  for (let i = full.length - 2; i >= 0; i--) {
    if (refFace(full[i]) === refFace(card)) same++;
    else break;
  }
  if (same === 2) pts += 2;
  else if (same === 3) pts += 6;
  else if (same === 4) pts += 12;

  for (let len = full.length; len >= 3; len--) {
    const slice = full.slice(full.length - len).map(refFace).sort((a, b) => a - b);
    let ok = true;
    for (let k = 1; k < slice.length; k++) {
      if (slice[k] !== slice[k - 1] + 1) { ok = false; break; }
    }
    if (ok) { pts += len; break; }
  }
  return { total: pts, newCount: sum };
}

// 1. Classic landmark hands
const p = s => CC.parseCard(s);
assert.equal(CC.scoreHand([p('C5'), p('D5'), p('S5'), p('HJ')], p('H5'), false).total, 29, '29 hand!');
assert.equal(CC.scoreHand([p('C5'), p('D5'), p('S5'), p('H5')], p('H10'), false).total, 28, '28 hand!');
assert.equal(CC.scoreHand([p('C4'), p('D4'), p('S5'), p('H6')], p('C5'), false).total, 24, '24 double-double run!');
assert.equal(CC.scoreHand([p('C7'), p('D7'), p('S8'), p('H8')], p('C9'), false).total, 24, '24 77889!');
assert.equal(CC.scoreHand([p('C2'), p('D4'), p('H6'), p('S8')], p('CK'), false).total, 0, 'Zero hand (19)!');
assert.equal(CC.scoreHand([p('H2'), p('H4'), p('H6'), p('H9')], p('CK'), true).total, 4, 'Crib 4-flush must NOT score flush');
assert.equal(CC.scoreHand([p('H2'), p('H4'), p('H6'), p('H9')], p('HK'), true).total, 9, 'Crib 5-flush MUST score +5');
assert.equal(CC.scoreHand([p('H2'), p('H4'), p('H6'), p('H9')], p('CK'), false).total, 8, 'Hand 4-flush MUST score +4');
assert.equal(CC.scoreHand([p('C2'), p('D4'), p('H6'), p('S8')], p('HJ'), false).total, 0, 'Starter J is NOT His Nobs');
// Verify 19 is mathematically unreachable across 4,000 random hands
const rng = CC.createRng(20261225);
for (let t = 0; t < 4000; t++) {
  const deck = CC.shuffleDeck(CC.buildDeck(), rng);
  const hand = deck.slice(0, 4);
  const st = deck[4];
  const isCrib = t % 3 === 0;
  const exp = refScoreHand(hand, st, isCrib);
  const got = CC.scoreHand(hand, st, isCrib).total;
  const fast = CC.scoreHandFast(hand[0], hand[1], hand[2], hand[3], st, isCrib);
  assert.equal(got, exp, `scoreHand mismatch trial ${t}`);
  assert.equal(fast, exp, `scoreHandFast mismatch trial ${t}`);
  assert.notEqual(got, 19, 'Score 19 must be impossible in Cribbage!');
  assert.notEqual(got, 25, 'Score 25 must be impossible in Cribbage!');
  assert.notEqual(got, 26, 'Score 26 must be impossible in Cribbage!');
  assert.notEqual(got, 27, 'Score 27 must be impossible in Cribbage!');
}

// 2. Pegging differential fuzz (2,000 random sequences + edge cases)
assert.equal(CC.scorePeggingPlay([p('C4'), p('D6'), p('S3')], p('H5')).total, 4, 'Unordered run of 4!');
assert.equal(CC.scorePeggingPlay([p('C4'), p('D2'), p('S3'), p('H4')], p('C4')).total, 2, '4-2-3-4-4 = pair only, no run!');
assert.equal(CC.scorePeggingPlay([p('C7'), p('D4'), p('HK')], p('S10')).total, 2, '31 gives +2 only!');
assert.equal(CC.scorePeggingPlay([p('C5'), p('D5'), p('H5')], p('S5')).total, 12, 'Four of a kind = +12!');
assert.equal(CC.scorePeggingPlay([p('CK'), p('CQ'), p('CJ')], p('C10')), null, 'Exceeds 31 must return null!');
assert.equal(CC.scorePeggingPlay([p('CK'), p('CA')], p('C2')).total, 0, 'K-A-2 wraparound is NOT a run!');

for (let t = 0; t < 2000; t++) {
  const deck = CC.shuffleDeck(CC.buildDeck(), rng);
  const seq = [];
  let sum = 0;
  for (let k = 0; k < 8; k++) {
    const c = deck[k];
    const r = refScorePeg(seq, c);
    const g = CC.scorePeggingPlay(seq, c);
    if (r === null) {
      assert.equal(g, null);
    } else {
      assert.ok(g);
      assert.equal(g.total, r.total, `Pegging score mismatch on trial ${t}`);
      assert.equal(g.newCount, r.newCount);
      seq.push(c);
      sum = r.newCount;
      if (sum === 31) break;
    }
  }
}

// 3. Full multi-round game differential (both 6-card 121 and 5-card 61 + Muggins + immediate win!)
let completedSix = 0, completedFive = 0, heelsCount = 0;
for (const cfg of [{ variant: 'six', targetScore: 121, muggins: false }, { variant: 'five', targetScore: 61, muggins: true }]) {
  for (let g = 0; g < 60; g++) {
    let st = CC.startNewRound(null, { rules: cfg, seed: 5000 + g, freshMatch: true });
    let safety = 0;
    while (st.phase !== 'match_over' && safety++ < 400) {
      if (st.phase === 'discard') {
        const n = CC.discardCountFor(cfg);
        for (const seat of [0, 1]) {
          if (!st.discardDone[seat]) {
            const res = CC.submitDiscard(st, seat, st.hands[seat].slice(0, n));
            assert.ok(res.ok);
            st = res.state;
          }
        }
        if (st.hisHeels) heelsCount++;
      } else if (st.phase === 'pegging') {
        const seat = st.turn;
        const legal = CC.getLegalPegCards(st.pegHands[seat], st.peggingCount);
        if (legal.length) {
          const res = CC.playPegCard(st, seat, legal[0]);
          assert.ok(res.ok);
          st = res.state;
        } else {
          const res = CC.callGo(st, seat);
          assert.ok(res.ok);
          st = res.state;
        }
      } else if (st.phase === 'show') {
        const info = CC.currentShowStepInfo(st);
        const exact = refScoreHand(info.cards, st.starter, info.isCrib);
        const claimed = cfg.muggins && exact > 2 && g % 3 === 0 ? exact - 2 : exact;
        const res = CC.scoreShowStep(st, cfg.muggins ? { claimedScore: claimed } : undefined);
        assert.ok(res.ok);
        assert.equal(res.entry.exactTotal, exact, 'Show exact score mismatch!');
        if (cfg.muggins && claimed < exact) {
          assert.equal(res.entry.mugginsAwarded, exact - claimed);
        }
        st = res.state;
      } else if (st.phase === 'round_over') {
        st = CC.startNewRound(st, { rules: cfg, seed: 9000 + g * 31 + safety, freshMatch: false });
      }
    }
    assert.equal(st.phase, 'match_over', `Game did not terminate (${cfg.variant} #${g})`);
    assert.ok(st.scores[st.winner] === cfg.targetScore);
    if (cfg.variant === 'six') completedSix++;
    else completedFive++;
  }
}

console.log(`PASS Gate 1 Differential: 4000 hands (29/28/24/0/Crib-flush verified), 2000 pegging seqs, ${completedSix}×6-card(121) + ${completedFive}×5-card(61+Muggins) full matches, His Heels=${heelsCount}`);
