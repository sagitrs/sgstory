import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';

// Fixture data for Node D. Every entry is a shape-only Public9 projection:
// no engine rules are evaluated and no storage is touched.
export const seed = 0;
export const campaignId = 'arc-fixture';
export const revision = 12;
export const sizes = [[350, 740], [360, 640], [390, 844]];
export const locales = ['zh-CN', 'en'];

const baseView = () => ({
  campaignId, revision, job: 'warrior', act: 1, depth: 'tower:21', row: 3, scene: 'fight',
  pending: null, choices: [], doors: [
    { id: 'door-1', type: 'fight', riskKey: 'normal', gainKey: 'gold' },
    { id: 'door-2', type: 'event', riskKey: 'safe', gainKey: 'relic' },
  ],
  contract: { accepted: true, stamps: [5], required: 2, buildReady: false, itemId: 'kiln-slag', material: false, canDeliver: false },
  legacy: { cards: [], slots: [], pairs: [] },
  relics: [], recall: null, letter: null, changes: [], notice: null,
});
const face = (id, cardId, upgraded = false, forgeRank = 0) => ({ id, cardId, upgraded, forgeRank });
const noLocal = () => ({ advanced: false, expanded: false, dialog: null, pairs: [], keptIds: [], dismissed: false,
  seed: '', loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 },
  selectedId: null });

function viewFor(name) {
  if (name === 'empty' || name === 'start') return null;
  const view = baseView();
  if (name === 'legacy' || name === 'legacy-two') {
    view.scene = 'legacy';
    view.pending = { kind: 'legacy', from: 'tower:21', to: 'tower:22', ids: ['card-11', 'card-12'], slots: ['card-1', 'card-2'] };
    view.legacy = {
      cards: [face('card-11', 'grit', true), face('card-12', 'twin-cut')],
      slots: [face('card-1', 'strike'), face('card-2', 'defend')], pairs: [],
    };
  } else if (name === 'recall' || name === 'recall-safe') {
    view.scene = 'safe-recall';
    view.recall = { legId: 'leg-1', reason: 'safe-recall', principal: 40, earned: 60, lostGold: 0, keepCap: 2,
      eligibleIds: ['spoil:a', 'spoil:b'], autoIds: ['first-hammer'], hp: 23,
      next: [{ depth: 'tower:22', row: 1, col: null }, { depth: 'tower:23', row: 2, col: 1 }] };
  } else if (name === 'recall-fight') {
    view.scene = 'fight';
    view.recall = { legId: 'leg-1', reason: 'emergency-recall', principal: 40, earned: 60, lostGold: 35, keepCap: 1,
      eligibleIds: ['spoil:a'], autoIds: [], hp: 8,
      next: [{ depth: 'tower:21', row: 2, col: null }] };
  } else if (name === 'recall-minigame') {
    view.scene = 'minigame';
    view.recall = { legId: 'leg-1', reason: 'minigame-forfeit', principal: 40, earned: 60, lostGold: 12, keepCap: 1,
      eligibleIds: [], autoIds: ['first-hammer'], hp: 23, next: [{ depth: 'tower:22', row: 1, col: null }] };
  } else if (name === 'letter' || name === 'letter-1') {
    view.act = 1;
    view.pending = { kind: 'letter', act: 1 };
    view.letter = { act: 1, personId: 'bardin', cardId: 'grit', changeId: 'kiln-order', outcome: 'deliver' };
  } else if (name === 'refit' || name === 'fight') {
    view.pending = { kind: 'refit', ids: ['card-11', 'card-12'] };
  }
  return view;
}

function localFor(name) {
  const local = noLocal();
  if (name === 'advanced') { local.advanced = true; local.expanded = true; local.seed = '0'; local.loadout.principal = 40; }
  if (name === 'legacy-two') local.pairs = [{ id: 'card-11', slotId: 'card-1' }, { id: 'card-12', slotId: 'card-2' }];
  if (name === 'refit') local.selectedId = 'card-11';
  if (name === 'recall' || name === 'recall-safe' || name === 'recall-fight') local.keptIds = ['spoil:a'];
  return local;
}

export function panelCase(name, locale = 'zh') {
  const lang = locale === 'en' ? 'en' : 'zh';
  const labels = {
    cards: { 'card-11': lang === 'en' ? 'Grit+' : '斗志+', 'card-12': lang === 'en' ? 'Twin Cut' : '双斩' },
    slots: { 'card-1': lang === 'en' ? 'Strike' : '打击', 'card-2': lang === 'en' ? 'Defend' : '防御' },
    spoils: { 'spoil:a': lang === 'en' ? 'Twin Cut+' : '双斩+', 'spoil:b': lang === 'en' ? 'Grit' : '斗志' },
    stored: { 'first-hammer': lang === 'en' ? 'First Hammer' : '第一把锤' },
  };
  return { view: viewFor(name), local: localFor(name), locale: lang, labels };
}

// Browser smoke: which panel owns each captured state.
export const STATES = [
  { state: 'start-2jobs', panel: 'start', case: 'start' },
  { state: 'advanced', panel: 'advanced', case: 'advanced' },
  { state: 'pause', panel: 'pause', case: 'fight' },
  { state: 'recall-safe', panel: 'recall', case: 'recall-safe' },
  { state: 'recall-fight', panel: 'recall', case: 'recall-fight' },
  { state: 'legacy-two', panel: 'legacy', case: 'legacy-two' },
  { state: 'refit', panel: 'refit', case: 'refit' },
  { state: 'letter', panel: 'letter', case: 'letter' },
];

// Mounts one panel into an isolated document. The module reads only the
// fixture, then the page performs the geometry/contrast assertions itself.
export async function mountPanel({ panel, view, local, locale, persona, labels }) {
  // Absolute module/art paths need the site root, not the fixture folder.
  if (!document.querySelector('base')) {
    const base = document.createElement('base');
    base.href = '/';
    document.head.prepend(base);
  }
  // The harness page starts without a viewport declaration; without it the
  // mobile emulation lays out at 980px and the panel sits off-screen.
  if (!document.querySelector('meta[name="viewport"]')) {
    const viewport = document.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width,initial-scale=1';
    document.head.prepend(viewport);
  }
  const module = await import(new URL('/src/ui/arc-panels.js', location.origin));
  // Load the real site styles in production order so the capture shows the
  // panel as it will render inside worlds.html.
  for (const name of ['main', 'worlds', 'arc-panels']) {
    const href = `/src/ui/styles/${name}.css`;
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  const screen = module.arcPanel({ name: panel, view, local, locale, labels, persona: persona ?? 'male' });
  document.body.innerHTML = `<div id="game" class="worlds"><div data-arc-host></div></div>`;
  document.querySelector('[data-arc-host]').innerHTML = screen.html;
  // Bind clicks exactly like the controller would: key -> Screen.actions.
  window.arcScreen = screen;
  window.arcClicks = [];
  document.querySelector('[data-arc-host]').addEventListener('click', event => {
    const control = event.target.closest('[data-arc-action]');
    if (!control) return;
    const key = control.dataset.arcAction;
    if (!screen.actions[key]) return;
    window.arcClicks.push(key);
  });
  await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].map(link =>
    link.sheet ? Promise.resolve() : new Promise(done => link.addEventListener('load', done, { once: true }))));
  await document.fonts.ready;
  return true;
}

const metrics = () => {
  const host = document.querySelector('[data-arc]');
  const root = document.querySelector('#game').getBoundingClientRect();
  const interactive = [...host.querySelectorAll('[data-arc-action]')].map(node => {
    const rect = node.getBoundingClientRect();
    return { key: node.dataset.arcAction, w: rect.width, h: rect.height, visible: rect.width > 0 && rect.height > 0 };
  });
  const primary = [...host.querySelectorAll('.arc-primary')].map(node => {
    const rect = node.getBoundingClientRect();
    return { key: node.dataset.arcAction, w: rect.width, h: rect.height };
  });
  return {
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rootOverflow: host.scrollWidth - host.clientWidth,
    interactive,
    primary,
    keys: interactive.map(entry => entry.key),
  };
};

const reducedAnimations = () => document.getAnimations().filter(track => {
  if (!(track instanceof CSSAnimation)) return false;
  const { duration } = track.effect.getTiming();
  return duration > 0;
}).length;

export async function smoke({ browser, baseURL, outDir } = {}) {
  const started = performance.now();
  const origin = baseURL ? null : await portalOrigin();
  const page = await openChromium(browser ?? process.env.CHROMIUM_BIN ?? 'chromium', { url: baseURL ?? origin.url });
  const p = page;
  {
    // Give the page a real origin so module imports and CSS resolve.
    const root = baseURL ?? origin.url;
    const fixtureUrl = new URL('/tests/fixtures/battle-stage.html', root).href;
    await p.command('Page.navigate', { url: fixtureUrl });
    await p.until(url => location.href === url && document.readyState === 'complete', fixtureUrl);
    // The harness page is only an origin. Its automatic /favicon.ico probe is
    // not part of the panel under test, so it is excluded from the error gate.
    p.errors.length = 0;
  }
  const images = [];
  const states = [];
  const viewport = async (w, h) => {
    await p.command('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: true });
  };
  try {
    for (const [w, h] of sizes) for (const lang of locales) {
      await viewport(w, h);
      for (const { state, panel, case: caseName } of STATES) {
        const config = panelCase(caseName, lang);
        await p.evaluate(mountPanel, { panel, ...config });
        await p.until(() => !!document.querySelector('[data-arc]'));
        const initial = await p.evaluate(state => ({ state, ...({
          documentElement: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
        }) }), state);
        const first = await p.evaluate(() => [...document.querySelectorAll('[data-arc] [data-arc-action]')]
          .map(node => node.getBoundingClientRect().toJSON()));
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const second = await p.evaluate(() => [...document.querySelectorAll('[data-arc] [data-arc-action]')]
          .map(node => node.getBoundingClientRect().toJSON()));
        assert.deepEqual(second, first, `${w}x${h} ${lang} ${state}: 0.00px unrounded shift`);
        const m = await p.evaluate(metrics);
        assert.ok(m.overflowX <= 0, `${w}x${h} ${lang} ${state}: horizontal overflow ${m.overflowX}`);
        assert.ok(m.rootOverflow <= 0, `${w}x${h} ${lang} ${state}: panel overflow ${m.rootOverflow}`);
        assert.equal(initial.documentElement, initial.client, `${w}x${h} ${lang} ${state}: no document overflow`);
        for (const control of m.interactive) {
          if (!control.visible) continue;
          assert.ok(control.w >= 44 && control.h >= 44, `${w}x${h} ${lang} ${state}: ${control.key} is ${control.w}x${control.h}`);
        }
        for (const primary of m.primary) {
          assert.ok(primary.w >= 44 && primary.h >= 44, `${w}x${h} ${lang} ${state}: primary ${primary.key} is ${primary.w}x${primary.h}`);
        }
        assert.equal(new Set(m.keys).size, m.keys.length, `${w}x${h} ${lang} ${state}: duplicate action keys`);
        const report = await p.evaluate(state => ({
          state,
          text: document.querySelector('[data-arc]').innerText.replace(/\s+/g, ' ').trim(),
          boxes: [...document.querySelectorAll('[data-arc] [data-arc-action]')].map(node => {
            const rect = node.getBoundingClientRect();
            return { key: node.dataset.arcAction, x: +rect.x.toFixed(2), y: +rect.y.toFixed(2),
              w: +rect.width.toFixed(2), h: +rect.height.toFixed(2) };
          }),
        }), state);
        states.push({ size: `${w}x${h}`, locale: lang, ...report,
          errors: p.errors.filter(error => !JSON.stringify(error ?? '').includes('/favicon.ico')).length });
        await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        assert.equal(await p.evaluate(reducedAnimations), 0, `${w}x${h} ${lang} ${state}: reduced motion`);
        await p.command('Emulation.setEmulatedMedia', { features: [] });
        if (outDir) {
          const dir = join(outDir, lang === 'en' ? 'en' : 'zh-CN', `${w}x${h}`);
          await mkdir(dir, { recursive: true });
          const file = join(dir, `${state}.png`);
          await p.shot(file);
          images.push(file);
        }
      }
    }
    const relevant = p.errors.filter(error => !JSON.stringify(error ?? '').includes('/favicon.ico'));
    assert.deepEqual(relevant, []);
  } finally {
    await p.close();
    if (origin) await origin.close();
  }
  return { images, states, seconds: (performance.now() - started) / 1000 };
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const outIdx = process.argv.indexOf('--out');
  const outBase = outIdx !== -1 ? resolve(process.argv[outIdx + 1]) : null;
  const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
    catch { return 'unknown'; } })();
  const outDir = outBase ? join(outBase, head, 'D') : null;
  const result = await smoke({ outDir, baseURL: process.env.ARC_PANEL_URL });
  console.log(`arc-panels smoke: ${result.images.length} PNGs in ${result.seconds.toFixed(2)}s${outDir ? ` -> ${outDir}` : ''}`);
  if (outDir) {
    await writeFile(join(outDir, 'report.txt'), `HEAD ${head}\nseconds ${result.seconds.toFixed(2)}\n${result.images.join('\n')}\n`);
    await writeFile(join(outDir, 'report.json'), `${JSON.stringify({ head, seconds: +result.seconds.toFixed(2), states: result.states }, null, 2)}\n`);
  }
}
