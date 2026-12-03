import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { previewCardPlay, resolveCardDefinition } from '../../src/engine/effects.js';
import { createRun, createRunReceipt, dispatch, getRemovalPrice } from '../../src/engine/run.js';
import { deepFreeze } from '../../src/engine/types.js';
import { buildViewModel, cardView, enemyIntentView, formatPreview, getLivePreview } from '../../src/ui/viewmodel.js';
import { art } from '../../src/ui/components/primitives.js';
import { loadRun, saveRun, SAVE_KEY } from '../../src/ui/storage.js';
import { floor20Base } from '../../src/worlds/floor20-base.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { STARTER_CARDS } from '../../src/worlds/starter.js';
import { createStaticServer } from '../../tools/serve.mjs';
import { attacking, chooseBlessing, enemy, fight, fixtures, nodeAt, play, quickPack, select, skill, skip, winQuickFight } from '../helpers.js';

const open = (pack = quickPack(21)) => createRun({ seed: 'ui-test', registry: fixtures(pack) });
const altar = state => play(state, 'portal', 'portal-f21');
const toMap = state => chooseBlessing(altar(state), 'warm-anvil');
const firstFight = state => select(state, nodeAt(state, 1, 'combat'));
const finishWithSkip = state => skip(winQuickFight(state));
function advance(state, row) {
  const next = buildViewModel(state).map.nodes.find(node => node.row === row && node.reachable);
  return select(state, next.id);
}
function eventLeave(state) {
  const card = buildViewModel(state).cards.find(({ id }) => id === 'sell-scrap' || id === 'walk-on');
  return play(state, card.id, 'event');
}
const beforeMidpoint = () => eventLeave(select(finishWithSkip(firstFight(toMap(open()))), 'f21-r2-n1'));

test('base, blessing and map models share exact targets, current floor palette, and diamond trail', () => {
  const state = deepFreeze(open());
  const base = buildViewModel(state);
  assert.equal(base.phase, 'base');
  assert.equal(base.title, 'Ashen Crossroads');
  assert.equal(base.theme.background, floor20Base.theme.palette.background);
  assert.equal(base.targets[0].name, 'Portal to Floor 21');
  assert.deepEqual(base.cards.map(({ id, legalTargets }) => [id, legalTargets]), [['portal', ['portal-f21']]]);
  assert.equal(getLivePreview(state, base.cards[0], 'portal-f21').targets['portal-f21'], 'Climb to the Cinder Kiln on Floor 21.');
  const blessing = buildViewModel(altar(state));
  assert.equal(blessing.phase, 'blessing');
  assert.equal(blessing.title, 'Cinder Kiln');
  assert.equal(blessing.theme.accent, floor21Kiln.theme.palette.accent);
  assert.equal(blessing.targets[0].id, 'altar');
  assert.equal(blessing.cards.length, 3);
  assert.ok(blessing.cards.every(card => card.rules.length && card.legalTargets[0] === 'altar'));
  const map = buildViewModel(toMap(state));
  assert.equal(map.phase, 'map');
  assert.equal(map.map.rows.length, 7);
  assert.equal(map.map.nodes.length, 14);
  assert.deepEqual(map.cards[0].legalTargets, ['f21-r1-n0', 'f21-r1-n1']);
  assert.equal(map.map.nodes.find(node => node.current).id, 'f21-r0-n0');
  assert.deepEqual(map.map.nodes.filter(node => node.visited).map(node => node.id), ['f21-r0-n0']);
  assert.ok(map.map.edges.every(({ from, to }) => map.map.nodes.find(node => node.id === from).row + 1 ===
    map.map.nodes.find(node => node.id === to).row));
});

test('combat model includes live actors and pile counts; normal, elite and boss rewards follow the engine', () => {
  const state = firstFight(toMap(open()));
  const vm = buildViewModel(deepFreeze(state));
  assert.equal(vm.phase, 'combat');
  assert.equal(vm.battle.type, 'combat');
  assert.equal(vm.battle.turn, 1);
  assert.equal(vm.player.energy, 3);
  assert.deepEqual(vm.player.statuses, [{ id: 'strength', amount: 1, label: 'Strength', short: 'STR' }]);
  assert.equal(vm.enemies.length, state.combat.enemies.length);
  assert.deepEqual(vm.piles.map(pile => pile.cards.length), [5, 0, 0]);
  assert.equal(vm.cards.length, 5);
  const reward = buildViewModel(winQuickFight(state));
  assert.equal(reward.phase, 'reward');
  assert.equal(reward.cards.length, 4);
  assert.equal(reward.reward.relic, null);
  assert.ok(reward.reward.gold >= 12);
  assert.ok(reward.cards.every(card => card.rules.length && card.legalTargets[0] === 'reward'));
  const elite = select(beforeMidpoint(), 'f21-r3-n0');
  assert.equal(buildViewModel(elite).battle.type, 'elite');
  const eliteReward = buildViewModel(winQuickFight(elite));
  assert.equal(eliteReward.relics[0].name, eliteReward.reward.relic.name);
  assert.equal(eliteReward.reward.source, 'elite');
  assert.equal(eliteReward.cards.length, 4);
});

test('event, treasure, shop selection and rest/smith expose engine-backed cards, art targets and affordability', () => {
  const next = finishWithSkip(firstFight(toMap(open(quickPack(21, pack => { pack.topology.slots.event = ['ash-toll']; })))));
  const event = select(next, 'f21-r2-n1');
  const vignette = buildViewModel(event);
  assert.equal(vignette.phase, 'event');
  assert.equal(vignette.targets[0].name, 'The Ash Toll');
  assert.equal(vignette.cards.length, 3);
  assert.ok(vignette.vignette.includes('automaton'));
  const broke = { ...event, player: { ...event.player, gold: 29 } };
  assert.equal(buildViewModel(broke).cards.find(card => card.id === 'pay-toll').disabledReason, 'Not enough gold');
  const mid = eventLeave(event);
  const chest = buildViewModel(select(mid, 'f21-r3-n2'));
  assert.equal(chest.phase, 'treasure');
  assert.deepEqual(chest.cards[0].legalTargets, ['chest']);
  assert.equal(chest.cards[0].name, 'Open');
  const shop = select(mid, 'f21-r3-n1');
  const priced = buildViewModel(shop);
  assert.equal(priced.phase, 'shop');
  assert.deepEqual(priced.targets.map(target => target.id), ['merchant', 'pedestal']);
  assert.equal(priced.cards.length, 9);
  assert.deepEqual(priced.cards.filter(card => card.price !== undefined).map(card => card.price),
    [...shop.scene.cards, ...shop.scene.relics, { price: getRemovalPrice(shop) }].map(({ price }) => price));
  assert.equal(priced.removalPrice, 75);
  const unavailable = buildViewModel({ ...shop, player: { ...shop.player, gold: 0 } });
  assert.ok(unavailable.cards.filter(card => card.price !== undefined).every(card => !card.playable && !card.legalTargets.length));
  const remove = play(shop, 'remove', 'pedestal');
  assert.equal(buildViewModel(remove).mode, 'remove');
  assert.equal(buildViewModel(remove).cards.length, shop.deck.length + 2);
  assert.deepEqual(buildViewModel(play(remove, 'cancel', 'pedestal')).cards, priced.cards);
  const removed = buildViewModel(play(remove, shop.deck[0].id, 'pedestal'));
  assert.equal(removed.removalPrice, 100);
  assert.ok(removed.removalUsed);
  assert.ok(!removed.cards.some(card => card.id === 'remove'));
  const rest = advance(eventLeave(advance(play(shop, 'leave-shop', 'merchant'), 4)), 5);
  const restView = buildViewModel(rest);
  assert.equal(restView.phase, 'rest');
  assert.equal(restView.targets[0].id, 'campfire');
  assert.equal(restView.cards[0].rules, 'Heal 22 HP (30% of max HP).');
  const smith = play(rest, 'smith', 'campfire');
  assert.equal(buildViewModel(smith).mode, 'smith');
  assert.equal(buildViewModel(smith).cards.find(card => card.id === 'card-1').rules, 'Upgrade to Strike+: Deal 9 dmg');
  assert.deepEqual(buildViewModel(play(smith, 'cancel', 'campfire')).cards, restView.cards);
});

test('victory and defeat show engine receipts and return to base without mutating the run', () => {
  const rest = advance(eventLeave(advance(play(select(beforeMidpoint(), 'f21-r3-n1'), 'leave-shop', 'merchant'), 4)), 5);
  const boss = advance(play(rest, 'rest', 'campfire'), 6);
  const reward = winQuickFight(boss);
  const bossReward = buildViewModel(reward);
  assert.equal(bossReward.cards.length, 2);
  assert.equal(bossReward.cards[0].rarity, 'rare');
  assert.ok(bossReward.reward.relic);
  const victory = skip(reward);
  const danger = open(quickPack(21, pack => {
    for (const foe of pack.pools.enemies.normal.flatMap(encounter => encounter.enemies)) {
      foe.intents = [attacking(100)];
    }
  }));
  const defeat = dispatch(firstFight(toMap(danger)), { type: 'END_TURN' });
  assert.equal(defeat.player.hp, 0);
  for (const [state, outcome] of [[victory, 'victory'], [defeat, 'defeat']]) {
    const vm = buildViewModel(deepFreeze(state));
    assert.equal(vm.phase, outcome);
    assert.deepEqual(vm.receipt, createRunReceipt(state));
    assert.equal(vm.cards[0].name, 'Return to Floor 20');
    const base = play(state, vm.cards[0].id, vm.targets[0].id);
    assert.equal(base.phase, 'base');
    assert.deepEqual(base.lastReceipt, vm.receipt);
  }
});

test('structured starter and Kiln rule text stays exact for base and upgraded versions', () => {
  const expected = [
    ['Deal 6 dmg', 'Deal 9 dmg'], ['Gain 5 Block', 'Gain 8 Block'],
    ['Deal 8 dmg · Apply 2 Vulnerable', 'Deal 10 dmg · Apply 3 Vulnerable'],
    ['Deal 8 dmg', 'Deal 11 dmg'], ['Gain 7 Block', 'Gain 10 Block'],
    ['Deal 5 dmg to ALL', 'Deal 8 dmg to ALL'], ['Deal 5 dmg · Apply 1 Vulnerable', 'Deal 7 dmg · Apply 2 Vulnerable'],
    ['Gain 3 Block', 'Gain 5 Block'], ['Gain 2 Strength', 'Gain 3 Strength'], ['Gain 3 Metallicize', 'Gain 4 Metallicize'],
    ['Deal 3×2 dmg to ALL', 'Deal 4×2 dmg to ALL'], ['Gain 9 Block · Draw 1 card', 'Gain 12 Block · Draw 1 card'],
    ['Deal 19 dmg · Apply 2 Vulnerable', 'Deal 25 dmg · Apply 2 Vulnerable'], ['Gain 3 Thorns', 'Gain 5 Thorns'],
    ['Deal 12 dmg to ALL · Apply 2 Vulnerable to ALL', 'Deal 16 dmg to ALL · Apply 2 Vulnerable to ALL'],
  ];
  const defs = [...STARTER_CARDS, ...floor21Kiln.pools.cards];
  assert.deepEqual(defs.map(def => [false, true].map(upgraded => cardView(resolveCardDefinition(def, upgraded)).rules)), expected);
  const keywords = Object.fromEntries(defs.map(def => [def.id, cardView(resolveCardDefinition(def, true)).keywords]));
  assert.deepEqual(keywords['sparks-in-hand'], ['Exhaust', 'Retain', 'Upgraded']);
  assert.deepEqual(keywords['bellows-stance'], ['Power', 'Upgraded']);
  assert.deepEqual(keywords['foundry-apron'], ['Innate', 'Upgraded']);
  assert.deepEqual(keywords['white-heat'], ['Ethereal', 'Upgraded']);
});

test('live preview labels match engine trace after status math, Block, multi-hit and lethality', () => {
  const get = id => floor21Kiln.pools.cards.find(card => card.id === id);
  const combat = fight([STARTER_CARDS[0], STARTER_CARDS[1], get('cog-shower'), get('bellows-stance')], {
    enemies: [enemy({ maxHp: 20 }), enemy({ maxHp: 5 })],
  });
  combat.player.statuses.strength = 2;
  combat.player.statuses.weak = 1;
  combat.enemies[0].statuses.vulnerable = 1;
  combat.enemies[0].block = 4;
  combat.enemies[1].statuses.vulnerable = 1;
  const snapshot = structuredClone(combat);
  deepFreeze(combat);
  const badge = (id, target) => formatPreview(previewCardPlay(combat, `card-${id}`, target)).targets;
  assert.deepEqual(badge(1, 'enemy-1'), { 'enemy-1': '9 DMG' });
  assert.deepEqual(badge(1, 'enemy-2'), { 'enemy-2': '9 DMG · LETHAL' });
  assert.deepEqual(badge(2, 'player'), { player: '+5 BLK' });
  assert.deepEqual(badge(3, 'enemy-1'), { 'enemy-1': '5×2 DMG', 'enemy-2': '5 DMG · LETHAL' });
  assert.deepEqual(badge(4, 'player'), { player: '+2 STR' });
  assert.deepEqual(combat, snapshot);
  const onlySweep = fight([get('cog-shower')]);
  assert.equal(formatPreview(previewCardPlay(onlySweep, 'card-1', 'enemy-1')).targets['enemy-1'], '3×2 DMG');
  const lethal = fight([skill('hit', [{ type: 'attack', amount: 12 }], { targetMode: 'single-enemy' })], { enemies: [enemy({ maxHp: 12 })] });
  assert.equal(formatPreview(previewCardPlay(lethal, 'card-1', 'enemy-1')).targets['enemy-1'], '12 DMG · LETHAL');
});

test('intent badges use exact current Strength, Weak and Vulnerable, and label support effects', () => {
  const source = fight(STARTER_CARDS, { enemies: [enemy({ intents: [attacking(8, 3), {
    type: 'mixed', name: 'Reinforce', effects: [{ type: 'block', amount: 7 },
      { type: 'status', status: 'strength', amount: 2 }, { type: 'status', target: 'target', status: 'weak', amount: 1 },
      { type: 'summon', enemyId: 'coal' }],
  }] })], summons: [enemy({ id: 'coal', name: 'Little Coal' })] });
  const { player, enemies: [foe] } = source;
  assert.deepEqual(enemyIntentView(foe, player), { icon: 'attack', name: 'Attack', label: '8×3 DMG' });
  foe.statuses = { strength: 3, weak: 1 };
  player.statuses.vulnerable = 1;
  assert.equal(enemyIntentView(foe, player).label, '12×3 DMG');
  foe.intentIndex = 1;
  assert.equal(enemyIntentView(foe, player, source.summons).label, '+7 BLK · +2 Strength · +1 Weak · Summon Little Coal');
});

test('optional art passes through cards, packs, foes, targets and events; absent art uses an emblem', () => {
  const base = structuredClone(floor20Base);
  base.art = 'floor.webp';
  base.topology.nodes[0].art = 'portal.png';
  const pack = quickPack(21, pack => {
    pack.theme.art = 'kiln.webp';
    pack.targets = { altar: { art: 'altar.svg' }, player: { art: 'hero.webp' } };
    pack.pools.cards[0].art = 'card.webp';
    pack.pools.cards[0].upgrade.art = 'plus.webp';
    pack.pools.blessings[0].art = 'anvil.webp';
    for (const event of pack.pools.events) event.art = 'event.webp';
    for (const encounter of pack.pools.enemies.normal) {
      encounter.art = 'scene.webp';
      for (const foe of encounter.enemies) foe.art = 'foe.webp';
    }
  });
  const state = createRun({ registry: [base, pack] });
  const vm = buildViewModel(state);
  assert.equal(vm.theme.artPath, 'floor.webp');
  assert.equal(vm.targets[0].artPath, 'portal.png');
  assert.equal(vm.targets[0].hasArt, true);
  assert.match(art(vm.targets[0]), /<img src="portal.png" alt=""/);
  assert.doesNotMatch(art(vm.deck[0]), /<img/);
  assert.equal(vm.deck[0].artPath, null);
  assert.equal(vm.deck[0].fallbackIcon, 'attack');
  const blessing = buildViewModel(altar(state));
  assert.equal(blessing.theme.artPath, 'kiln.webp');
  assert.equal(blessing.targets[0].artPath, 'altar.svg');
  assert.equal(blessing.cards.find(card => card.id === 'warm-anvil').artPath, 'anvil.webp');
  const battle = firstFight(toMap(state));
  const fightView = buildViewModel(battle);
  assert.equal(fightView.player.artPath, 'hero.webp');
  assert.equal(fightView.battle.artPath, 'scene.webp');
  assert.ok(fightView.enemies.every(foe => foe.artPath === 'foe.webp'));
  const event = select(finishWithSkip(battle), 'f21-r2-n1');
  assert.equal(buildViewModel(event).targets[0].artPath, 'event.webp');
  assert.equal(cardView(resolveCardDefinition(pack.pools.cards[0])).artPath, 'card.webp');
  assert.equal(cardView(resolveCardDefinition(pack.pools.cards[0], true)).artPath, 'plus.webp');
});

test('save storage resumes a battle plus run history and tolerates invalid or unavailable storage', () => {
  const cache = new Map();
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
  const state = firstFight(toMap(open()));
  const history = [{ seed: 'previous', outcome: 'defeat', floor: 21, battlesWon: 1, hp: 0, maxHp: 75, gold: 99, deck: [], relics: [] }];
  assert.ok(saveRun(storage, state, history));
  assert.deepEqual(loadRun(storage), { state, history });
  storage.setItem(SAVE_KEY, JSON.stringify({ snapshot: '{}', history: [null, { floor: '<svg>' }, ...history] }));
  assert.deepEqual(loadRun(storage), { state: createRun(), history });
  storage.setItem(SAVE_KEY, '<not JSON>');
  assert.deepEqual(loadRun(storage), { state: createRun(), history: [] });
  assert.equal(loadRun().state.phase, 'base');
  assert.equal(saveRun({ setItem() { throw new Error('Quota'); } }, state, history), false);
});

// Use node:http so traversal paths reach the server verbatim rather than being
// normalized client-side by the WHATWG URL parser.
function get(server, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, agent: false }, res => {
      let body = '';
      res.setEncoding('utf8').on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      res.on('error', reject);
    });
    req.on('error', reject).end();
  });
}

test('static server serves supported MIME types, index, and HEAD without caching', async t => {
  const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
    json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp' };
  const root = await mkdtemp(join(tmpdir(), 'sgstory-mime-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const ext of Object.keys(types)) await writeFile(join(root, `index.${ext}`), `fixture-${ext}`);
  const server = createStaticServer({ root }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  assert.equal((await get(server, '/')).body, 'fixture-html');
  for (const [ext, expected] of Object.entries(types)) {
    const { status, headers, body } = await get(server, `/index.${ext}?version=1`);
    assert.equal(status, 200);
    assert.equal(headers['content-type'].split(';')[0], expected);
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(body, `fixture-${ext}`);
  }
  assert.equal((await get(server, '/', 'HEAD')).body, '');
  assert.equal((await get(server, '/', 'POST')).status, 405);
  assert.equal((await get(server, '/not-found')).status, 404);
});

test('static server rejects decoded traversal, malformed paths and symlinks outside root', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sgstory-root-'));
  const outside = await mkdtemp(join(tmpdir(), 'sgstory-outside-'));
  t.after(() => Promise.all([rm(root, { recursive: true }), rm(outside, { recursive: true })]));
  await writeFile(join(root, 'index.html'), 'public');
  await writeFile(join(outside, 'outside.html'), 'not public');
  await symlink(join(outside, 'outside.html'), join(root, 'link.html'));
  const server = createStaticServer({ root }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  for (const path of ['/nested/../index.html', '/%2e%2e/index.html', '/nested%2F%2E%2E%2Findex.html',
    '/a%5c..%5cindex.html', '/.git/config', '/link.html']) {
    assert.equal((await get(server, path)).status, 403, path);
  }
  assert.equal((await get(server, '/%ZZ')).status, 400);
});
