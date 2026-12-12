import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { holdAdmission } from '../browser/r3-races.mjs';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';
import { start, embark, select } from './tower-policy.js';
import { WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';

// Substitute only the missing K/L interfaces. C, D, the original fight, and
// the production controller all run as served, including the actual CAS.
const connector = `
import { createArcStore } from './arc-storage.js';
import { arcPanel } from './arc-panels.js';
import { towerModel, towerMarkup } from './tower-view.js';
import { createTraveler, travelerTowerView, dispatchTraveler, resolveTravelerVerb } from '../engine/traveler-run.js';
import { towerReachable, quoteReturn } from '../engine/tower-run.js';
const style = document.createElement('link');
style.rel = 'stylesheet';
style.href = new URL('./styles/arc-panels.css', import.meta.url);
document.head.append(style);
function step(actor, input) {
  const next = dispatchTraveler(actor, { ...input, campaignId: actor.campaignId, revision: actor.revision });
  return { ...next, ledgerHead: actor.ledgerHead };
}
const api = {
  createArc(init) {
    let actor = createTraveler(init);
    if (init.start === 'quick') {
      actor = step(actor, { type: 'VERB', verbId: 'embark', entityId: 'tower:21', confirmed: true,
        selection: { routeKind: 'chronicle', loadout: init.loadout } });
      actor = step(actor, { type: 'VERB', verbId: 'select-node', confirmed: true,
        entityId: towerReachable(travelerTowerView(actor))[0].id });
    }
    return { ...init, schema: 'worlds/9', mode: 'arc', rules: 'arc/1', revision: 0,
      actor: { ...actor, revision: 0 }, meta: { pending: null } };
  },
  arcTower: s => travelerTowerView(s.actor),
  arcPublic(s) {
    const t = api.arcTower(s), q = t.activeLeg && quoteReturn(t);
    return { campaignId: s.campaignId, revision: s.revision, pending: null, choices: [],
      recall: q && { legId: q.legId, reason: q.reason, principal: q.principalReturned,
        earned: q.earnedReturned, lostGold: t.activeLeg.earnedLeft - q.earnedReturned, keepCap: q.keepCap,
        eligibleIds: q.eligibleSpoils.map(x => x.id), autoIds: [], hp: q.hpAfterAid, next: [] } };
  },
  quoteArc(s, intent) {
    if (intent.type === 'VERB') return resolveTravelerVerb(s.actor, intent.verbId, intent.entityId, intent.selection);
    return { allowed: true, requiresConfirm: intent.type === 'RETURN', readOnly: false, params: {},
      command: { ...intent, campaignId: s.campaignId, revision: s.revision } };
  },
  stepArc(s, cmd) {
    const actor = step(s.actor, cmd);
    return { state: { ...s, actor, revision: actor.revision }, receipts: [] };
  },
};
function presentArc({ state, local, locale, persona, page, narrative, subhand }) {
  if (!state || local.dialog) return arcPanel({ name: local.dialog || 'start', local,
    locale, persona, view: state && api.arcPublic(state) });
  const tower = api.arcTower(state), vm = towerModel(tower, locale, { subhand });
  return { html: towerMarkup(tower, vm, { page, narrative }), vm, actions: {} };
}
export const arc = { api, createArcStore, presentArc,
  readArcAction: (screen, key) => Object.hasOwn(screen.actions, key) ? screen.actions[key] : null };
`;

const metrics = (width, height) => ({ width, height, deviceScaleFactor: 1, mobile: true });
const ctrl = name => `[data-control="${name}"]`;
const action = name => `[data-arc-action="${name}"]`;
const exists = selector => Boolean(document.querySelector(selector));
const read = key => localStorage.getItem(key);
const hand = () => [...document.querySelectorAll('.battle-tray [data-card-id]')].map(n => n.dataset.cardId);

async function capture(page, dir, name) {
  await page.until(() => [...document.images].every(img => img.complete && img.naturalWidth > 0));
  const record = await page.evaluate(async () => {
    await document.fonts.ready;
    const boxes = [...document.querySelectorAll('button, a, input, h1, [data-card-id], [data-target-id]')]
      .filter(n => n.getClientRects().length).map(n => ({
        id: n.dataset.arcAction ?? n.dataset.control ?? n.dataset.cardId ?? n.dataset.targetId,
        text: n.innerText, rect: n.getBoundingClientRect().toJSON(),
      }));
    return { boxes, height: innerHeight, text: document.body.innerText, overflow: document.documentElement.scrollWidth - innerWidth };
  });
  assert.ok(record.overflow <= 0, name);
  if (dir) {
    await mkdir(dir, { recursive: true });
    await page.shot(join(dir, name + '.png'));
  }
  return record;
}

async function scenario(page, base, locale, dir, job) {
  const key = WORLDS_SAVE_KEY;
  const goto = async (raw, selector) => {
    const passive = new URL('assets/icon.svg', base).href;
    await page.command('Page.navigate', { url: passive });
    await page.until(url => location.href === url && document.readyState === 'complete', passive);
    await page.evaluate((key, raw, langKey, lang) => {
      if (raw === null) localStorage.removeItem(key);
      else localStorage.setItem(key, raw);
      localStorage.setItem(langKey, lang);
    }, key, raw, LOCALE_KEY, locale === 'en' ? 'en' : 'zh');
    await page.command('Page.navigate', { url: new URL('worlds.html#start', base).href });
    await page.until(exists, selector);
    assert.equal(await page.evaluate(read, key), raw);
  };
  const click = async (sel, after) => {
    await page.evaluate(selector => document.querySelector(selector).click(), sel);
    await page.settled();
    if (after) await page.until(exists, after);
  };
  const records = {};
  const snap = async name => { records[name] = await capture(page, dir, name); };
  await goto(null, action('job-warrior'));
  await page.until(() => [...document.styleSheets].some(s => s.href?.endsWith('arc-panels.css')));
  await snap('cold');
  const cta = records.cold.boxes.filter(b => b.id?.startsWith('job-'));
  assert.equal(cta.length, 2);
  assert.ok(cta.every(b => b.rect.width >= 44 && b.rect.height >= 44 && b.rect.bottom <= records.cold.height));
  // holdAdmission needs the slots store. Passive discovery no longer creates it.
  const status = await page.evaluate(async key => {
    const { waitForSaveTurn } = await import('./src/ui/storage.js');
    return (await waitForSaveTurn(key, { requireCoordinator: true })).status;
  }, key);
  assert.equal(status, 'ready');
  await holdAdmission(page);
  try {
    await page.tap(action('job-' + job));
    await page.until(exists, '#game[data-save-pending]');
    assert.equal(await page.evaluate(read, key), null);
    assert.equal(await page.evaluate(exists, ctrl('end-turn')), false);
  } finally { await page.evaluate(() => { window.releaseAdmission = true; }); }
  await page.until(exists, ctrl('end-turn'));
  const raw = await page.evaluate(read, key);
  const saved = JSON.parse(JSON.parse(raw).snapshot);
  assert.equal(saved.init.initialJobId, job);
  assert.equal(saved.revision, 0);
  assert.equal(await page.evaluate(() => location.hash), '');
  await snap('quick-fight');
  const cards = await page.evaluate(hand);
  assert.ok(cards.length);
  await click(ctrl('settings'), ctrl('suspend-story'));
  await click(ctrl('suspend-story'), action('resume'));
  await click(action('camp'), ctrl('resume-story'));
  await snap('paused-camp');
  await click(ctrl('resume-story'), ctrl('end-turn'));
  assert.deepEqual(await page.evaluate(hand), cards);
  await click(ctrl('hamlet-recall'), action('confirm-recall'));
  await snap('recall-preview');
  await click(action('cancel-recall'), ctrl('end-turn'));
  assert.equal(await page.evaluate(read, key), raw);
  await click(ctrl('end-turn'));
  const next = await page.evaluate(read, key);
  assert.equal(JSON.parse(JSON.parse(next).snapshot).revision, 1);
  await page.evaluate((key, bytes) => localStorage.setItem(key, bytes), key, raw);
  await click(ctrl('settings'), '.save-conflict[open]');
  await snap('conflict');
  await goto(next, ctrl('end-turn'));
  await click(ctrl('hamlet-recall'), action('confirm-recall'));
  await click(action('confirm-recall'), '[data-portal-camp="ready"]');
  const returned = JSON.parse(JSON.parse(await page.evaluate(read, key)).snapshot);
  assert.equal(returned.tail.at(-1).command.type, 'RETURN');
  assert.equal(returned.revision, 2);
  const old = worldsTowerCodec().encode(select(embark(start())));
  await goto(old, ctrl('end-turn'));
  await snap('resume-old');
  await click(ctrl('end-turn'));
  assert.equal(JSON.parse(JSON.parse(await page.evaluate(read, key)).snapshot).schema, 'worlds/7');
  await goto('broken-root', '[data-portal-camp="recovery"]');
  await snap('corrupt');
  await click(ctrl('camp-recovery'), ctrl('replace-warrior'));
  assert.equal(await page.evaluate(read, key), 'broken-root');
  await click(ctrl('replace-warrior'), '[data-portal-camp="ready"]');
  const reset = JSON.parse(JSON.parse(await page.evaluate(read, key)).snapshot);
  assert.equal(reset.schema, 'worlds/9');
  assert.equal(reset.revision, 0);
  assert.equal(reset.init.start, 'camp');
  assert.notEqual(reset.init.campaignId, saved.init.campaignId);
  await goto(worldsTowerCodec().encode(start()), '[data-portal-camp="ready"]');
  await click(ctrl('camp-outfitter'), ctrl('traveler-review'));
  await click(ctrl('traveler-review'), ctrl('traveler-confirm'));
  await click(ctrl('traveler-confirm'));
  assert.equal(JSON.parse(JSON.parse(await page.evaluate(read, key)).snapshot).schema, 'worlds/8');
  await goto(null, action('nav-camp'));
  await click(action('nav-camp'), ctrl('camp-portal'));
  await click(ctrl('camp-portal'), ctrl('start-rogue'));
  assert.equal(await page.evaluate(read, key), null);
  await click(ctrl('start-rogue'));
  const registered = JSON.parse(JSON.parse(await page.evaluate(read, key)).snapshot);
  assert.equal(registered.schema, 'worlds/9');
  assert.equal(registered.init.start, 'camp');
  assert.equal(registered.init.initialJobId, 'rogue');
  assert.deepEqual(page.errors, []);
  return records;
}

async function serveConnector(page, source) {
  await page.command('Network.setCacheDisabled', { cacheDisabled: true });
  await page.command('Fetch.enable', { patterns: [{ urlPattern: '*/src/ui/arc-link.js' }, { urlPattern: '*/favicon.ico' }] });
  page.on('Fetch.requestPaused', ({ requestId, request }) => page.command('Fetch.fulfillRequest',
    request.url.endsWith('favicon.ico') ? { requestId, responseCode: 204 } : {
      requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
      body: Buffer.from(source).toString('base64'),
    }));
}

export async function smoke({ browser, baseURL, outDir }) {
  const started = performance.now();
  const report = { cases: [], failures: [] };
  const dark = await browser.newPage();
  try {
    const audit = [];
    dark.on('Network.requestWillBeSent', ({ request }) => audit.push(new URL(request.url).pathname));
    await serveConnector(dark, 'export const arc = null;');
    await dark.command('Page.navigate', { url: new URL('worlds.html#start', baseURL).href });
    await dark.until(exists, '[data-portal-camp="no-traveler"]');
    assert.equal(await dark.evaluate(read, WORLDS_SAVE_KEY), null);
    assert.deepEqual(audit.filter(r => r.includes('/arc-') && r.endsWith('.js')), [new URL('src/ui/arc-link.js', baseURL).pathname]);
    const styles = audit.filter(r => r.includes('/arc-') && r.endsWith('.css'));
    if (styles.length) assert.deepEqual(styles.sort(), ['art', 'panels', 'stage'].map(name =>
      new URL(`src/ui/styles/arc-${name}.css`, baseURL).pathname));
    assert.deepEqual(dark.errors, []);
  } finally { await dark.closePage(); }
  const page = await browser.newPage();
  try {
    await serveConnector(page, connector);
    for (const prefix of ['/', '/sgstory/']) for (const locale of ['zh-CN', 'en']) {
      for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) {
        await page.command('Emulation.setDeviceMetricsOverride', metrics(width, height));
        await page.command('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-reduced-motion', value: width === 360 ? 'reduce' : 'no-preference' },
        ] });
        const dir = prefix === '/' && outDir && join(outDir, locale, width + 'x' + height);
        const states = await scenario(page, new URL(prefix, baseURL), locale, dir, locale === 'en' ? 'rogue' : 'warrior');
        report.cases.push({ prefix, locale, width, height, states });
      }
    }
    return report;
  } finally {
    report.seconds = (performance.now() - started) / 1000;
    report.failures = page.errors;
    if (outDir) {
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'controller.json'), JSON.stringify(report, null, 2));
    }
    await page.closePage();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = await portalOrigin({ cacheControl: 'no-store' });
  const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
  try {
    const result = await smoke({ browser, baseURL: origin.url, outDir: process.argv[2] });
    console.log('arc-controller', result.cases.length, 'cases', result.seconds, 'seconds');
  } finally { await browser.close(); await origin.close(); }
}
