// Gate 5: Mental Poker 257-bit SRA (Mode A 6×2 / 5×2 + Mode B Starter Flip) & P2P Security Adversarial Test
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const CC = require('../cribbage-core.js');

const players = ['S', 'N'];

// 1. Both 6-card and 5-card variants using full 52-card SRA
for (const handSize of [6, 5]) {
  const proto = MP.runFullProtocol(players, { deckSize: 52, handSize });
  const hands = proto.dealHands();
  assert.equal(hands.S.length, handSize);
  assert.equal(hands.N.length, handSize);
  const flat = [...hands.S, ...hands.N];
  assert.equal(new Set(flat).size, handSize * 2);

  // Mode B: flip 1 public Starter card
  const starterFlip = proto.flipNextPublicCard();
  assert.ok(starterFlip && Number.isInteger(starterFlip.card));
  assert.ok(!flat.includes(starterFlip.card), 'Starter card collided with dealt hand!');

  // SHA-256 Commit-Reveal for simultaneous crib discards
  const dropCount = handSize === 5 ? 1 : 2;
  const d0 = hands.S.slice(0, dropCount);
  const d1 = hands.N.slice(0, dropCount);
  const c0 = CC.createCribCommit(d0);
  const c1 = CC.createCribCommit(d1);
  assert.equal(CC.verifyCribCommit(c0.hash, d0, c0.nonce), true);
  assert.equal(CC.verifyCribCommit(c1.hash, d1, c1.nonce), true);
  assert.equal(CC.verifyCribCommit(c0.hash, d1, c0.nonce), false, 'Commit swap must fail!');

  // Independent SRA proof verification
  const proof = proto.buildProofBundle();
  assert.equal(MP.verifyProofBundle(proof).ok, true);

  // Adversarial tamper rejection
  const badPrime = structuredClone(proof);
  badPrime.primeHex = 'deadbeef';
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);

  const badShuffle = structuredClone(proof);
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false);

  const badRelock = structuredClone(proof);
  badRelock.relockTranscript[1][0] = badRelock.relockTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badRelock).ok, false);

  const badKey = structuredClone(proof);
  badKey.participants[0].cardKeys[0].d = '12345';
  assert.equal(MP.verifyProofBundle(badKey).ok, false);

  // Graceful voluntary leave key handover
  const unrevealed = proto.plan.publicStock.slice(1);
  const bundle = MP.exportRemainingKeys(proto.participants[1], unrevealed);
  const hostCopy = { deckSize: 52, playerId: 'N', cardKeys: [] };
  MP.importSeatKeys(hostCopy, bundle);
  for (const slot of unrevealed) {
    assert.equal(hostCopy.cardKeys[slot].d, proto.participants[1].cardKeys[slot].d);
  }
}

// 2. P2P prefix, spectator limit, reconnect window & state_sync hidden array guards
assert.equal(P2P.PEER_PREFIX, 'taione-crb-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
assert.match(P2P.genRoomCode(), /^[A-Z2-9]{4}$/);

assert.equal(P2P.filterForSpectator({ type: 'private_hand', cards: [1] }), null);
assert.equal(P2P.filterForSpectator({ type: 'crib_private', cards: [2, 3] }), null);
assert.equal(P2P.filterForSpectator({ type: 'crib_commit_secret', nonce: 'abc' }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: '123' }), null);
assert.ok(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'public', slot: 12, d: '123' }));

const synced = P2P.filterForSpectator({
  type: 'state_sync',
  state: { phase: 'pegging', showStage: 0, hands: [[1, 2], [3, 4]], pegHands: [[1], [3]], crib: [5, 6, 7, 8], discards: [[5, 6], [7, 8]] }
});
assert.ok(Array.isArray(synced.state.hands) && synced.state.hands[0].every(x => x === -1));
assert.ok(Array.isArray(synced.state.crib) && synced.state.crib.length === 0);
assert.ok(Array.isArray(synced.state.discards) && synced.state.discards[0].length === 0);
// CloneState guard when null passed for hidden arrays
const cloned = CC.cloneState({ phase: 'pegging', rules: CC.DEFAULT_RULES, hands: null, crib: null, discards: null, pegHands: null });
assert.ok(Array.isArray(cloned.hands) && Array.isArray(cloned.crib) && Array.isArray(cloned.discards));

console.log('PASS Gate 5 Crypto & P2P: 257-bit SRA (6×2 & 5×2 + Mode B Starter flip), SHA-256 Commit-Reveal, 8/8 tamper rejections, key handover, PEER_PREFIX=taione-crb-, spectator zero-leak & Array.isArray guards');
