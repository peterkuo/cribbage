// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants — require 12/12 KILLED)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const coreSrc = readFileSync('cribbage-core.js', 'utf8');

function loadMutant(patch) {
  const mutated = patch(coreSrc);
  assert.notEqual(mutated, coreSrc, 'Mutant patch did not match source!');
  const sandbox = { PokerCards: PC, module: { exports: {} }, console, Uint32Array, Int8Array, Set, Map, Math, Date, JSON, Array, Object, Number, String, Boolean };
  sandbox.globalThis = sandbox;
  runInNewContext(mutated, sandbox);
  return sandbox.CribbageCore;
}

function p(s) { return PC.parseCard(s); }

const mutants = [
  ['M1: 15s scored as +1 instead of +2',
    s => s.replace('fifteens += 2;', 'fifteens += 1;'),
    C => assert.equal(C.scoreHand([p('C5'), p('D5'), p('S5'), p('HJ')], p('H5'), false).total, 29)],
  ['M2: Crib allows 4-card flush',
    s => s.replace('else if (!isCrib) {', 'else if (true) {'),
    C => assert.equal(C.scoreHand([p('H2'), p('H4'), p('H6'), p('H9')], p('CK'), true).total, 4)],
  ['M3: His Nobs checks starter instead of hand',
    s => s.replace('const nobCard = handCards.find(c => faceOf(c) === 10 && suitOf(c) === ss);', 'const nobCard = all.find(c => faceOf(c) === 10 && suitOf(c) === ss);'),
    C => assert.equal(C.scoreHand([p('C2'), p('D4'), p('H6'), p('S8')], p('HJ'), false).total, 0)],
  ['M4: Double run multiplicity ignored (mult = 1)',
    s => s.replace('mult *= rankCounts[r];', 'mult = 1;'),
    C => assert.equal(C.scoreHand([p('C4'), p('D4'), p('S5'), p('H6')], p('C5'), false).total, 24)],
  ['M5: 31 scored as +1 instead of +2',
    s => s.replace("else if (newCount === 31) {\n      total += 2;", "else if (newCount === 31) {\n      total += 1;"),
    C => assert.equal(C.scorePeggingPlay([p('C7'), p('D4'), p('HK')], p('S10')).total, 2)],
  ['M6: Pegging runs ignore unordered cards',
    s => s.replace('if (!dup && (maxF - minF === k - 1)) {', 'if (false && !dup && (maxF - minF === k - 1)) {'),
    C => assert.equal(C.scorePeggingPlay([p('C4'), p('D6'), p('S3')], p('H5')).total, 4)],
  ['M7: Pegging trips scored as +4 instead of +6',
    s => s.replace("else if (pairCount === 3) { total += 6;", "else if (pairCount === 3) { total += 4;"),
    C => assert.equal(C.scorePeggingPlay([p('C4'), p('D4')], p('H4')).total, 6)],
  ['M8: His Heels removed on Jack starter',
    s => s.replace('if (faceOf(starterCard) === 10) {', 'if (faceOf(starterCard) === 99) {'),
    C => {
      let st = C.startNewRound(null, { presetHands: [[p('C2'), p('C3'), p('C4'), p('C5'), p('C6'), p('C7')], [p('D2'), p('D3'), p('D4'), p('D5'), p('D6'), p('D7')]], presetStarter: p('HJ'), dealer: 1 });
      st = C.submitDiscard(st, 0, [p('C6'), p('C7')]).state;
      st = C.submitDiscard(st, 1, [p('D6'), p('D7')]).state;
      assert.equal(st.scores[1], 2);
    }],
  ['M9: Immediate win lock disabled',
    s => s.replace('if (state.scores[seat] >= state.rules.targetScore) {', 'if (false) {'),
    C => {
      const st = C.startNewRound(null, { initialScores: [120, 100], dealer: 1, presetHands: [[p('C5'), p('D5'), p('S5'), p('HJ'), p('C2'), p('D3')], [p('H2'), p('H4'), p('H6'), p('H8'), p('S2'), p('S3')]], presetStarter: p('H5') });
      let s2 = C.submitDiscard(st, 0, [p('C2'), p('D3')]).state;
      s2 = C.submitDiscard(s2, 1, [p('S2'), p('S3')]).state;
      s2.phase = 'show'; s2.showStage = 1;
      assert.equal(C.scoreShowStep(s2).state.phase, 'match_over');
    }],
  ['M10: Opponent hand leaked in visibleState',
    s => s.replace('viewerSeat === 1 || canSeeAll ? state.hands[1].slice() : state.hands[1].map(() => -1)', 'state.hands[1].slice()'),
    C => {
      const st = C.startNewRound(null, { seed: 42 });
      assert.ok(C.getVisibleState(st, 0).hands[1].every(x => x === -1));
    }],
  ['M11: Skunk threshold off-by-one (<90 instead of <91)',
    s => s.replace('return { skunk: 91, doubleSkunk: 61 };', 'return { skunk: 90, doubleSkunk: 61 };'),
    C => assert.equal(C.getSkunkLevel(121, 90, { targetScore: 121, skunk: true }), 1)],
  ['M12: Negative zero reintroduced in safeNegZero',
    s => s.replace('function safeNegZero(n) { return n === 0 ? 0 : -n; }', 'function safeNegZero(n) { return -n; }'),
    C => assert.equal(Object.is(C.safeNegZero(0), -0), false)]
];

let killed = 0;
for (const [name, patch, check] of mutants) {
  const M = loadMutant(patch);
  let survived = false;
  try { check(M); survived = true; } catch { /* KILLED as expected! */ }
  assert.equal(survived, false, `SURVIVED: ${name}`);
  killed++;
}

console.log(`PASS Gate 4 Mutation Testing: ${killed}/${mutants.length} (100%) P0/P1 mutants KILLED`);
