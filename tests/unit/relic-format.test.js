import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIMB_RELICS } from '../../src/worlds/climb-relics.js';
import { ERA_RELICS } from '../../src/worlds/era-items.js';
import { TOWER_RELICS } from '../../src/worlds/tower-keywords.js';
import { ACT2_RELICS } from '../../src/worlds/tower-act2.js';
import { ACT3_RELICS } from '../../src/worlds/tower-act3.js';
import { inspectorMarkup } from '../../src/ui/components/inspector.js';
import { customModel } from '../../src/ui/custom-view.js';
import { label } from '../../src/ui/i18n.js';
import { formatRelicMarkup, formatRelicRules, relicGlossary, relicHooks } from '../../src/ui/relic-format.js';
import { queryInspector } from '../../src/ui/viewmodel.js';
import { inspectorZone } from '../../src/ui/worlds-view.js';
import { start } from '../fixtures/sandbox-policy.js';

const catalogs = { CLIMB_RELICS, ERA_RELICS, TOWER_RELICS, ACT2_RELICS, ACT3_RELICS };
const timings = {
  en: { onCombatStart: 'Start of combat', onTurnStart: 'Start of each turn', onTurnEnd: 'End of each turn', pickup: 'On pickup' },
  zh: { onCombatStart: '每场战斗开始时', onTurnStart: '每回合开始时', onTurnEnd: '每回合结束时', pickup: '获得时' },
};

for (const [catalog, defs] of Object.entries(catalogs)) {
  for (const locale of ['en', 'zh']) test(`${catalog} has complete, single-source rules and Sandbox inspector faces in ${locale}`, () => {
    const vm = customModel(start(), locale);
    const faces = defs.map(def => vm.item(def.id));
    const model = queryInspector([inspectorZone('items', faces, 'Items')], { zone: 'items' }, locale);
    const grid = inspectorMarkup(model, locale);
    for (const [index, def] of defs.entries()) {
      const face = faces[index];
      const hooks = relicHooks(def, locale);
      assert.ok(hooks.length, def.id);
      assert.deepEqual(face.hooks, hooks, def.id);
      assert.ok(face.origin && face.costLabel && face.scopeLabel.includes(' · '), def.id);
      const rules = formatRelicRules(face, locale);
      assert.equal(face.rules, rules);
      assert.doesNotMatch(rules, /开场|\bOpen:|\bStart:|undefined|No effect|无效果/u, def.id);
      const detail = inspectorMarkup(model, locale, 'detail', face.stackKey);
      const markup = formatRelicMarkup(face);
      for (const { id, label, effects } of hooks) {
        assert.ok(effects.every(Boolean), def.id);
        if (def.hooks[id]?.length) {
          assert.equal(label, timings[locale][id], def.id);
          assert.equal(effects.length, def.hooks[id].length, def.id);
          const prefix = `${label}${locale === 'zh' ? '：' : ': '}`;
          assert.equal(rules.split(prefix).length, 2, def.id);
          assert.ok(rules.includes(prefix + effects.join(locale === 'zh' ? '、' : ', ')), def.id);
        } else {
          assert.equal(hooks.length, 1, def.id);
          assert.equal(rules, effects[0], def.id);
          assert.match(rules, locale === 'zh' ? /^(每场战斗首次|携带)/ : /^(First .*each combat|Carries)/, def.id);
        }
        for (const html of [grid, detail, markup]) {
          assert.ok(html.includes(label), def.id);
          for (const effect of effects) assert.ok(html.includes(effect), def.id);
        }
      }
      if (Object.keys(def.hooks).length) {
        assert.equal(hooks.length, Object.keys(def.hooks).length, def.id);
        assert.equal(face.description, undefined, def.id);
      }
    }
  });
}

test('relic details explain standard statuses and Tower mechanics in both languages', () => {
  const sources = {
    ritual: 'first-hammer', thorns: 'spark-file', weak: 'signal-eye', vulnerable: 'warning-coil',
    strength: 'pressure-tooth', dexterity: 'lodged-rivet', poison: 'reed-strainer',
    energized: 'bud-rattle', overload: 'twin-chamber-pod', 'morning-rite': 'names-in-brass', temper: 'thin-anvil-plate',
  };
  const additional = { frail: null, metallicize: null };
  for (const locale of ['en', 'zh']) {
    for (const [id, relic] of Object.entries({ ...sources, ...additional })) {
      const def = relic ? Object.values(catalogs).flat().find(def => def.id === relic) :
        { hooks: { pickup: [{ type: 'status', status: id, amount: 1 }] } };
      const entry = relicGlossary(def, locale).find(entry => entry.id === id);
      assert.ok(entry?.name && entry.text, id);
      const standard = label(locale, 'statusHelp', id);
      if (standard) assert.equal(entry.text, standard);
    }
    const vm = customModel(start(), locale);
    assert.equal(vm.item('names-in-brass').hooks[0].effects[0], locale === 'zh' ? '获得 1 层晨仪' : 'Gain 1 Morning Rite');
    assert.equal(vm.item('bud-rattle').hooks[0].effects[0], locale === 'zh' ? '获得 1 层储能' : 'Gain 1 Energized');
    assert.equal(vm.item('return-spring').rules, locale === 'zh' ? '每场战斗开始时：获得 4 点格挡；每回合开始时：抽 1 张牌' :
      'Start of combat: Gain 4 Block; Start of each turn: Draw 1 card');
  }
});

test('inspector uses the passive description when timing sections are absent', () => {
  const item = { ...customModel(start(), 'en').item('steam-clasp'), hooks: [], description: 'Fallback rule' };
  for (const category of ['relic', 'blessing']) {
    const zone = inspectorZone('run', [{ ...item, category, type: category }], 'Run');
    const model = queryInspector([zone], { primary: `${category}s` });
    for (const panel of ['grid', 'detail']) assert.match(inspectorMarkup(model, 'en', panel, item.stackKey), /Fallback rule/);
  }
});
