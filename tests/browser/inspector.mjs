// Run with CHROMIUM_BIN=/path/to/chromium node tests/browser/inspector.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRun, dispatch } from '../../src/engine/run.js';
import { serializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { inspectorCombat } from '../fixtures/inspector.js';
import { openChromium } from './chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const path = process.argv[2] && resolve(process.argv[2]);
const outsideRepo = target => {
  const local = relative(repo, target);
  assert.ok(isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
};
if (path) {
  outsideRepo(path);
  await mkdir(path, { recursive: true });
  outsideRepo(await realpath(path));
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until, tap, key } = browser;
const action = (id, value = '') => `.inspector [data-inspector-action="${id}"][data-value="${value}"]`;
const opener = id => `.bands [data-control="${id}"]`;
const firstTile = '.inspector-tile:first-child';
const localeButton = '.inspector [data-control="locale"]';
const checkState = () => evaluate(() => {
  const inspector = document.querySelector('.inspector');
  const pressed = action => inspector.querySelector(`[data-inspector-action="${action}"][aria-pressed="true"]`)?.dataset.value;
  const body = inspector.querySelector('.inspector-body');
  return { zone: pressed('zone'), primary: pressed('primary'), sort: inspector.querySelector('[data-inspector-action="sort"] span')?.textContent,
    activeFilters: [...inspector.querySelectorAll('.inspector-active .chip')].map(node => node.textContent),
    panel: body.dataset.panel, scroll: body.scrollTop, heading: body.querySelector('h3')?.textContent };
});
const checkClosed = id => until(value => !document.querySelector('dialog[open]') && document.activeElement.dataset.control === value, id);

async function load(state, locale) {
  const data = JSON.stringify({ snapshot: serializeState(state), history: [] });
  await evaluate((saveKey, snapshot, localeKey, lc) => {
    localStorage.setItem(saveKey, snapshot);
    localStorage.setItem(localeKey, lc);
  }, SAVE_KEY, data, LOCALE_KEY, locale);
  await evaluate(() => { window.reloading = true; });
  await command('Page.reload');
  await until((phase, lc) => !window.reloading && document.querySelector('#game')?.dataset.phase === phase &&
    document.documentElement.lang === lc && !document.querySelector('#game[data-save-pending]'),
    state.phase, locale === 'zh' ? 'zh-CN' : 'en');
  await evaluate(async () => { await document.fonts.ready; });
}

async function measure({ rows = false, targets = false, locale }) {
  const measured = await evaluate(zh => {
    const inspector = document.querySelector('.inspector');
    const body = inspector.querySelector('.inspector-body');
    const bounds = body.getBoundingClientRect();
    const box = e => e.getBoundingClientRect().toJSON();
    const tiles = [...body.querySelectorAll('.inspector-tile')].slice(0, 4).map(box);
    const elements = [...inspector.querySelectorAll('button, select, h2, h3, h4, dt, dd, p, .card-name, .inspector-rarity, .inspector-timings')];
    const clipped = elements.filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map(el => el.textContent.trim());
    const copy = inspector.cloneNode(true);
    copy.querySelector('[data-control="locale"]').remove();
    return { viewport: [innerWidth, innerHeight], overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      clipped, tiles, bounds: bounds.toJSON(), header: box(inspector.querySelector('.inspector-header')).height,
      chips: box(inspector.querySelector('.inspector-chips')).height,
      zonesOverflow: inspector.querySelector('.inspector-zones').scrollWidth > inspector.querySelector('.inspector-zones').clientWidth,
      footer: [...inspector.querySelectorAll('.inspector-footer button')].map(el => box(el).height),
      leakage: zh && /[a-z]/i.test(copy.textContent.replaceAll('A–Z', '')) };
  }, locale === 'zh');
  assert.deepEqual(measured.viewport, [390, 844]);
  assert.equal(measured.overflow, false);
  assert.deepEqual(measured.clipped, []);
  assert.equal(measured.leakage, false);
  assert.equal(measured.zonesOverflow, false);
  assert.ok(measured.header <= 48 && measured.chips <= 48, JSON.stringify(measured));
  if (rows) {
    const { tiles: [a, b, c, d], bounds } = measured;
    assert.ok(d && a.top === b.top && c.top === d.top && b.left > a.left && c.top >= a.bottom, 'Expected two rows of two cards');
    for (const tile of [a, b, c, d]) {
      assert.ok(tile.top >= bounds.top && tile.bottom <= bounds.bottom && tile.bottom <= 844 && tile.right <= bounds.right, JSON.stringify(measured));
    }
  }
  if (targets) assert.ok(measured.footer.length === 2 && measured.footer.every(h => h >= 44));
  return measured;
}

async function verifyLocale(locale) {
  const screenshot = async (name, options = {}) => {
    const measured = await measure({ ...options, locale });
    if (path) {
      // Capture the resting view after Chromium's transient touch highlight.
      await new Promise(resolve => setTimeout(resolve, 300));
      await browser.shot(join(path, `${locale}-inspector-${name}.png`));
    }
    return measured;
  };
  const state = inspectorCombat();
  await load(state, locale);
  const stored = await evaluate(key => localStorage.getItem(key), SAVE_KEY);
  await tap(opener('deck'));
  assert.deepEqual(await checkState(), { zone: 'run', primary: 'deck', sort: locale === 'zh' ? '名称 A–Z' : 'Name A–Z',
    activeFilters: [], panel: 'grid', scroll: 0 });
  const deck = await screenshot('deck', { rows: true, targets: true });
  await tap(action('filters'));
  const set = (field, value) => evaluate((field, value) => {
    const el = document.querySelector(`[data-inspector-field="${field}"]`);
    if (field === 'upgraded') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, field, value);
  await set('origin', 'class');
  await set('rarity', 'starter');
  await screenshot('filters');
  await tap(localeButton);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.inspector select')].map(el => el.value)), ['class', 'starter']);
  assert.equal((await checkState()).panel, 'filters');
  assert.equal(await evaluate(() => document.documentElement.lang), locale === 'zh' ? 'en' : 'zh-CN');
  await tap(localeButton);
  await tap(action('back'));
  assert.equal(await evaluate(() => document.querySelectorAll('.inspector-tile').length), 4);
  await measure({ locale, rows: true, targets: true });
  await tap(action('filters'));
  await set('origin', '21');
  await set('rarity', 'any');
  await key('Escape');
  await until(() => document.querySelector('.inspector-body').dataset.panel === 'grid');
  assert.equal(await evaluate(() => document.activeElement.dataset.inspectorAction), 'filters');
  await tap(action('sort'));
  await tap(action('sort-by', 'copies'));
  await key('Escape');
  await until(() => document.querySelector('.inspector-body').dataset.panel === 'grid');
  const selected = await evaluate(() => {
    const tiles = document.querySelectorAll('.inspector-tile');
    const tile = [...tiles].find(button => button.dataset.upgraded === 'true');
    const panel = document.querySelector('.inspector-body');
    panel.scrollTop = tile.offsetTop - panel.offsetTop - 40;
    if (!panel.scrollTop) panel.scrollTop = 40;
    return { index: [...tiles].indexOf(tile) + 1, tile: tile.dataset.inspectorStack, scroll: panel.scrollTop };
  });
  assert.ok(selected.scroll > 0);
  const before = await checkState();
  await tap(`.inspector-tile:nth-child(${selected.index})`);
  assert.equal((await checkState()).panel, 'detail');
  const { heading } = await checkState();
  assert.match(heading, /\+$/);
  await screenshot('detail');
  await tap(localeButton);
  assert.equal((await checkState()).panel, 'detail');
  assert.notEqual((await checkState()).heading, heading);
  assert.match((await checkState()).heading, /\+$/);
  await tap(localeButton);
  await key('Escape');
  await until(scroll => document.querySelector('.inspector[open] .inspector-body[data-panel="grid"]')?.scrollTop === scroll,
    before.scroll);
  assert.deepEqual(await checkState(), before);
  assert.equal(await evaluate(() => document.activeElement.dataset.inspectorStack), selected.tile);
  await tap(`.inspector-tile:nth-child(${selected.index})`);
  await tap(action('back'));
  assert.deepEqual(await checkState(), before);
  assert.equal(await evaluate(() => document.activeElement.dataset.inspectorStack), selected.tile);

  await tap(action('filters'));
  await set('origin', '23');
  await tap(action('back'));
  assert.match(await evaluate(() => document.querySelector('.inspector-empty').textContent), /No matches|无匹配项/);
  await tap(action('clear'));
  assert.deepEqual((await checkState()).activeFilters, []);
  await tap(action('filters'));
  await set('rarity', 'uncommon');
  await set('upgraded', true);
  await tap(action('back'));
  await tap(action('sort'));
  await tap(action('sort-by', 'energy'));
  await tap(action('back'));
  await tap(action('primary', 'relics'));
  assert.deepEqual((await checkState()).activeFilters, []);
  assert.equal((await checkState()).sort, locale === 'zh' ? '名称 A–Z' : 'Name A–Z');
  await key('Escape');
  await checkClosed('deck');
  await tap(opener('relics'));
  const count = await evaluate(() => [document.querySelector('.hud [data-control="relics"]').textContent.trim(),
    document.querySelector('[data-value="relics"] b').textContent]);
  assert.deepEqual(count, ['5', '5']);
  assert.equal(await evaluate(() => document.querySelectorAll('.inspector-tile').length), 4);
  const relics = await screenshot('relics', { rows: true, targets: true });
  await tap(action('primary', 'blessings'));
  await screenshot('blessings');
  assert.equal(await evaluate(() => document.querySelector('.inspector-tile').dataset.cardType), 'blessing');
  await tap(firstTile);
  assert.equal(await evaluate(() => document.querySelectorAll('.inspector-hook').length), 2);
  await key('Escape');
  await until(() => document.querySelector('.inspector-body').dataset.panel === 'grid');
  await key('Escape');
  await checkClosed('relics');

  for (const [id, count] of [['discardPile', 1], ['exhaustPile', 1], ['drawPile', state.combat.drawPile.length]]) {
    await tap(opener(id));
    assert.equal((await checkState()).zone, id);
    assert.equal((await checkState()).primary, 'all');
    assert.equal(await evaluate(() => +document.querySelector('[data-value="all"] b').textContent), count);
    if (id === 'drawPile') await screenshot('draw', { rows: true, targets: true });
    await tap(action('sort'));
    await tap(action('sort-by', 'energy'));
    await tap(action('zone', 'run'));
    assert.equal((await checkState()).primary, 'deck');
    assert.equal((await checkState()).sort, locale === 'zh' ? '名称 A–Z' : 'Name A–Z');
    await key('Escape');
    await checkClosed(id);
  }
  assert.equal(await evaluate(key => localStorage.getItem(key), SAVE_KEY), stored, 'Read-only Inspector never saves game changes');
  await tap(opener('map'));
  assert.equal(await evaluate(() => document.querySelector('dialog[open]').className), 'drawer');
  await key('Escape');
  await checkClosed('map');

  const altar = dispatch(createRun(), { type: 'EMBARK', heroId: 'warrior', nodeId: 'portal-f21' });
  await load(dispatch(altar, { type: 'CHOOSE_BLESSING', blessingId: 'stoked-hearth' }), locale);
  await tap(opener('relics'));
  assert.deepEqual(await evaluate(() => [document.querySelector('.hud [data-control="relics"]').textContent.trim(),
    ...[...document.querySelectorAll('[data-value="relics"] b, [data-value="blessings"] b')].map(node => node.textContent)]), ['0', '0', '1']);
  assert.equal(await evaluate(() => document.querySelectorAll('.inspector-zones button').length), 1);
  assert.match(await evaluate(() => document.querySelector('.inspector-empty').textContent), /No Relics yet|暂无遗物/);
  await tap(action('primary', 'blessings'));
  assert.match(await evaluate(() => document.querySelector('.inspector-tile').textContent), /This floor|仅本层/);
  await key('Escape');
  await checkClosed('relics');
  await load(createRun(), locale);
  await tap(opener('settings'));
  await tap('[data-setting="history"]');
  assert.equal(await evaluate(() => document.querySelector('dialog[open]').className), 'drawer');
  await key('Escape');
  await until(() => document.activeElement.dataset.setting === 'history');
  await key('Escape');
  await checkClosed('settings');
  console.log(`${locale}: first four Deck and Relic tiles fully visible; grid/footer ${deck.bounds.height}/${deck.footer[0]}px (Deck), ${relics.bounds.height}/${relics.footer[0]}px (Relics). No clipping, overflow, or unintended language leakage; touch, Esc, scroll, locale, and focus checks passed.`);
}

async function verifyPermutations() {
  const nonempty = await evaluate(async () => {
    const { secrecyStates, drawQueries } = await import('/tests/fixtures/inspector.js');
    const { buildViewModel, queryInspector } = await import('/src/ui/viewmodel.js');
    const { inspectorMarkup } = await import('/src/ui/components/inspector.js');
    const states = secrecyStates();
    const before = JSON.stringify(states);
    const dialog = document.querySelector('dialog.inspector');
    dialog.showModal();
    const queries = drawQueries();
    const nonempty = [];
    const markup = [];
    const snapshot = () => JSON.stringify({
      reading: [...dialog.querySelectorAll('[data-inspector-stack]')].map(el => [el.dataset.inspectorStack, el.textContent]),
      tab: [...dialog.querySelectorAll('button')].filter(el => el.tabIndex === 0 && !el.disabled)
        .map(el => el.dataset.inspectorStack ?? [el.dataset.inspectorAction, el.dataset.value, el.textContent]),
    });
    for (const locale of ['en', 'zh']) {
      const sources = states.map(state => buildViewModel(state, locale).inspectorZones);
      for (const query of queries) {
        let expected, publicModel;
        const variants = [];
        for (const zones of sources) {
          const model = queryInspector(zones, query, locale);
          const html = inspectorMarkup(model, locale);
          dialog.innerHTML = html;
          const dom = snapshot();
          expected ??= dom;
          publicModel ??= JSON.stringify(model);
          if (dom !== expected || JSON.stringify(model) !== publicModel) throw new Error(`Permutation differs: ${JSON.stringify(query)}`);
          if (model.count) variants.push(html);
        }
        if (variants.length) {
          markup.push(variants);
          nonempty.push([...dialog.querySelectorAll('[data-inspector-stack]')].map(el => el.dataset.inspectorStack));
        }
      }
    }
    if (before !== JSON.stringify(states)) throw new Error('Fixture mutated');
    if (queries.length !== 1080) throw new Error('Expected all query combinations');
    window.mountDrawVariant = (i, j) => {
      dialog.innerHTML = markup[i][j];
      dialog.querySelector('.inspector-chips button:last-child').focus();
      window.drawTabTrail = [];
    };
    dialog.addEventListener('focusin', ({ target }) => {
      window.drawTabTrail?.push({ stack: target.dataset.inspectorStack,
        control: target.dataset.inspectorAction, class: target.className });
    });
    return nonempty;
  });
  for (const [i, expected] of nonempty.entries()) {
    let original;
    for (let permutation = 0; permutation < 4; permutation++) {
      await evaluate((i, j) => window.mountDrawVariant(i, j), i, permutation);
      // Chromium can include a scrollable active-filter summary as an extra stop.
      for (let j = 0; j <= expected.length; j++) await key('Tab');
      let trail = await evaluate(() => window.drawTabTrail);
      if (trail.at(-1)?.control !== 'filters') {
        await key('Tab');
        trail = await evaluate(() => window.drawTabTrail);
      }
      const context = `Native Tab order at query ${i}, permutation ${permutation}`;
      assert.equal(trail.at(-1)?.control, 'filters', context);
      assert.deepEqual(trail.flatMap(({ stack }) => stack ? [stack] : []), expected, context);
      original ??= trail;
      assert.deepEqual(trail, original, context);
    }
  }
  console.log(`Draw secrecy: 1,080 queries × 2 locales × 4 permutations; identical JSON and DOM reading/tab order for all. Real Tab traversal verified on all ${nonempty.length * 4} nonempty grids.`);
}

try {
  await command('Page.navigate', { url: browser.url });
  await until(() => document.querySelector('.bands'));
  for (const locale of ['zh', 'en']) await verifyLocale(locale);
  await verifyPermutations();
  assert.deepEqual(browser.errors, []);
  console.log('Zero Chromium console/page/network errors.');
} finally { await browser.close(); }
