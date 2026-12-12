import test from 'node:test';
import assert from 'node:assert/strict';
import { KILN_CUP_DUEL_V2 as gameId, PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { claim, cupReplay, double, read, trial } from '../fixtures/pantheon-cup.js';
import { handlePantheonControl, pantheonAnnouncement, pantheonMarkup, pantheonReceiptText,
  pantheonRules, pantheonText } from '../../src/ui/pantheon-cup-view.js';
import { handleMinigameControl, minigameAnnouncement, minigameControl, minigameMarkup,
  minigameReceiptText, minigameRules, minigameText } from '../../src/ui/minigame-view.js';

const project = options => cupReplay(options).scene.view;
const tray = project({ seed: 1 }), play = project(trial), pick = project(double), win = project(claim);
const receipt = cupReplay({ ...claim, commands: [...claim.commands, ['mg-claim', 'gold']] }).plan.receipt;
const host = { kind: 'tavern' };

const clean = html => assert.doesNotMatch(html, /mg-cup-|kiln-cup-duel|points-loss|hungover|hermes|dionysus|heracles|cupid|zeus|ares\b|hecate|undefined|\bnull\b/);

for (const locale of ['en', 'zh-CN']) {
  const zh = locale === 'zh-CN';
  test(`${locale} · shared dispatch covers all phases, rules, announcements and receipts`, () => {
    for (const key of ['title', 'enter', 'start', 'intro', 'loss']) {
      const text = pantheonText(key, locale);
      assert.ok(text);
      assert.equal(text, minigameText(key, locale, gameId));
      if (zh) assert.equal(text, pantheonText(key, 'zh'));
      assert.doesNotMatch(text, /Forge|炉温/);
    }
    assert.equal(minigameControl(gameId, 'rules'), 'pantheon-rules');
    for (const view of [tray, play, pick, win]) {
      const html = pantheonMarkup(view, locale, { host });
      assert.equal(minigameMarkup(view, locale, { host, gameId }), html);
      assert.match(html, /data-testid="pantheon-table"/);
      assert.match(html, /data-tolerance/);
      clean(html);
      const announcement = minigameAnnouncement({ gameId, view }, locale);
      assert.equal(announcement, pantheonAnnouncement(view, locale));
      clean(announcement);
    }
    const rules = minigameRules(gameId, locale, { host, prize: win.prize });
    assert.equal(rules, pantheonRules(locale, { host, prize: win.prize }));
    assert.equal(new Set(rules.match(/<path [^>]+>/g)).size, 7);
    assert.doesNotMatch(rules, /<img|\sid=/);
    for (const pair of PANTHEON_PAIRS) {
      assert.ok(rules.includes(pair.tarot[locale]));
      assert.ok(rules.includes(pair.drink[locale]));
    }
    const result = minigameMarkup(null, locale, { receipt, host });
    assert.match(result, /data-testid="pantheon-receipt"/);
    assert.match(result, zh ? /奖品仅模拟/ : /simulated prizes/);
    assert.match(result, /18G/);
    assert.equal(minigameReceiptText(receipt, locale, host), pantheonReceiptText(receipt, locale, host));
    clean(result);
  });

  test(`${locale} · public menu, indistinguishable covers, revealed identity and accessible labels`, () => {
    const html = pantheonMarkup(play, locale);
    assert.ok(html.includes(zh ? '本轮酒单 · 顺序已打乱' : 'Round menu · order shuffled'));
    const menu = html.split('class="menu"')[1].split('class="cups"')[0];
    const positions = play.tray.map(id => menu.indexOf(PANTHEON_PAIRS.find(p => p.id === id).drink[locale]));
    assert.ok(positions[0] >= 0 && positions[0] < positions[1] && positions[1] < positions[2]);
    const cups = html.match(/<button [^>]*data-cup-slot[^>]*>.*?<\/button>/g);
    assert.equal(cups.length, 3);
    assert.equal(new Set(cups.map(c => c.replace(/\d/g, '#'))).size, 1);
    for (const cup of cups) {
      assert.match(cup, zh ? /暗杯/ : /Covered cup/);
      assert.doesNotMatch(cup, /<svg|title=|[+−]/);
      for (const p of PANTHEON_PAIRS) {
        assert.ok(!cup.includes(p.drink[locale]) && !cup.includes(p.tarot[locale]));
      }
    }
    const marked = pantheonMarkup({ ...play, cups: play.cups.map((c, i) => ({ ...c, mark: ['moon', 'double', 'base'][i] })) }, locale);
    assert.match(marked, zh ? /暗杯 −3/ : /Covered cup −3/);
    assert.match(marked, zh ? /暗杯 ×2/ : /Covered cup ×2/);
    const known = pantheonMarkup(project(read), locale);
    assert.match(known, zh ? /赫拉克勒斯 \+5 → \+5 · 力量/ : /Heracles \+5 → \+5 · Strength/);
    if (!zh) {
      assert.match(html, /data-tarot-slot="0"[^>]+aria-label="Judgement/);
      assert.match(html, /<b>Judge<\/b>/);
      assert.doesNotMatch(html, /<b>Judgement<\/b>/);
    }
  });
}

test('trial banners give all costs, 19-point pierce, and next trial preview', () => {
  assert.match(pantheonMarkup(tray, 'en'), /Round 3 trial · double at 8/);
  for (const [id, pattern] of Object.entries({ reverse: /Reverse.*−/, fog: /Fog.*\+2/, seal: /Seal.*one/,
    toll: /Toll.*\+1/, ward: /Last Stand.*19\+ Overkill pierces/ })) {
    const view = { ...tray, trialIds: [id] };
    assert.match(pantheonMarkup(view, 'en'), pattern);
    assert.ok(pantheonAnnouncement(view, 'zh').includes(pantheonText(id, 'zh-CN')));
  }
});

test('overkill claim, Ward status and next-table progression use actual totals', () => {
  const html = pantheonMarkup({ ...win, last: { ...win.last, trialIds: ['ward'] } }, 'en', { host });
  for (const s of ['22/15', 'Overkill +7', 'Last Stand pierced', 'Class Card +6G', '12G + 6G = 18G']) assert.ok(html.includes(s));
  assert.match(pantheonMarkup({ ...win, overkill: false, keeperTipsy: 16 }, 'en'), />12G</);
  const leveled = { ...receipt, xpStart: 92, xpGain: 8, xpEnd: 100 };
  const text = pantheonReceiptText(leveled, 'en', { kind: 'camp' });
  assert.match(text, /XP 92 → 100 \(\+8\) MAX.*Lv3 → Lv4.*Max Tipsy 21.*Hand Cap 5/);
  assert.doesNotMatch(text, /\dG|Class Card/);
  clean(pantheonReceiptText({ ...receipt, outcome: 'points-loss', overkill: false }, 'en'));
});

// Minimal delegated DOM surface. Focus moves between buttons stay inside this root.
function table(view, locale = 'en') {
  const actions = [], sheets = [], nodes = new Map(), listeners = {};
  const root = {
    contains: node => node?.root === root,
    addEventListener: (event, fn) => { listeners[event] = fn; },
    querySelector: selector => node(selector.match(/pantheon-(\w+)/)?.[1] ?? 'feedback'),
    querySelectorAll: selector => selector.includes('tarot') ? view.hand.map(c => node('tarot-' + c.slot)) :
      view.cups.map(c => node('cup-' + c.slot)),
  };
  function node(id) {
    if (!nodes.has(id)) {
      const [kind, slot] = id.split('-');
      const dataset = { control: minigameControl(gameId, id), [kind + 'Slot']: slot };
      nodes.set(id, { dataset, root, closest: () => root, setAttribute(key, value) { this[key] = value; } });
    }
    return nodes.get(id);
  }
  const options = { view, locale, modal: { open: false }, submit: (...args) => actions.push(args), sheet: (...args) => sheets.push(args) };
  const click = id => handleMinigameControl(node(id), gameId, options);
  const blur = id => listeners.focusout({ currentTarget: root, relatedTarget: id ? node(id) : null });
  return { click, blur, node, options, actions, sheets };
}

test('Fool marks two own cups, shows Keeper complement, and confirms once', () => {
  const { click, node, actions } = table(project(double));
  click('cup-1');
  click('confirm');
  click('cup-2');
  assert.match(node('feedback').textContent, /Traveler 2 \+ 3 · Keeper 1/);
  click('cup-1');
  click('cup-0');
  assert.deepEqual(actions, []);
  click('confirm');
  click('confirm');
  assert.deepEqual(actions, [['mg-cup-take', '1']]);
});

test('Judgement and Strength target only a legal cup and retain focus within the table', () => {
  for (const [view, slot] of [[project(trial), 0], [project(read), 1]]) {
    const { click, blur, actions } = table(view);
    click('tarot-' + slot);
    blur('cup-2');
    click('cup-2');
    assert.deepEqual(actions, []);
    click('confirm');
    assert.deepEqual(actions, [['mg-cup-card', slot + '-2']]);
  }
});

test('ordinary drink cancels on blur, reset, replacement view or revision change', () => {
  const { click, blur, actions, options } = table(project(trial));
  for (const reset of [() => blur(), () => click('cancel'), () => { options.view = project(trial); }, () => { options.view.revision = 2; }]) {
    click('cup-1');
    reset();
    click('confirm');
    assert.deepEqual(actions, []);
  }
  click('cup-2');
  click('confirm');
  assert.deepEqual(actions, [['mg-cup-take', '2']]);
});

test('finisher previews effect before commit, then Chariot and Lovers mark different actions', () => {
  const { click, actions, node } = table(project(read));
  click('tarot-0');
  assert.match(node('feedback').textContent, /The Chariot.*Smash.*Pick immediately/);
  assert.deepEqual(actions, []);
  click('confirm');
  assert.deepEqual(actions, [['mg-cup-card', '0-x']]);
  for (const [finisher, text] of [['ares', /smash/], ['cupid', /send gains/]]) {
    const game = table({ ...pick, finisher });
    game.click('cup-1');
    assert.match(game.node('feedback').textContent, text);
    game.click('confirm');
    assert.deepEqual(game.actions, [['mg-cup-take', '1']]);
  }
});

test('locked cards explain threshold, Seal and Toll without submitting', () => {
  for (const [view, id, pattern] of [[tray, 0, /Need 4 more Tipsy/], [play, 1, /Locked by Seal/],
    [{ ...play, hand: [{ ...play.hand[0], locked: true, why: 'tax' }] }, 0, /Toll.*limit of 21/]]) {
    const { click, sheets, actions } = table(view);
    click('tarot-' + id);
    assert.match(sheets[0][2], pattern);
    assert.deepEqual(actions, []);
  }
});

test('tray, recap, claim and forfeit route through scoped controls and dialogs', () => {
  for (const [key, action] of [['lock', 'mg-cup-lock'], ['reroll', 'mg-cup-reroll']]) {
    const game = table(project({ seed: 1 }));
    game.click(key);
    assert.deepEqual(game.actions, [[action]]);
  }
  for (const award of [true, false]) {
    const { click, options, actions, sheets, node } = table(project(claim));
    assert.ok(handlePantheonControl(node('recap'), options));
    assert.match(sheets[0][2], /Keeper/);
    click(award ? 'claim' : 'leave');
    assert.deepEqual(actions, []);
    options.modal = { open: true, dataset: { sheet: sheets[1][0] } };
    click(award ? 'award' : 'confirm-leave');
    assert.deepEqual(actions, [award ? ['mg-claim', win.prize.id] : ['mg-forfeit']]);
  }
});
