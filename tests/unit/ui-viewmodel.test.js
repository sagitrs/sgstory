import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { previewCardPlay, resolveCardDefinition } from '../../src/engine/effects.js';
import { createRun, createRunReceipt, dispatch, getActionCards, getRemovalPrice } from '../../src/engine/run.js';
import { deepFreeze, PHASES } from '../../src/engine/types.js';
import { buildViewModel, cardView, describeConnectionPreview, enemyIntentView, formatPreview, getLivePreview } from '../../src/ui/viewmodel.js';
import { art, esc, icon } from '../../src/ui/components/primitives.js';
import { hud, stage, tray } from '../../src/ui/components/screens.js';
import { label, translator, worldCopy } from '../../src/ui/i18n.js';
import { createDefaultWorldRegistry } from '../../src/worlds/index.js';
import { loadRun, saveRun, SAVE_KEY } from '../../src/ui/storage.js';
import { floor20Base } from '../../src/worlds/floor20-base.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { floor23Spire } from '../../src/worlds/floor23-spire.js';
import { STARTER_CARDS } from '../../src/worlds/starter.js';
import { createStaticServer } from '../../tools/serve.mjs';
import { attack, attacking, block, chooseBlessing, enemy, fight, fixtures, nodeAt, offensive, play, quickDungeon, quickPack, quickRouteToBoss,
  select, skill, skip, winQuickFight } from '../helpers.js';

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

test('opened treasure shows localized loot and a single Continue card, including the no-relic fallback', () => {
  const opened = play(select(beforeMidpoint(), 'f21-r3-n2'), 'open', 'chest');
  const fallback = { ...opened, scene: { ...opened.scene, relicId: null } };
  for (const locale of ['en', 'zh']) {
    const t = translator(locale);
    const vm = buildViewModel(opened, locale);
    assert.equal(vm.phase, 'reward');
    assert.equal(vm.reward.source, 'treasure');
    assert.equal(vm.reward.gold, opened.scene.gold);
    assert.deepEqual(vm.targets.map(({ id, name }) => [id, name]), [['reward', t('treasureSpoils')]]);
    assert.deepEqual(vm.cards.map(({ id, name, rules, legalTargets, playable }) => [id, name, rules, legalTargets, playable]),
      [['skip-reward', t('continueTreasure'), t('continueTreasureRules'), ['reward'], true]]);
    const html = stage(vm);
    assert.ok(html.includes(`<h1>${t('treasureOpened')}</h1>`));
    assert.ok(html.includes(t('treasureOpenedSubtitle')));
    assert.ok(html.includes(`<strong>${t('treasureSpoils')}</strong>`));
    assert.ok(html.includes(t('gold', `+${opened.scene.gold}`)));
    assert.ok(!html.includes(t('floorRelicsCollected')));
    const cards = tray(vm, 0);
    assert.ok(cards.includes(`<span class="card-name">${t('continueTreasure')}</span>`));
    assert.ok(cards.includes(`<span class="card-rule">${t('continueTreasureRules')}</span>`));
    const noRelic = buildViewModel(fallback, locale);
    assert.equal(noRelic.reward.relic, null);
    assert.deepEqual(noRelic.cards, vm.cards);
    assert.ok(stage(noRelic).includes(t('floorRelicsCollected')));
    assert.doesNotMatch(stage(noRelic), /class="relic-prize"/);
  }
});

test('treasure, elite and boss rewards render relic art, localized name and full effect together', () => {
  const mid = beforeMidpoint();
  const treasure = play(select(mid, 'f21-r3-n2'), 'open', 'chest');
  const elite = winQuickFight(select(mid, 'f21-r3-n0'));
  const boss = winQuickFight(quickRouteToBoss(altar(open()), 'warm-anvil'));
  for (const state of [treasure, elite, boss]) {
    const relic = floor21Kiln.pools.relics.find(({ id }) => id === state.scene.relicId);
    for (const locale of ['en', 'zh']) {
      const vm = buildViewModel(state, locale);
      const name = worldCopy(locale, relic, 'name');
      const description = worldCopy(locale, relic, 'description');
      assert.equal(vm.reward.relic.name, name);
      assert.equal(vm.reward.relic.description, description);
      const panel = stage(vm).split('<div class="relic-prize">')[1]?.split('</div></div>')[0];
      assert.match(panel, /class="art /);
      assert.ok(panel.includes(`<h2>${esc(name)}</h2>`));
      assert.ok(panel.includes(`<p>${esc(description)}</p>`));
      if (state !== treasure) assert.equal(vm.cards.at(-1).name, label(locale, 'action', 'skip-reward'));
    }
  }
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

test('structured starter and Kiln rule text and badges stay exact for base and upgraded versions', () => {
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
  const micro = [
    ['6 DMG', '9 DMG'], ['5 BLK', '8 BLK'], ['8 DMG · 2V', '10 DMG · 3V'],
    ['8 DMG', '11 DMG'], ['7 BLK', '10 BLK'], ['5 ALL', '8 ALL'], ['5 DMG · 1V', '7 DMG · 2V'],
    ['3 BLK', '5 BLK'], ['+2 STR', '+3 STR'], ['+3 MET', '+4 MET'], ['3×2 ALL', '4×2 ALL'],
    ['9 BLK · D1', '12 BLK · D1'], ['19 DMG · 2V', '25 DMG · 2V'], ['+3 THN', '+5 THN'], ['12 ALL · 2V', '16 ALL · 2V'],
  ];
  assert.deepEqual(defs.map(def => [false, true].map(upgraded => cardView(resolveCardDefinition(def, upgraded)).micro)), micro);
  const keywords = Object.fromEntries(defs.map(def => [def.id, cardView(resolveCardDefinition(def, true)).keywords]));
  assert.deepEqual(keywords['sparks-in-hand'], ['Exhaust', 'Retain', 'Upgraded']);
  assert.deepEqual(keywords['bellows-stance'], ['Power', 'Upgraded']);
  assert.deepEqual(keywords['foundry-apron'], ['Innate', 'Upgraded']);
  assert.deepEqual(keywords['white-heat'], ['Ethereal', 'Upgraded']);
});

test('all Marsh and Spire cards get exact base and upgraded rules and micro summaries', () => {
  // Each row: base rules, upgraded rules, base badge, upgraded badge.
  const expected = {
    'reed-prick': ['Deal 5 dmg · Apply 3 Poison', 'Deal 7 dmg · Apply 4 Poison', '5 DMG · 3P', '7 DMG · 4P'],
    'mire-mist': ['Apply 5 Poison', 'Apply 7 Poison', '5 PSN', '7 PSN'],
    'opal-shell': ['Gain 6 Block · Draw 1 card', 'Gain 9 Block · Draw 1 card', '6 BLK · D1', '9 BLK · D1'],
    'silt-snag': ['Deal 6 dmg · Apply 1 Weak', 'Deal 8 dmg · Apply 2 Weak', '6 DMG · 1W', '8 DMG · 2W'],
    'quick-strain': ['Draw 2 cards', 'Draw 3 cards', 'Draw 2', 'Draw 3'],
    'vial-burst': ['Apply 4 Poison to ALL', 'Apply 6 Poison to ALL', '4 PSN ALL', '6 PSN ALL'],
    'mirror-veil': ['Gain 10 Block', 'Gain 14 Block', '10 BLK', '14 BLK'],
    'brittle-edge': ['Deal 13 dmg · Gain 2 Frail', 'Deal 17 dmg · Gain 2 Frail', '13 DMG', '17 DMG'],
    'bog-flare': ['Deal 5 dmg to ALL', 'Deal 8 dmg to ALL', '5 ALL', '8 ALL'],
    'emerald-bloom': ['Apply 8 Poison to ALL · Apply 2 Weak to ALL', 'Apply 10 Poison to ALL · Apply 2 Weak to ALL',
      '8 PSN ALL', '10 PSN ALL'],
    'prism-lattice': ['Gain 2 Dexterity', 'Gain 3 Dexterity', '+2 DEX', '+3 DEX'],
    'clear-reflux': ['Gain 11 Block · Draw 2 cards', 'Gain 14 Block · Draw 3 cards', '11 BLK · D2', '14 BLK · D3'],
    'star-needle': ['Deal 4×2 dmg', 'Deal 6×2 dmg', '4×2 DMG', '6×2 DMG'],
    'orbit-guard': ['Gain 8 Block', 'Gain 11 Block', '8 BLK', '11 BLK'],
    'dawn-reserve': ['Gain 1 Energy', 'Gain 2 Energy', '+1 EN', '+2 EN'],
    'comet-sweep': ['Deal 6 dmg to ALL', 'Deal 9 dmg to ALL', '6 ALL', '9 ALL'],
    'light-step': ['Draw 1 card', 'Draw 2 cards', 'Draw 1', 'Draw 2'],
    'meteor-thread': ['Deal 5×3 dmg', 'Deal 7×3 dmg', '5×3 DMG', '7×3 DMG'],
    'polished-axis': ['Gain 2 Dexterity', 'Gain 3 Dexterity', '+2 DEX', '+3 DEX'],
    'sun-furnace': ['Gain 2 Strength', 'Gain 3 Strength', '+2 STR', '+3 STR'],
    'spare-orbit': ['Gain 1 Energy · Draw 1 card', 'Gain 1 Energy · Draw 2 cards', '+1 EN', '+1 EN'],
    'fixed-star': ['Keep Block between turns · Gain 5 Block', 'Keep Block between turns · Gain 7 Block', 'Keep BLK', 'Keep BLK'],
    'halo-of-spines': ['Gain 4 Thorns', 'Gain 6 Thorns', '+4 THN', '+6 THN'],
    'zenith-array': ['Deal 5×3 dmg to ALL', 'Deal 6×4 dmg to ALL', '5×3 ALL', '6×4 ALL'],
  };
  const actual = Object.fromEntries([floor22Marsh, floor23Spire].flatMap(pack => pack.pools.cards).map(def => {
    const base = cardView(resolveCardDefinition(def));
    const upgraded = cardView(resolveCardDefinition(def, true));
    return [def.id, [base.rules, upgraded.rules, base.micro, upgraded.micro]];
  }));
  assert.deepEqual(actual, expected);
});

test('all 39 card views localize base and upgraded effects, compact tags and keywords', () => {
  const defs = [...STARTER_CARDS, ...createDefaultWorldRegistry().flatMap(pack => pack.pools?.cards ?? [])];
  assert.equal(defs.length, 39);
  for (const def of defs) {
    for (const upgraded of [false, true]) {
      const resolved = resolveCardDefinition(def, upgraded);
      const zh = cardView(resolved, undefined, defs, 'zh');
      for (const text of [zh.name, zh.rules, zh.micro, ...zh.keywords]) {
        assert.match(text, /[\u4e00-\u9fff]/u, def.id);
        assert.doesNotMatch(text, /[a-z]/iu, def.id);
      }
      assert.equal(zh.name.endsWith('+'), upgraded);
      assert.equal(zh.keywords.includes('升级'), upgraded);
      assert.equal(zh.cost, resolved.cost);
      const clauses = zh.rules.split(' · ');
      assert.equal(clauses.length, resolved.effects.length, def.id);
      for (const [i, effect] of resolved.effects.entries()) {
        const numbers = clauses[i].match(/\d+/g)?.map(Number) ?? [];
        const amounts = effect.amount === undefined ? [] : [effect.amount];
        if (effect.hits > 1) amounts.push(effect.hits);
        assert.deepEqual(numbers, amounts, def.id);
        if (effect.status) assert.ok(clauses[i].includes(label('zh', 'status', effect.status)), def.id);
        if (effect.target === 'all-enemies' || (effect.type === 'attack' && resolved.targetMode === 'all-enemies')) {
          assert.match(clauses[i], /所有敌人/u, def.id);
        }
      }
      const primary = resolved.effects[0];
      if (primary.amount !== undefined) assert.equal(Number(zh.micro.match(/\d+/)?.[0]), primary.amount, def.id);
      assert.equal(cardView(resolved, undefined, defs, 'en').name, resolved.name);
    }
  }
  const zh = (id, upgraded = false) => cardView(resolveCardDefinition(defs.find(def => def.id === id), upgraded), undefined, defs, 'zh');
  for (const [id, upgraded, micro] of [['strike', false, '6 伤'], ['defend', false, '5 甲'],
    ['breaching-blow', false, '8 伤·2易'], ['pour-the-crucible', false, '12 群·2易'], ['reed-prick', false, '5 伤·3毒'],
    ['bellows-stance', false, '+2 力'], ['dawn-reserve', false, '+1 能'], ['light-step', true, '抽 2'], ['fixed-star', true, '保留甲']]) {
    assert.equal(zh(id, upgraded).micro, micro);
  }
  assert.equal(zh('brittle-edge', true).rules, '造成 17 点伤害 · 获得 2 层脆弱');
  assert.deepEqual(zh('sparks-in-hand', true).keywords, ['消耗', '保留', '升级']);
});

test('all phases produce bilingual HUD, scene, tray and accessibility copy without mutating the run', () => {
  const base = createRun({ seed: 2080, registry: fixtures(quickPack(21)) });
  const blessing = altar(base);
  const map = toMap(base);
  const normal = firstFight(map);
  const reward = winQuickFight(normal);
  const event = select(skip(reward), 'f21-r2-n1');
  const mid = eventLeave(event);
  const shop = select(mid, 'f21-r3-n1');
  const treasure = select(mid, 'f21-r3-n2');
  const rest = advance(eventLeave(advance(play(shop, 'leave-shop', 'merchant'), 4)), 5);
  const boss = select(play(rest, 'rest', 'campfire'), 'f21-r6-n0');
  const bossReward = winQuickFight(boss);
  const victory = skip(bossReward);
  const eliteReward = winQuickFight(select(mid, 'f21-r3-n0'));
  const opened = play(treasure, 'open', 'chest');
  const emptyChest = { ...opened, scene: { ...opened.scene, relicId: null } };
  const lethal = structuredClone(normal);
  // Use a lethal enemy attack so defeat is reached through a regular command.
  lethal.combat.enemies[0].definition = enemy({ intents: [attacking(100)] });
  const defeat = dispatch(lethal, { type: 'END_TURN' });
  const fixturesByPhase = [base, blessing, map, normal, reward, event, shop, play(shop, 'remove', 'pedestal'),
    treasure, opened, emptyChest, eliteReward, rest, play(rest, 'smith', 'campfire'), boss, bossReward, victory, defeat];
  assert.deepEqual(new Set(fixturesByPhase.map(state => state.phase)), new Set(Object.values(PHASES)));
  for (const state of fixturesByPhase) {
    const frozen = deepFreeze(state);
    const en = buildViewModel(frozen, 'en');
    const zh = buildViewModel(frozen, 'zh');
    assert.notEqual(zh.title, en.title);
    assert.deepEqual(zh.cards.map(card => [card.id, card.playable, card.legalTargets]),
      en.cards.map(card => [card.id, card.playable, card.legalTargets]));
    assert.deepEqual(zh.receipt, en.receipt);
    const markup = vm => `${hud(vm)}${stage(vm)}${tray(vm, 0)}`;
    const zhMarkup = markup(zh);
    // Ignore markup and opaque IDs. Include all rendered strings and accessible names.
    const spoken = [...zhMarkup.matchAll(/(?:aria-label|placeholder|title)="([^"]*)"/g)].map(match => match[1]).join(' ');
    const visible = zhMarkup.replace('<span lang="en">EN</span>', '').replace(/<[^>]*>/g, ' ');
    assert.match(visible, /[\u4e00-\u9fff]/u);
    assert.doesNotMatch(`${visible} ${spoken}`.replace(/&[a-z]+;/gi, ''), /[a-z]/iu, state.phase);
    assert.match(markup(en), /data-testid="locale-toggle"/);
  }
});

test('combat hand switches badges off at six cards and restores them at five', () => {
  const normal = firstFight(toMap(open()));
  const kilnTithe = chooseBlessing(altar(open()), 'kiln-tithe');
  const crowded = firstFight(kilnTithe);
  assert.equal(crowded.combat.hand.length, 6);
  const defend = crowded.combat.hand.find(card => card.cardId === 'defend');
  const backToFive = play(crowded, defend.id, 'player');
  for (const [state, density, count] of [[normal, 'normal', 5], [crowded, 'crowded', 6], [backToFive, 'normal', 5]]) {
    const vm = buildViewModel(state);
    assert.equal(vm.handDensity, density);
    assert.equal(vm.cards.length, count);
    assert.ok(vm.cards.every(card => card.micro));
    const html = tray(vm, 0);
    assert.match(html, new RegExp(`data-hand-density="${density}"`));
    assert.equal((html.match(/class="card-micro"/g) ?? []).length, density === 'normal' ? count : 0);
    assert.match(html, /aria-label="[^"]*(?:Block|dmg)/i, 'full rules remain available to screen readers');
  }
  assert.doesNotMatch(tray(buildViewModel(altar(open())), 0), /data-hand-density|card-micro/);
});

test('Marsh and Spire themes, merchants and Victory history follow the current floor', () => {
  const registry = fixtures(quickPack(21), quickDungeon(floor22Marsh), quickDungeon(floor23Spire));
  const base = createRun({ seed: 'tower-history', registry });
  let next = finishWithSkip(quickRouteToBoss(altar(base), 'warm-anvil'));
  for (const [pack, blessingId] of [[floor22Marsh, 'dew-crown'], [floor23Spire, 'zenith-vow']]) {
    const blessing = buildViewModel(next);
    assert.equal(blessing.title, pack.name);
    assert.deepEqual(blessing.theme, { ...pack.theme.palette, fallbackIcon: pack.theme.icon, artPath: null, hasArt: false });
    assert.notEqual(icon(blessing.theme.fallbackIcon), icon('skill'));
    const map = chooseBlessing(next, blessingId);
    const mid = finishWithSkip(advance(finishWithSkip(firstFight(map)), 2));
    const shop = buildViewModel(select(mid, nodeAt(mid, 3, 'shop')));
    assert.match(stage(shop), new RegExp(`${pack.name} Merchant`));
    const boss = quickRouteToBoss(next, blessingId);
    assert.equal(buildViewModel(boss).battle.name, pack.pools.enemies.boss[0].name);
    next = finishWithSkip(boss);
  }
  const victory = buildViewModel(next);
  assert.match(stage(victory), /Tower conquered/);
  assert.equal(victory.phase, 'victory');
  assert.equal(victory.receipt.floor, 23);
  const returned = play(next, victory.cards[0].id, victory.targets[0].id);
  const cache = new Map();
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
  assert.ok(saveRun(storage, returned, [returned.lastReceipt]));
  assert.deepEqual(loadRun(storage), { state: { ...base, lastReceipt: victory.receipt }, history: [victory.receipt] });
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
  assert.deepEqual(formatPreview(previewCardPlay(combat, 'card-3', null), 'zh').targets,
    { 'enemy-1': '5×2 伤', 'enemy-2': '5 伤·斩杀' });
  assert.deepEqual(formatPreview(previewCardPlay(combat, 'card-2', 'player'), 'zh').targets, { player: '+5 甲' });
  const utility = fight([skill('utility', [{ type: 'energy', amount: 1 }, { type: 'draw', amount: 1 }])], {
    deckIds: Array(6).fill('utility'),
  });
  assert.equal(formatPreview(previewCardPlay(utility, 'card-1', 'player'), 'zh').targets.player, '+1 能量·抽 1');
  const breach = fight([STARTER_CARDS[2]]);
  assert.equal(formatPreview(previewCardPlay(breach, 'card-1', 'enemy-1'), 'zh').targets['enemy-1'], '8 伤·+2 易伤');
  assert.deepEqual(combat, snapshot);
  const onlySweep = fight([get('cog-shower')]);
  assert.equal(formatPreview(previewCardPlay(onlySweep, 'card-1', 'enemy-1')).targets['enemy-1'], '3×2 DMG');
  const lethal = fight([skill('hit', [{ type: 'attack', amount: 12 }], { targetMode: 'single-enemy' })], { enemies: [enemy({ maxHp: 12 })] });
  assert.equal(formatPreview(previewCardPlay(lethal, 'card-1', 'enemy-1')).targets['enemy-1'], '12 DMG · LETHAL');
});

function connection(state, cardId, targetId, tone, en, zh) {
  deepFreeze(state);
  return ['en', 'zh'].map((locale, i) => {
    const result = describeConnectionPreview(state, cardId, targetId, locale);
    assert.equal(result.tone, tone, `${cardId}: ${locale}`);
    assert.equal(result.lineText, i ? zh : en, `${cardId}: ${locale}`);
    return result.targetDeltas;
  });
}

const combatState = combat => ({ phase: 'combat', combat });

test('combat connections expose exact damage, Block, lethality and structured target badges in both locales', () => {
  for (const [hp, guard, tone, en, zh, afterHp, afterBlock] of [
    [17, 0, 'normal', '8 DMG · HP 17→9', '8 伤 · 生命 17→9', 9, 0],
    [17, 5, 'normal', 'Break 5 · HP 17→14 · BLK 5→0', '破甲 5 · 生命 17→14 · 护甲 5→0', 14, 0],
    [17, 14, 'normal', 'Blocked · BLK 14→6', '全格挡 · 护甲 14→6', 17, 6],
    [8, 0, 'lethal', 'LETHAL! HP 8→0', '击杀! 生命 8→0', 0, 0],
  ]) {
    const combat = fight([offensive('swing', [attack(8)])], { enemies: [enemy({ maxHp: hp })] });
    combat.enemies[0].block = guard;
    const [enDeltas, zhDeltas] = connection(combatState(combat), 'card-1', 'enemy-1', tone, en, zh);
    for (const [i, deltas] of [enDeltas, zhDeltas].entries()) {
      const badgeText = (afterHp === 0 ? i ? '击杀! ' : 'LETHAL! ' : '') + `${hp}→${afterHp}` +
        (guard ? ` · ${i ? '护甲' : 'BLK'} ${guard}→${afterBlock}` : '');
      assert.deepEqual(deltas['enemy-1'], { hpBefore: hp, hpAfter: afterHp, hpLoss: hp - afterHp,
        blockBefore: guard, blockAfter: afterBlock, blockDelta: afterBlock - guard, lethal: afterHp === 0, tone, badgeText });
      assert.equal(deltas.player.hpLoss, 0);
    }
  }
  const strike = offensive('thorns-test', [attack(8)]);
  const recoil = combatState(fight([strike], { enemies: [enemy({ maxHp: 17, statuses: { thorns: 2 } })] }));
  const [delta] = connection(recoil, 'card-1', 'enemy-1', 'danger', '8 DMG · HP 17→9 · Thorns HP 75→73',
    '8 伤 · 生命 17→9 · 反伤 生命 75→73');
  assert.deepEqual(delta.player, { hpBefore: 75, hpAfter: 73, hpLoss: 2, blockBefore: 0, blockAfter: 0,
    blockDelta: 0, lethal: false, tone: 'danger', badgeText: '75→73' });
  const lethalRecoil = combatState(fight([strike], { enemies: [enemy({ maxHp: 8, statuses: { thorns: 2 } })] }));
  connection(lethalRecoil, 'card-1', 'enemy-1', 'lethal', 'LETHAL! HP 8→0 · Thorns HP 75→73', '击杀! 生命 8→0 · 反伤 生命 75→73');
  const lethal = combatState(fight([strike], { enemies: [enemy({ maxHp: 8, statuses: { thorns: 4 } })], player: { hp: 3 } }));
  connection(lethal, 'card-1', 'enemy-1', 'danger', 'Fatal! · LETHAL! HP 8→0 · Thorns HP 3→0', '致命! · 击杀! 生命 8→0 · 反伤 生命 3→0');
});

test('area and utility connections describe the resolved card play in both locales', () => {
  const sweep = floor21Kiln.pools.cards.find(card => card.id === 'pour-the-crucible');
  const strike = STARTER_CARDS[2];
  const area = combatState(fight([sweep, strike], { enemies: [enemy({ maxHp: 8 }), enemy({ maxHp: 17 })] }));
  const [en, zh] = connection(area, 'card-1', 'enemy-2', 'lethal', 'ALL 12 DMG · Kills 1/2 · +2 Vuln · Exhaust',
    '全体 12 伤 · 击杀 1/2 · +2 易伤 · 消耗');
  assert.equal(en['enemy-1'].badgeText, 'LETHAL! 8→0');
  assert.equal(zh['enemy-1'].badgeText, '击杀! 8→0');
  assert.equal(en['enemy-2'].badgeText, '17→5 · +2 Vuln');
  assert.deepEqual(describeConnectionPreview(area, 'card-1', 'enemy-1').targetDeltas, en);
  connection(area, 'card-2', 'enemy-2', 'normal', '8 DMG · HP 17→9 · +2 Vuln', '8 伤 · 生命 17→9 · +2 易伤');
  const all = combatState(fight([sweep], { enemies: [enemy({ maxHp: 8 }), enemy({ maxHp: 9 })] }));
  connection(all, 'card-1', 'enemy-1', 'lethal', 'ALL 12 DMG · ALL LETHAL! · Exhaust', '全体 12 伤 · 全灭! · 消耗');

  const find = (pack, id) => pack.pools.cards.find(card => card.id === id);
  const utility = combatState(fight([STARTER_CARDS[1], find(floor21Kiln, 'bellows-stance'), find(floor23Spire, 'dawn-reserve'),
    find(floor21Kiln, 'foundry-apron'), skill('rash', [{ type: 'lose-hp', amount: 3 }]), skill('mend', [{ type: 'heal', amount: 6 }])],
  { player: { hp: 60, drawPerTurn: 6 }, deckIds: ['defend', 'bellows-stance', 'dawn-reserve', 'foundry-apron', 'rash', 'mend', 'defend'] }));
  // Supply a deterministic hand with one leftover card to draw.
  utility.combat.hand = [...utility.combat.hand, ...utility.combat.drawPile].filter(card => card.id !== 'card-7');
  utility.combat.drawPile = [{ id: 'card-7', cardId: 'defend', upgraded: false }];
  const [guard] = connection(utility, 'card-1', 'player', 'positive', 'BLK 0→5 (+5)', '护甲 0→5 (+5)');
  assert.equal(guard.player.blockDelta, 5);
  connection(utility, 'card-2', 'player', 'positive', '+2 Strength · Power', '+2 力量 · 能力');
  connection(utility, 'card-3', 'player', 'positive', 'Energy 3→4 · Exhaust', '能量 3→4 · 消耗');
  connection(utility, 'card-4', 'player', 'positive', 'BLK 0→9 (+9) · Draw 1', '护甲 0→9 (+9) · 抽1牌');
  connection(utility, 'card-5', 'player', 'danger', 'HP 60→57 (-3)', '生命 60→57 (-3)');
  connection(utility, 'card-6', 'player', 'positive', 'HP 60→66 (+6)', '生命 60→66 (+6)');
  const rider = offensive('guarded-hit', [attack(8), block(5)]);
  connection(combatState(fight([rider], { enemies: [enemy({ maxHp: 17 })] })), 'card-1', 'enemy-1', 'normal',
    '8 DMG · HP 17→9 · BLK 0→5 (+5)', '8 伤 · 生命 17→9 · 护甲 0→5 (+5)');
});

test('portal, blessings and every map node have concrete bilingual connection copy', () => {
  const base = createRun({ seed: 2080 });
  connection(base, 'portal', 'portal-f21', 'normal', 'Enter F21 · Cinder Kiln', '前往 21层 · 烬炉工坊');
  const blessing = altar(base);
  connection(blessing, 'kiln-tithe', 'altar', 'positive', 'Gold 99→134 · +1 Draw/fight', '金币 99→134 · 每战+1抽');
  connection(blessing, 'warm-anvil', 'altar', 'positive', 'Start fights +1 Strength · This floor', '每战初始 +1 力量 · 仅本层');
  for (const pack of base.registry.filter(pack => pack.pools)) {
    const state = deepFreeze({ ...blessing, floor: pack.floor, player: { ...blessing.player, hp: 72 },
      scene: { type: 'blessing', optionIds: pack.pools.blessings.map(def => def.id) } });
    for (const { id } of pack.pools.blessings) {
      for (const locale of ['en', 'zh']) {
        const result = describeConnectionPreview(state, id, 'altar', locale);
        assert.equal(result.tone, 'positive');
        assert.match(result.lineText, /\d/);
        if (locale === 'zh') assert.doesNotMatch(result.lineText, /[a-z]/i);
      }
    }
    if (pack.floor === 22) connection(state, 'clearwater-oath', 'altar', 'positive', 'HP 72→75 (+3) · Start fights +5 BLK',
      '生命 72→75 (+3) · 每战初始 +5 甲');
  }
  const map = toMap(base);
  const names = { combat: ['Battle', '战斗'], elite: ['Elite', '精英战'], event: ['Event', '事件'],
    rest: ['Rest', '休息点'], treasure: ['Chest', '宝箱'], shop: ['Shop', '商店'], boss: ['Boss', '首领战'] };
  for (const [type, [en, zh]] of Object.entries(names)) {
    const node = map.graph.nodes.find(node => node.type === type);
    const { from } = map.graph.edges.find(edge => edge.to === node.id);
    connection({ ...map, currentNodeId: from, visitedNodeIds: [from] }, 'advance', node.id, 'normal', `Enter ${en}`, `进入 ${zh}`);
  }
});

test('all canonical event choices use the exact engine deltas and do not consume run RNG', () => {
  const base = createRun({ seed: 2080 });
  for (const pack of base.registry.filter(pack => pack.pools)) {
    for (const event of pack.pools.events) {
      const state = deepFreeze({ ...base, floor: pack.floor, phase: 'event', currentNodeId: 'event-node',
        graph: { nodes: [{ id: 'event-node', contentId: event.id } ] }, scene: { type: 'event' }, player: { ...base.player, hp: 52 } });
      const original = structuredClone(state);
      for (const { id } of event.choices) {
        const after = play(state, id, 'event');
        for (const locale of ['en', 'zh']) {
          const result = describeConnectionPreview(state, id, 'event', locale);
          if (locale === 'zh') assert.doesNotMatch(result.lineText, /[a-z]/i);
          for (const [before, next] of [[52, after.player.hp], [99, after.player.gold], [10, after.deck.length]]) {
            if (before !== next) assert.ok(result.lineText.includes(`${before}→${next}`), id);
          }
          if (after.relics.length) assert.ok(result.lineText.includes(translator(locale)('previewRelics', 1)), id);
          if (after.deck.some(card => card.upgraded)) assert.ok(result.lineText.includes(translator(locale)('previewRandomUpgrade', 1)), id);
          assert.deepEqual(result, describeConnectionPreview(state, id, 'event', locale));
        }
        assert.deepEqual(state, original);
      }
      if (event.id === 'ash-toll') {
        connection(state, 'pay-toll', 'event', 'cost', 'Gold 99→69 · +1 Relic', '金币 99→69 · +1 遗物');
        connection(state, 'warm-up', 'event', 'positive', 'HP 52→60 (+8)', '生命 52→60 (+8)');
        connection(state, 'walk-on', 'event', 'normal', 'Leave (no change)', '离开（无变化）');
      }
      if (event.id === 'astral-orrery') {
        connection({ ...state, player: { ...state.player, hp: 7 } }, 'claim-the-lens', 'event', 'danger',
          'Fatal! · HP 7→0 (-7)', '致命! · 生命 7→0 (-7)');
      }
    }
  }
});

test('shop, rest, treasure, rewards and receipts have exact bilingual connection outcomes', () => {
  const mid = beforeMidpoint();
  const actualShop = select(mid, 'f21-r3-n1');
  const shop = { ...actualShop, player: { ...actualShop.player, gold: 151 }, scene: { ...actualShop.scene,
    cards: [{ id: 'kiln-tap', price: 48, purchased: false }], relics: [{ id: 'safety-valve', price: 142, purchased: false }] } };
  connection(shop, 'buy-kiln-tap', 'merchant', 'cost', 'Gold 151→103 · Deck 10→11', '金币 151→103 · 加入牌组 (10→11张)');
  connection(shop, 'relic-safety-valve', 'merchant', 'cost', 'Gold 151→9 · Gain Safety Valve', '金币 151→9 · 获得「安全阀」');
  connection(shop, 'remove', 'pedestal', 'cost', 'Pick card to remove (-75 G)', '选择移出1张牌 (-75 金币)');
  const remove = play(shop, 'remove', 'pedestal');
  connection(remove, 'card-1', 'pedestal', 'cost', 'Gold 151→76 · Remove Strike (10→9)', '金币 151→76 · 移出「打击」(10→9张)');
  connection(remove, 'cancel', 'pedestal', 'normal', 'Cancel', '取消选择');
  connection(shop, 'leave-shop', 'merchant', 'normal', 'Leave shop · To map', '离开商店 · 返回地图');
  const rest = advance(eventLeave(advance(play(shop, 'leave-shop', 'merchant'), 4)), 5);
  for (const [hp, en, zh] of [[48, 'HP 48→70 (+22)', '生命 48→70 (+22)'], [70, 'HP 70→75 (+5)', '生命 70→75 (+5)'],
    [75, 'Full HP (75)', '生命已满（75）']]) {
    connection({ ...rest, player: { ...rest.player, hp } }, 'rest', 'campfire', 'positive', en, zh);
  }
  connection(rest, 'smith', 'campfire', 'positive', 'Pick 1 card to upgrade', '选择升级1张牌');
  const smith = play(rest, 'smith', 'campfire');
  connection(smith, 'card-1', 'campfire', 'positive', 'Upgrade: Strike → Strike+ (6→9 DMG)', '升级: 打击 → 打击+ (6伤→9伤)');
  connection(smith, 'cancel', 'campfire', 'normal', 'Cancel', '取消选择');
  const chest = select(mid, 'f21-r3-n2');
  connection(chest, 'open', 'chest', 'positive', 'Open chest · Gold & Relic', '打开宝箱 · 获得金币与遗物');
  connection(play(chest, 'open', 'chest'), 'skip-reward', 'reward', 'positive', 'Collect & return', '收下战利品 · 返回地图');
  const reward = winQuickFight(firstFight(toMap(open())));
  connection(reward, `reward-${reward.scene.cardIds[0]}`, 'reward', 'positive', 'Add to deck (10→11)', '加入牌组 (10→11张)');
  connection(reward, 'skip-reward', 'reward', 'normal', 'Skip · To map', '跳过选牌 · 返回地图');
  for (const phase of ['victory', 'defeat']) {
    connection({ ...mid, phase }, 'return-to-base', 'base', 'normal', 'Save receipt · Return to F20', '保存战报 · 返回 20层基地');
  }
});

test('all 39 smith previews show exact changed effects; cost, hit count and flag changes are not omitted', () => {
  const base = createRun();
  const cards = [...STARTER_CARDS, ...base.registry.flatMap(pack => pack.pools?.cards ?? [])];
  const state = deepFreeze({ ...base, floor: 23, phase: 'rest', scene: { type: 'rest', mode: 'smith' },
    deck: cards.map(({ id }) => ({ id: `instance-${id}`, cardId: id, upgraded: false })) });
  assert.equal(getActionCards(state).length - 1, 39);
  for (const def of cards) {
    for (const locale of ['en', 'zh']) {
      const result = describeConnectionPreview(state, `instance-${def.id}`, 'campfire', locale);
      const name = worldCopy(locale, def);
      assert.equal(result.tone, 'positive');
      assert.ok(result.lineText.includes(`${name} → ${name}+ (`), def.id);
      assert.match(result.lineText.split(' (')[1], /\d+[^→]*→\d+/, def.id);
      if (locale === 'zh') assert.doesNotMatch(result.lineText, /[a-z]/i, def.id);
    }
  }
  connection(state, 'instance-fixed-star', 'campfire', 'positive', 'Upgrade: Fixed Star → Fixed Star+ (Cost 2→1 · 5→7 BLK)',
    '升级: 恒星 → 恒星+ (耗能 2→1 · 5→7 甲)');
  connection(state, 'instance-zenith-array', 'campfire', 'positive', 'Upgrade: Zenith Array → Zenith Array+ (5×3→6×4 DMG)',
    '升级: 天顶阵列 → 天顶阵列+ (5×3伤→6×4伤)');
  const pack = quickPack(21, pack => {
    const card = pack.pools.cards[1];
    card.flags = { exhaust: true };
    card.upgrade = { effects: [{ type: 'heal', amount: 5 }], flags: { exhaust: false, retain: true, innate: true } };
    card.effects = [{ type: 'heal', amount: 3 }];
  });
  const custom = open(pack);
  connection({ ...custom, floor: 21, phase: 'rest', scene: { type: 'rest', mode: 'smith' },
    deck: [{ id: 'test', cardId: 'brass-buckler', upgraded: false }] }, 'test', 'campfire', 'positive',
  'Upgrade: Brass Buckler → Brass Buckler+ (−Exhaust · +Innate · +Retain · Heal 3→5)',
  '升级: 黄铜圆盾 → 黄铜圆盾+ (−消耗 · +固有 · +保留 · 治疗 3→5)');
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
  for (const pack of createDefaultWorldRegistry().filter(pack => pack.pools)) {
    for (const encounter of Object.values(pack.pools.enemies).flat()) {
      for (const definition of [...encounter.enemies, ...(encounter.summons ?? [])]) {
        for (const [intentIndex, intent] of definition.intents.entries()) {
          const actor = { definition, intentIndex, statuses: {} };
          const zh = enemyIntentView(actor, player, encounter.summons, [], 'zh');
          assert.match(zh.name, /[\u4e00-\u9fff]/u);
          assert.doesNotMatch(`${zh.name} ${zh.label}`, /[a-z]/iu);
          assert.equal(enemyIntentView(actor, player, encounter.summons, [], 'en').name, intent.name);
        }
      }
    }
  }
  const marsh = floor22Marsh.pools.enemies.boss[0];
  assert.deepEqual(enemyIntentView({ definition: marsh.enemies[0], intentIndex: 0 }, player, marsh.summons, [], 'zh'),
    { icon: 'summon', name: '唤起倒影', label: '召唤 碎镜仆从' });
  const arbiter = floor23Spire.pools.enemies.boss[0].enemies[0];
  assert.equal(enemyIntentView({ definition: arbiter, intentIndex: 0 }, player, [], [], 'zh').label, '+17 甲·+2 仪式');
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
