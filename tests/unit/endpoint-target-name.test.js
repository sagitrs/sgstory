import assert from 'node:assert/strict';
import test from 'node:test';
import { customQuotes } from '../../src/engine/custom-run.js';
import { ENCOUNTER_CATALOG, encounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { customModel } from '../../src/ui/custom-view.js';
import { endpointTargetName } from '../../src/ui/sandbox-pool-copy.js';
import { encounterDetails } from '../../src/ui/sandbox-pool-view.js';
import { endpointLines, endpointPanel } from '../../src/ui/sandbox-run-view.js';
import { at, bossPrintings, poolFor, start, until } from '../fixtures/sandbox-policy.js';

// The expected names are transcribed from the E1 §5 table, not generated from
// the resolver. Each family lists [duel zh, duel en, delivery zh, delivery en].
const families = {
  'F21/kiln': ['活塞巨像', 'Piston Colossus', '王冠铁砧', 'Crown Anvil'],
  'F22': ['碎晶君主', 'Sovereign of Shards', '棱晶槽', 'Prism Socket'],
  'F24': ['守堰人瓦尔娜', 'Varna of the Weir', '堰口', 'Weir Intake'],
  'F25': ['执重人奥伦', 'Orrun of the Counterweight', '林冠吊篮', 'Canopy Cradle'],
  'F26': ['双账守人涅里斯', 'Neris, Keeper of the Two Ledgers', '合账池', 'Ledger Basin'],
  'F27': ['晨更绞盘', 'Dawn Capstan', '桥钟座', 'Bridge Bell Seat'],
  'F28': ['接岗哨机', 'Takeover Sentinel', '城钟座', 'Keep Bell Seat'],
  'F29': ['司钟衡机', 'Bell Arbiter', '末钟座', 'Final Bell Seat'],
};
const familyOf = id => id.startsWith('era/f21-') || id.startsWith('tower/kiln:') ? 'F21/kiln' :
  id.startsWith('era/f22-') ? 'F22' : `F${id.split('/')[1].split(':')[1].slice(1)}`;
const profiles = Object.entries(ENCOUNTER_CATALOG.endpointProfiles);
const expectedCount = {
  'F21/kiln': 10, 'F22': 5, F24: 1, F25: 1, F26: 1, F27: 1, F28: 1, F29: 1,
};

test('all 21 endpoint profiles resolve to the 84 transcribed target names', () => {
  assert.equal(profiles.length, 21);
  const tally = Object.fromEntries(Object.keys(families).map(family => [family, 0]));
  let names = 0;
  for (const [id, { targets }] of profiles) {
    const family = familyOf(id), [duelZh, duelEn, deliverZh, deliverEn] = families[family];
    assert.equal(targets.length, 2, id);
    // Target slots follow the contract: character duel first, object delivery second.
    assert.deepEqual(targets.map(target => target.entityKind), ['character', 'object'], id);
    tally[family] += 1;
    for (const [locale, expected] of [['zh-CN', [duelZh, deliverZh]], ['en', [duelEn, deliverEn]]]) {
      assert.deepEqual(targets.map(target => endpointTargetName(target, locale)), expected, `${id} ${locale}`);
      names += 2;
    }
  }
  assert.deepEqual(tally, expectedCount);
  assert.equal(names, 84);
});

// The three real consumer chains, driven by the real sandbox deal, assert 252
// positions: 21 profiles x 2 locales x 2 targets x 3 chains.
const states = new Map(profiles.map(([id]) => [id, until(start(0, { pool: poolFor(id) }), state => at(state, 'endpoint', 11))]));

test('duel then deliver keep their positions in all three consumer chains', () => {
  let positions = 0;
  for (const [id] of profiles) {
    const state = states.get(id), printing = encounterPrinting(id);
    const [duelZh, duelEn, deliverZh, deliverEn] = families[familyOf(id)];
    for (const [locale, duel, deliver] of [['zh', duelZh, deliverZh], ['en', duelEn, deliverEn]]) {
      const quotes = customQuotes(state);
      // Chain 1: sandbox-run-view builds the two quotes handed to the host.
      const lines = endpointLines(printing, quotes, locale);
      assert.deepEqual(lines.map(line => line.split(' · ')[0]), [locale === 'zh' ? '决斗' : 'Duel', locale === 'zh' ? '交付' : 'Deliver']);
      assert.deepEqual(lines.map(line => line.split(' · ')[1]), [duel, deliver], `${id} ${locale} run view`);
      assert.match(lines[0], new RegExp(` · ${duel} · ${quotes.duel.hp} HP$`));
      // Chain 2: custom-view projects the same quotes and names both targets.
      const vm = customModel(state, locale);
      assert.equal(vm.endpointLines[0], lines[0], `${id} ${locale} custom quote`);
      assert.equal(vm.endpointLines[1], lines[1], `${id} ${locale} custom quote`);
      assert.deepEqual(vm.entities.map(entity => entity.name), [duel, deliver], `${id} ${locale} custom entities`);
      assert.deepEqual(vm.entities.map(entity => entity.entityKind), ['character', 'object']);
      assert.deepEqual(vm.entities.map(entity => entity.id), [quotes.duel.championId, quotes.deliver.facilityId]);
      // Chain 3: sandbox-pool-view details name the same two targets.
      const details = encounterDetails(printing, locale);
      assert.match(details, new RegExp(`${locale === 'zh' ? '决斗' : 'Duel'}: ${duel} · \\d+ HP`), `${id} ${locale} details`);
      assert.match(details, new RegExp(`${locale === 'zh' ? '交付' : 'Deliver'}: ${deliver}<`), `${id} ${locale} details`);
      positions += 6;
    }
  }
  assert.equal(positions, 252);
});

test('reversed targets retain their own names and Chinese aliases agree', () => {
  assert.equal(bossPrintings.length, 21);
  for (const printing of bossPrintings) {
    const { targets } = ENCOUNTER_CATALOG.endpointProfiles[printing.id];
    assert.deepEqual(targets.map(target => target.entityKind), ['character', 'object']);
    const [duel, , deliver] = families[familyOf(printing.id)];
    for (const locale of ['zh', 'zh-CN']) {
      assert.deepEqual([...targets].reverse().map(target => endpointTargetName(target, locale)), [deliver, duel]);
    }
  }
});

test('rejects blanks, echoes, slugs, wrong kinds and missing translations', () => {
  // Reversed slots: a delivery id declared as a character must not borrow a boss name.
  assert.equal(endpointTargetName({ id: 'crown-anvil', entityKind: 'character' }, 'zh'), '守关者');
  assert.equal(endpointTargetName({ id: 'colossus', entityKind: 'object' }, 'en'), 'Delivery point');
  assert.equal(endpointTargetName({ id: 'prism-socket', entityKind: 'character' }, 'en'), 'Guardian');
  assert.equal(endpointTargetName({ id: 'sovereign', entityKind: 'object', name: { en: 'Wrong role' } }, 'en'), 'Delivery point');
  assert.equal(endpointTargetName({ id: 'colossus', entityKind: 'character', name: { en: 'Wrong name' } }, 'en'), 'Piston Colossus');
  assert.equal(endpointTargetName({ id: 'Echo Key', entityKind: 'object', name: { en: 'Echo Key' } }, 'en'), 'Delivery point');
  assert.equal(endpointTargetName({ id: 'x', entityKind: 'object', name: { en: ' ' }, nameEn: 'Gate' }, 'en'), 'Gate');
  assert.equal(endpointTargetName({ id: 'x', entityKind: 'object', nameZh: '大门' }, 'zh-CN'), '大门');
  // Blank and stringified values are not names.
  for (const name of ['', '   ', '\n\t', 'null', 'undefined', '[object Object]', {}, null, undefined, 42, '123']) {
    assert.equal(endpointTargetName({ id: 'unknown', entityKind: 'character', name }, 'en'), 'Guardian', JSON.stringify(name));
    assert.equal(endpointTargetName({ id: 'unknown', entityKind: 'object', name }, 'zh'), '交付处', JSON.stringify(name));
  }
  // Raw internal slugs and echoed keys never reach the page.
  for (const name of ['varna', 'weir-intake', 'root-weir', 'colossusQuote', 'missing.key', 'unknown_slug']) {
    assert.equal(endpointTargetName({ id: 'unknown', entityKind: 'character', name }, 'en'), 'Guardian', name);
  }
  // A name in the other language is a missing translation, not a fallback pass.
  assert.equal(endpointTargetName({ id: 'x', entityKind: 'character', name: { en: 'English only' } }, 'zh'), '守关者');
  assert.equal(endpointTargetName({ id: 'x', entityKind: 'object', name: { 'zh-CN': '仅中文' } }, 'en'), 'Delivery point');
  // Unknown roles have no target identity.
  assert.equal(endpointTargetName({ id: 'x' }, 'zh'), '目的地');
  assert.equal(endpointTargetName(null, 'en'), 'Destination');
  assert.equal(endpointTargetName({ entityKind: 'other', name: 'Wrong role' }, 'en'), 'Destination');
  assert.equal(endpointTargetName({ entityKind: 'character' }, 'zh'), '守关者');
  assert.equal(endpointTargetName({ id: 'x', entityKind: 'character', name: { 'zh-CN': '某守关者' } }, 'zh'), '某守关者');
});

test('locale aliases agree and names are plain text escaped once by the host', () => {
  const target = { id: 'varna', entityKind: 'character', name: { en: 'Varna & "the" <Weir>', 'zh-CN': '守堰人 & 「瓦尔娜」' } };
  assert.equal(endpointTargetName(target, 'zh'), endpointTargetName(target, 'zh-CN'));
  assert.equal(endpointTargetName(target, 'zh'), '守堰人 & 「瓦尔娜」');
  assert.equal(endpointTargetName(target, 'en'), 'Varna & "the" <Weir>');
  assert.equal(endpointTargetName(target, 'en-GB'), endpointTargetName(target, 'en'));
  const panel = endpointPanel([endpointTargetName(target, 'en'), endpointTargetName(target, 'zh')]);
  assert.equal(panel, '<div class="sandbox-quote" data-testid="endpoint-quotes">' +
    '<p>Varna &amp; &quot;the&quot; &lt;Weir&gt;</p><p>守堰人 &amp; 「瓦尔娜」</p></div>');
});
