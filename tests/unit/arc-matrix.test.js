import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFrozen } from '../../tools/overhaul/frozen.mjs';
import { runMatrix } from '../../tools/overhaul/matrix.mjs';
import { choose } from '../../tools/overhaul/policies.mjs';

const options = { rules: 'arc/1', seeds: [0], jobs: ['warrior'], policies: ['cash'], retries: 0 };
const choice = (verbId, entityId) => ({ enabled: true, intent: { type: 'VERB', verbId, entityId } });
const receipt = (kind, data = {}) => ({ source: 'tower', kind, data });
const close = reason => receipt('return', { reason, hpBeforeAid: reason === 'defeat' ? 0 : 80, earnedReturned: 12 });
const camp = floor => ({ scene: 'camp', depth: 'tower:' + floor, choices: [choice('embark', 'tower:' + floor)] });

// State is an opaque cursor. Only quoted commands may advance it.
function double(frame) {
  const issued = new WeakSet();
  return {
    createArc(init) {
      assert.equal(init.start, 'quick');
      assert.equal(init.loadout.principal, 0);
      return { i: 0 };
    },
    arcPublic({ i }) {
      return { depth: 'tower:21', job: 'warrior', choices: [], doors: [], ...frame(i).view };
    },
    arcTower({ i }) {
      const { view, hp = 50 } = frame(i);
      return { activeLeg: view.scene === 'camp' ? null : { hp, scene: { kind: view.scene } } };
    },
    quoteArc({ i }, intent) {
      const { deny } = frame(i);
      if (deny) return { allowed: false, reasonKey: deny, command: null };
      const command = { ...intent, revision: i, campaignId: 'matrix' };
      issued.add(command);
      return { allowed: true, requiresConfirm: false, readOnly: false, command };
    },
    stepArc({ i }, command) {
      assert.ok(issued.delete(command));
      assert.equal(command.revision, i);
      return { state: { i: i + 1 }, receipts: frame(i).receipts ?? [] };
    },
  };
}

test('frozen bytes, ordered events and each of the 22 presets', checkFrozen);

test('denominators include every seed, job and policy, with sorted replayable delivery denials', async () => {
  const seen = [];
  const api = double(i => ({
    view: { scene: 'endpoint', row: 11, contract: { material: i > 0, itemId: 'ore' },
      choices: [{ enabled: false, key: 'deliver/socket/-', intent: null }] },
    deny: i ? 'contractRequired' : null, receipts: [receipt('gold', { amount: -30 })],
  }));
  const { rows, summary } = await runMatrix(api, { ...options, seeds: [7, 1], jobs: ['warrior', 'rogue'],
    policies: ['cash', 'accept-only'], onCase: r => seen.push(r) });
  assert.deepEqual(seen, rows);
  assert.equal(summary.total, 8);
  assert.equal(summary.clears, 0);
  assert.equal(summary.floors[21].goldSpent, 240);
  assert.equal(summary.floors[29].entries, 0);
  for (const row of rows) {
    assert.equal(row.reason, 'contractRequired');
    assert.equal(row.attempted, 2);
    assert.equal(row.denied, 1);
    assert.match(row.traceDigest, /^[a-f0-9]{64}$/);
  }
  const first = summary.failures[0];
  assert.deepEqual([first.init.seed, first.job, first.policy], [1, 'rogue', 'accept-only']);
  assert.equal(first.commands[0].verbId, 'freight');
  assert.equal(first.deniedIntent.entityId, 'socket');
});

test('guard-only submits even the disabled second guard and counts only settled stamps', async () => {
  const api = double(i => ({
    view: { scene: 'fight', row: i ? 7 : 5, contract: { accepted: true, stamps: i ? [5] : [] },
      choices: [{ key: 'guard/-/-', enabled: !i, reasonKey: i ? 'buildRequired' : null }] },
    receipts: [receipt('guard'), receipt('stamp')], deny: i ? 'buildRequired' : null,
  }));
  const { rows: [r], summary } = await runMatrix(api, { ...options, policies: ['guard-only'] });
  assert.deepEqual([r.reason, r.stamps, r.denied], ['contractRequired', 1, 1]);
  assert.equal(summary.floors[21].energy, 1);
  assert.equal(summary.failures[0].reason, 'buildRequired');
  assert.equal(summary.failures[0].deniedIntent.op, 'guard');
  assert.equal(summary.failures[0].commands[0].op, 'guard');
});

test('defeat, no action, unknown scene and the 20,000 command ceiling are distinct', async () => {
  const cases = [
    [{ view: { scene: 'fight' }, receipts: [close('defeat')] }, 'defeat', 1],
    [{ view: { scene: 'map' } }, 'stuck', 0],
    [{ view: { scene: 'bogus' } }, 'error', 0],
    [{ view: { scene: 'event' } }, 'error', 20000],
  ];
  for (const [frame, reason, attempts] of cases) {
    const { rows: [row], summary } = await runMatrix(double(() => frame), options);
    assert.equal(row.reason, reason);
    assert.equal(row.denied, 0);
    assert.equal(row.attempted, attempts);
    if (attempts === 20000) assert.match(summary.failures[0].error, /limit/);
  }
});

test('per-floor retries preserve the campaign first-pass cutoff through F29 and close the last letter', async () => {
  const script = [];
  for (let floor = 21; floor <= 29; floor++) {
    for (let attempt = 0; attempt <= (floor === 21 ? 0 : 2); attempt++) {
      if (script.length) script.push({ view: camp(floor) });
      const lose = floor > 21 && attempt < 2;
      script.push({ view: { scene: 'fight' }, receipts: [close(lose ? 'defeat' : floor % 2 ? 'duel-win' : 'deliver')] });
    }
  }
  script.push({ view: { scene: 'camp', pending: { kind: 'letter', act: 3 } } }, { view: { scene: 'camp' } });
  const { rows: [r], summary: { floors } } = await runMatrix(double(i => script[i]), { ...options, retries: 2 });
  assert.deepEqual([r.reason, r.lastFloor, r.retries, r.turns, r.hpMin], ['complete', 29, 16, 25, 0]);
  assert.equal(r.attempted, script.length - 1);
  assert.equal(floors[21].firstPass, 1);
  assert.equal(floors[22].entries, 3);
  assert.equal(floors[22].escortShare, 1);
  assert.equal(floors[29].firstPass, 0);
  assert.equal(floors[29].clears, 1);
  assert.equal(floors[29].goldRemaining, 36);
});

test('public decisions retain route, job synergy, legacy slot uniqueness and original tie order', () => {
  const pick = (policy, view, offers) => choose(policy, { view: { choices: [], job: 'warrior', ...view }, offers });
  const contract = row => ({ pending: { kind: 'contract', row } });
  assert.equal(pick('recover', contract(3)).accept, false);
  assert.equal(pick('recover', contract(6)).accept, true);
  assert.equal(pick('accept-only', contract(3)).accept, true);
  assert.equal(pick('cash', contract(6)).accept, false);
  const endpoint = { scene: 'endpoint', choices: [choice('duel', 'boss'), choice('deliver', 'socket')] };
  assert.equal(pick('mixed', { ...endpoint, depth: 'tower:23' }).verbId, 'duel');
  assert.equal(pick('mixed', { ...endpoint, depth: 'tower:24' }).verbId, 'deliver');
  assert.equal(pick('duel', endpoint).verbId, 'duel');
  assert.equal(pick('escort', { scene: 'rest', row: 10, act: 2, contract: { accepted: true } }, { gold: 5 }).op, 'work');
  const cards = ['strike', 'grit', 'grit'].map((cardId, i) => ({ id: String(i), cardId }));
  const legacy = { pending: { kind: 'legacy', ids: ['0', '1', '2'], slots: ['a', 'b'] },
    legacy: { cards, slots: ['a', 'b'].map(id => ({ id, cardId: 'strike' })) } };
  assert.deepEqual(pick('guard-only', legacy).pairs, []);
  assert.deepEqual(pick('escort', legacy).pairs, [{ id: '1', slotId: 'a' }, { id: '2', slotId: 'b' }]);
  const draft = { draft: ['grit', 'venom-blade'], deck: [{ cardId: 'leg-sweep' }] };
  assert.equal(pick('duel', { scene: 'reward', job: 'rogue' }, draft).selection, 'venom-blade');
  assert.equal(pick('duel', { scene: 'reward' }, draft).selection, 'grit');
});

test('cash plays the leftmost legal card on the first living enemy, normal play can prevent lethal damage', () => {
  const observation = {
    view: { scene: 'fight' }, hand: [{ id: 'jam' }, { id: 'strike' }, { id: 'defend' }],
    targets: [{ id: 'dead', hp: 0, statuses: {}, block: 0, incoming: 0 },
      { id: 'live', hp: 40, statuses: {}, block: 0, incoming: 10 }],
    inspect(id, target) {
      return { targetMode: id === 'strike' ? 'single-enemy' : 'self', reason: id === 'jam' || id === 'strike' && !target,
        cost: 1, claspBlock: 0, temperCount: 0, hpCostBreakdown: { bloodHp: 0, selfHp: 0, painHp: 0 },
        player: { statuses: {}, block: 0, hp: 8, energy: 1 },
        card: { effects: [{ type: id === 'strike' ? 'attack' : 'block', amount: 6 }] } };
    },
  };
  for (const policy of ['cash', 'accept-only', 'guard-only']) {
    assert.deepEqual(choose(policy, observation), { type: 'PLAY_CARD', cardInstanceId: 'strike', targetId: 'live' });
  }
  for (const policy of ['duel', 'recover', 'escort', 'mixed']) {
    assert.equal(choose(policy, observation).cardInstanceId, 'defend');
  }
});

test('both routes use affordable smithing, only escort guards and buys freight', () => {
  const shop = { scene: 'shop', row: 4, choices: [{ enabled: true, picker: { verbId: 'smith', ids: ['a', 'b'] } }] };
  const offers = { deck: [{ id: 'a', cardId: 'strike' }, { id: 'b', cardId: 'grit' }] };
  for (const policy of ['duel', 'escort']) assert.equal(choose(policy, { view: shop, offers }).id, 'b');
  assert.equal(choose('guard-only', { view: shop, offers }).verbId, 'pass');
  const contract = { accepted: true, material: false, stamps: [5], itemId: 'ore' };
  const fight = { view: { scene: 'fight', row: 9, contract }, hand: [] };
  assert.equal(choose('escort', fight).op, 'guard');
  assert.equal(choose('duel', fight).type, 'END_TURN');
  assert.equal(choose('accept-only', fight).type, 'END_TURN');
  const view = { scene: 'endpoint', contract, choices: [choice('duel', 'boss')] };
  assert.equal(choose('escort', { view }).verbId, 'freight');
  assert.equal(choose('duel', { view }).verbId, 'duel');
});
