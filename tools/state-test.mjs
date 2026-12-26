/**
 * 1,000-game headless state-machine stress test for Cribbage Classic.
 * Covers KNOWN_BUGS.md #1~#25 via shared-invariants.mjs plus Cribbage-specific
 * card bijection, pegging count, serialization, P2P/spectator isolation, and edge cases.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const CC = require('../cribbage-core.js');
const CA = require('../cribbage-ai.js');
const P2P = require('../p2p-net.js');

function collectDeckPartition(state) {
  const bothDiscarded = Boolean(state.discardDone[0] && state.discardDone[1]);
  const cards = [];
  if (!bothDiscarded) {
    cards.push(...state.hands[0], ...state.hands[1]);
    if (state.discardDone[0]) cards.push(...state.discards[0]);
    if (state.discardDone[1]) cards.push(...state.discards[1]);
  } else {
    cards.push(...state.origHands[0], ...state.origHands[1], ...state.crib);
    if (state.starter >= 0) cards.push(state.starter);
  }
  cards.push(...state.deck);
  return cards;
}

function assertIsolation(state) {
  const canSeeAll = state.phase === 'round_over' || state.phase === 'match_over';
  const showStage = state.showStage || 0;
  const canSeeCrib = canSeeAll || (state.phase === 'show' && showStage >= 3);
  const pone = 1 - state.dealer;

  for (const viewer of [0, 1, -1]) {
    const safe = CC.sanitizeStateForPlayer(state, viewer);
    assert.deepEqual(safe.deck, [], `deck leaked to viewer ${viewer}`);
    assert.equal(safe.deckCount, state.deck.length, 'deckCount mismatch');
    assert.deepEqual(safe.dealCards, [[], []], `dealCards leaked to viewer ${viewer}`);
    assert.deepEqual(safe.discardNonces, [null, null], `discardNonces leaked to viewer ${viewer}`);
    assert.equal(safe.seed, 0, `seed leaked to viewer ${viewer}`);
    assert.equal(safe.presetStarter, -1, `presetStarter leaked to viewer ${viewer}`);
    assert.deepEqual(safe.processedReqIds, [], `processedReqIds leaked to viewer ${viewer}`);
    assert.equal(safe.pendingClaim, null, `pendingClaim leaked to viewer ${viewer}`);

    if (!canSeeAll) {
      for (const s of [0, 1]) {
        if (s !== viewer) {
          assert.ok(safe.hands[s].every(c => c === -1), `hands[${s}] leaked to viewer ${viewer}`);
          assert.ok(safe.pegHands[s].every(c => c === -1), `pegHands[${s}] leaked to viewer ${viewer}`);
        }
        const origVisible = s === viewer || (state.phase === 'show' && ((pone === s && showStage >= 1) || (state.dealer === s && showStage >= 2)));
        if (!origVisible) {
          assert.deepEqual(safe.origHands[s], [], `origHands[${s}] leaked to viewer ${viewer}`);
        }
      }
    }
    if (!canSeeCrib) {
      assert.ok(safe.crib.every(c => c === -1), `crib leaked to viewer ${viewer}`);
      for (const s of [0, 1]) {
        if (s !== viewer) {
          assert.deepEqual(safe.discards[s], [], `discards[${s}] leaked to viewer ${viewer}`);
        }
      }
      for (const entry of safe.actionLog) {
        if (entry.type === 'discard' && entry.seat !== viewer) {
          assert.deepEqual(entry.cards, [], `actionLog discard leaked to viewer ${viewer}`);
        }
      }
    }
  }

  // Spectator wire envelope filter must also strip proof & keep crib empty before reveal
  const specMsg = P2P.filterForSpectator({
    type: 'state_sync',
    state,
    proof: { secretKey: 'must_strip' },
    sraBundle: { secret: 'must_strip' }
  });
  assert.ok(specMsg && specMsg.state);
  assert.deepEqual(specMsg.state.deck, []);
  assert.deepEqual(specMsg.state.dealCards, [[], []]);
  assert.deepEqual(specMsg.state.discardNonces, [null, null]);
  assert.equal(specMsg.state.seed, 0);
  assert.equal(specMsg.state.presetStarter, -1);
  if (!canSeeCrib) {
    assert.deepEqual(specMsg.state.crib, []);
    assert.deepEqual(specMsg.state.discards, [[], []]);
  }
  if (!canSeeAll) {
    assert.equal(Object.hasOwn(specMsg, 'proof'), false);
    assert.equal(Object.hasOwn(specMsg, 'sraBundle'), false);
  }
}

const adapter = {
  createGame(seed) {
    const configs = [
      { variant: 'six', targetScore: 121, muggins: false, skunk: true },
      { variant: 'five', targetScore: 61, muggins: false, skunk: true },
      { variant: 'six', targetScore: 61, muggins: true, skunk: true },
      { variant: 'five', targetScore: 121, muggins: true, skunk: true }
    ];
    const rules = configs[seed % configs.length];
    return CC.startNewRound(null, { rules, seed, freshMatch: true });
  },

  isGameOver(state) {
    return state.phase === 'match_over';
  },

  getTotalResources(state) {
    return collectDeckPartition(state).length;
  },

  getCurrentActor(state) {
    if (state.phase === 'discard') {
      if (!state.discardDone[0]) return 0;
      return 1;
    }
    if (state.phase === 'pegging') return state.turn;
    if (state.phase === 'show') return CC.currentShowStepInfo(state)?.seat ?? state.dealer;
    return 1 - state.dealer;
  },

  generateRandomAction(state, actorId, rngSeed) {
    const rng = CC.createRng(rngSeed);
    if (state.phase === 'discard') {
      const need = CC.discardCountFor(state.rules);
      if (rng() < 0.15) {
        const vis = CC.getVisibleState(state, actorId);
        const cards = CA.chooseDiscard(vis, 3, rng);
        return { type: 'discard', seat: actorId, cards };
      }
      const pool = state.hands[actorId].slice();
      const cards = [];
      for (let i = 0; i < need; i++) {
        const idx = Math.floor(rng() * pool.length);
        cards.push(pool.splice(idx, 1)[0]);
      }
      return { type: 'discard', seat: actorId, cards };
    }
    if (state.phase === 'pegging') {
      const legal = CC.getLegalPegCards(state.pegHands[actorId], state.peggingCount);
      if (!legal.length) return { type: 'go', seat: actorId };
      if (rng() < 0.15) {
        const vis = CC.getVisibleState(state, actorId);
        const card = CA.choosePegCard(vis, 3, rng);
        return card >= 0 ? { type: 'peg', seat: actorId, card } : { type: 'go', seat: actorId };
      }
      return { type: 'peg', seat: actorId, card: legal[Math.floor(rng() * legal.length)] };
    }
    if (state.phase === 'show') {
      if (state.rules.muggins && rng() < 0.5) {
        const info = CC.currentShowStepInfo(state);
        const exact = CC.scoreHand(info.cards, state.starter, info.isCrib).total;
        const r = rng();
        const claimedScore = r < 0.35 ? Math.max(0, exact - 2) : (r < 0.7 ? Math.min(29, exact + 2) : 0);
        return { type: 'show', seat: actorId, claimedScore };
      }
      return { type: 'show', seat: actorId };
    }
    if (state.phase === 'round_over') {
      return { type: 'next_round', seed: rngSeed + 7919 };
    }
    throw new Error(`Unexpected phase for action: ${state.phase}`);
  },

  applyAction(state, action) {
    const res = CC.applyAction(state, action);
    assert.equal(res.ok, true, `applyAction failed: ${res.error} on ${JSON.stringify(action)}`);
    return res.state;
  },

  simulateReconnectTakeover(state) {
    return CC.bumpControllerEpoch(state);
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    return CC.sanitizeStateForPlayer(state, actorId);
  },

  deriveUIState(state, actorId) {
    const vis = CC.getVisibleState(state, actorId);
    const tracker = CC.buildTrackerMap(vis);
    assert.equal(tracker.status.length, 52);
    return { vis, tracker };
  },

  checkCustomInvariants(state) {
    // 52-card exact bijection
    const partition = collectDeckPartition(state);
    assert.equal(partition.length, 52, 'Card count must stay 52');
    assert.equal(new Set(partition).size, 52, 'Duplicate card detected in partition');
    for (const c of partition) {
      assert.equal(Number.isInteger(c) && c >= 0 && c < 52, true, `Invalid card id: ${c}`);
    }

    // Score integrity (integer, bounded, no -0)
    for (const s of [0, 1]) {
      assert.equal(Number.isInteger(state.scores[s]), true);
      assert.equal(Object.is(state.scores[s], -0), false);
      assert.equal(state.scores[s] >= 0 && state.scores[s] <= state.rules.targetScore, true);
    }

    // Deck count & pegging invariants
    assert.equal(state.deckCount, state.deck.length, 'deckCount drifted from deck.length');
    assert.equal(state.peggingCount <= 31, true, 'peggingCount exceeded 31');
    assert.equal(state.peggingCount, CC.peggingSum(state.peggingSeq), 'peggingCount desynced from seq');
    assert.equal(Number.isInteger(state.seq) && state.seq >= 0, true);
    assert.equal(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, true);

    if (state.discardDone[0] && state.discardDone[1]) {
      for (const s of [0, 1]) {
        const played = state.allPegged.filter(e => e.type === 'play' && e.seat === s).length;
        assert.equal(state.pegHands[s].length + played, state.origHands[s].length, 'pegHands conservation failed');
      }
    }

    if (state.phase === 'match_over') {
      assert.equal(state.winner === 0 || state.winner === 1, true);
      assert.equal(state.scores[state.winner], state.rules.targetScore);
    }

    // Strict periodic isolation check (every 10 seq ticks)
    if (state.seq % 10 === 0 || state.phase === 'match_over') {
      assertIsolation(state);
    }
  },

  cleanup() {
    // Pure functional engine holds no global handles
  }
};

// --- Targeted edge-case regression checks (#15, #17, #19, #20, presetStarter symmetry) ---
{
  // 1. cloneState preserves presetStarter symmetry
  const stPreset = CC.startNewRound(null, {
    rules: { variant: 'six', targetScore: 121, muggins: true, skunk: true },
    dealer: 1,
    initialScores: [118, 110],
    presetHands: [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]],
    presetStarter: 20,
    seed: 77,
    freshMatch: true
  });
  const cloned = CC.cloneState(stPreset);
  assert.equal(cloned.presetStarter, 20);
  Invariants.checkSerializationSymmetry(stPreset, JSON.stringify, JSON.parse);

  // 2. NaN / Infinity / '' / boolean claimedScore rejected cleanly; bad initialScores clamped
  const stBadInit = CC.startNewRound(null, {
    rules: CC.DEFAULT_RULES,
    initialScores: [NaN, Infinity],
    dealer: 99,
    seed: 88,
    freshMatch: true
  });
  assert.deepEqual(stBadInit.scores, [0, 0]);
  assert.equal(stBadInit.dealer, 1);

  let stShow = CC.startNewRound(null, {
    rules: { variant: 'six', targetScore: 121, muggins: true, skunk: true },
    dealer: 1,
    initialScores: [119, 119],
    presetHands: [[4, 17, 30, 49, 1, 2], [6, 7, 8, 9, 10, 11]],
    presetStarter: 43,
    seed: 99,
    freshMatch: true
  });
  stShow = CC.submitDiscard(stShow, 0, [1, 2], { reqId: 'd0' }).state;
  stShow = CC.submitDiscard(stShow, 1, [10, 11], { reqId: 'd1' }).state;
  stShow.phase = 'show';
  stShow.showStage = 1;
  for (const badClaim of [NaN, Infinity, -Infinity, '', false, true]) {
    const rBad = CC.scoreShowStep(stShow, { claimedScore: badClaim });
    assert.equal(rBad.ok, false, `Should reject claimedScore=${String(badClaim)}`);
  }

  // 3. Terminal match_over idempotency / stale seq / stale epoch ignored BEFORE phase check (#15)
  const rWin = CC.applyAction(stShow, { type: 'show', reqId: 'win-1', claimedScore: 29 });
  assert.equal(rWin.ok, true);
  assert.equal(rWin.state.phase, 'match_over');
  const dupEnd = CC.applyAction(rWin.state, { type: 'show', reqId: 'win-1', claimedScore: 29 });
  assert.equal(dupEnd.ok, true);
  assert.equal(dupEnd.ignored, 'duplicate_req');
  assert.equal(JSON.stringify(dupEnd.state), JSON.stringify(rWin.state));
  const staleEnd = CC.applyAction(rWin.state, { type: 'peg', seq: 0, seat: 0, card: 0 });
  assert.equal(staleEnd.ok, true);
  assert.equal(staleEnd.ignored, 'stale_seq');

  // 4. Standalone filterForSpectator without global MentalPoker / CribbageCore (#19)
  const prevMP = globalThis.MentalPoker;
  const prevCC = globalThis.CribbageCore;
  try {
    globalThis.MentalPoker = undefined;
    globalThis.CribbageCore = undefined;
    assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: '1' }), null);
    assert.equal(P2P.filterForSpectator({ type: 'crib_commit_secret', nonce: 'x' }), null);
    const out = P2P.filterForSpectator({
      type: 'state_sync',
      proof: { secret: 1 },
      state: {
        phase: 'pegging',
        dealer: 1,
        showStage: 0,
        hands: [[1, 2], [3, 4]],
        pegHands: [[1], [3]],
        origHands: [[1, 2], [3, 4]],
        crib: [5, 6, 7, 8],
        discards: [[5, 6], [7, 8]],
        deck: [9, 10, 11],
        dealCards: [[1, 2], [3, 4]],
        discardNonces: ['a', 'b'],
        presetStarter: 20,
        seed: 12345,
        actionLog: [{ type: 'discard', seat: 0, cards: [5, 6], commit: 'h' }]
      }
    });
    assert.equal(Object.hasOwn(out, 'proof'), false);
    assert.deepEqual(out.state.deck, []);
    assert.deepEqual(out.state.dealCards, [[], []]);
    assert.deepEqual(out.state.discardNonces, [null, null]);
    assert.equal(out.state.presetStarter, -1);
    assert.equal(out.state.seed, 0);
    assert.deepEqual(out.state.crib, []);
    assert.deepEqual(out.state.origHands, [[], []]);
    assert.deepEqual(out.state.actionLog[0].cards, []);
  } finally {
    globalThis.MentalPoker = prevMP;
    globalThis.CribbageCore = prevCC;
  }
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 600,
  baseSeed: 42,
  allowedStates: ['discard', 'pegging', 'show', 'round_over', 'match_over'],
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: ['holeCards', 'hand', 'dealCards', 'discardNonces', 'presetStarter', 'seed', 'deck', 'wall', 'stock', 'processedReqIds', 'proof'],
  label: 'cribbage'
});
