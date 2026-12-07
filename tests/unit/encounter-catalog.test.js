import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import test from 'node:test';
import { createRng } from '../../src/engine/rng.js';
import { endTowerTurn, previewTowerEndTurn, startTowerCombat } from '../../src/engine/tower-combat.js';
import { ENCOUNTER_CATALOG, ENCOUNTER_KINDS, encounterEndpoint, encounterPrinting, resolveEncounterPrinting,
  validateEncounterCatalog } from '../../src/worlds/encounter-catalog.js';
import { encounterPreset, FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { CUSTOM_SELECTABLE_PACK_IDS, floorCardPack } from '../../src/worlds/floor-card-packs.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { lateEndpointGoldens } from '../fixtures/sandbox-goldens.js';

const { printings } = ENCOUNTER_CATALOG;
const counts = ps => ENCOUNTER_KINDS.map(kind => new Set(ps.filter(p => p.kind === kind).map(p => p.faceId)).size);
const byVariant = variant => printings.filter(p => p.variant === variant);

test('the whole pinned catalog and preset graph is frozen, valid and points to shipped assets', () => {
  const seen = new Set();
  const visit = value => {
    if (typeof value === 'string' && value.startsWith('./assets/')) {
      assert.ok(statSync(new URL(`../../${value.slice(2)}`, import.meta.url)).isFile(), value);
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    assert.ok(Object.isFrozen(value));
    Object.values(value).forEach(visit);
  };
  assert.equal(validateEncounterCatalog(ENCOUNTER_CATALOG), ENCOUNTER_CATALOG);
  visit(ENCOUNTER_CATALOG);
  visit(FLOOR_PRESETS);
  assert.equal(FLOOR_PRESETS.length, 22);
  const originals = FLOOR_PRESETS.filter(p => ['original', 'marsh'].includes(p.group));
  assert.deepEqual(originals.map(p => p.id), CUSTOM_SELECTABLE_PACK_IDS);
  for (const locale of ['en', 'zh-CN']) {
    assert.equal(new Set(FLOOR_PRESETS.map(p => p.title[locale])).size, FLOOR_PRESETS.length);
    for (const preset of originals) {
      const { floor, star } = floorCardPack(preset.id);
      assert.ok(preset.title[locale].includes(` · F${floor}-${star}★ · `), `${preset.id} (${locale})`);
    }
  }
  for (const printing of printings) {
    assert.equal(encounterPrinting(printing.id), printing);
    assert.ok(FLOOR_PRESETS.some(p => p.printingIds.includes(printing.id)));
  }
  for (const id of ['f21-6', 'f22-0', 'f22-6']) assert.equal(encounterPreset(id), undefined);
  assert.equal(encounterPreset('f22-3').group, 'marsh');
  assert.equal(encounterPreset('kiln:year10').group, 'act1');
  assert.ok(encounterPreset('f21-0').printingIds.every(id => encounterPrinting(id).site === 'peaceful'));
});

test('Original and Tower Kiln retain exactly their distinct semantic faces', () => {
  assert.deepEqual(counts(byVariant('original')), [12, 4, 24, 4]);
  assert.deepEqual(counts(byVariant('depth')), [4, 3, 1, 3]);
  const [event] = byVariant('depth').filter(p => p.kind === 'event');
  assert.equal(event.id, 'tower/kiln:rebel2/event/two-hands/depth');
  assert.match(event.title.en, /Tower/);
  const keeper = p => resolveEncounterPrinting(p).cast.find(person => person.id === 'valve-keeper').combatProfile;
  const original = encounterPrinting('era/f21-5/event/two-hands');
  assert.notEqual(original.faceId, event.faceId);
  assert.equal(keeper(original).maxHp, keeper(event).maxHp);
  assert.ok(keeper(event).intents[1].effects.some(effect => effect.cardId === 'overheat'));
  assert.ok(!keeper(original).intents.flatMap(intent => intent.effects).some(effect => effect.cardId === 'overheat'));
});

test('all six late floors expose exactly their native Reprise faces and dual endpoint contracts', () => {
  for (const pack of [...ACT2_FLOORS, ...ACT3_FLOORS]) {
    const ps = encounterPreset(pack.id).printingIds.map(encounterPrinting);
    assert.deepEqual(counts(ps), [6, 2, 4, 1]);
    for (const p of ps.filter(p => p.variant === 'reprise')) {
      const def = resolveEncounterPrinting(p);
      const base = ps.find(other => other.variant === 'base' && resolveEncounterPrinting(other).id === def.id);
      assert.notEqual(base.faceId, p.faceId);
      assert.deepEqual(def.enemies.map(enemy => enemy.intents),
        resolveEncounterPrinting(base).enemies.map(enemy => [pack.fights.repeatIntent, ...enemy.intents]));
    }
  }
  for (const [pack, boss, champion, fixture, hp, freight, price, tribute] of lateEndpointGoldens) {
    const printing = encounterPrinting(`tower/${pack}/boss/${boss}/base`);
    const c = encounterEndpoint(printing);
    assert.deepEqual([c.targets[0].id, c.targets[1].id, c.hp, c.itemId, c.price, c.tribute],
      [champion, fixture, hp, freight, price, tribute]);
    for (let aid = -2; aid <= 2; aid++) {
      assert.equal(resolveEncounterPrinting(printing, { aid }).enemies[0].maxHp, hp - 6 * aid);
    }
  }
});

test('registration rejects broken source, face, effects, summons, event exits and endpoint references', () => {
  const edit = (fn, pattern) => {
    const catalog = structuredClone(ENCOUNTER_CATALOG);
    fn(catalog);
    assert.throws(() => validateEncounterCatalog(catalog), pattern);
  };
  edit(c => c.printings.push(c.printings[0]), /duplicate/);
  edit(c => { c.printings[0].source.star = -1; }, /source/);
  edit(c => { c.printings[0].title.en = ''; }, /text/);
  edit(c => { c.printings[0].iconRef = './assets/missing.svg'; }, /SVG/);
  edit(c => { c.printings[0].definitionRef = 'not-present'; }, /missing definition/);
  edit(c => { c.printings[1].faceId = c.printings[0].faceId; }, /face collision/);
  edit(c => { delete c.definitions[c.printings[0].definitionRef].outcomes.pass; }, /object/);
  edit(c => { c.printings.find(p => p.kind === 'boss').endpointProfileId = null; }, /endpoint/);
  const enemy = c => c.definitions['tower/act2:f24/normal/root-lane/base'].enemies[0];
  edit(c => { enemy(c).faction = 'ghost'; }, /expected one of/);
  edit(c => { enemy(c).intents[0].effects = [{ type: 'nonsense' }]; }, /effect type/);
  edit(c => { enemy(c).intents[0].effects = [{ type: 'summon', enemyId: 'ghost' }]; }, /summon definition/);
  edit(c => { enemy(c).intents[0].effects = [{ type: 'add-card', cardId: 'ghost', pile: 'hand' }]; }, /injectable/);
});

test('every catalog combat intent executes and previews in the Tower kernel', () => {
  const hero = getHeroClass('warrior');
  const state = { heroId: 'warrior', deck: hero.starterDeck, items: [], hp: hero.maxHp, maxHP: hero.maxHp };
  const node = { r: 1 };
  for (const printing of printings) {
    const def = resolveEncounterPrinting(printing);
    const enemies = def.enemies ?? def.cast.map(person => person.combatProfile).filter(Boolean);
    const encounter = { enemies, summons: def.summons };
    for (const enemy of [...enemies, ...(def.summons ?? [])]) {
      for (const intent of enemy.intents) {
        const initial = startTowerCombat(state, node, { ...encounter, enemies: [{ ...enemy, intents: [intent] }] },
          { startRng: createRng(printing.id) });
        const preview = previewTowerEndTurn(initial);
        const commit = endTowerTurn(initial);
        assert.deepEqual([preview.outcome, preview.hpAfter, preview.blockAfter, preview.hpLossCountAfter],
          [commit.combat.phase, commit.combat.player.hp, commit.combat.player.block, commit.tower.hpLossCount], printing.id);
        assert.ok(commit.combat.enemies.filter(foe => foe.hp > 0).length <= 3);
      }
    }
  }
});
