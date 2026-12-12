import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';

// Shape-only Public9 fixtures for Node I. Nothing here evaluates engine rules
// or touches storage: the stage only ever sees the projected view supplied by
// the caller. Shared fixture identity: seed 0, campaignId arc-fixture,
// revision 12, warrior, upgraded grit and twin-cut replacing card-1/card-2,
// an accepted R7 contract with one stamp and the material still missing.
export const seed = 0;
export const campaignId = 'arc-fixture';
export const revision = 12;
export const sizes = [[350, 740], [360, 640], [390, 844]];
export const locales = ['zh-CN', 'en'];
export const STAGE_CASES = Object.freeze(['doors', 'shop', 'bardin', 'escort', 'relic', 'deploy', 'endpoint', 'more', 'clear']);

// Injected story copy (H's storyCopy stand-in). Index 0 is en, index 1 is zh.
export const STAGE_TEXTS = Object.freeze({
  smithTitle: ['Directed smith: upgrade a card', '定向锻造：升级一张牌'],
  smithBody: ['Choose {itemName} on the bench for 25G.', '在锻台上指定 {itemName}，花费 25G。'],
  freightTitle: ['Buy the act material', '购买本幕材料'],
  freightBody: ['Kiln slag for the R11 delivery.', '用于 R11 交付的炉渣。'],
  stockTitle: ['Full stock', '全部商品'],
  talkTitle: ['Talk', '交谈'],
  leaveTitle: ['Leave', '离开'],
  attackTitle: ['Attack', '攻击'],
  bardinHelpTitle: ['Steady the knee (7 HP)', '扶稳膝盖（7 HP）'],
  bardinHelpBody: ['Pay 7 HP; Bardin upgrades one card.', '支付 7 HP；巴林为你升级一张牌。'],
  bardinTradeTitle: ['Trade for material (10G)', '用 10G 换材料'],
  bardinTradeBody: ['Bardin sets aside act material.', '巴林替你留出一份本幕材料。'],
  guardTitle: ['Guard the escort', '保护护送'],
  relicTriggerRivet: ['Whenever you first play the paired card each fight.',
    '每场战斗首次打出组合牌时。'],
  relicEffectRivet: ['Gain +3 Block.', '获得 +3 格挡。'],
  relicSynergyRivet: ['Pairs with Grit or Twin Cut.', '与斗志或双斩组合。'],
  deployment: ['Put the ore to work', '部署矿料'],
  draftCard: ['Grit', '斗志'],
  skipDraft: ['Skip', '跳过'],
  deployBlockChoice: ['Opening Block +6', '开场格挡 +6'],
  deployBlockChoiceBody: ['Start the next fight with 6 extra Block.', '下一场战斗开场多 6 点格挡。'],
  deployEnergyChoice: ['Turn 1 Energy +1', '首回合能量 +1'],
  deployEnergyChoiceBody: ['Start the next fight with one extra Energy.', '下一场战斗首回合多 1 点能量。'],
  gainDirectedUpgrade: ['Directed upgrade', '定向升级'],
  gainActMaterial: ['Act material', '本幕材料'],
  gainRivet: ['Lodged rivet', '嵌死铆钉'],
});

export const STAGE_ITEMS = Object.freeze({
  'kiln-slag': { name: ['Kiln Slag', '炉渣'], rules: ['Act I escort material.', '第一幕护送材料。'] },
  'lodged-rivet': { name: ['Lodged Rivet', '嵌死铆钉'],
    rules: ['+3 Block on the first play each fight.', '每场战斗首次打出 +3 格挡。'] },
});

const pick = (value, locale) => value[locale === 'en' ? 0 : 1];

export function fixtureCopy(key, locale = 'zh') {
  if (!Object.hasOwn(STAGE_TEXTS, key)) throw new Error(`Unknown arc-stage fixture copy key: ${key}`);
  return pick(STAGE_TEXTS[key], locale);
}

export function fixtureItem(id, locale = 'zh') {
  if (!Object.hasOwn(STAGE_ITEMS, id)) throw new Error(`Unknown arc-stage fixture item: ${id}`);
  const item = STAGE_ITEMS[id];
  return { name: pick(item.name, locale), rules: pick(item.rules, locale) };
}

const face = (id, cardId, upgraded = false, forgeRank = 0) => ({ id, cardId, upgraded, forgeRank });

const baseView = () => ({
  campaignId, revision, job: 'warrior', act: 1, depth: 'tower:22', row: 7, scene: 'map',
  pending: null, choices: [], doors: [],
  contract: { accepted: true, stamps: [5], required: 2, buildReady: false, itemId: 'kiln-slag',
    material: false, canDeliver: false },
  legacy: {
    cards: [face('card-11', 'grit', true), face('card-12', 'twin-cut')],
    slots: [face('card-1', 'strike'), face('card-2', 'defend')], pairs: [],
  },
  relics: [], recall: null, letter: null, changes: [], notice: null,
});

const choice = (key, patch = {}) => ({
  key, titleKey: patch.titleKey ?? '', bodyKey: patch.bodyKey ?? '', args: { ...(patch.args ?? {}) },
  cost: { gold: 0, hp: 0, energy: 0, ...(patch.cost ?? {}) },
  enabled: patch.enabled !== false, reasonKey: patch.reasonKey ?? null,
  confirm: patch.confirm === true, intent: patch.intent ?? null, picker: patch.picker ?? null,
});

const noLocal = () => ({
  advanced: false, expanded: false, dialog: null, pairs: [], keptIds: [], dismissed: false,
  seed: '', loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null,
    principal: 0 }, selectedId: null,
});

function doorsCase(view) {
  view.scene = 'map';
  view.depth = 'tower:22';
  view.row = 2;
  view.doors = [
    { id: 'door-normal', type: 'fight', riskKey: 'normal', gainKey: 'gold' },
    { id: 'door-elite', type: 'elite', riskKey: 'elite', gainKey: 'relic' },
  ];
  view.choices = [
    choice('verb/door-normal/select-node', {
      intent: { type: 'VERB', verbId: 'select-node', entityId: 'door-normal' },
    }),
    choice('verb/door-elite/select-node', {
      intent: { type: 'VERB', verbId: 'select-node', entityId: 'door-elite' },
    }),
  ];
}

function shopCase(view) {
  view.scene = 'shop';
  view.depth = 'tower:22';
  view.row = 4;
  view.choices = [
    choice('arc/-/smith', {
      titleKey: 'smithTitle', bodyKey: 'smithBody', args: { itemName: 'Grit', gainKey: 'gainDirectedUpgrade' },
      cost: { gold: 25 }, intent: { type: 'ARC', op: 'smith', id: 'card-11', confirmed: true },
    }),
    choice('verb/shop/freight', {
      titleKey: 'freightTitle', bodyKey: 'freightBody', args: { gainKey: 'gainActMaterial' },
      cost: { gold: 30 }, enabled: false, reasonKey: 'notEnoughGold',
      intent: { type: 'VERB', verbId: 'freight', entityId: 'shop' },
    }),
    choice('verb/shop/stock', { titleKey: 'stockTitle', intent: { type: 'VERB', verbId: 'stock', entityId: 'shop' } }),
    choice('verb/shop/talk', { titleKey: 'talkTitle', intent: { type: 'VERB', verbId: 'talk', entityId: 'shop' } }),
    choice('verb/shop/leave', { titleKey: 'leaveTitle', intent: { type: 'VERB', verbId: 'leave', entityId: 'shop' } }),
  ];
  view.choices[1].args.shortfall = 7;
}

function bardinCase(view) {
  view.scene = 'event';
  view.depth = 'tower:21';
  view.row = 3;
  view.choices = [
    choice('verb/bardin/lend-a-hand', {
      titleKey: 'bardinHelpTitle', bodyKey: 'bardinHelpBody', args: { gainKey: 'gainRivet' },
      cost: { hp: 7 }, intent: { type: 'VERB', verbId: 'lend-a-hand', entityId: 'bardin' },
    }),
    choice('verb/bardin/trade', {
      titleKey: 'bardinTradeTitle', bodyKey: 'bardinTradeBody', args: { gainKey: 'gainActMaterial' },
      cost: { gold: 10 }, intent: { type: 'VERB', verbId: 'trade', entityId: 'bardin' },
    }),
    choice('verb/bardin/talk', { titleKey: 'talkTitle', intent: { type: 'VERB', verbId: 'talk', entityId: 'bardin' } }),
    choice('verb/bardin/attack', {
      titleKey: 'attackTitle', intent: { type: 'VERB', verbId: 'attack', entityId: 'bardin' },
      picker: { kind: 'native', verbId: 'attack', entityId: 'bardin', ids: ['bardin'] },
    }),
    choice('verb/bardin/leave', { titleKey: 'leaveTitle', intent: { type: 'VERB', verbId: 'leave', entityId: 'bardin' } }),
  ];
}

function escortCase(view) {
  view.scene = 'fight';
  view.depth = 'tower:22';
  view.row = 5;
  view.choices = [
    choice('arc/-/guard', {
      titleKey: 'guardTitle', cost: { energy: 1 }, confirm: true, intent: { type: 'ARC', op: 'guard' },
    }),
  ];
}

function relicCase(view) {
  view.scene = 'reward';
  view.depth = 'tower:21';
  view.row = 2;
  view.relics = [{
    id: 'lodged-rivet', triggerKey: 'relicTriggerRivet', effectKey: 'relicEffectRivet',
    synergyKey: 'relicSynergyRivet',
  }];
}

function deployCase(view) {
  view.notice = 'deployment';
  view.scene = 'reward';
  view.depth = 'tower:22';
  view.row = 2;
  view.pending = { kind: 'deploy', key: 'tower:22/0/dwarven-vein-dig' };
  view.choices = [
    choice('arc/-/deploy-block', {
      titleKey: 'deployBlockChoice', bodyKey: 'deployBlockChoiceBody',
      intent: { type: 'ARC', op: 'deploy', pick: 'block' },
    }),
    choice('arc/-/deploy-energy', {
      titleKey: 'deployEnergyChoice', bodyKey: 'deployEnergyChoiceBody',
      intent: { type: 'ARC', op: 'deploy', pick: 'energy' },
    }),
  ];
}

function endpointCase(view) {
  view.scene = 'map';
  view.depth = 'tower:22';
  view.row = 11;
  view.choices = [
    choice('verb/-/duel', { intent: { type: 'VERB', verbId: 'duel', entityId: null } }),
    choice('verb/-/deliver', {
      enabled: false, reasonKey: 'missingMaterial', args: { itemId: 'kiln-slag' },
      intent: { type: 'VERB', verbId: 'deliver', entityId: null },
    }),
  ];
}

function viewFor(name) {
  const view = baseView();
  if (name === 'doors') doorsCase(view);
  else if (name === 'shop' || name === 'more') shopCase(view);
  else if (name === 'bardin') bardinCase(view);
  else if (name === 'escort') escortCase(view);
  else if (name === 'relic') relicCase(view);
  else if (name === 'deploy') deployCase(view);
  else if (name === 'clear') {
    view.scene = 'clear';
    view.row = 11;
    view.choices = [
      choice('draft/-/grit', { titleKey: 'draftCard', intent: { type: 'VERB', verbId: 'draft', selection: 'grit' } }),
      choice('draft/-/-', { titleKey: 'skipDraft', intent: { type: 'VERB', verbId: 'draft', selection: null } }),
    ];
  } else if (name === 'endpoint') endpointCase(view);
  else throw new Error(`Unknown arc-stage case: ${String(name)}`);
  return view;
}

export function stageCase(name, locale = 'zh') {
  const lang = locale === 'en' ? 'en' : 'zh';
  const local = noLocal();
  if (name === 'more') local.dialog = 'more';
  return { view: viewFor(name), local, locale: lang };
}

// Browser smoke: which state owns each captured PNG.
export const STATES = Object.freeze([
  { state: 'fork-risk', case: 'doors' },
  { state: 'event-two', case: 'bardin' },
  { state: 'shop-two', case: 'shop' },
  { state: 'more-actions', case: 'more' },
  { state: 'escort-turn', case: 'escort' },
  { state: 'endpoint-both', case: 'endpoint' },
  { state: 'relic-detail', case: 'relic' },
  { state: 'dig-choice', case: 'deploy' },
  { state: 'clear-draft', case: 'clear' },
]);

// Mounts one stage into an isolated document. The page owns the geometry and
// motion assertions; the module under test only receives the fixture DTO plus
// the caller-injected copy/formatItem functions.
export async function mountStage({ view, local, locale, texts }) {
  if (!document.querySelector('base')) {
    const base = document.createElement('base');
    base.href = '/';
    document.head.prepend(base);
  }
  if (!document.querySelector('meta[name="viewport"]')) {
    const viewport = document.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width,initial-scale=1';
    document.head.prepend(viewport);
  }
  const module = await import(new URL('/src/ui/arc-stage.js', location.origin));
  for (const name of ['main', 'worlds', 'arc-panels', 'arc-stage']) {
    const href = `/src/ui/styles/${name}.css`;
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  const copy = (key, lang) => {
    if (!Object.hasOwn(texts.copy, key)) throw new Error(`Unknown smoke copy key: ${key}`);
    return texts.copy[key][lang === 'en' ? 0 : 1];
  };
  const formatItem = (id, lang) => {
    if (!Object.hasOwn(texts.items, id)) throw new Error(`Unknown smoke item: ${id}`);
    const item = texts.items[id];
    return { name: item.name[lang === 'en' ? 0 : 1], rules: item.rules[lang === 'en' ? 0 : 1] };
  };
  const screen = module.arcStage({ view, local, locale, copy, formatItem });
  document.body.innerHTML = '<div id="game" class="worlds"><div data-arc-host></div></div>';
  document.querySelector('[data-arc-host]').innerHTML = screen.html;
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
  const host = document.querySelector('[data-arc="stage"]');
  return {
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rootOverflow: host.scrollWidth - host.clientWidth,
    interactive: [...host.querySelectorAll('[data-arc-action]')].map(node => {
      const rect = node.getBoundingClientRect();
      return { key: node.dataset.arcAction, w: rect.width, h: rect.height,
        visible: rect.width > 0 && rect.height > 0, mapped: !!window.arcScreen.actions[node.dataset.arcAction] };
    }),
    primary: [...host.querySelectorAll('.arc-primary')].map(node => {
      const rect = node.getBoundingClientRect();
      return { key: node.dataset.arcAction, w: rect.width, h: rect.height };
    }),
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
    const root = baseURL ?? origin.url;
    const fixtureUrl = new URL('/tests/fixtures/battle-stage.html', root).href;
    await p.command('Page.navigate', { url: fixtureUrl });
    await p.until(url => location.href === url && document.readyState === 'complete', fixtureUrl);
    p.errors.length = 0;
  }
  const images = [];
  const states = [];
  const viewport = async (w, h) => {
    await p.command('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: true });
  };
  const texts = { copy: STAGE_TEXTS, items: STAGE_ITEMS };
  try {
    for (const [w, h] of sizes) for (const lang of locales) {
      await viewport(w, h);
      for (const { state, case: caseName } of STATES) {
        const config = stageCase(caseName, lang);
        await p.evaluate(mountStage, { view: config.view, local: config.local, locale: config.locale, texts });
        await p.until(() => !!document.querySelector('[data-arc="stage"]'));
        const first = await p.evaluate(() => [...document.querySelectorAll('[data-arc="stage"] [data-arc-action]')]
          .map(node => node.getBoundingClientRect().toJSON()));
        await p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const second = await p.evaluate(() => [...document.querySelectorAll('[data-arc="stage"] [data-arc-action]')]
          .map(node => node.getBoundingClientRect().toJSON()));
        assert.deepEqual(second, first, `${w}x${h} ${lang} ${state}: 0.00px unrounded shift`);
        const m = await p.evaluate(metrics);
        assert.ok(m.overflowX <= 0, `${w}x${h} ${lang} ${state}: horizontal overflow ${m.overflowX}`);
        assert.ok(m.rootOverflow <= 0, `${w}x${h} ${lang} ${state}: stage overflow ${m.rootOverflow}`);
        for (const control of m.interactive) {
          assert.ok(control.mapped, `${w}x${h} ${lang} ${state}: ${control.key} has no Screen action`);
          if (!control.visible) continue;
          assert.ok(control.w >= 44 && control.h >= 44, `${w}x${h} ${lang} ${state}: ${control.key} is ${control.w}x${control.h}`);
        }
        for (const primary of m.primary) {
          assert.ok(primary.w >= 44 && primary.h >= 44,
            `${w}x${h} ${lang} ${state}: primary ${primary.key} is ${primary.w}x${primary.h}`);
        }
        assert.equal(new Set(m.interactive.map(entry => entry.key)).size, m.interactive.length,
          `${w}x${h} ${lang} ${state}: duplicate action keys`);
        const report = await p.evaluate(stateName => ({
          state: stateName,
          text: document.querySelector('[data-arc="stage"]').innerText.replace(/\s+/g, ' ').trim(),
          boxes: [...document.querySelectorAll('[data-arc="stage"] [data-arc-action]')].map(node => {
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
  const outDir = outBase ? join(outBase, head, 'I') : null;
  const result = await smoke({ outDir, baseURL: process.env.ARC_STAGE_URL });
  console.log(`arc-stage smoke: ${result.images.length} PNGs in ${result.seconds.toFixed(2)}s` +
    `${outDir ? ` -> ${outDir}` : ''}`);
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'report.txt'),
      `HEAD ${head}\nseconds ${result.seconds.toFixed(2)}\n${result.images.join('\n')}\n`);
    await writeFile(join(outDir, 'report.json'),
      `${JSON.stringify({ head, seconds: +result.seconds.toFixed(2), states: result.states }, null, 2)}\n`);
  }
}
