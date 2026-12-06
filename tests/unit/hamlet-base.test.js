import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allOwnedRelicIds, applyFreeFirstAid, buildEmbarkDeckAndItems, buyInfirmaryAid, checkoutLoadoutLoans, commitLoanConsumption,
  createHamletBase, minimumViabilityShortfall, quoteInfirmaryAid, quoteSalvage, quoteUpgradeTrack, reconcileReturnedLoans,
  salvageVaultCard, salvageVaultRelic, upgradeTrack, validateEmbarkLoadout, vaultSpoils,
} from '../../src/engine/hamlet-base.js';
import { deepFreeze } from '../../src/engine/types.js';
import { permanentEraCards } from '../../src/engine/world-era-combat.js';
import { HUNGOVER } from '../../src/worlds/climb-afflictions.js';
import {
  BLUEPRINT, BOX, CLASP, countEraCurses, eraModifiers, FREQUENCY_JAM, HEAVY_MEMORY, LAB_RARES, ORDINARY_ERA_RELICS, RING, RING_RARES,
} from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, ERA_PRICES } from '../../src/worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../../src/worlds/expedition-defs.js';
import {
  ACTIVE_KEEPSAKES, CARD_SALVAGE_PRICES, classifyHamletCard, classifyHamletRelic, EMERGENCY_PENALTY_PP, FIRST_AID_RATIO,
  GOLD_MIN_D, hamletCardDefinition, HAMLET_BUILDINGS, HAMLET_MODE, HAMLET_RULES, HAMLET_SCHEMA, HAMLET_TRACKS,
  INFIRMARY_HEAL_AMOUNT, INFIRMARY_HEAL_COST, isHamletCardUpgradable, MAX_EMBARK_PRINCIPAL, MAX_TRACK_LEVEL, RELIC_SALVAGE_PRICES,
  restHeal, retreatSpoilCap, SAFE_RETENTION_BY_D, safeRetentionRate, smithHeal, SPOIL_MIN_D, upgradeRequirementHint,
} from '../../src/worlds/hamlet-rules.js';
import { getHeroClass } from '../../src/worlds/heroes.js';

const W = 'warrior';
const R = 'rogue';
const fresh = (heroId = W) => structuredClone(createHamletBase({ heroId }));
const card = (id, cardId, upgraded = false) => ({ id, cardId, upgraded });
const cardSpoil = (instance, id = `cargo-${instance.id}`) => ({ kind: 'card', id, card: instance, sourceNodeId: 'fight-1', sourceKind: 'draft' });
const relicSpoil = relicId => ({ kind: 'relic', id: `cargo-${relicId}`, relicId, sourceNodeId: 'fight-1', sourceKind: 'drop' });
const keepsakeSpoil = (relicId, extra) => ({ kind: 'keepsake', id: `cargo-${relicId}`, relicId, ...extra });
const storyRares = [BLUEPRINT, ...LAB_RARES, ...RING_RARES];
const keepsakes = [CIPHER_STRIP, BOX, CLASP, RING];
const freight = ['sealed-forge-core', 'cut-prism'];
const bound = EXPEDITION_WORLDS.kiln.boundSkills[1].card.id;
const commonRelics = ORDINARY_ERA_RELICS.filter(relic => relic.rarity === 'common').map(relic => relic.id);
const uncommonRelics = ORDINARY_ERA_RELICS.filter(relic => relic.rarity === 'uncommon').map(relic => relic.id);
const rareRelics = ORDINARY_ERA_RELICS.filter(relic => relic.rarity === 'rare').map(relic => relic.id);
const reason = (base, loadout, hero = W) => validateEmbarkLoadout(base, hero, loadout).reasonKey;
const curses = [card('card-35', HUNGOVER.id), card('card-36', HEAVY_MEMORY.id)]
  .map(instance => ({ ...instance, combatsRemaining: 2, lastCountedNode: null }));
const loaner = (n, cardId) => ({ ...card(`train-${n}`, cardId), temporary: true });

function assertDeepFrozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  Object.values(value).forEach(assertDeepFrozen);
}

test('rules identity, localized buildings and eight independent upgrade tracks', () => {
  assert.deepEqual([HAMLET_SCHEMA, HAMLET_RULES, HAMLET_MODE], ['worlds/6', 'hamlet/1', 'hamlet']);
  assert.deepEqual([MAX_TRACK_LEVEL, MAX_EMBARK_PRINCIPAL, FIRST_AID_RATIO, INFIRMARY_HEAL_COST, INFIRMARY_HEAL_AMOUNT],
    [3, 200, 0.40, 20, 15]);
  const names = (id, en, zh) => [id, { en, 'zh-CN': zh }];
  assert.deepEqual(HAMLET_BUILDINGS.map(({ id, name }) => [id, name]), [
    names('training-hall', 'Training Hall', '演武场'), names('reliquary', 'Reliquary', '器物库'),
    names('waystone-depot', 'Waystone Depot', '归途驿站'), names('hearth-infirmary', 'Hearth Infirmary', '炉边医舍'),
  ]);
  const tracks = [
    ['training-hall', 'card-case', 'Card Case', '牌匣', [55, 85, 130], [2, 3, 4, 5]],
    ['training-hall', 'instruction', 'Instruction', '授业', [60, 100, 150]],
    ['reliquary', 'rack', 'Relic Rack', '挂架', [60, 90, 150], [1, 2, 3, 4]],
    ['reliquary', 'appraisal', 'Appraisal Desk', '鉴定台', [70, 110, 160]],
    ['waystone-depot', 'seal', 'Strongbox Seal', '钱匣封条', [50, 85, 120], [0, 5, 10, 15]],
    ['waystone-depot', 'packs', 'Pack Frame', '驮架', [60, 90, 130], [1, 2, 3, 4]],
    ['hearth-infirmary', 'cauldron', 'Tonic Cauldron', '药锅', [40, 65, 100], [0, 4, 8, 12]],
    ['hearth-infirmary', 'bandaging', 'Field Bandaging', '巧手包扎', [45, 70, 105], [0, 3, 6, 9]],
  ];
  assert.deepEqual(HAMLET_BUILDINGS.flatMap(b => b.tracks.map(t => [b.id, t.id])), tracks.map(t => t.slice(0, 2)));
  let base = { ...createHamletBase(), treasury: 2180 };
  for (const [buildingId, trackId, en, zh, costs, levels] of tracks) {
    const def = HAMLET_TRACKS[trackId];
    assert.equal(def.buildingId, buildingId);
    assert.deepEqual(def.name, { en, 'zh-CN': zh });
    assert.deepEqual(def.costs, costs);
    if (levels) assert.deepEqual(def.levels, levels);
    for (const [fromLevel, cost] of costs.entries()) {
      const toLevel = fromLevel + 1;
      const treasuryAfter = base.treasury - cost;
      assert.deepEqual(quoteUpgradeTrack(base, trackId), { allowed: true, reasonKey: null, trackId, buildingId,
        fromLevel, toLevel, cost, remainingTreasury: treasuryAfter });
      const { base: next, entry } = upgradeTrack(base, trackId);
      assert.deepEqual(entry, { kind: 'upgrade', trackId, fromLevel, toLevel, cost, treasuryAfter });
      assert.deepEqual(next, { ...base, treasury: treasuryAfter, tracks: { ...base.tracks, [trackId]: toLevel } });
      assert.equal(base.tracks[trackId], fromLevel);
      base = next;
    }
    assert.equal(quoteUpgradeTrack(base, trackId).reasonKey, 'maxLevel');
    assert.throws(() => upgradeTrack(base, trackId), /maxLevel/);
  }
  assert.equal(base.treasury, 0);
  assertDeepFrozen(HAMLET_BUILDINGS);
  assertDeepFrozen(HAMLET_TRACKS);
});

test('track upgrades refuse insufficient, negative, fractional and unsafe gold and invalid tracks or levels', () => {
  const base = fresh();
  for (const [treasury, expected] of [[54, 'notEnoughGold'], [-1, 'invalidTreasury'], [99.5, 'invalidTreasury'],
    [Infinity, 'invalidTreasury'], [Number.MAX_SAFE_INTEGER + 1, 'invalidTreasury']]) {
    const poor = { ...base, treasury };
    assert.equal(quoteUpgradeTrack(poor, 'card-case').reasonKey, expected);
    assert.throws(() => upgradeTrack(poor, 'card-case'), new RegExp(expected));
  }
  const exact = { ...base, treasury: 55 };
  assert.equal(upgradeTrack(exact, 'card-case').base.treasury, 0);
  for (const trackId of ['missing', 'toString', '__proto__']) {
    assert.equal(quoteUpgradeTrack(base, trackId).reasonKey, 'unknownTrack');
    assert.throws(() => upgradeTrack(base, trackId), /unknownTrack/);
  }
  for (const level of [-1, 0.5, 4]) {
    const bad = { ...base, tracks: { ...base.tracks, rack: level } };
    assert.equal(quoteUpgradeTrack(bad, 'rack').reasonKey, 'invalidLevel');
    assert.throws(() => upgradeTrack(bad, 'rack'), /invalidLevel/);
  }
});

test('Seal and Packs apply only after their respective victory thresholds; Rest and Smith heal with cap', () => {
  assert.deepEqual(SAFE_RETENTION_BY_D, [0, 0, 30, 50, 65, 65]);
  assert.deepEqual([GOLD_MIN_D, SPOIL_MIN_D, EMERGENCY_PENALTY_PP], [2, 3, 25]);
  for (let level = 0; level <= 3; level++) {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 8].map(d => safeRetentionRate(d, level)),
      [0, 0, 30, 50, 65, 65, 65].map((rate, d) => d < 2 ? rate : rate + 5 * level));
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(d => retreatSpoilCap(d, level)), [0, 0, 0, 1 + level, 1 + level, 1 + level]);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(d => retreatSpoilCap(d, level, true)), [0, 0, 0, level, level, level]);
    assert.equal(restHeal(20, 81, level), 25 + 4 * level);
    assert.equal(restHeal(80, 81, level), 1);
    assert.equal(restHeal(81, 81, level), 0);
    assert.equal(smithHeal(20, 81, level), 3 * level);
    assert.equal(smithHeal(80, 81, level), Math.min(1, 3 * level));
    assert.equal(smithHeal(81, 81, level), 0);
  }
});

test('fresh Warrior and Rogue have their exact starter cards, ID counters, tracks and health', () => {
  for (const [heroId, size, hp] of [[W, 10, 80], [R, 12, 70]]) {
    const base = createHamletBase({ heroId });
    assert.deepEqual(base, { treasury: 99, hp, maxHP: hp,
      tracks: { 'card-case': 0, instruction: 0, rack: 0, appraisal: 0, seal: 0, packs: 0, cauldron: 0, bandaging: 0 },
      core: getHeroClass(heroId).starterDeck, vaultCards: [], vaultRelics: [], keepsakes: [],
      linkedJamId: null, curses: [], nextId: size + 1 });
    assert.deepEqual(base.core.map(c => c.id), Array.from({ length: size }, (_, i) => `card-${i + 1}`));
    assert.notStrictEqual(base.core, getHeroClass(heroId).starterDeck);
    assertDeepFrozen(base);
    const packed = buildEmbarkDeckAndItems(base, heroId);
    assert.deepEqual(packed.deck, base.core);
    assert.deepEqual(packed.ownedLoans.cardIds, base.core.map(c => c.id));
    assert.equal(packed.principal, 0);
  }
  assert.deepEqual(createHamletBase(), createHamletBase({ heroId: W }));
  assert.throws(() => createHamletBase({ heroId: 'knight' }), /unknown hero/);
  assert.equal(reason(fresh(), {}, 'knight'), 'unknownHero');
});

test('starter + faces are opt-in common+ extras, base faces are free, and removed cards never respawn', () => {
  const base = fresh();
  base.core.shift();
  base.core[0].upgraded = true;
  base.vaultCards = [card('card-11', 'grit'), card('card-12', 'twin-cut')];
  deepFreeze(base);
  const id = base.core[0].id;
  const vaultCardIds = base.vaultCards.map(c => c.id);
  const standard = buildEmbarkDeckAndItems(base, W, { vaultCardIds });
  assert.equal(standard.deck.find(c => c.id === id).upgraded, false);
  assert.equal(standard.deck.some(c => c.id === 'card-1'), false);
  assert.equal(base.core[0].upgraded, true);
  assert.equal(reason(base, { upgradedStarterIds: [id] }), 'instructionTier');
  assert.equal(reason(base, { upgradedStarterIds: ['card-1'] }), 'invalidStarter');
  assert.equal(reason(base, { upgradedStarterIds: [base.core[1].id] }), 'invalidStarter');
  const instructed = { ...base, tracks: { ...base.tracks, instruction: 1 } };
  assert.equal(reason(instructed, { upgradedStarterIds: [id], vaultCardIds }), 'cardCaseCapacity');
  const optIn = buildEmbarkDeckAndItems(instructed, W, { upgradedStarterIds: [id], vaultCardIds: vaultCardIds.slice(0, 1) });
  assert.equal(optIn.deck.find(c => c.id === id).upgraded, true);
  assert.deepEqual(optIn.lockedLoadout.upgradedStarterIds, [id]);
  assert.equal(reason(instructed, { upgradedStarterIds: [id, id] }), 'duplicateSelection');
});

test('Card Case boundaries are exact and each vault card instance must be distinct and ordinary', () => {
  const base = fresh();
  base.vaultCards = Array.from({ length: 6 }, (_, i) => card(`card-${11 + i}`, 'cleave'));
  const ids = base.vaultCards.map(c => c.id);
  for (const [level, cap] of [2, 3, 4, 5].entries()) {
    base.tracks['card-case'] = level;
    assert.equal(reason(base, { vaultCardIds: ids.slice(0, cap) }), null);
    assert.equal(reason(base, { vaultCardIds: ids.slice(0, cap + 1) }), 'cardCaseCapacity');
  }
  assert.equal(reason(base, { vaultCardIds: [ids[0], ids[0]] }), 'duplicateSelection');
  assert.equal(reason(base, { vaultCardIds: ['unknown-id'] }), 'invalidVaultCard');
  for (const instance of [card('card-31', 'strike'), loaner(1, 'strike'), card('card-32', bound),
    card('card-33', 'unknown-card'), card('card-34', 'deadly-flask'), card('card-35', 'cleave', 'yes')]) {
    base.vaultCards = [instance];
    assert.equal(reason(base, { vaultCardIds: [instance.id] }), 'invalidVaultCard');
  }
  for (const bad of [null, 1, [], { vaultCardIds: 'card-11' }, { vaultCardIds: [1] }, { vaultCardIds: Array(1) }]) {
    assert.equal(validateEmbarkLoadout(base, W, bad).allowed, false);
  }
});

test('Instruction allows exact rarity/face boundaries and aggregate rare counts', () => {
  const base = fresh();
  base.tracks['card-case'] = 3;
  base.vaultCards = [card('c', 'cleave'), card('cp', 'grit', true), card('u', 'war-drum'), card('up', 'focus', true),
    card('r', 'blade-flurry'), card('rp', 'shield-wall', true), card('r2', 'second-wind')];
  for (const [level, ids] of [['c'], ['c', 'cp', 'u'], ['c', 'cp', 'u', 'up', 'r', 'r2'], base.vaultCards.map(c => c.id)].entries()) {
    base.tracks.instruction = level;
    for (const { id } of base.vaultCards) assert.equal(reason(base, { vaultCardIds: [id] }),
      ids.includes(id) ? null : 'instructionTier', `Lv${level} ${id}`);
  }
  assert.equal(reason(base, { vaultCardIds: ['r', 'rp'] }), null);
  assert.equal(reason(base, { vaultCardIds: ['r', 'r2', 'rp'] }), 'instructionTier');
  base.tracks.instruction = 2;
  assert.equal(reason(base, { vaultCardIds: ['r', 'c', 'up'] }), null);
  assert.equal(reason(base, { vaultCardIds: ['r', 'r2'] }), 'instructionTier');
  assert.equal(reason(base, { vaultCardIds: ['r', 'r2', 'u', 'c'] }), 'instructionTier');
});

test('Rack boundaries and Appraisal uncommon and rare caps are exact, including all story rares', () => {
  const base = fresh();
  base.vaultRelics = [...commonRelics, ...uncommonRelics, ...rareRelics, ...storyRares];
  const [c, c2] = commonRelics;
  const [u, u2] = uncommonRelics;
  const [r, r2, r3] = rareRelics;
  for (const [level, cap] of [1, 2, 3, 4].entries()) {
    base.tracks.rack = level;
    assert.equal(reason(base, { relicIds: commonRelics.slice(0, cap) }), null);
    assert.equal(reason(base, { relicIds: commonRelics.slice(0, cap + 1) }), 'rackCapacity');
  }
  for (let level = 0; level <= 3; level++) {
    base.tracks.appraisal = level;
    assert.equal(reason(base, { relicIds: [c, c2] }), null);
    assert.equal(reason(base, { relicIds: [c, u] }), level >= 1 ? null : 'appraisalTier');
    assert.equal(reason(base, { relicIds: [u, u2] }), level >= 2 ? null : 'appraisalTier');
    for (const id of [r, ...storyRares]) assert.equal(reason(base, { relicIds: [id] }), level >= 2 ? null : 'appraisalTier');
    assert.equal(reason(base, { relicIds: [u, r, r2] }), level >= 3 ? null : 'appraisalTier');
    assert.equal(reason(base, { relicIds: [r, r2, r3] }), 'appraisalTier');
  }
  base.tracks.rack = 1;
  assert.equal(reason(base, { relicIds: [r, c, BLUEPRINT] }), 'rackCapacity');
  assert.equal(reason(base, { relicIds: [r, r] }), 'duplicateSelection');
  assert.equal(reason(base, { relicIds: ['not-owned'] }), 'invalidRelic');
  for (const id of [...keepsakes, ...freight]) {
    base.vaultRelics.push(id);
    assert.equal(reason(base, { relicIds: [id] }), 'invalidRelic');
  }
});

test('shared classifiers and quality hints use the real hero, world and item definitions', () => {
  for (const heroId of [W, R]) {
    for (const def of permanentEraCards(heroId)) assert.deepEqual(hamletCardDefinition(def.id, heroId), def);
  }
  assert.equal(hamletCardDefinition('venom-blade', W), undefined);
  assert.equal(classifyHamletCard(card('a', 'grit')), 'ordinary');
  assert.equal(classifyHamletCard(card('a', 'strike')), 'starter');
  assert.equal(classifyHamletCard(loaner(1, 'strike')), 'training');
  assert.equal(classifyHamletCard(card('train-9', 'grit')), 'training');
  assert.equal(classifyHamletCard({ ...card('a', 'grit'), temporary: true }), 'training');
  assert.equal(classifyHamletCard(card('a', FREQUENCY_JAM.id)), 'jam');
  for (const curse of curses) assert.equal(classifyHamletCard(curse), 'countdown-curse');
  assert.equal(classifyHamletCard(card('a', bound)), 'floor-bound');
  for (const id of storyRares) assert.deepEqual(classifyHamletRelic(id), { kind: 'story-rare', rarity: 'rare', storyRare: true });
  for (const id of keepsakes) assert.deepEqual(classifyHamletRelic(id), { kind: 'keepsake' });
  for (const id of freight) assert.deepEqual(classifyHamletRelic(id), { kind: 'freight' });
  for (const [cardId, faces] of [['grit', [0, 1]], ['focus', [1, 2]], ['blade-flurry', [2, 3]]]) {
    for (const [upgraded, level] of faces.entries()) {
      assert.deepEqual(upgradeRequirementHint('card', card('a', cardId, Boolean(upgraded))), { trackId: 'instruction', level });
    }
  }
  assert.deepEqual(upgradeRequirementHint('card', card('a', 'strike', true)), { trackId: 'instruction', level: 1 });
  assert.deepEqual(upgradeRequirementHint('card', card('a', 'blade-flurry'), { rareCount: 2 }), { trackId: 'instruction', level: 3 });
  assert.equal(upgradeRequirementHint('card', card('a', 'blade-flurry'), { rareCount: 3 }), null);
  for (const [id, level] of [[commonRelics[0], 0], [uncommonRelics[0], 1], [BLUEPRINT, 2]]) {
    assert.deepEqual(upgradeRequirementHint('relic', id), { trackId: 'appraisal', level });
  }
  assert.deepEqual(upgradeRequirementHint('relic', uncommonRelics[0], { uncommonCount: 2 }), { trackId: 'appraisal', level: 2 });
  assert.deepEqual(upgradeRequirementHint('relic', BLUEPRINT, { rareCount: 2 }), { trackId: 'appraisal', level: 3 });
  assert.equal(upgradeRequirementHint('card', loaner(1, 'strike')), null);
  assert.equal(upgradeRequirementHint('relic', BOX), null);
  assert.equal(isHamletCardUpgradable(card('a', 'strike'), W), true);
  assert.equal(isHamletCardUpgradable(card('a', 'grit', true), W), false);
  for (const instance of [loaner(1, 'strike'), card('train-5', 'defend'), card('a', bound), ...curses]) {
    assert.equal(isHamletCardUpgradable(instance, W), false);
  }
});

test('viability prompts for legal full fixes and qualifying IDs, counting target poison but not Jam or passive skills', () => {
  const base = fresh(R);
  base.core = base.core.filter(c => c.cardId === 'defend');
  const poison = card('card-20', 'deadly-flask');
  const block = card('card-21', 'blur-step');
  const nonDamage = card('card-22', 'steam-vent');
  base.vaultCards = [block, poison, nonDamage];
  const selected = [...base.core, card('card-40', FREQUENCY_JAM.id), ...curses, card('bound-kiln-1', bound)];
  const shortfall = minimumViabilityShortfall(base, R, selected, base.vaultCards);
  assert.deepEqual(shortfall, { viable: false, missingPlayable: 0, missingDamage: true, needsVaultPick: true,
    qualifyingVaultCardIds: [poison.id], trainingLoaners: [] });
  assert.equal(reason(base, { vaultCardIds: [block.id] }, R), 'needsVaultPick');
  assert.throws(() => buildEmbarkDeckAndItems(base, R), /needsVaultPick/);
  assert.deepEqual(buildEmbarkDeckAndItems(base, R, { vaultCardIds: [poison.id] }).trainingLoaners, []);

  base.core.length = 3;
  const quote = validateEmbarkLoadout(base, R);
  assert.equal(quote.missingPlayable, 2);
  assert.deepEqual(quote.qualifyingVaultCardIds, [block.id, poison.id, nonDamage.id]);
  assert.equal(quote.reasonKey, 'needsVaultPick');
  assert.equal(reason(base, { vaultCardIds: [block.id, poison.id] }, R), null);
  base.vaultCards = [block, nonDamage];
  assert.deepEqual(buildEmbarkDeckAndItems(base, R).trainingLoaners, [loaner(1, 'strike'), loaner(2, 'defend')]);
});

test('viability respects free slots, instruction faces, and remaining rare allowance without auto-picking', () => {
  const base = fresh();
  base.core = base.core.filter(c => c.cardId === 'defend');
  base.core[0].upgraded = true;
  const rareSkill = card('card-20', 'shield-wall');
  const rareAttack = card('card-21', 'blade-flurry');
  const commonSkill = card('card-22', 'steam-vent');
  const uncommonAttack = card('card-23', 'heavy-hand');
  base.vaultCards = [rareSkill, rareAttack, commonSkill, uncommonAttack];
  assert.equal(reason(base, {}, W), null); // must ignore attacks forbidden at Lv0
  assert.deepEqual(buildEmbarkDeckAndItems(base, W).trainingLoaners, [loaner(1, 'strike')]);
  base.tracks.instruction = 2;
  assert.deepEqual(validateEmbarkLoadout(base, W).qualifyingVaultCardIds, [rareAttack.id, uncommonAttack.id]);
  const selectedRare = validateEmbarkLoadout(base, W, { vaultCardIds: [rareSkill.id] });
  assert.deepEqual(selectedRare.qualifyingVaultCardIds, [uncommonAttack.id]);
  const fullCase = validateEmbarkLoadout(base, W, { upgradedStarterIds: [base.core[0].id], vaultCardIds: [rareSkill.id] });
  assert.deepEqual(fullCase.trainingLoaners, [loaner(1, 'strike')]);
  assert.equal(fullCase.needsVaultPick, false);

  base.core.length = 3;
  base.vaultCards = [rareSkill, rareAttack];
  assert.deepEqual(validateEmbarkLoadout(base, W).trainingLoaners, [loaner(1, 'strike'), loaner(2, 'defend')]);
  base.tracks.instruction = 3;
  assert.deepEqual(validateEmbarkLoadout(base, W).qualifyingVaultCardIds, [rareSkill.id, rareAttack.id]);
  base.vaultCards = [];
  base.core = [fresh().core[0]];
  assert.deepEqual(buildEmbarkDeckAndItems(base, W).trainingLoaners, [1, 2, 3, 4].map(i => loaner(i, 'defend')));
  base.core.length = 0;
  const empty = buildEmbarkDeckAndItems(base, W);
  assert.deepEqual(empty.trainingLoaners, [loaner(1, 'strike'), ...[2, 3, 4, 5].map(i => loaner(i, 'defend'))]);
  assert.deepEqual(empty.ownedLoans.cardIds, []);
  assert.deepEqual(empty.deck, empty.trainingLoaners);
  assertDeepFrozen(empty);
});

test('BOX and its Jam are atomic, curses always ride, and only the chosen keepsake passive is active', () => {
  const base = fresh();
  base.curses = structuredClone(curses);
  base.vaultCards = [card('card-12', 'grit'), card('card-13', 'cleave')];
  base.vaultRelics = [commonRelics[0]];
  base.keepsakes = [...keepsakes];
  assert.deepEqual(ACTIVE_KEEPSAKES, [CLASP, RING]);
  assert.equal(reason(base, {}), 'invalidLinkedJam');
  base.linkedJamId = 'card-1';
  assert.equal(reason(base, {}), 'invalidLinkedJam');
  base.linkedJamId = 'card-12';
  assert.equal(reason(base, {}), 'invalidLinkedJam');
  base.linkedJamId = 'train-1';
  assert.equal(reason(base, {}), 'invalidLinkedJam');
  base.linkedJamId = 'card-11';
  assert.equal(reason({ ...base, keepsakes: [CLASP] }, {}), 'invalidLinkedJam');
  deepFreeze(base);
  const loadout = { vaultCardIds: base.vaultCards.map(c => c.id), relicIds: [...base.vaultRelics] };
  for (const activeKeepsake of [null, CLASP, RING]) {
    const leg = buildEmbarkDeckAndItems(base, W, { ...loadout, activeKeepsake });
    assert.deepEqual(leg.keepsakes, keepsakes);
    assert.deepEqual(leg.deck.slice(-3), [card('card-11', FREQUENCY_JAM.id), ...curses]);
    assert.deepEqual(leg.ownedLoans.keepsakeIds, keepsakes);
    assert.equal(leg.ownedLoans.linkedJamId, 'card-11');
    assert.deepEqual(leg.items, [...base.vaultRelics, ...(activeKeepsake ? [activeKeepsake] : [])]);
    assert.deepEqual(leg.combatItems, leg.items);
    // Clasp's first-attack hook is keyed by membership; Ring uses a modifier.
    assert.equal(leg.combatItems.includes(CLASP), activeKeepsake === CLASP);
    assert.equal(eraModifiers(leg.combatItems).some(mod => mod.id === RING), activeKeepsake === RING);
  }
  for (const activeKeepsake of [BOX, CIPHER_STRIP, 'fake', [CLASP, RING]]) {
    assert.equal(reason(base, { activeKeepsake }), 'invalidActiveKeepsake');
  }
  assert.equal(reason(fresh(), { activeKeepsake: RING }), 'invalidActiveKeepsake');
  assert.equal(reason({ ...base, curses: [card('bad', 'defend')] }, {}), 'invalidCurse');
});

test('ownership exclusion includes unequipped vault, loaned, keepsake and cargo relic IDs once', () => {
  const base = { ...fresh(), vaultRelics: [commonRelics[0], BLUEPRINT], keepsakes: [RING, CLASP] };
  const leg = deepFreeze({ ownedLoans: { relicIds: [commonRelics[0], commonRelics[1]] }, newCargo: [
    relicSpoil(rareRelics[0]), relicSpoil(BLUEPRINT), keepsakeSpoil(CIPHER_STRIP), cardSpoil(card('card-32', 'cleave')),
    { kind: 'freight', relicId: freight[0] },
  ] });
  assert.deepEqual(allOwnedRelicIds(base), [...base.vaultRelics, ...base.keepsakes].sort());
  const owned = allOwnedRelicIds(base, leg);
  assert.deepEqual(owned, [commonRelics[0], BLUEPRINT, commonRelics[1], RING, CLASP, rareRelics[0], CIPHER_STRIP].sort());
  assertDeepFrozen(owned);
});

test('principal bounds include 0G; checkout locks choices, advances no health, and charges only principal', () => {
  const base = fresh();
  base.hp = 29;
  const v = card('card-11', 'grit');
  base.vaultCards = [v];
  base.vaultRelics = [commonRelics[0]];
  const loadout = { principal: 42, vaultCardIds: [v.id], relicIds: [...base.vaultRelics] };
  const copy = structuredClone(loadout);
  const leg = checkoutLoadoutLoans(base, W, loadout);
  assert.deepEqual(leg.lockedLoadout, { ...loadout, upgradedStarterIds: [], activeKeepsake: null });
  assert.deepEqual(leg.ownedLoans, { cardIds: [...base.core.map(c => c.id), v.id], relicIds: base.vaultRelics,
    keepsakeIds: [], linkedJamId: null });
  assert.deepEqual(leg.entry, { kind: 'loan', ownedLoans: leg.ownedLoans, principal: 42, treasuryAfter: 57 });
  assert.deepEqual(leg.base, { ...base, treasury: 57 });
  assert.deepEqual(loadout, copy);
  assert.equal(Object.isFrozen(loadout.vaultCardIds), false);
  assert.equal(Object.isFrozen(v), false);
  assertDeepFrozen(leg);
  loadout.vaultCardIds.length = 0;
  assert.deepEqual(leg.lockedLoadout.vaultCardIds, [v.id]);
  assert.throws(() => checkoutLoadoutLoans(leg.base, W, {}, leg), /activeLeg/);
  for (const [treasury, principal] of [[0, 0], [20, 20], [200, 200], [500, 200]]) {
    assert.equal(checkoutLoadoutLoans({ ...base, treasury }, W, { principal }).base.treasury, treasury - principal);
  }
  for (const [treasury, principal] of [[0, 1], [99, 100], [500, 201], [500, -1], [500, 2.3], [500, '2'], [500, NaN], [500, Infinity]]) {
    const state = { ...base, treasury };
    assert.equal(reason(state, { principal }), 'invalidPrincipal');
    assert.throws(() => checkoutLoadoutLoans(state, W, { principal }), /invalidPrincipal/);
  }
  assert.equal(reason({ ...base, treasury: -1 }, { principal: 0 }), 'invalidTreasury');
});

test('salvage pays exact tier prices once, never premiums for upgrades, and loses money against ERA shop prices', () => {
  assert.deepEqual(CARD_SALVAGE_PRICES, { common: 5, uncommon: 9, rare: 15 });
  assert.deepEqual(RELIC_SALVAGE_PRICES, { common: 12, uncommon: 20, rare: 32 });
  assertDeepFrozen(CARD_SALVAGE_PRICES);
  assertDeepFrozen(RELIC_SALVAGE_PRICES);
  for (const [i, [cardId, cardGold, relicId, relicGold]] of [
    ['cleave', 5, commonRelics[0], 12], ['focus', 9, uncommonRelics[0], 20], ['blade-flurry', 15, rareRelics[0], 32],
  ].entries()) {
    for (const upgraded of [false, true]) {
      const instance = card('card-11', cardId, upgraded);
      const base = deepFreeze({ ...fresh(), treasury: 0, vaultCards: [instance], vaultRelics: [relicId], nextId: 12 });
      assert.deepEqual(quoteSalvage(base, { kind: 'card', id: instance.id }), { allowed: true, reasonKey: null,
        kind: 'card', id: instance.id, gold: cardGold, treasuryAfter: cardGold });
      const cardSale = salvageVaultCard(base, instance.id);
      assert.deepEqual(cardSale, { base: { ...base, treasury: cardGold, vaultCards: [] }, gold: cardGold,
        entry: { kind: 'salvage', itemKind: 'card', id: instance.id, cardId, gold: cardGold, treasuryAfter: cardGold } });
      assert.deepEqual(quoteSalvage(cardSale.base, { kind: 'relic', id: relicId }), { allowed: true, reasonKey: null,
        kind: 'relic', id: relicId, gold: relicGold, treasuryAfter: cardGold + relicGold });
      const relicSale = salvageVaultRelic(cardSale.base, relicId);
      assert.deepEqual(relicSale.base.vaultRelics, []);
      assert.deepEqual(relicSale.entry, { kind: 'salvage', itemKind: 'relic', id: relicId, relicId,
        gold: relicGold, treasuryAfter: cardGold + relicGold });
      assert.throws(() => salvageVaultCard(cardSale.base, instance.id), /notInVault/);
      assert.throws(() => salvageVaultRelic(relicSale.base, relicId), /notInVault/);
      assert.ok(cardSale.gold < ERA_PRICES.card[i]);
      assert.ok(relicSale.gold < ERA_PRICES.relic[i]);
    }
  }
});

test('salvage refuses loaned originals, non-vault cargo and every forbidden classification', () => {
  const base = fresh();
  const ordinary = card('card-14', 'grit');
  const forbidden = [card('card-11', 'strike'), loaner(1, 'defend'), card('train-15', 'cleave'),
    { ...card('card-12', 'cleave'), temporary: true }, card('card-13', FREQUENCY_JAM.id), card('bound-kiln-1', bound),
    ...curses, card('card-16', 'iron-shackle'), card('card-17', 'dazed')];
  base.vaultCards = [...forbidden, ordinary];
  base.vaultRelics = [...storyRares, ...keepsakes, ...freight, commonRelics[0]];
  for (const { id } of forbidden) {
    assert.equal(quoteSalvage(base, { kind: 'card', id }).reasonKey, 'notSalvageable');
    assert.throws(() => salvageVaultCard(base, id), /notSalvageable/);
  }
  for (const id of [...storyRares, ...keepsakes, ...freight]) {
    assert.equal(quoteSalvage(base, { kind: 'relic', id }).reasonKey, 'notSalvageable');
    assert.throws(() => salvageVaultRelic(base, id), /notSalvageable/);
  }
  assert.throws(() => salvageVaultCard(base, base.core[0].id), /notInVault/);
  const leg = checkoutLoadoutLoans(base, W, { vaultCardIds: [ordinary.id], relicIds: [commonRelics[0]] });
  assert.throws(() => salvageVaultCard(leg.base, ordinary.id, leg), /itemLoaned/);
  assert.throws(() => salvageVaultRelic(leg.base, commonRelics[0], leg), /itemLoaned/);
  assert.throws(() => salvageVaultRelic(leg.base, commonRelics[1], { newCargo: [relicSpoil(commonRelics[1])] }), /notInVault/);
  assert.throws(() => salvageVaultCard({ ...base, treasury: Number.MAX_SAFE_INTEGER }, ordinary.id), /invalidTreasury/);
  assert.throws(() => salvageVaultRelic({ ...base, treasury: -12 }, commonRelics[0]), /invalidTreasury/);
});

test('unconsumed loans stay intact, kept upgrade deltas persist, and a spent principal is not reminted', () => {
  const owned = { ...fresh(), vaultCards: [card('card-11', 'grit')], vaultRelics: [commonRelics[0]], nextId: 12 };
  owned.core[2].upgraded = true;
  const loan = checkoutLoadoutLoans(owned, W, { vaultCardIds: ['card-11'], relicIds: [...owned.vaultRelics], principal: 50 });
  const options = { ownedLoans: loan.ownedLoans, consumedLoans: [], hpAfterAid: 32, principalReturned: 12, earnedReturned: 8 };
  const returned = reconcileReturnedLoans(loan.base, options);
  assert.deepEqual(returned, { ...owned, treasury: 69, hp: 32 });
  assert.equal(returned.core[0].upgraded, false);
  assert.equal(returned.core[2].upgraded, true);
  assert.equal(returned.vaultCards[0].upgraded, false);
  assert.equal(loan.principal - options.principalReturned, 38);
  const kept = reconcileReturnedLoans(loan.base, { ...options, keptUpgradeDeltas: [
    { instanceId: 'card-1' }, { instanceId: 'card-11' }, { instanceId: 'card-3' },
  ] });
  assert.equal(kept.core[0].upgraded, true);
  assert.equal(kept.core[2].upgraded, true);
  assert.equal(kept.vaultCards[0].upgraded, true);
  assert.equal(loan.base.core[0].upgraded, false);
  for (const instanceId of ['train-1', 'bound-kiln-1', 'not-loaned']) {
    assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, keptUpgradeDeltas: [{ instanceId }] }), /notLoanedCard/);
  }
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, keptUpgradeDeltas: [{ instanceId: 'card-1' },
    { instanceId: 'card-1' }] }), /duplicateUpgradeDelta/);
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, principalReturned: 201 }), /returned principal/);
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, earnedReturned: -1 }), /returned earnings/);
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, hpAfterAid: 81 }), /returned HP/);
});

test('committed removal/surrender consumes starter, card, relic, inactive keepsake, and BOX with Jam permanently', () => {
  const owned = vaultSpoils(fresh(), [cardSpoil(card('card-12', 'grit')), cardSpoil(card('card-13', 'cleave')),
    relicSpoil(commonRelics[0]), keepsakeSpoil(BOX, { linkedJamId: 'card-11' }), keepsakeSpoil(RING), keepsakeSpoil(CIPHER_STRIP)]);
  const loan = checkoutLoadoutLoans(owned, W, { vaultCardIds: ['card-12'], relicIds: [commonRelics[0]], activeKeepsake: null });
  let state = { base: loan.base, consumedLoans: [] };
  for (const action of [{ kind: 'card', id: 'card-1' }, { kind: 'card', id: 'card-12' }, { kind: 'relic', id: commonRelics[0] },
    { kind: 'keepsake', id: RING }, { kind: 'keepsake', id: BOX }]) {
    state = commitLoanConsumption(state.base, loan.ownedLoans, state.consumedLoans, action);
    assert.equal(state.entry.kind, 'consume');
    assert.deepEqual(state.entry.consumed[0], action);
  }
  assert.deepEqual(state.entry.consumed, [{ kind: 'keepsake', id: BOX }, { kind: 'card', id: 'card-11' }]);
  assert.equal(state.consumedLoans.length, 6);
  assert.deepEqual(state.base.keepsakes, [CIPHER_STRIP]);
  assert.equal(state.base.linkedJamId, null);
  assert.equal(state.base.core.length, 9);
  assert.deepEqual(state.base.vaultCards.map(c => c.id), ['card-13']);
  assert.deepEqual(state.base.vaultRelics, []);
  assert.equal(loan.base.linkedJamId, 'card-11');
  assert.deepEqual(loan.base.keepsakes, [BOX, RING, CIPHER_STRIP]);
  for (const id of ['card-13', 'card-11', 'train-1', 'bound-kiln-1']) {
    assert.throws(() => commitLoanConsumption(loan.base, loan.ownedLoans, [], { kind: 'card', id }), /notLoanedCard/);
  }
  assert.throws(() => commitLoanConsumption(loan.base, loan.ownedLoans, [], { kind: 'keepsake', id: CIPHER_STRIP }), /notTurnInKeepsake/);
  assert.throws(() => commitLoanConsumption(state.base, loan.ownedLoans, state.consumedLoans, { kind: 'keepsake', id: BOX }), /notTurnInKeepsake/);
  const returned = reconcileReturnedLoans(state.base, { ownedLoans: loan.ownedLoans, consumedLoans: state.consumedLoans,
    keptUpgradeDeltas: [{ instanceId: 'card-12' }], hpAfterAid: 32 });
  assert.deepEqual(returned, { ...state.base, hp: 32 });
  assert.throws(() => reconcileReturnedLoans(state.base, { ownedLoans: loan.ownedLoans, consumedLoans: state.consumedLoans,
    hpAfterAid: 32, keptSpoils: [cardSpoil(card('card-12', 'grit'))] }), /duplicate card ID/);
  const embark = buildEmbarkDeckAndItems(returned, W);
  assert.deepEqual(embark.deck, loan.deck.filter(c => !['card-1', 'card-11', 'card-12'].includes(c.id)));
  assert.deepEqual(embark.keepsakes, [CIPHER_STRIP]);
});

test('vault storage ignores outbound tiers, preserves stable IDs, advances allocation and refuses duplicates or transient items', () => {
  const base = fresh();
  const rare = card('card-50', 'blade-flurry', true);
  const spoils = deepFreeze([cardSpoil(rare), cardSpoil({ cardId: 'cleave', upgraded: false }), relicSpoil(rareRelics[0]),
    relicSpoil(BLUEPRINT), keepsakeSpoil(BOX), keepsakeSpoil(CIPHER_STRIP)]);
  const vaulted = vaultSpoils(base, spoils);
  assert.deepEqual(vaulted.vaultCards, [rare, card('card-51', 'cleave')]);
  assert.deepEqual(vaulted.vaultRelics, [rareRelics[0], BLUEPRINT]);
  assert.deepEqual(vaulted.keepsakes, [BOX, CIPHER_STRIP]);
  assert.equal(vaulted.linkedJamId, 'card-52');
  assert.equal(vaulted.nextId, 53);
  const mixed = vaultSpoils(base, [keepsakeSpoil(BOX), cardSpoil(card('card-11', 'grit'))]);
  assert.equal(mixed.linkedJamId, 'card-12');
  assert.deepEqual(mixed.vaultCards, [card('card-11', 'grit')]);
  assert.equal(mixed.nextId, 13);
  assertDeepFrozen(vaulted);
  assert.deepEqual(base, fresh());
  assert.equal(reason(vaulted, { vaultCardIds: [rare.id] }), 'instructionTier');
  assert.equal(reason(vaulted, { relicIds: [BLUEPRINT] }), 'appraisalTier');
  assert.throws(() => vaultSpoils(vaulted, [cardSpoil(rare)]), /duplicate card ID/);
  for (const id of [base.core[0].id, vaulted.linkedJamId]) {
    assert.throws(() => vaultSpoils(vaulted, [cardSpoil(card(id, 'grit'))]), /duplicate card ID/);
  }
  assert.throws(() => vaultSpoils(vaulted, [relicSpoil(BLUEPRINT)]), /duplicateRelic/);
  assert.throws(() => vaultSpoils(base, [relicSpoil(BLUEPRINT), relicSpoil(BLUEPRINT)]), /duplicateRelic/);
  assert.throws(() => vaultSpoils(vaulted, [keepsakeSpoil(BOX)]), /duplicateRelic/);
  for (const id of freight) assert.throws(() => vaultSpoils(base, [relicSpoil(id)]), /notVaultableRelic/);
  for (const instance of [loaner(1, 'strike'), card('train-2', 'defend'), card('card-60', bound), card('card-60', 'strike'),
    card('card-60', FREQUENCY_JAM.id), ...curses]) {
    assert.throws(() => vaultSpoils(base, [cardSpoil(instance)]), /notVaultableCard/);
  }
  const many = Array.from({ length: 40 }, (_, i) => cardSpoil(card(`card-${200 + i}`, 'blade-flurry', true)));
  assert.equal(vaultSpoils(base, many).vaultCards.length, 40);
});

test('settlement stores kept spoils and guaranteed rares, discards transient cards, and preserves genuine curse ticks', () => {
  const base = vaultSpoils({ ...fresh(), curses }, [relicSpoil(BLUEPRINT)]);
  const loan = checkoutLoadoutLoans(base, W, {});
  const oneFight = countEraCurses(loan.deck, 'fight-1').deck;
  const reticked = countEraCurses(oneFight, 'fight-1').deck;
  const updatedCurses = reticked.filter(c => classifyHamletCard(c) === 'countdown-curse');
  const options = { ownedLoans: loan.ownedLoans, consumedLoans: [], hpAfterAid: 32, updatedCurses,
    keptSpoils: [cardSpoil(card('card-80', 'blade-flurry', true)), cardSpoil(loaner(1, 'strike')),
      cardSpoil(card('bound-kiln-1', bound)), relicSpoil(rareRelics[0])],
    autoVaultedStoryRares: [...storyRares, BLUEPRINT] };
  const returned = reconcileReturnedLoans(loan.base, options);
  assert.deepEqual(returned.vaultCards, [card('card-80', 'blade-flurry', true)]);
  assert.deepEqual(returned.vaultRelics, [BLUEPRINT, rareRelics[0], ...LAB_RARES, ...RING_RARES]);
  assert.equal(returned.nextId, 81);
  assert.deepEqual(returned.curses, curses.map(c => ({ ...c, combatsRemaining: 1, lastCountedNode: 'fight-1' })));
  assert.deepEqual(base.curses, curses);
  assert.deepEqual(countEraCurses(returned.curses, 'fight-2').deck, []);
  assert.deepEqual(reconcileReturnedLoans(loan.base, { ...options, updatedCurses: [] }).curses, []);
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, autoVaultedStoryRares: [rareRelics[0]] }), /notStoryRare/);
  assert.throws(() => reconcileReturnedLoans(loan.base, { ...options, keptSpoils: [relicSpoil(BLUEPRINT)] }), /duplicateRelic/);
});

test('F20 free aid is exactly ceil(40%) after retreat/defeat, never lowers healthy HP, and clamps outliers', () => {
  for (const [base, minimum] of [[fresh(W), 32], [fresh(R), 28], [{ ...fresh(W), maxHP: 86 }, 35]]) {
    for (const [before, after] of [[0, minimum], [-3, minimum], [minimum, minimum], [minimum + 1, minimum + 1],
      [base.maxHP, base.maxHP], [base.maxHP + 12, base.maxHP]]) {
      assert.deepEqual(applyFreeFirstAid(base, before), { base: { ...base, hp: after }, hpBeforeAid: before, hpAfterAid: after });
    }
  }
  for (const hp of [NaN, Infinity, 0.5, '1', null, undefined]) assert.throws(() => applyFreeFirstAid(fresh(), hp), /return HP/);
});

test('paid aid previews exact healing for 20G, clamps at max HP and refuses full HP or insufficient gold', () => {
  for (const [hp, heal] of [[1, 15], [65, 15], [76, 4], [79, 1]]) {
    const base = deepFreeze({ ...fresh(), hp, treasury: 20 });
    assert.deepEqual(quoteInfirmaryAid(base), { allowed: true, reasonKey: null, cost: 20, heal, treasuryAfter: 0 });
    const paid = buyInfirmaryAid(base);
    assert.deepEqual(paid, { base: { ...base, hp: hp + heal, treasury: 0 }, heal, cost: 20,
      entry: { kind: 'aid', heal, cost: 20, treasuryAfter: 0 } });
    assertDeepFrozen(paid);
  }
  for (const [hp, treasury, key] of [[80, 20, 'fullHealth'], [79, 19, 'notEnoughGold'], [2, 0, 'notEnoughGold'],
    [1, -20, 'invalidTreasury'], [1, 25.5, 'invalidTreasury'], [NaN, 99, 'invalidHealth']]) {
    const base = { ...fresh(), hp, treasury };
    assert.equal(quoteInfirmaryAid(base).reasonKey, key);
    assert.throws(() => buyInfirmaryAid(base), new RegExp(key));
  }
});
