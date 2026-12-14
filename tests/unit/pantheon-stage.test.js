import test from 'node:test';
import assert from 'node:assert/strict';
import { tableResult } from '../../src/ui/table-result.js';
import { readFileSync } from 'node:fs';
import { PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { handlePantheonControl, pantheonMarkup } from '../../src/ui/pantheon-cup-view.js';
import { claim, cupCommands, cupReplay, double, trial } from '../fixtures/pantheon-cup.js';

const views = [{ seed: 1 }, trial, double, claim].map(options => cupReplay(options).scene.view);
const [tray, play, pick, win] = views;
const receipt = cupReplay({ ...claim, commands: [...claim.commands, ['mg-claim', 'gold']] }).plan.receipt;
const locales = ['en', 'zh-CN'];
const host = { kind: 'tavern', cinema: { soundOn: true } };

for (const kind of ['tavern', 'story', 'sandbox']) {
  test(`${kind} keeps the bilingual fallback and enables cinema on request`, () => {
    for (const locale of locales) for (const view of [...views, null]) {
      const render = options => pantheonMarkup(view, locale, {
        host: { kind, ...options }, story: kind === 'story', receipt: view ? undefined : receipt,
      });
      const fallback = render({});
      const id = view ? 'pantheon-table' : 'pantheon-receipt';
      assert.ok(fallback.startsWith(`<main class="minigame-scene" data-pantheon data-testid="${id}">`));
      assert.doesNotMatch(fallback, /data-cinema|data-stage|data-rail|data-art-slot/);
      for (const cinema of [undefined, false, null]) assert.equal(render({ cinema }), fallback);
      const active = render({ cinema: host.cinema });
      assert.match(active, /<main [^>]*data-pantheon data-cinema/);
      assert.ok(active.includes(`data-testid="${id}"`));
    }
  });
}

test('shared view has no dependency on Tavern media modules', () => {
  const source = readFileSync(new URL('../../src/ui/pantheon-cup-view.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /pantheon-(art|audio|fx)\.js/);
});

for (const locale of locales) {
  const zh = locale === 'zh-CN';
  const render = view => pantheonMarkup(view, locale, { host });
  test(`${locale} · cinema anchors, public order and phase-specific controls`, () => {
    for (const view of [...views, { ...win, phase: 'terminal' }]) {
      const html = render(view);
      assert.match(html, /^<main class="minigame-scene pantheon-scene" data-pantheon data-cinema/);
      for (const token of ['class="pantheon-bg" aria-hidden="true"', 'data-stage', 'data-meter="player"',
        'data-meter="keeper"', 'data-art-slot="keeper"', 'data-tolerance', 'data-control="settings"']) {
        assert.ok(html.includes(token), token);
      }
      assert.ok(html.includes(`data-testid="pantheon-${view.phase === 'terminal' ? 'receipt' : 'table'}"`));
      if (view.last) assert.match(html, /data-control="pantheon-recap"/);
      if (view.outcome) {
        assert.doesNotMatch(html, /data-cup-slot|data-tarot-slot/);
        continue;
      }
      assert.match(html, /data-trial/);
      assert.match(html, /class="feedback"><p aria-live="polite"/);
      assert.match(html, /class="tarot" data-rail/);
      assert.equal((html.match(/data-tarot-slot=|<span aria-hidden="true"><\/span>/g) ?? []).length, 5);
      assert.deepEqual([...html.matchAll(/data-art-box="(\d)"/g)].map(m => m[1]), ['0', '1', '2']);
      assert.equal((html.match(/data-cup-slot=/g) ?? []).length, view.phase === 'tray' ? 0 : 3);
      const menu = html.split('class="menu"')[1].split('class="cups"')[0];
      const drinks = PANTHEON_PAIRS.filter(p => view.tray.includes(p.id)).map(p => p.drink[locale]);
      assert.deepEqual([...menu.matchAll(/<span>(.*?) [+−-]?\d+<\/span>/g)].map(m => m[1]), drinks);
    }
    assert.equal(render(play).match(/data-sealed/g).length, 4);
    assert.doesNotMatch(render(play), / · ×<|data-playable="high"/);
    assert.match(render(pick), /\+6 → \+12/);
    assert.match(render(win), zh ? /职业牌 \+6G/ : /Class Card \+6G/);
    assert.match(render(win), /12G \+ 6G = 18G/);
    const result = pantheonMarkup(null, locale, { host, receipt: { ...receipt, xpStart: 85, xpGain: 15, xpEnd: 100 } });
    assert.match(result, /data-keeper-pose="ko".*pantheon-receipt/);
    assert.match(result, /8\/19/);
    assert.match(result, /22\/15/);
    assert.match(result, /data-tolerance="4"/);
    const { xp } = tableResult({ host: host.kind, locale, receipt: { ...receipt, xpStart: 85, xpGain: 15, xpEnd: 100 } });
    assert.equal(xp.tierBefore.level, 3);
    assert.deepEqual(xp.tierAfter, { level: 4, playerMaxTipsy: 21, handCap: 5 });
    assert.match(result, zh ? /经验 85 → 100（\+15）.*满级.*上限 \+2 → 21.*手牌 \+1 → 5/ :
      /XP 85 → 100 \(\+15\).*Max level.*max \+2 → 21.*hand \+1 → 5/);
    assert.match(result, /pantheon-recap/);
  });

  test(`${locale} · sound state and deterministic Keeper lines, including trial and KO precedence`, () => {
    for (const soundOn of [false, true]) {
      const html = pantheonMarkup(tray, locale, { host: { kind: 'tavern', cinema: { soundOn } } });
      const sound = html.match(/<button [^>]*data-control="pantheon-sound".*?<\/button>/s)[0];
      assert.ok(sound.includes(`aria-label="${zh ? '酒桌声音' : 'Table sound'}" aria-pressed="${soundOn}"`));
      assert.match(sound, /<svg/);
    }
    for (const [keeperTipsy, pose, en, cn] of [
      [4, 'calm', 'Your pick.', '你先挑。'], [5, 'flushed', 'One more!', '再来一杯！'],
      [9, 'flushed', 'One more!', '再来一杯！'], [10, 'reeling', "Table's tilting.", '桌子在转。'],
      [14, 'reeling', "Table's tilting.", '桌子在转。'], [15, 'ko', '…', '……'],
    ]) {
      for (const trialIds of [[], ['seal', 'ward']]) {
        const view = { ...tray, keeperTipsy, trialIds };
        const html = render(view), wax = trialIds.length > 0 && pose !== 'ko';
        assert.equal(html, render(view));
        assert.ok(html.includes(`data-keeper-pose="${pose}"`));
        assert.equal(html.includes('data-wax'), wax);
        assert.ok(html.includes(`<small>${wax ? (zh ? '轮到我了。' : 'My turn.') : (zh ? cn : en)}</small>`));
      }
    }
  });

  test(`${locale} · exact Tipsy boundaries and risk badges`, () => {
    for (const [max, values] of [[100, [0, 35, 36, 65, 66, 84, 85, 105]], [21, [0, 7, 8, 13, 14, 17, 18, 22]]]) {
      values.forEach((playerTipsy, i) => {
        const html = render({ ...play, playerTipsy, playerMaxTipsy: max });
        assert.ok(html.includes(`data-drunk-tier="${Math.floor(i / 2)}"`));
        assert.ok(html.includes(`<b>${playerTipsy}/${max}</b>`));
        assert.equal(html.includes(zh ? '危险' : 'At risk'), i >= 6);
        assert.equal(html.includes(zh ? '酣醉' : 'Reeling'), i === 4 || i === 5);
      });
    }
  });

  test(`${locale} · covered buttons reveal only public marks`, () => {
    const cups = play.cups.map((cup, i) => ({ ...cup, mark: ['base', 'double', 'moon'][i] }));
    const buttons = render({ ...play, cups }).match(/<button [^>]*data-cup-slot[^>]*>.*?<\/button>/g);
    assert.equal(buttons.length, 3);
    buttons.forEach((button, i) => {
      const mark = ['', ' ×2', ' −3'][i];
      assert.ok(button.includes(`aria-label="${i + 1} · ${zh ? '暗杯' : 'Covered cup'}${mark}"`));
      assert.equal(button.replace(/<[^>]*>/g, ''), `${i + 1}${mark}?`);
      assert.doesNotMatch(button, /<svg|<img|src=|url\(|https?:|assets\/|data-value|\+\d|\.webp/);
      for (const pair of PANTHEON_PAIRS) {
        for (const secret of [pair.id, ...Object.values(pair.drink), ...Object.values(pair.tarot)]) {
          assert.ok(!button.includes(secret), secret);
        }
      }
    });
  });
}

test('high threshold highlight requires an unlocked play with a legal target', () => {
  const hand = [{ ...play.hand[3], slot: 0, locked: false, why: null }];
  const render = changes => pantheonMarkup({ ...play, hand, ...changes }, 'en', { host });
  assert.match(render({}), /data-playable="high"/);
  assert.doesNotMatch(render({ choices: {} }), /data-playable/);
  assert.doesNotMatch(render({ phase: 'tray' }), /data-playable/);
  assert.doesNotMatch(render({ phase: 'pick' }), /data-playable/);
  assert.doesNotMatch(render({ hand: [{ ...hand[0], locked: true, why: 'seal' }] }), /data-playable/);
});

test('cinema reserves five upright art slots and keeps the preview outside the rail', () => {
  const full = seed => cupReplay({ seed, xpStart: 100, commands: cupCommands('A A A A L') }).scene.view;
  for (const view of [tray, play, full(20), full(0)]) {
    const html = pantheonMarkup(view, 'en', { host });
    assert.match(html, /class="feedback"><p aria-live="polite">[^<]+<\/p>(?:<button [^>]*data-control="pantheon-recap"[^>]*>Recap<\/button>)?<i class="mini" aria-hidden="true"><\/i><\/div>/);
    if (view === play) {
      for (const [why, label] of [['tax', 'Toll'], ['no-target', 'No target']]) {
        const hand = [{ ...view.hand[0], locked: true, why }];
        const locked = pantheonMarkup({ ...view, hand }, 'en', { host });
        assert.ok(locked.includes(` · ${label}" title="`));
        assert.ok(locked.includes(`<small data-why="${why}"><svg role="img" aria-label="${label}"`));
        assert.ok(locked.includes(`</svg>${label}</small>`));
      }
    }
    const player = view.playerMaxTipsy - view.playerTipsy, keeper = 15 - view.keeperTipsy;
    assert.ok(html.includes(`<div data-cup-risk aria-live="polite"><b>To KO · Traveler ${player} · Keeper ${keeper}</b>`));
    assert.doesNotMatch(html, /data-preview-slot|<img|\.webp|assets\//);
    const rail = html.split('<div class="tarot" data-rail>')[1].split('</div>')[0];
    const buttons = rail.match(/<button [^>]+>.*?<\/button>/g);
    assert.equal(buttons.length, view.hand.length);
    assert.equal(rail, buttons.join('') + '<span aria-hidden="true"></span>'.repeat(5 - buttons.length));
    for (const { slot, id, min, why } of view.hand) {
      const button = buttons[slot];
      const [, attrs, inner] = button.match(/^<button ([^>]+)>(.*)<\/button>$/);
      assert.ok(attrs.includes(`data-control="pantheon-tarot-${slot}"`));
      assert.ok(attrs.includes(`data-tarot-slot="${slot}" data-locked="${!!why}"`));
      assert.equal(attrs.includes('data-sealed'), why === 'seal');
      assert.match(attrs, /aria-pressed="false" aria-label="([^"]+)" title="\1"/);
      const [short, micro] = {
        hermes: ['Judge', 'Peek'], zeus: ['World', 'Sort'], heracles: ['Strength', '×2'],
        ares: ['Chariot', 'Smash'], hecate: ['Moon', 'Cool'], cupid: ['Lovers', 'Send'], dionysus: ['Fool', 'Take 2'],
      }[id];
      const face = `<i class="back" data-tarot-art-slot="${slot}" aria-hidden="true"></i><b>${short}<em>${micro}</em></b><span>≥${min}</span>`;
      if (!why) {
        assert.equal(inner, face);
        continue;
      }
      const label = { seal: 'Sealed', threshold: 'Threshold', tax: 'Toll', 'no-target': 'No target' }[why];
      assert.ok(label);
      const need = Math.max(0, min - view.playerTipsy);
      const delta = need ? `Need +${need}` : '';
      assert.ok(attrs.includes(` · ${label}${delta ? ' · ' + delta : ''}" title="`));
      const glyph = inner.match(/<svg role="img" aria-label="([^"]+)" [^>]+><path d="[^"]+"\/><\/svg>/);
      assert.equal(glyph?.[1], label);
      const text = why === 'threshold' ? '' : label;
      const amount = delta ? `<strong>${delta}</strong>` : '';
      assert.equal(inner, `${face}<small data-why="${why}">${glyph[0]}${text}${amount}</small>`);
    }
  }
});

test('cinema preview follows the playable slot through aim, cancellation, focus and submission', () => {
  const mini = { dataset: {} }, sheets = [], actions = [];
  const root = {
    contains: node => node === cup,
    addEventListener(event, fn) { this[event] = fn; },
    querySelector: selector => selector === '.feedback .mini' ? mini : { setAttribute() {} },
    querySelectorAll: selector => selector === '[data-tarot-slot]' ? [card, locked] : [cup],
  };
  const control = (id, slots) => ({
    closest: () => root, dataset: { control: 'pantheon-' + id, ...slots },
    setAttribute(key, value) { this[key] = value; },
  });
  const card = control('tarot-0', { tarotSlot: '0' }), locked = control('tarot-2', { tarotSlot: '2' });
  const cup = control('cup-2', { cupSlot: '2' });
  const options = { view: cupReplay(trial).scene.view, locale: 'en', host, modal: { open: false },
    sheet: id => sheets.push(id), submit: (...args) => actions.push(args) };
  const click = node => handlePantheonControl(node, options);
  click(locked);
  assert.deepEqual(sheets, ['pantheon-tarot-2']);
  assert.deepEqual(mini.dataset, {});
  for (const clear of [() => click(card), () => click(control('cancel')),
    () => root.focusout({ currentTarget: root, relatedTarget: null }), () => click(control('confirm'))]) {
    click(card);
    assert.equal(mini.dataset.previewSlot, '0');
    root.focusout({ currentTarget: root, relatedTarget: cup });
    click(cup);
    assert.equal(mini.dataset.previewSlot, '0');
    assert.equal(card['aria-pressed'], 'true');
    clear();
    assert.deepEqual(mini.dataset, {});
    assert.equal(card['aria-pressed'], 'false');
  }
  assert.deepEqual(actions, [['mg-cup-card', '0-2']]);
});

test('cinema keeps art upright and extends the vignette to all four edges', () => {
  const css = readFileSync(new URL('../../src/ui/styles/minigame.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /:nth-child\([^)]*\)\s*>\s*\.back/);
  assert.match(css, /& \.back \{[^}]*position: absolute;\s*inset: 1px;/);
  assert.match(css, /& \.pantheon-bg::before, & \.pantheon-bg::after \{[^}]*\}\s*& \.pantheon-bg::before \{\s*inset: 0;\s*border-radius: 0;/);
  for (let i = 0; i < 5; i++) assert.ok(css.includes(`[data-preview-slot="${i}"] > [data-mini-slot="${i}"]`));
});
