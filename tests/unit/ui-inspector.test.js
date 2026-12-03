import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRun, dispatch } from '../../src/engine/run.js';
import { deepFreeze } from '../../src/engine/types.js';
import { inspectorMarkup } from '../../src/ui/components/inspector.js';
import { actorDetail, selectedCardDetail } from '../../src/ui/components/details.js';
import { hud, stage } from '../../src/ui/components/screens.js';
import { buildInspectorModel, buildViewModel, inspectorEntry } from '../../src/ui/viewmodel.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { drawQueries, inspectorCombat, secrecyStates } from '../fixtures/inspector.js';

test('compact pile shortcuts and read-only details expose localized content without disclosing Draw order', () => {
  const { states, worst } = proportionsFixtures();
  for (const locale of ['en', 'zh']) {
    const vm = buildViewModel(states.worst, locale);
    const markup = stage(vm);
    for (const { id, name, count } of vm.piles) {
      assert.ok(markup.includes(`data-control="${id}"`));
      assert.ok(markup.includes(locale === 'zh' ? `${name}（${count} 张）` : `${name} (${count})`));
    }
    const details = actorDetail(vm.enemies[0], locale);
    assert.ok(details.includes(vm.enemies[0].intent.name) && details.includes(vm.enemies[0].intent.label));
    assert.equal((details.match(/<dd>/g) ?? []).length, vm.enemies[0].statuses.length);
    assert.doesNotMatch(details, /<button|drawPile/);
    const disabled = vm.cards.find(card => card.id === worst[3].id);
    const card = selectedCardDetail(disabled, [], locale);
    assert.ok(card.includes(disabled.unplayable) && card.includes(disabled.rules));
    assert.match(card, /class="chip warning"/);
    if (locale === 'zh') assert.doesNotMatch(card.replace(/<[^>]*>/g, ' '), /[a-z]/i);
  }
});

function checkMembership(model, instances) {
  const group = list => list.map(({ cardId, upgraded }) => `${cardId}:${upgraded}`).sort();
  assert.deepEqual(group(model.stacks.flatMap(({ definitionId, upgraded, count }) =>
    Array.from({ length: count }, () => ({ cardId: definitionId, upgraded })))), group(instances));
}

const modelFor = (state, primary, locale) => buildInspectorModel(state, { primary }, locale);

test('Inspector shortcuts expose exactly the master deck, owned relics and named pile memberships', () => {
  const state = deepFreeze(inspectorCombat());
  const vm = buildViewModel(state);
  const shortcut = control => buildInspectorModel(state, inspectorEntry(vm.inspectorZones, control));
  const deck = shortcut('deck');
  assert.equal(deck.query.primary, 'deck');
  assert.equal(deck.query.zone, 'run');
  checkMembership(deck, state.deck);
  assert.ok(deck.stacks.some(stack => stack.type === 'curse'));
  const relics = shortcut('relics');
  assert.equal(relics.query.primary, 'relics');
  assert.equal(relics.query.zone, 'run');
  assert.equal(relics.count, state.relics.length);
  assert.match(hud(vm), new RegExp(`</svg> ${relics.count}</button>`));
  assert.equal(relics.stacks.find(stack => stack.definitionId === 'lodged-rivet').count, 2);
  assert.equal(relics.chips.find(chip => chip.id === 'blessings').count, 1);
  for (const pile of vm.piles) {
    const model = shortcut(pile.id);
    assert.equal(model.query.zone, pile.id);
    assert.equal(model.query.primary, 'all');
    assert.equal(model.orderHidden, pile.id === 'drawPile');
    assert.equal(model.count, pile.count);
    checkMembership(model, state.combat[pile.id]);
  }
  const altar = dispatch(createRun(), { type: 'EMBARK', nodeId: 'portal-f21', heroId: 'warrior' });
  const empty = modelFor(altar, 'relics');
  assert.match(hud(buildViewModel(altar)), /<\/svg> 0<\/button>/);
  assert.deepEqual(empty.chips.slice(1, 3).map(chip => chip.count), [0, 0]);
  assert.deepEqual(empty.zones.map(zone => zone.id), ['run']);
  assert.equal(inspectorEntry(buildViewModel(altar).inspectorZones, 'drawPile'), null);
  assert.equal(inspectorEntry(vm.inspectorZones, 'map'), null);
  assert.match(inspectorMarkup(empty, 'en'), /data-value="relics" aria-pressed="true">Relics <b>0/);
  assert.deepEqual(empty.empty, { text: 'No Relics yet', filtered: false });
  assert.deepEqual(modelFor(altar, 'blessings').empty, { text: 'No Blessings yet', filtered: false });
  const drawEmpty = { ...state, combat: { ...state.combat, drawPile: [] } };
  assert.equal(buildInspectorModel(drawEmpty, { zone: 'drawPile' }, 'zh').empty.text, '抽牌堆为空');
});

test('Modifier cards show definition hooks, separate pickup effects, and use their defining floor', () => {
  const state = inspectorCombat();
  state.registry = structuredClone(state.registry);
  const safetyValve = state.registry[1].pools.relics.find(({ id }) => id === 'safety-valve');
  safetyValve.description = 'Misleading timing in the prose';
  safetyValve.hooks.onTurnEnd = [{ type: 'heal', amount: 2 }];
  state.blessings.push({ floor: 21, id: 'stoked-hearth' }, { floor: 22, id: 'moss-mantle' });
  const relics = modelFor(state, 'relics');
  const valve = relics.stacks.find(stack => stack.definitionId === 'safety-valve');
  assert.equal(valve.costLabel, 'Auto');
  assert.equal(valve.displayRarity, 'none');
  assert.equal(valve.upgraded, false);
  assert.equal(valve.artPath, './assets/art/relics/safety-valve.webp');
  assert.deepEqual(valve.hooks, [{ id: 'onTurnStart', label: 'Turn start', effects: ['Gain 2 Block'] },
    { id: 'onTurnEnd', label: 'Turn end', effects: ['Heal 2 HP'] }]);
  const relicTile = inspectorMarkup({ ...relics, stacks: [valve] }, 'en');
  assert.ok(relicTile.includes(`<img src="${valve.artPath}"`));
  assert.match(relicTile, /data-card-type="relic" data-origin="world" data-origin-floor="21" data-rarity="none"/);
  assert.match(relicTile, /auto-badge">Auto<.*card-name">Safety Valve<.*Turn start/s);
  assert.doesNotMatch(relicTile, /rarity-gem|class="cost"|upgrade-mark|Misleading/);
  const blessings = modelFor(state, 'blessings');
  const hearth = blessings.stacks.find(stack => stack.definitionId === 'stoked-hearth');
  const tithe = blessings.stacks.find(stack => stack.definitionId === 'kiln-tithe');
  assert.equal(hearth.scopeLabel, 'This floor');
  assert.equal(tithe.scopeLabel, 'This run');
  assert.deepEqual(hearth.pickup.effects, ['Gain Kiln Brand']);
  assert.deepEqual(tithe.pickup, { id: 'pickup', label: 'On pickup', effects: ['+35 Gold'] });
  assert.deepEqual(tithe.hooks, [{ id: 'onCombatStart', label: 'Combat start', effects: ['Draw 1 card'] }]);
  assert.match(inspectorMarkup(blessings, 'en', 'detail', tithe.stackKey), /<h4>On pickup<\/h4>.*\+35 Gold.*<h4>Combat start<\/h4>.*Draw 1 card/s);

  const later = deepFreeze({ ...state, floor: 22 });
  const zh = modelFor(later, 'blessings', 'zh');
  assert.deepEqual(new Set(zh.stacks.map(stack => stack.definitionId)), new Set(['kiln-tithe', 'moss-mantle']));
  const zhTithe = zh.stacks.find(stack => stack.definitionId === 'kiln-tithe');
  const zhMoss = zh.stacks.find(stack => stack.definitionId === 'moss-mantle');
  assert.equal(zhTithe.origin.floor, 21);
  assert.equal(zhTithe.costLabel, '自动');
  assert.equal(zhTithe.stackKey, tithe.stackKey);
  assert.equal(zhMoss.origin.floor, 22);
  assert.equal(zhMoss.costLabel, null);
  assert.equal(zhMoss.scopeLabel, '整局');
  assert.match(inspectorMarkup(zh, 'zh', 'detail', zhTithe.stackKey), /获得时.*\+35 金币.*战斗开始.*抽 1 张牌/s);
  assert.equal(modelFor(later, 'relics').stacks.find(stack => stack.definitionId === 'safety-valve').origin.floor, 21);
});

test('Filters use AND logic and preserve pre-filter copy counts; sorting keeps null energy last', () => {
  const state = deepFreeze(inspectorCombat());
  const facets = { origin: '21', rarity: 'uncommon', upgraded: true, sort: 'energy' };
  const filtered = buildInspectorModel(state, { primary: 'skill', ...facets });
  assert.deepEqual(filtered.stacks.map(stack => stack.name), ['Brass Brace+']);
  assert.equal(filtered.count, 1);
  assert.deepEqual(filtered.filters, ['Kiln', 'Uncommon', 'Upgraded only']);
  assert.deepEqual(filtered.chips, modelFor(state, 'deck').chips);
  assert.ok(filtered.total > filtered.count);
  const noMatch = buildInspectorModel(state, { ...filtered.query, origin: '23' });
  assert.deepEqual(noMatch.empty, { text: 'No matches', filtered: true });
  assert.match(inspectorMarkup(noMatch, 'en'), /No matches.*Clear filters/s);
  for (const primary of ['relics', 'blessings']) {
    const mod = buildInspectorModel(state, { ...facets, primary });
    assert.deepEqual(mod.query, { zone: 'run', primary, origin: '21', rarity: 'any', upgraded: false, sort: 'name' });
    assert.deepEqual(mod.options.rarity, []);
    assert.deepEqual(mod.options.sort.map(({ id }) => id), ['name', 'copies']);
  }
  assert.equal(buildInspectorModel(state, { primary: 'curse', rarity: 'common' }).count, 0);
  const sorted = buildInspectorModel(state, { sort: 'energy' });
  assert.ok(sorted.stacks.every((stack, i, stacks) => !i || (stacks[i - 1].cost ?? Infinity) <= (stack.cost ?? Infinity)));
  assert.equal(sorted.stacks.at(-1).cost, null);
  assert.equal(sorted.stacks.find(stack => stack.definitionId === 'strike' && !stack.upgraded).count, 5);
  assert.equal(sorted.stacks.find(stack => stack.definitionId === 'strike' && stack.upgraded).count, 1);
  const curse = sorted.stacks.find(stack => stack.definitionId === 'greed-debt');
  assert.match(inspectorMarkup(sorted, 'en', 'detail', curse.stackKey), /Unplayable.*lose 1 HP.*Cannot be played from your hand/s);
  const kilnBrand = sorted.stacks.find(stack => stack.definitionId === 'kiln-brand');
  assert.match(inspectorMarkup(sorted, 'en', 'detail', kilnBrand.stackKey), /Upgrade state.*Upgraded.*Exhaust.*Innate/s);
});

test('Draw permutation invariance: byte-identical public stacks and reading/tab markup under every query', () => {
  const states = secrecyStates().map(state => deepFreeze(state));
  const before = JSON.stringify(states);
  for (const locale of ['en', 'zh']) {
    const publicPiles = states.map(state => JSON.stringify(buildViewModel(state, locale).piles));
    assert.equal(new Set(publicPiles).size, 1);
    for (const query of drawQueries()) {
      const models = states.map(state => buildInspectorModel(state, query, locale));
      const serialized = models.map(model => JSON.stringify(model));
      const markup = models.map(model => inspectorMarkup(model, locale));
      const context = `${locale} ${JSON.stringify(query)}`;
      assert.equal(new Set(serialized).size, 1, context);
      assert.equal(new Set(markup).size, 1, context);
      assert.doesNotMatch(serialized[0], /(?:card|temp)-\d+|"(?:rng|index|instanceId)":/);
      assert.doesNotMatch(markup[0], /(?:card|temp)-\d+|data-card-id|tabindex=/);
      assert.match(markup[0], locale === 'zh' ? /顺序隐藏/ : /Order hidden/);
    }
  }
  assert.equal(JSON.stringify(states), before);
});
