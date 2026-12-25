// Gate 2: Property-Based Invariants, Zero-Leak AI Visibility, SHA-256 Commit-Reveal & Record Round-Trip
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CC = require('../cribbage-core.js');
const CA = require('../cribbage-ai.js');

// 1. Verify pure-JS sync SHA-256 matches Node crypto across test vectors
for (const s of ['', 'abc', 'CRIB-COMMIT-v1|4,17|nonce123', '克里比奇29分']) {
  const expected = createHash('sha256').update(s, 'utf8').digest('hex');
  assert.equal(CC.sha256Sync(s), expected, 'SHA-256 mismatch for: ' + s);
}

// 2. Commit-Reveal binding & order invariance
const c1 = CC.createCribCommit([17, 4], 'abc');
assert.equal(CC.verifyCribCommit(c1.hash, [4, 17], 'abc'), true);
assert.equal(CC.verifyCribCommit(c1.hash, [4, 18], 'abc'), false);
assert.equal(CC.verifyCribCommit(c1.hash, [4, 17], 'abd'), false);

// 3. Card conservation, immediate win lock, and zero-peek AI visibility across 200 rounds
for (let i = 0; i < 200; i++) {
  const variant = i % 4 === 0 ? 'five' : 'six';
  const rules = { variant, targetScore: 121, muggins: false, skunk: true };
  let st = CC.startNewRound(null, { rules, seed: 3000 + i, freshMatch: true });
  const need = CC.discardCountFor(rules);
  const allDealt = [...st.hands[0], ...st.hands[1], ...st.deck];
  assert.equal(allDealt.length, 52, 'Deck size must be 52');
  assert.equal(new Set(allDealt).size, 52, 'No duplicate cards in deal+deck');

  // Check strict visibility isolation during discard phase
  const vis0 = CC.getVisibleState(st, 0);
  const vis1 = CC.getVisibleState(st, 1);
  assert.ok(vis0.hands[1].every(x => x === -1), 'Seat 0 must NOT see Seat 1 hand!');
  assert.ok(vis1.hands[0].every(x => x === -1), 'Seat 1 must NOT see Seat 0 hand!');
  assert.equal(vis0.starter, -1, 'Starter must be hidden before cut!');
  assert.equal(Object.hasOwn(vis0, 'deck'), false, 'Deck must NOT leak into visibleState!');

  // Discard via AI using ONLY visibleState
  const d0 = CA.chooseDiscard(vis0, 6);
  const d1 = CA.chooseDiscard(vis1, 6);
  assert.equal(d0.length, need);
  assert.equal(d1.length, need);

  st = CC.submitDiscard(st, 0, d0).state;
  const visMid = CC.getVisibleState(st, 1);
  assert.ok(visMid.crib.every(x => x === -1), 'Seat 1 must NOT see Seat 0 crib discard!');
  st = CC.submitDiscard(st, 1, d1).state;

  // Conservation after discard & starter cut
  const pool = [...st.origHands[0], ...st.origHands[1], ...st.crib, st.starter, ...st.deck];
  assert.equal(pool.length, 52, 'Conservation broken after cut!');
  assert.equal(new Set(pool).size, 52, 'Duplicate card after cut!');

  // Check negative zero guard
  assert.equal(Object.is(CC.safeNegZero(0), -0), false, 'safeNegZero(0) must be +0, never -0');
  assert.equal(CC.safeNegZero(5), -5);

  // Pegging with AI visibility isolation & non-negative score monotonicity
  let prev0 = st.scores[0], prev1 = st.scores[1];
  let safety = 0;
  while (st.phase === 'pegging' && safety++ < 80) {
    const seat = st.turn;
    const vis = CC.getVisibleState(st, seat);
    assert.ok(vis.pegHands[1 - seat].every(x => x === -1), 'Opponent peg hand leaked!');
    assert.ok(vis.crib.every(x => x === -1), 'Crib leaked during pegging!');
    const card = CA.choosePegCard(vis, 6);
    if (card < 0) st = CC.callGo(st, seat).state;
    else {
      assert.ok(st.peggingCount + CC.pipValue(card) <= 31, 'AI picked card exceeding 31!');
      st = CC.playPegCard(st, seat, card).state;
    }
    assert.ok(st.scores[0] >= prev0 && st.scores[1] >= prev1, 'Scores must never decrease!');
    prev0 = st.scores[0]; prev1 = st.scores[1];
  }

  // Test CRIBBAGE-RECORD v1 export/import round-trip!
  const rec = CC.exportRecord(st);
  assert.ok(rec.startsWith('CRIBBAGE-RECORD v1'));
  const imp = CC.importRecord(rec);
  assert.equal(imp.ok, true, `Record restore failed on round ${i}: ${imp.error}`);
  assert.deepEqual(imp.state.scores, st.scores, `Restored scores mismatch on round ${i}`);
  assert.equal(imp.state.phase, st.phase, `Restored phase mismatch on round ${i}`);
  assert.equal(imp.state.starter, st.starter);
}

// 4. Immediate win lock during Show: Pone pegs out at 121 -> Dealer 29-pt hand NEVER counted!
const stWin = CC.startNewRound(null, {
  rules: { targetScore: 121, variant: 'six', muggins: false, skunk: true },
  dealer: 1,
  initialScores: [118, 120],
  presetHands: [
    [CC.parseCard('C5'), CC.parseCard('D5'), CC.parseCard('S5'), CC.parseCard('HJ'), CC.parseCard('C2'), CC.parseCard('D3')],
    [CC.parseCard('H2'), CC.parseCard('H4'), CC.parseCard('H6'), CC.parseCard('H8'), CC.parseCard('S2'), CC.parseCard('S3')]
  ],
  presetStarter: CC.parseCard('H5'),
  freshMatch: true
});
let sw = CC.submitDiscard(stWin, 0, [CC.parseCard('C2'), CC.parseCard('D3')]).state;
sw = CC.submitDiscard(sw, 1, [CC.parseCard('S2'), CC.parseCard('S3')]).state;
sw.phase = 'show'; sw.showStage = 1;
const rWin = CC.scoreShowStep(sw);
assert.equal(rWin.won, true);
assert.equal(rWin.state.phase, 'match_over');
assert.equal(rWin.state.winner, 0, 'Pone MUST win immediately before dealer counts!');
assert.equal(rWin.state.scores[1], 120, 'Dealer must stay frozen at 120!');

// 5. Skunk & Double Skunk thresholds
assert.equal(CC.getSkunkLevel(121, 91, { targetScore: 121, skunk: true }), 0);
assert.equal(CC.getSkunkLevel(121, 90, { targetScore: 121, skunk: true }), 1);
assert.equal(CC.getSkunkLevel(121, 61, { targetScore: 121, skunk: true }), 1);
assert.equal(CC.getSkunkLevel(121, 60, { targetScore: 121, skunk: true }), 2);
assert.equal(CC.getSkunkLevel(61, 45, { targetScore: 61, skunk: true }), 1);
assert.equal(CC.getSkunkLevel(61, 30, { targetScore: 61, skunk: true }), 2);

console.log('PASS Gate 2 Properties: SHA-256 verified, 200×52-card conservation, zero-peek AI isolation, CRIBBAGE-RECORD v1 round-trip, immediate win lock, Skunk thresholds, -0 guard');
