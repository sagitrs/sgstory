// CHROMIUM_BIN=/path/to/chromium node tests/browser/compat.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCALE_KEY, translator } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { historicalCombat, historicSaves, largeHand, rulesDigest } from '../fixtures/compat.js';
import { openChromium } from './chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
function outsideRepo(path) {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
}
if (out) {
  outsideRepo(out);
  await mkdir(out, { recursive: true });
  outsideRepo(await realpath(out));
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
const { command, evaluate, until, tap, key } = browser;
const control = id => `[data-control="${id}"]`;
const setting = id => `[data-setting="${id}"]`;
const card = id => `.hand [data-card-id="${id}"]`;
const target = id => `.stage [data-target-id="${id}"]`;
const text = sel => evaluate(sel => document.querySelector(sel)?.textContent, sel);
const readRaw = () => evaluate(name => localStorage.getItem(name), SAVE_KEY);
const readSave = async () => JSON.parse(await readRaw());
const digestSave = async () => rulesDigest(JSON.parse((await readSave()).snapshot));
const phase = phase => until(expected => document.querySelector('.bands')?.dataset.phase === expected, phase);
const shot = async name => {
  if (!out) return;
  await evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await browser.shot(join(out, `${name}.png`));
};
const play = async (cardId, targetId) => { await tap(card(cardId)); await tap(target(targetId)); };

async function load(raw, expectedPhase, locale = 'en') {
  await evaluate((runKey, raw, langKey, lang) => {
    localStorage.setItem(runKey, raw);
    localStorage.setItem(langKey, lang);
    window.reloading = true;
  }, SAVE_KEY, raw, LOCALE_KEY, locale);
  await command('Page.reload');
  await until((phase, lang) => !window.reloading && document.querySelector('.bands')?.dataset.phase === phase &&
    document.documentElement.lang === lang, expectedPhase, locale === 'zh' ? 'zh-CN' : 'en');
}

async function verifyArt(path) {
  await until(path => [...document.images].some(img => img.src.endsWith(`/assets/art/${path}.webp`) &&
    img.complete && !img.hidden && img.naturalWidth > 0), path);
}

async function verifyHistorical(entry) {
  const { file, raw, phase: start, nextAction, stateDigest, nextStateDigest, initialSeed } = entry;
  await load(raw, start);
  assert.equal(await text('.notice'), '');
  await verifyArt(`worlds/${start === 'base' ? 'f20-base' : 'f21-kiln'}`);
  if (start === 'combat') {
    await verifyArt('cards/strike');
    await verifyArt('cards/defend');
    if (file.includes('temporary')) await verifyArt('enemies/furnace-warden');
  }
  if (file.includes('unread')) {
    assert.equal(await evaluate(() => document.querySelector('.outcome-sheet').open), true);
    await tap(control('outcome-continue'));
    assert.equal(await digestSave(), stateDigest, 'acknowledgment must not reapply the action');
    assert.equal((await readSave()).feedbackV1.pendingId, null);
  }
  if (file.includes('history')) {
    await tap(control('settings'));
    await tap(setting('history'));
    assert.match(await text('.history'), /<b title="x">灰 & 霧<\/b>/);
    assert.equal(await evaluate(() => document.querySelectorAll('.history > li').length), 1);
    assert.equal(await evaluate(() => document.querySelectorAll('.history b[title]').length), 0);
    await tap(setting('close'));
  }
  switch (nextAction.type) {
    case 'END_TURN': await tap(control('end-turn')); break;
    case 'EMBARK':
      await verifyArt('heroes/warrior');
      await play(`embark-${nextAction.heroId}`, nextAction.nodeId);
      break;
    case 'SKIP_REWARD': await play('skip-reward', 'reward'); break;
    case 'SMITH': await play(nextAction.cardInstanceId, 'campfire'); break;
    case 'SELECT_NODE': await tap(target(nextAction.nodeId)); break;
    case 'RETURN_TO_BASE': await play('return-to-base', 'base'); break;
    default: assert.fail(`Missing browser action for ${nextAction.type}`);
  }
  assert.equal(await digestSave(), nextStateDigest, `${file}: engine state and RNG match the original writer's next action`);
  const saved = await readSave();
  assert.equal(typeof saved.revision, 'string');
  assert.equal(JSON.parse(saved.snapshot).seed, initialSeed);
  if (nextAction.type === 'RETURN_TO_BASE') assert.equal(saved.history.length, 1);
}

async function verifyRecovery(locale) {
  const t = translator(locale);
  const raw = locale === 'zh' ? '{not JSON \uD83D\uDE33' : JSON.stringify({ snapshot: '{"schemaVersion":"bad"}', history: [] });
  await load(raw, 'base', locale);
  assert.equal(await text('.notice[role="alert"]'), t('saveRecovery'));
  assert.equal(await readRaw(), raw);
  await tap(control('settings'));
  await tap(setting('close'));
  assert.equal(await readRaw(), raw, 'inspection must not overwrite the broken run');
  await shot(`recovery-${locale}`);
  await play('embark-rogue', 'portal-f21');
  await phase('blessing');
  assert.equal(JSON.parse((await readSave()).snapshot).heroId, 'rogue');
  assert.equal(await text('.notice'), '');
}

const advance = action => evaluate(async (action, key) => {
  // A second writer uses the same production slot API without updating the
  // current tab's baseline. This models another tab committing first.
  const { openRunSlot } = await import('/src/ui/storage.js');
  const { dispatch } = await import('/src/engine/run.js');
  const { emptyFeedback } = await import('/src/ui/feedback.js');
  const other = openRunSlot(localStorage);
  const next = dispatch(other.run.state, action);
  const history = action.type === 'RETURN_TO_BASE' ? [next.lastReceipt, ...other.run.history] : other.run.history;
  return [other.commit(next, history, emptyFeedback()), localStorage.getItem(key)];
}, action, SAVE_KEY);

async function verifyConflict(locale, terminal = false) {
  const t = translator(locale);
  const start = terminal ? historicSaves.find(entry => entry.file.includes('terminal')) : historicalCombat;
  await load(start.raw, start.phase, locale);
  const [result, newer] = await advance(start.nextAction);
  assert.equal(result, 'saved');
  if (terminal) await play('return-to-base', 'base');
  else await tap(control('end-turn'));
  assert.equal(await text('.save-conflict[open] h2'), t('saveConflictTitle'));
  assert.equal(await text('#save-conflict-body'), t('saveConflictBody'));
  assert.equal(await text('[data-reload-save]'), t('reloadSave'));
  assert.equal(await evaluate(() => document.activeElement.hasAttribute('data-reload-save')), true);
  await phase(start.phase); // stale action, including destructive return, was not published
  assert.equal(await readRaw(), newer);
  await key('Escape');
  assert.equal(await evaluate(() => document.querySelector('.save-conflict').open), true);
  if (!terminal) await shot(`stale-tab-${locale}`);
  await evaluate(() => { window.reloading = true; });
  await tap('[data-reload-save]');
  const latest = JSON.parse(JSON.parse(newer).snapshot);
  await until(expected => !window.reloading && !document.querySelector('.save-conflict')?.open &&
    document.querySelector('.bands')?.dataset.phase === expected, latest.phase);
  assert.equal(await readRaw(), newer, 'reload must not clobber the newer commit');
  if (terminal) assert.equal((await readSave()).history.length, 1, 'file exactly one receipt across tabs');
  else assert.match(await text('.battle-heading'), new RegExp(`\\b${latest.combat.turn}\\b`));
}

async function verifyLargeHands() {
  for (let count = 11; count <= 15; count++) {
    const raw = largeHand(count);
    await load(raw, 'combat');
    const ids = [];
    for (let page = 0; page < 3; page++) {
      const measured = await evaluate(() => {
        const hand = document.querySelector('.hand');
        const cards = [...hand.querySelectorAll('[data-card-id]')];
        return { ids: cards.map(el => el.dataset.cardId), pages: document.querySelector('.pager').dataset.pages,
          fits: document.documentElement.scrollWidth === innerWidth && hand.scrollWidth === hand.clientWidth &&
            cards.every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 0; }) };
      });
      assert.equal(measured.pages, '3');
      assert.equal(measured.fits, true, `${count} cards, page ${page + 1}`);
      ids.push(...measured.ids);
      if (page < 2) await tap(control('next'));
    }
    assert.deepEqual(ids, JSON.parse(JSON.parse(raw).snapshot).combat.hand.map(card => card.id));
    assert.equal(await text('.notice'), '');
  }
}

try {
  await command('Page.navigate', { url: browser.url });
  await phase('base');
  for (const entry of historicSaves) await verifyHistorical(entry);
  console.log(`${historicSaves.length} genuine saves across 3 writers: live artwork decoded, playable next actions and writer-equivalent state/RNG.`);
  for (const locale of ['zh', 'en']) {
    await verifyRecovery(locale);
    await verifyConflict(locale);
    await verifyConflict(locale, true);
  }
  console.log('zh/en: corrupt raw slots preserved until explicit replacement; stale plays and terminal resets blocked; reloaded the latest commit with exactly one receipt.');
  await verifyLargeHands();
  console.log('11–15 cards at maxHandSize 15: all three pages reachable, no missing cards or horizontal overflow.');
  assert.deepEqual(browser.errors, []);
  console.log('Zero Chromium console/page/network errors.');
} finally { await browser.close(); }
