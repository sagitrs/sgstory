import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { handlePantheonControl, pantheonMarkup, pantheonReceiptText, pantheonRules } from '../../src/ui/pantheon-cup-view.js';
import { claim, cupCommands, cupReplay, double, trial } from '../fixtures/pantheon-cup.js';

const replay = (seed, commands = '') => cupReplay({ seed, commands: commands ? cupCommands(commands) : [] }).scene.view;
const full = cupReplay(trial).scene.view;
const pending = cupReplay(claim).scene.view;
const receipt = cupReplay({ ...claim, commands: [...claim.commands, ['mg-claim', 'gold']] }).plan.receipt;
const locked = replay(220, 'L');
const render = (view, locale = 'en', host = { kind: 'tavern' }) => pantheonMarkup(view, locale, { host });
const done = (host, data = receipt, locale = 'en') => pantheonMarkup(null, locale, { host, receipt: data });
const count = (html, regex) => html.match(regex)?.length ?? 0;
const list = html => html.split('class="menu">')[1].split('class="cups"')[0];
const practice = /practice|simulat|模拟|练习/i;

for (const locale of ['en', 'zh-CN']) {
  const zh = locale === 'zh-CN';
  for (const kind of ['story', 'sandbox', 'tavern']) {
    test(`${locale} ${kind} keeps its stakes, controls and full Lv4 hand across presentation modes`, () => {
      for (const cinema of [undefined, { soundOn: true }]) {
        const host = { kind, cinema, practice: 'ignored' };
        const html = render(full, locale, host);
        assert.equal(html.includes('data-cinema'), !!cinema);
        assert.equal(html.includes('data-art-slot="keeper"'), !!cinema);
        assert.equal(html.includes('pantheon-sound'), !!cinema);
        assert.equal(html.includes('hamlet-recall'), kind === 'story');
        assert.equal(count(html, /data-tarot-slot=/g), 5);
        assert.equal(count(html, /data-cup-slot=/g), 3);
        assert.match(html, /pantheon-rules.*pantheon-leave.*pantheon-cancel.*pantheon-confirm/s);
        assert.match(html, /Lv4/);
        assert.doesNotMatch(html, /\.webp|<img|undefined|NaN/);
        if (!cinema) assert.match(html, /data-tarot-slot="0".*?<svg/);
        for (const page of [html, pantheonRules(locale, { host, view: full }), render(pending, locale, host), done(host, receipt, locale)]) {
          assert.equal(practice.test(page), kind === 'tavern');
          if (kind !== 'tavern') assert.doesNotMatch(page, /pantheon-(again|retry)|Replay|复盘/);
        }
        if (kind !== 'tavern') assert.match(html, zh ? /真实奖励/ : /Real prizes/);
        const menu = list(html);
        assert.deepEqual([...menu.matchAll(/<span>(.*?)<\/span>/g)].map(m => m[1]),
          PANTHEON_PAIRS.filter(p => full.tray.includes(p.id)).map(p => p.drink[locale] + ' +' + p.value));
        assert.doesNotMatch(menu, /data-|slot|→|←|<svg|style=|<em/);
        assert.equal(list(render({ ...full, tray: full.tray.toReversed() }, locale, host)), menu);
      }
    });
  }

  test(`${locale} sandbox shows only the supplied, escaped current pool`, () => {
    const pool = zh ? '当前池 · 常规 0 · 精英 0 · 事件 1 · 首领 0' : 'Current pool · Normal 0 · Elite 0 · Event 1 · Boss 0';
    const stakes = zh ? '沙盘 · 真实奖励 · 经验不累计' : 'Sandbox · Real prizes · No XP';
    for (const cinema of [undefined, { soundOn: true }]) {
      const host = { kind: 'sandbox', cinema };
      const bare = render(full, locale, host);
      assert.ok(bare.includes(`<small>${stakes}</small>`));
      assert.doesNotMatch(bare, /当前池|Current pool|undefined/);
      const poolLine = `${pool} <&>`;
      const html = render(full, locale, { ...host, poolLine });
      assert.ok(html.includes(stakes));
      assert.ok(html.includes(`${pool} &lt;&amp;&gt;`));
      assert.ok(!html.includes(poolLine));
      assert.ok(!render(full, locale, { kind: 'story', cinema, poolLine }).includes(pool));
    }
  });

  test(`${locale} seed 0 reports both margins and both Chariot deficits, including before lock`, () => {
    for (const cmd of ['A', 'A L']) {
      const html = render(replay(0, cmd), locale);
      assert.match(html, zh ? /距倒下 · 旅人 12 · 司炉人 9/ : /To KO · Traveler 12 · Keeper 9/);
      assert.equal(count(html, zh ? /<strong>差 3<\/strong>/g : /<strong>Need \+3<\/strong>/g), 2);
      assert.equal(count(html, /data-why="threshold"/g), 2);
      assert.equal(html.includes(zh ? '自饮越线 0/3' : 'Self-bust risk 0/3'), cmd === 'A L');
    }
  });

  test(`${locale} aggregate risk respects partial information and finisher rules`, () => {
    const view = { ...locked, playerTipsy: 9 };
    assert.match(render(view, locale), zh ? /自饮越线 1\/3/ : /Self-bust risk 1\/3/);
    const uncertain = { ...view, playerTipsy: 8, cups: view.cups.map((c, i) => i ? c : { ...c, mark: 'double' }) };
    for (const hidden of [uncertain, { ...view, choices: {} }, { ...view, cups: [] }]) {
      assert.doesNotMatch(render(hidden, locale), /自饮越线|Self-bust|\d\/3|%/);
    }
    const pick = finisher => render({ ...view, phase: 'pick', finisher }, locale);
    assert.match(pick('dionysus'), zh ? /指定给对方后，另两杯使你倒下的选择 3\/3/ : /After passing one, other two bust you: 3\/3/);
    assert.match(pick('cupid'), zh ? /正值转赠司炉人/ : /Pass positive Tipsy/);
    assert.match(pick('ares'), zh ? /砸杯免饮/ : /Skip your drink/);
    for (const id of ['cupid', 'ares']) assert.doesNotMatch(pick(id), /\d\/3/);
    assert.match(render({ ...view, trialIds: ['ward'] }, locale), zh ? /15–18 回落至 12.*19 点超醉穿透/ : /15–18 → 12.*19\+ Overkill pierces/);
    assert.match(render({ ...view, trialIds: ['reverse'] }, locale), zh ? /逆饮.*−/ : /Reverse.*−/);
  });
}

test('lock shapes have distinct paths and accessible reasons even when Seal overrides a deficit', () => {
  const why = ['seal', 'threshold', 'tax', 'no-target'];
  const hand = why.map((reason, slot) => ({ ...full.hand[slot], why: reason, min: slot < 2 ? 6 : 1, locked: true }));
  for (const cinema of [false, true]) {
    const html = render({ ...full, hand, playerTipsy: 3 }, 'en', { kind: 'story', cinema });
    const icons = [...html.matchAll(/data-why="([^"]+)"><svg role="img" aria-label="([^"]+)"[^>]*><path d="([^"]+)"/g)];
    assert.deepEqual(icons.map(m => m[1]), why);
    assert.deepEqual(icons.map(m => m[2]), ['Sealed', 'Threshold', 'Toll', 'No target']);
    assert.equal(new Set(icons.map(m => m[3])).size, 4);
    assert.match(html, /data-tarot-slot="0" data-locked="true" data-sealed aria-pressed="false" aria-label="[^"]*Sealed.*?Need \+3/);
    assert.doesNotMatch(html, /data-playable/);
  }
});

test('first tip belongs to the document and the drawer answers current decisions before the catalogue', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  try {
    for (let i = 0; i < 2; i++) {
      globalThis.document = {};
      assert.match(render(full, 'zh'), /锁盘后可先出牌，选杯再确认.*封手/s);
      assert.doesNotMatch(render(full), /data-cup-tip/);
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
    else delete globalThis.document;
  }
  const rules = view => pantheonRules('en', { view, host: { kind: 'sandbox' } });
  assert.match(rules(replay(0)), /Redraw the whole tray.*Pick one cup.*To KO.*Judgement.*Toll.*round 9.*Real prizes/s);
  assert.match(rules(cupReplay(double).scene.view), /No redraw left.*Select two.*Keeper gets the third.*To KO/s);
  assert.match(rules(full), /To KO.*Seal.*Judgement/s);
});

// Capture only the DOM mutations made by delegated preview gestures.
function interact(view, cinema, steps) {
  const nodes = new Map(), actions = [];
  function node(id) {
    const [kind, slot] = id.split('-');
    if (!nodes.has(id)) nodes.set(id, {
      dataset: { control: 'pantheon-' + id, [kind + 'Slot']: slot },
      closest: () => root, setAttribute(key, value) { this[key] = value; },
    });
    return nodes.get(id);
  }
  const root = {
    addEventListener() {},
    querySelectorAll: key => key.includes('tarot') ? view.hand.map(c => node('tarot-' + c.slot)) : view.cups.map(c => node('cup-' + c.slot)),
    querySelector: key => key === '.feedback .mini' && !cinema ? null : node(key),
  };
  const context = { view, host: { kind: 'story', cinema }, locale: 'en', modal: { open: false },
    submit: (...action) => actions.push(action) };
  for (const id of steps) assert.equal(handlePantheonControl(node(id), context), true);
  return { changes: JSON.stringify([...nodes]), actions };
}

test('paired seeds have identical pre-reveal markup, previews and cancellations, then distinct legal reveals', () => {
  for (const cinema of [false, true]) {
    for (const kind of ['story', 'sandbox', 'tavern']) {
      const html = (seed, commands) => render(replay(seed, commands), 'en', { kind, cinema });
      for (const cmd of ['', 'L']) assert.equal(html(220, cmd), html(226, cmd));
      assert.notEqual(html(220, 'A'), html(226, 'A'));
    }
    for (const steps of [['cup-1'], ['cup-1', 'cancel']]) {
      const pair = [220, 226].map(seed => interact(replay(seed, 'L'), cinema, steps));
      assert.deepEqual(pair[0], pair[1]);
      assert.deepEqual(pair[0].actions, []);
    }
    assert.deepEqual(interact(cupReplay(trial).scene.view, cinema, ['tarot-0', 'cup-1', 'confirm']).actions, [['mg-cup-card', '0-1']]);
    assert.deepEqual(interact(cupReplay(double).scene.view, cinema, ['cup-0', 'cup-1', 'confirm']).actions, [['mg-cup-take', '2']]);
  }
});

test('499 claim distinguishes the public victory from actual settlement in each host', () => {
  for (const kind of ['story', 'sandbox', 'tavern']) {
    const host = { kind, printing: { sourceTitle: { en: 'Old Kiln' }, source: { depthId: 'tower:21', sourcePackId: 'test-pack' } } };
    const claimPage = render(pending, 'en', host);
    assert.match(claimPage, /Victory.*8 : 22.*Pending: the prize.*pantheon-claim.*pantheon-gold/s);
    assert.doesNotMatch(claimPage, /pantheon-again|Gold \+18|18 simulated gold/);
    if (kind !== 'sandbox') assert.match(claimPage, /Pending: XP 0 → 8.*Abandoning forfeits 8 XP/s);
    const result = done(host);
    assert.deepEqual([...result.matchAll(/data-result="(\w+)"/g)].map(m => m[1]), ['last', 'xp', 'prize', 'details']);
    assert.match(result, /Round 5 · 8 : 22.*You drank: Hecate -2、Ares \+1.*Keeper drank: Zeus \+12.*Keeper over limit by 7.*data-result="xp".*F21 Kiln Mouth.*Old Kiln.*test-pack/s);
    assert.match(result, kind === 'sandbox' ? /XP does not accumulate: 0 \/ 0 \/ 0/ : /XP 0 → 8.*12 to Lv1.*Max Tipsy \+2/s);
    assert.match(result, kind === 'tavern' ? /Practice · 18 simulated gold/ : /Gold \+18/);
    assert.equal(result.includes('pantheon-again'), kind === 'tavern');
    assert.equal(result.includes('pantheon-picker'), kind !== 'story');
    assert.equal(result.includes('hamlet-recall'), kind === 'story');
  }
});

test('unscored replay never offers another scored table, and forfeit has no invented turn or gain', () => {
  const host = { kind: 'tavern', retry: true };
  assert.match(render(locked, 'zh', host), /复盘 · 不计分/);
  assert.match(done(host), /Replay · Unscored \(0 kept\)/);
  assert.doesNotMatch(done(host), /pantheon-again/);
  const lost = cupReplay({ seed: 499, xpStart: 39, commands: [['mg-forfeit']] }).plan.receipt;
  const result = done({ kind: 'story' }, lost);
  assert.match(result, /Forfeited.*Forfeit · XP 39 \(\+0\).*no real rewards/s);
  assert.doesNotMatch(result, /You drank|Pending|pantheon-recap|to Lv/);
});

test('receipt text and screen show unlocks on the next table, and never invent a gap at Lv4', () => {
  const host = { kind: 'story' };
  const up = { ...receipt, xpStart: 39, xpGain: 8, xpEnd: 47 };
  assert.match(done(host, up, 'zh'), /下桌生效：上限 \+2 → 17.*下桌生效：手牌 \+1 → 4/s);
  assert.match(pantheonReceiptText(up, 'en', host), /XP 39 → 47.*23 to Lv3.*Takes effect next table: hand \+1.*Gold \+18/);
  for (const xpStart of [99, 100]) {
    const max = done(host, { ...receipt, xpStart, xpGain: 100 - xpStart, xpEnd: 100 });
    assert.match(max, /Lv4.*Max level/s);
    assert.doesNotMatch(max, /Next level|to Lv|Lv5/);
  }
  assert.match(done(host, { ...receipt, gold: 6, cardId: 'A&B' }), /Gold \+6.*Class card: A&amp;B/s);
});

test('base package needs no media modules or CSS resources', () => {
  const source = file => readFileSync(new URL('../../src/ui/' + file, import.meta.url), 'utf8');
  assert.doesNotMatch(source('pantheon-cup-view.js'), /pantheon-(?:art|fx|audio)\.js|table-cinema\.js|\.webp/i);
  const css = source('styles/cup-cues.css');
  assert.doesNotMatch(css, /@import|url\s*\(/i);
  assert.match(css, /\[data-pantheon\].*min-width: 44px;.*min-height: 44px;/s);
});
