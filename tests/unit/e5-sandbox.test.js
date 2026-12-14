import assert from 'node:assert/strict';
import test from 'node:test';
import { G1c, G2c, P1, P2 } from '../../src/engine/cup-version.js';
import { createCustomRun, createSandboxRun, customCommands, customCupPrize, customMap, customMinigameEntry,
  customSandboxUpgrade, dispatchCustom as step, isInstantPlaytest, isMix, isSandboxRun, isSandboxV2,
  renewCustomRun, resolveCustomOp, summarizeLabRun, validateCustomOp } from '../../src/engine/custom-run.js';
import { makeLabDraft, makeLabShop } from '../../src/engine/lab-run-policy.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { at, poolFor, until, verdict } from '../fixtures/sandbox-policy.js';

const jobs = { jobCatalog: 'traveler-jobs/1', loot: { jobIds: ['rogue', 'warrior'], includeLocal: false } };
const normal = { schema: 'custom/5', rules: 'sandbox-deal/2', cupGameId: G2c };
const mixed = { schema: 'custom/6', rules: 'sandbox-job-mix/2', ...jobs, cupGameId: G2c };
const legacy = { schema: 'custom/3', rules: 'sandbox-deal/1' };
const legacyMix = { schema: 'custom/4', rules: 'sandbox-job-mix/1', ...jobs };
const instant = { instantPlaytest: true };
const single = id => ({ normal: [], elite: [], event: [id], boss: [] });
const open = (config, seed = 0, lab = null) => createCustomRun({ ...config, seed, lab,
  pool: single(config.cupGameId === G2c ? P2 : P1) }, instant);
const rounds = Array.from({ length: 4 }, () => [['mg-cup-lock'], ['mg-cup-take', '0']]).flat();
const play = (state, commands) => commands.reduce((s, op) => step(s, op), state);
const to = (state, kind, r) => until(state, s => at(s, kind, r));
const assertZeroXP = ({ xpStart, xpGain, xpEnd }) => assert.deepEqual([xpStart, xpGain, xpEnd], [0, 0, 0]);

for (const [config, prior] of [[normal, legacy], [mixed, legacyMix]]) {
  const mix = config === mixed;
  test(config.schema + ' seed 0 reproduces instant open, r1, r2, claim and done', () => {
    const start = open(config);
    assert.ok(isSandboxRun(start) && isSandboxV2(start) && isInstantPlaytest(start));
    assert.equal(isMix(start), mix);
    assert.deepEqual([start.revision, start.scene.gameId, start.scene.r, start.scene.col, start.scene.view.xpStart],
      [0, G2c, 1, 0, 0]);
    assert.equal(customCupPrize(start).id, mix ? 'cleave' : 'marked-cut');
    assert.deepEqual(customCupPrize(start), start.scene.view.prize);
    assert.equal(customMap(start), null);
    for (const op of [['mg-start', G2c], ['mg-start', G1c], ['mg-drink', 'keeper'], ['mg-trick', 'nose'],
      ['mg-claim', 'gold'], ['mg-cup-take', '0']]) {
      assert.equal(resolveCustomOp(start, op).allowed, false);
      assert.throws(() => step(start, op));
    }
    let state = start;
    for (const [i, command] of rounds.entries()) {
      state = step(state, command);
      assert.equal(state.revision, i + 1);
      assert.equal(state.scene.phase, i === 7 ? 'claim' : i % 2 ? 'tray' : 'play');
      assert.equal(state.gold, start.gold);
      assert.equal(state.minigameReceipt, undefined);
      assert.deepEqual(state.deck, start.deck);
    }
    assert.throws(() => step(state, ['mg-claim', 'skip']));
    const done = step(state, ['mg-claim', 'gold']);
    assert.deepEqual(customCommands(done), [...rounds, ['mg-claim', 'gold']]);
    assert.deepEqual(done.scene, { kind: 'result', result: 'minigame', r: 1 });
    const { gameId, playerTipsy, keeperTipsy, gold, outcome } = done.minigameReceipt;
    assert.deepEqual([gameId, playerTipsy, keeperTipsy, gold, outcome], [G2c, 6, 15, 12, 'win']);
    assertZeroXP(done.minigameReceipt);
    assert.equal(done.gold, start.gold + 12);
    assert.throws(() => step(done, ['mg-claim', 'gold']));
    assert.deepEqual(renewCustomRun(done), start);
    const card = step(state, ['mg-claim', state.scene.view.prize.id]);
    assert.equal(card.gold, start.gold);
    assert.equal(card.deck.length, start.deck.length + 1);
    assert.equal(card.deck.at(-1).cardId, card.minigameReceipt.cardId);
    assert.equal(card.minigameReceipt.cardId, customCupPrize(start).id);
    assertZeroXP(card.minigameReceipt);
  });

  test(prior.schema + ' seed 2 keeper sequence stays identical with explicit classic on ' + config.schema, () => {
    const classic = { ...config, cupGameId: G1c };
    const old = open(prior, 2);
    assert.equal(Object.hasOwn(old, 'cupGameId'), false);
    assert.equal(isSandboxV2(old), false);
    assert.equal(open(classic).scene.gameId, G1c);
    const current = open(classic, 2);
    assert.deepEqual(old.scene, current.scene);
    for (const state of [old, current]) {
      for (const op of [['mg-cup-lock'], ['mg-cup-reroll'], ['mg-cup-card', '0-x'], ['mg-cup-take', '0']]) {
        assert.throws(() => step(state, op));
      }
      const claim = play(state, Array(5).fill(['mg-drink', 'keeper']));
      assert.deepEqual([claim.revision, claim.scene.phase, claim.gold], [5, 'claim', state.gold]);
      const done = step(claim, ['mg-claim', 'gold']);
      const { gameId, playerTipsy, keeperTipsy, gold } = done.minigameReceipt;
      assert.deepEqual([done.revision, gameId, playerTipsy, keeperTipsy, gold, done.gold], [6, G1c, 1, 3, 12, state.gold + 12]);
      assert.equal(Object.hasOwn(done.minigameReceipt, 'xpGain'), false);
      assert.deepEqual(renewCustomRun(done), state);
    }
  });

  test(config.schema + ' Lab replay and event doors preserve printing, job pool and seed type', () => {
    for (const [cupGameId, printing] of [[G2c, P2], [G1c, P1]]) {
      const identity = { ...config, cupGameId };
      const start = open(identity, -0, verdict);
      assert.equal(start.seed, 0);
      const renewed = renewCustomRun(start, { seed: '0', runId: 'retry' });
      assert.equal(renewed.seed, '0');
      assert.equal(renewed.runId, 'retry');
      assert.deepEqual(renewed.scene, open(identity, '0', verdict).scene);
      const done = step(renewed, ['mg-forfeit']);
      assert.equal(summarizeLabRun(done).outcome, 'minigame');
      assert.equal(done.gold, start.gold);
      if (cupGameId === G2c) assertZeroXP(done.minigameReceipt);
      for (const lab of [null, verdict]) {
        const run = createSandboxRun({ ...identity, lab, pool: poolFor(undefined, { event: [printing] }) });
        assert.equal(isInstantPlaytest(run), false);
        const event = to(run, 'event', 3);
        assert.equal(customMinigameEntry(event), cupGameId);
        assert.throws(() => step(event, ['mg-start', cupGameId === G2c ? G1c : G2c]));
        const active = step(event, ['mg-start', cupGameId]);
        assert.deepEqual(active.scene.view.prize, customCupPrize(event));
        assert.deepEqual([active.scene.r, active.scene.col], [3, 0]);
        const left = step(active, ['mg-forfeit']);
        assert.ok(at(left, 'map', 4));
        assert.equal(left.gold, event.gold);
        if (lab) assert.equal(summarizeLabRun(left).rowReached, 4);
      }
    }
  });

  test(config.schema + ' preserves F24–29 maps and non-cup reward, shop and Lab streams', () => {
    const presets = FLOOR_PRESETS.filter(p => ['act2', 'act3'].includes(p.group));
    assert.equal(presets.length, 6);
    for (const { id } of presets) {
      const pool = sandboxPoolFromPreset(id);
      const run = createSandboxRun({ ...config, pool, seed: '0' });
      assert.deepEqual(run.pool, pool);
      assert.ok(!run.pool.event.some(id => id === P1 || id === P2));
      assert.deepEqual(customMap(run), customMap(createSandboxRun({ ...prior, pool, seed: '0' })));
    }
    for (const lab of [null, verdict]) for (const seed of [0, '0']) {
      const pair = [prior, config].map(identity => createSandboxRun({ ...identity, lab, seed, pool: poolFor() }));
      if (lab) {
        const node = { type: 'normal', r: 1, col: 0 };
        assert.deepEqual(makeLabDraft(pair[0], node), makeLabDraft(pair[1], node));
        assert.deepEqual(makeLabShop(pair[0]), makeLabShop(pair[1]));
      }
      const rewards = pair.map(state => to(state, 'reward', 1));
      assert.deepEqual(rewards[0].scene, rewards[1].scene);
      const [old, next] = rewards.map(state => to(state, 'shop', 4));
      assert.deepEqual(old.scene, next.scene);
      assert.deepEqual(customCommands(old), customCommands(next));
      assert.deepEqual([old.gold, old.deck, old.items], [next.gold, next.deck, next.items]);
      if (lab) assert.deepEqual(summarizeLabRun(old), summarizeLabRun(next));
    }
  });
}

test('creation requires complete, consistent v2 identities and legal tickets', () => {
  for (const create of [createCustomRun, createSandboxRun]) for (const config of [normal, mixed]) {
    for (const field of Object.keys(config)) {
      const incomplete = { ...config };
      delete incomplete[field];
      assert.throws(() => create(incomplete), TypeError);
    }
    for (const bad of [{ cupGameId: null }, { cupGameId: 'other' }, { schema: 'custom/3' },
      { rules: 'sandbox-deal/1' }, { rules: 'sandbox-job-mix/1' }, { rules: 'other' },
      { xpStart: 0 }, { private: {} }, { labCatalog: 'lab-cards/1' }, { catalog: 'other' },
      { pool: poolFor(undefined, { event: [P1, P2] }) }, { pool: poolFor(undefined, { event: [P2, P2] }) },
      { pool: poolFor(undefined, { elite: [P2] }) }, { pool: poolFor(undefined, { event: [P1] }) }]) {
      assert.throws(() => create({ ...config, ...bad }), TypeError);
    }
    assert.throws(() => create({ ...config, cupGameId: G1c, pool: single(P2) }, instant), /cupVersionConflict/);
    assert.throws(() => create({ ...config, pool: single(P2) }));
    assert.throws(() => create({ ...config, pool: poolFor() }, instant));
  }
});

test('legacy unopened conflicting tickets stay readable, skippable and closed', () => {
  for (const config of [legacy, legacyMix]) {
    assert.throws(() => createCustomRun({ ...config, pool: single(P2) }, instant), /cupVersionConflict/);
    const dual = poolFor(undefined, { event: [P1, P2] });
    assert.deepEqual(createCustomRun({ ...config, pool: dual }).pool, dual);
    const door = to(createCustomRun({ ...config, pool: poolFor(undefined, { event: [P2] }) }), 'event', 3);
    assert.equal(customMinigameEntry(door), null);
    for (const id of [G1c, G2c]) assert.equal(resolveCustomOp(door, ['mg-start', id]).allowed, false);
    assert.ok(at(step(door, ['pass']), 'map', 4));
  }
});

test('cup commands must be dense data arrays with exact string targets and current choices', () => {
  const accessor = ['mg-cup-take', '0'];
  Object.defineProperty(accessor, 1, { get() { assert.fail('command getter invoked'); } });
  for (const invalid of [accessor, ['mg-cup-take', 0], ['mg-cup-take', '3'], ['mg-cup-card', '5-x'],
    ['mg-cup-card', '0-3'], ['mg-cup-card', '0-x', null], ['mg-cup-lock', null], ['mg-cup-take', ,],
    Object.assign(['mg-forfeit'], { confirmed: true }), Object.assign(['mg-cup-lock'], { selection: null }),
    Object.setPrototypeOf(['mg-cup-reroll'], null)]) assert.throws(() => validateCustomOp(invalid), TypeError);
  const start = open(normal, 1);
  const rolled = step(start, ['mg-cup-reroll']);
  assert.throws(() => step(rolled, ['mg-cup-reroll']));
  assert.throws(() => step(step(start, ['mg-cup-lock']), ['mg-cup-card', '0-x']));
  const ready = play(start, [...rounds, ['mg-cup-lock']]);
  const played = step(ready, ['mg-cup-card', '0-x']);
  assert.throws(() => step(played, ['mg-cup-card', '0-x']));
  for (const op of [['mg-forfeit'], ['abandon']]) {
    const left = step(played, op);
    assert.deepEqual([left.minigameReceipt.outcome, left.gold, left.deck], ['forfeit', start.gold, start.deck]);
    assertZeroXP(left.minigameReceipt);
  }
});

test('mixed overkill pays the bonus on either claim and grants an upgradeable off-class common', () => {
  const start = open({ ...mixed, loot: { jobIds: ['rogue'], includeLocal: false } }, 5);
  const pending = until(start, s => s.scene.phase === 'claim', {}, s =>
    s.scene.phase === 'tray' ? ['mg-cup-lock'] : ['mg-cup-take', '0']);
  assert.equal(pending.scene.view.overkill, true);
  const card = step(pending, ['mg-claim', pending.scene.view.prize.id]);
  assert.equal(card.deck.at(-1).cardId, 'caltrops');
  assert.ok(customSandboxUpgrade(card, card.deck.at(-1).id));
  assert.equal(card.gold, start.gold + 6);
  assert.equal(step(pending, ['mg-claim', 'gold']).gold, start.gold + 18);
  assertZeroXP(card.minigameReceipt);
});

test('passout applies hungover and draw grants four gold with no XP', () => {
  for (const [seed, outcome, gold] of [[2, 'passout', 0], [7, 'draw', 4]]) {
    const start = open(normal, seed);
    const done = until(start, s => at(s, 'result'), {}, s =>
      s.scene.phase === 'tray' ? ['mg-cup-lock'] : ['mg-cup-take', '0']);
    assert.equal(done.minigameReceipt.outcome, outcome);
    assert.equal(done.gold, start.gold + gold);
    assert.equal(done.deck.find(c => c.cardId === 'hungover')?.combatsRemaining, seed === 2 ? 2 : undefined);
    assertZeroXP(done.minigameReceipt);
  }
});

test('v2 identities reject accessors and hidden tickets before reading their values', () => {
  const getter = { enumerable: true, get() { assert.fail('identity getter invoked'); } };
  const hidden = Object.defineProperty([P2], 0, { enumerable: false });
  for (const create of [createSandboxRun, createCustomRun]) {
    assert.throws(() => create(Object.defineProperty({ ...normal }, 'cupGameId', getter)), TypeError);
    for (const event of [hidden, Object.defineProperty([P2], 0, getter)]) {
      assert.throws(() => create({ ...normal, pool: poolFor(undefined, { event }) }), TypeError);
    }
  }
});

test('a borrowed scene cannot authorize a cup quote, including on a cup-free instant run', () => {
  const cup = open(normal);
  const other = open(normal, '0');
  assert.equal(resolveCustomOp({ ...other, scene: cup.scene }, ['mg-cup-lock']).allowed, false);
  for (const config of [normal, mixed]) {
    const pool = single('minigame/forge-overheat/v1');
    const forge = createCustomRun({ ...config, pool }, instant);
    assert.deepEqual(forge.pool, pool);
    assert.equal(forge.scene.gameId, 'forge-overheat/1');
    assert.equal(resolveCustomOp(forge, ['mg-cup-lock']).allowed, false);
    assert.deepEqual(renewCustomRun(forge), forge);
  }
});
