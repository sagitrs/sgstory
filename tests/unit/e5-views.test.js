import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { tavernRules } from '../../src/engine/tavern.js';
import { MINIGAME_VIEWS, handleMinigameControl, minigameAnnouncement, minigameControl,
  minigameMarkup, minigameReceiptText, minigameRules, minigameText } from '../../src/ui/minigame-view.js';

const forge = 'forge-overheat/1', classic = 'kiln-cup-duel/1', pantheon = 'kiln-cup-duel/2';
const games = {
  [forge]: ['forge', 'Forge Overheat', '炉温淬火'],
  'dwarven-vein-dig/1': ['dig', 'Dwarven Vein Dig', '矮人掘金道'],
  'dwarven-vein-dig/2': ['dig', 'Saboteur Duel', '破坏者对抗'],
  [classic]: ['cup', 'Classic Cup Passing', '递杯旧玩法'],
  [pantheon]: ['pantheon', 'Pantheon', '诸神酒桌'],
};
const replay = (gameId, commands = []) => tavernRules.replay({ gameId, commands, seed: 16,
  tableId: 'a'.repeat(32), practiceJobId: 'warrior', practiceRules: 'starter/1',
  ...(gameId === pantheon ? { xpStart: 0 } : {}) });
const click = control => ({ dataset: { control }, getAttribute: () => null, closest: () => null });
const source = file => readFileSync(new URL('../../src/ui/' + file, import.meta.url), 'utf8');

test('five table identities, no static cinema imports', () => {
  assert.deepEqual([...MINIGAME_VIEWS].sort(), Object.keys(games).sort());
  assert.doesNotMatch(source('minigame-view.js'),
    /(?:import|export)\s+(?:[^;]*?from\s*)?['"][^'"]*(?:pantheon-(?:art|audio|fx)|table-cinema)\.js['"]/);
});

for (const locale of ['en', 'zh-CN']) for (const kind of ['story', 'sandbox', 'tavern']) {
  const host = { kind, cinema: true }, zh = locale === 'zh-CN', practice = kind === 'tavern';
  for (const [gameId, [prefix, en, cn]] of Object.entries(games)) {
    test(`${kind} ${locale} dispatches ${gameId} through play, rules and terminal controls`, () => {
      const { scene } = replay(gameId), { view } = scene;
      const { receipt } = replay(gameId, [['mg-forfeit']]);
      const html = minigameMarkup(view, locale, { host, gameId });
      assert.ok(html.includes(`data-testid="${prefix}-table"`));
      assert.ok(minigameText('title', locale, gameId).includes(zh ? cn : en));
      const localized = zh ? /[一-龥]/ : /[a-z]/i;
      assert.match(minigameAnnouncement(scene, locale), localized);
      const rules = minigameRules(gameId, locale, { view, host });
      assert.match(rules, localized);
      const id = minigameControl(gameId, 'rules');
      assert.equal(id, prefix + '-rules');
      const terminal = minigameMarkup(null, locale, { receipt, host });
      assert.ok(terminal.includes(`data-testid="${prefix}-receipt"`));
      assert.equal(terminal.includes(`data-control="${prefix}-again"`), practice);
      assert.doesNotMatch(html + terminal, /undefined|NaN|<p> · /);
      assert.match(minigameReceiptText(receipt, locale, host), zh ? /放弃|已离桌/ : /forfeit/i);
      for (const active of [true, false]) {
        const sheets = [];
        assert.equal(handleMinigameControl(click(id), active ? gameId : undefined, {
          view: active ? view : null, receipt: active ? null : receipt, host, locale,
          modal: { open: false }, sheet: (...args) => sheets.push(args), submit: assert.fail,
        }), true);
        assert.equal(sheets.length, 1);
        assert.equal(sheets[0][0], id);
        assert.match(sheets[0][2], localized);
      }
      if (gameId === classic) {
        for (const page of [html, terminal]) assert.ok(page.includes(zh ? cn : en));
        assert.equal(/Practice only|仅模拟/.test(rules), practice);
      }
      if (gameId === pantheon) {
        assert.match(html, /data-cinema/);
        assert.equal(/Tavern practice|酒馆练习/.test(html), practice);
        assert.doesNotMatch(minigameMarkup(view, locale, { gameId, host: { kind } }), /data-cinema/);
      }
    });
  }

  test(`${kind} ${locale} Forge claims retain the quoted instances until confirmation`, () => {
    const commands = [...Array(4).fill(['mg-coal']), ['mg-take-out']];
    const { scene: { view } } = replay(forge, commands);
    const html = minigameMarkup(view, locale, { gameId: forge, host });
    assert.equal(view.upgrades.length, 10);
    assert.doesNotMatch(html, /forge-upgrade-|17G|17 金|Take Out Now|现在出炉/);
    const modal = { open: false, dataset: {} }, submitted = [], sheets = [];
    const press = id => handleMinigameControl(click(id), forge, { view, locale, modal, host,
      submit: (...args) => submitted.push(args),
      sheet(key, title, body, footer) {
        modal.open = true;
        modal.dataset.sheet = key;
        sheets.push(body + footer);
      } });
    const primary = html.match(/<nav><button[^>]*data-control="([^"]+)"/)[1];
    if (practice) {
      assert.equal(primary, 'forge-skip');
      assert.match(html, zh ? />收工<.*>查看样张</ : />Finish<.*>Samples</);
      press(primary);
      assert.deepEqual(submitted, [['mg-claim', 'skip']]);
      assert.equal(sheets.length, 0);
      assert.equal(replay(forge, commands.concat(submitted)).receipt.gold, 9);
      submitted.length = 0;
    } else {
      assert.equal(primary, 'forge-claim');
      assert.match(html, zh ? />选择升级<.*>只领 9 金</ : />Choose upgrade<.*>Take 9G only</);
    }
    press('forge-claim');
    assert.equal(sheets[0].match(/data-control="forge-upgrade-/g).length, 10);
    press('forge-upgrade-3');
    assert.match(sheets[1], zh ? /升级费用 0 金[\s\S]*当前[\s\S]*升级后/ : /Upgrade cost 0G[\s\S]*Current[\s\S]*Upgraded/);
    assert.deepEqual(submitted, []);
    press('forge-award-3');
    assert.deepEqual(submitted, [['mg-claim', view.upgrades[3].instanceId]]);
  });
}

test('public Forge gauge, peek clearance and playable 21 degrees', () => {
  const page = (...verbs) => minigameMarkup(replay(forge, verbs.map(v => [v])).scene.view, 'en', { gameId: forge });
  assert.match(page('mg-peek'), /Next coal \+3°/);
  const hot = page('mg-peek', ...Array(3).fill('mg-coal'));
  for (const tick of [0, 14, 17, 21]) assert.ok(hot.includes('>' + tick + '</span>'));
  assert.match(hot, /Room for 7°/);
  assert.doesNotMatch(hot, /Next coal|<mark>/);
  const perfect = page(...Array(4).fill('mg-coal'));
  assert.match(perfect, /Take Out Now/);
  assert.match(perfect, /data-control="mg-take-out"[^>]*aria-disabled="false"/);
  assert.doesNotMatch(perfect, /forge-skip/);
});

test('C4 has exactly four ordered CSS edges and preserves the cinema anchors', () => {
  const css = source('styles/minigame.css');
  const edges = ['forge-stage', 'dig-stage', 'cup-cues', 'deployment'].map(name => `@import './${name}.css';`);
  assert.deepEqual(css.split('\n').slice(0, 4), edges);
  assert.equal(css.match(/@import/gi).length, 4);
  assert.doesNotMatch(css, /url\s*\(/i);
  assert.doesNotMatch(css, /:nth-child\([^)]*\)\s*>\s*\.back/);
  assert.match(css, /& \.back \{[^}]*position: absolute;\s*inset: 1px;/);
  assert.match(css, /& \.pantheon-bg::before, & \.pantheon-bg::after \{[^}]*\}\s*& \.pantheon-bg::before \{\s*inset: 0;\s*border-radius: 0;/);
  for (let i = 0; i < 5; i++) assert.ok(css.includes(`[data-preview-slot="${i}"] > [data-mini-slot="${i}"]`));
});

test('Dig v2 retains the public transition recap through the receipt', () => {
  const gameId = 'dwarven-vein-dig/2';
  const before = replay(gameId).scene.view;
  const { receipt } = replay(gameId, [['mg-forfeit']]);
  const delta = { joined: [8], broken: [], unlit: [], enemy: null };
  const options = { gameId, before, delta, host: { kind: 'story' } };
  assert.match(minigameMarkup(before, 'en', options), /dig-stage-recap">Linked C2/);
  assert.match(minigameMarkup(null, 'zh-CN', { ...options, receipt }), /dig-stage-recap">接通 C2/);
});

test('Tavern retries show zero retention and suppress new-table actions across all versions', () => {
  for (const gameId of MINIGAME_VIEWS) {
    const { receipt } = replay(gameId, [['mg-forfeit']]);
    const host = { kind: 'tavern', retry: true, printing: { source: { sourcePackId: 'original-pack' } } };
    const html = minigameMarkup(null, 'en', { host, receipt });
    assert.match(html, /0 kept/);
    assert.match(html, /original-pack/);
    assert.doesNotMatch(html, /-again"/);
  }
});

test('Forge overheat receipt derives net heat without implying a raw coal', () => {
  const commands = Array(4).fill(['mg-coal']);
  const before = replay(forge, commands).scene.view;
  const action = ['mg-coal'];
  const { receipt } = replay(forge, [...commands, action]);
  const html = minigameMarkup(null, 'en', { before, action, receipt, host: { kind: 'story' } });
  assert.match(html, /21° → 25° \(\+4°\)/);
  assert.doesNotMatch(html, /Coal 4°|Next coal/);
});
