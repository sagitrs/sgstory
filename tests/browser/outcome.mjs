// CHROMIUM_BIN=/path/to/chromium node tests/browser/outcome.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatch } from '../../src/engine/index.js';
import { serializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { outcomeFixtures } from '../fixtures/outcome.js';
import { openChromium } from './chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
function outsideRepo(path) {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshot directory must be external');
}
if (out) { outsideRepo(out); await mkdir(out, { recursive: true }); outsideRepo(await realpath(out)); }
const states = outcomeFixtures();
const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until, key } = browser;
const tap = async selector => { await browser.tap(selector); await browser.settled(); };
const sheet = '.outcome-sheet';
const proceed = '[data-control="outcome-continue"]';
const localeButton = `${sheet} [data-control="locale"]`;
const recent = '.hud [data-control="recent-results"]';
const card = id => `.tray [data-card-id="${id}"]`;
const target = id => `.stage [data-target-id="${id}"]`;
const text = selector => evaluate(sel => document.querySelector(sel)?.textContent.trim(), selector);
const envelope = () => evaluate(key => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
const phase = value => until(v => document.querySelector('.bands')?.dataset.phase === v, value);
const ready = () => evaluate(async () => { await document.fonts.ready; });
const frames = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const shot = async name => { if (out && name) { await frames(); await browser.shot(join(out, `${name}.png`)); } };
const dimensions = async (width, height) => {
  await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await frames();
};
const touch = (type, ...points) => command('Input.dispatchTouchEvent', { type, touchPoints: points });
const center = selector => evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);

async function reload() {
  await evaluate(() => { window.reloading = true; });
  await command('Page.reload');
  await until(() => !window.reloading && !!document.querySelector('.bands') && !document.querySelector('#game[data-save-pending]'));
  await ready();
}
async function load(state, locale) {
  // Deliberately use a pre-S13 envelope for every fixture.
  await evaluate((runKey, snapshot, localeKey, locale) => {
    localStorage.setItem(runKey, JSON.stringify({ snapshot, history: [] }));
    localStorage.setItem(localeKey, locale);
  }, SAVE_KEY, serializeState(state), LOCALE_KEY, locale);
  await reload();
  await phase(state.phase);
  assert.equal((await envelope()).snapshot, serializeState(state));
}
async function commit(id, zone) {
  await tap(card(id));
  await tap(target(zone));
}
async function checkModal(locale, inset = 0) {
  await until(() => document.querySelector('.outcome-sheet').open);
  const metrics = await evaluate((sheet, proceed) => {
    const dialog = document.querySelector(sheet);
    const body = dialog.querySelector('.outcome-body');
    const button = dialog.querySelector(proceed);
    const bounds = button.getBoundingClientRect();
    document.querySelector('.hud button').focus();
    return { name: document.getElementById(dialog.getAttribute('aria-labelledby')).textContent,
      focus: document.activeElement === button || document.activeElement.outerHTML.slice(0, 130), height: bounds.height, bottom: bounds.bottom, viewport: innerHeight,
      onTop: document.elementFromPoint(bounds.x + 4, bounds.y + 4) === button,
      fits: body.clientWidth === body.scrollWidth && document.documentElement.scrollWidth === innerWidth,
      accessible: !!document.getElementById(dialog.getAttribute('aria-describedby')),
      noLive: !dialog.querySelector('[aria-live], [role="status"]'), below: dialog.querySelector('footer').getBoundingClientRect().top >=
        body.getBoundingClientRect().bottom };
  }, sheet, proceed);
  assert.deepEqual({ ...metrics, bottom: metrics.bottom <= metrics.viewport - inset }, {
    name: locale === 'zh' ? '结算结果' : 'Outcome', focus: true, height: 48, bottom: true, viewport: metrics.viewport,
    onTop: true, fits: true, accessible: true, noLive: true, below: true,
  });
  assert.equal(await text('.outcome-status'), '');
}
async function checkAcknowledged(expectedSnapshot) {
  await until(() => !document.querySelector('dialog[open]') && document.activeElement === document.querySelector('.stage h1'));
  const saved = await envelope();
  assert.equal(saved.snapshot, expectedSnapshot);
  assert.equal(saved.feedbackV1.pendingId, null);
  assert.equal(saved.feedbackV1.recent.length, 1);
}

const watchAnnouncements = () => evaluate(() => {
  const status = document.querySelector('[role="status"][aria-live="polite"][aria-atomic="true"]');
  window.originalStatus = status;
  window.announcements = [];
  new MutationObserver(() => window.announcements.push(status.textContent)).observe(status, { childList: true, subtree: true });
});
const announcements = () => evaluate(() => window.announcements);
const geometry = () => evaluate(() => [...document.querySelectorAll(
  '.hud, .hud nav, .hud-stats > *, .stage, .tray, .tray-toolbar, .hand, .card-row, .card, .actor, .energy, .piles button',
)].flatMap(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [x, y, width, height];
}));
const delta = (a, b) => {
  assert.equal(a.length, b.length);
  return Math.max(...a.map((coord, i) => Math.abs(coord - b[i])));
};
async function checkSlot() {
  const layout = await evaluate(() => {
    const slot = document.querySelector('.outcome-slot');
    const a = slot.getBoundingClientRect(), b = slot.closest('.tray').getBoundingClientRect();
    const style = getComputedStyle(slot);
    return [a.height, style.fontSize, a.left - b.left, b.right - a.right, b.bottom - a.bottom, style.pointerEvents];
  });
  assert.deepEqual(layout, [18, '12px', 8, 8, 1, 'none']);
}

async function verify(width, height, locale) {
  const zh = locale === 'zh', size = `${width}x${height}`;
  await dimensions(width, height);
  await load(states.upgrade, locale);
  await evaluate(key => {
    const original = Storage.prototype.setItem;
    window.writes = [];
    Storage.prototype.setItem = function (name, data) {
      if (name === key) window.writes.push([document.querySelector('.bands').dataset.phase, JSON.parse(data)]);
      original.call(this, name, data);
    };
  }, SAVE_KEY);
  // Real pointer capture, release on the event, then synthetic click suppression.
  const from = await center(card('hold-clamp'));
  const to = await center(target('event'));
  await touch('touchStart', from);
  await touch('touchMove', to);
  assert.equal((await envelope()).feedbackV1.recent.length, 0);
  await touch('touchEnd');
  await checkModal(locale);
  const upgradeSave = await envelope();
  const writes = await evaluate(() => window.writes);
  assert.deepEqual(writes, [['event', upgradeSave]]);
  assert.equal(upgradeSave.snapshot, serializeState(dispatch(states.upgrade, { type: 'CHOOSE_EVENT', choiceId: 'hold-clamp' })));
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.outcome-row')].map(el => [el.querySelector('h3').textContent,
    el.getBoundingClientRect().width, el.querySelector('.card').getBoundingClientRect().width])).then(rows =>
    rows.map(([label, row, card]) => [label, row === card && row > 290])), zh ? [['升级前', true], ['升级后', true]] : [['Before', true], ['After', true]]);
  assert.match(await text('.outcome-diff'), /→.*\+.*[（(]/);
  await shot(height === 700 && `${locale}-outcome-upgrade-${size}`);
  await key('Enter', 13);
  await checkAcknowledged(upgradeSave.snapshot);

  await load(states.compound, locale);
  await commit('take-the-shackle', 'event');
  await checkModal(locale);
  assert.match(await text('[data-relic-result]'), zh ? /自动.*再次获得；现有 ×2/s : /Auto.*Gained another; now ×2/s);
  assert.equal(await evaluate(() => document.querySelector('[data-relic-result]').dataset.originFloor), '21');
  assert.match(await text('.outcome-row [data-card-type="curse"]'), zh ? /铁锈枷锁/ : /Iron Shackle/);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.outcome-delta')].map(el => [el.dataset.tone, el.textContent])),
    zh ? [['danger', '生命 80 → 77 (−3)'], ['positive', '+12 金币']] : [['danger', 'HP 80 → 77 (−3)'], ['positive', '+12 Gold']]);
  await shot(height === 844 && `${locale}-outcome-compound-${size}`);
  await touch('touchStart', { x: 5, y: 6 });
  await touch('touchEnd');
  assert.ok(await evaluate(() => document.querySelector('.outcome-sheet').open));
  await key('Escape');
  await checkAcknowledged(serializeState(dispatch(states.compound, { type: 'CHOOSE_EVENT', choiceId: 'take-the-shackle' })));

  await load(states.defeat, locale);
  await commit('hold-clamp', 'event');
  await phase('defeat');
  assert.equal(await text('.defeat-cause dt'), zh ? '败因' : 'Cause of defeat');
  assert.equal(await text('.defeat-cause dd'), zh ? '握住夹钳 · 生命 4 → 0' : 'Hold the Clamp · HP 4 → 0');
  assert.deepEqual((await envelope()).feedbackV1.recent[0].facts.map(f => f.operation), ['lose-hp']);
  await shot(zh && height === 700 && `zh-defeat-cause-${size}`);
  await reload();
  assert.match(await text('.defeat-cause dd'), /4 → 0/);
  assert.equal(await text('.outcome-status'), '');

  await load(states.boss, locale);
  const reward = states.boss.scene.cardIds[0];
  await commit(`reward-${reward}`, 'reward');
  await phase('blessing');
  assert.equal(await evaluate(() => document.querySelector('dialog[open]')), null);
  const arrival = await text('.arrival-result');
  assert.match(arrival, zh ? /已获得.*层间恢复.*30 → 55 \(\+25\).*祝福已失效.*温热铁砧/s :
    /Gained.*Between-floor recovery.*30 → 55 \(\+25\).*Blessing expired.*Warm Anvil/s);
  await shot(zh && height === 700 && `zh-boss-arrival-${size}`);

  await load(states.dense, locale);
  await watchAnnouncements();
  assert.equal(await evaluate(() => document.querySelectorAll('.hand .card').length), 10);
  await tap('[data-control="end-turn"]');
  await checkSlot();
  const first = zh ? '灼伤 ×2: −4 生命' : 'Burn ×2: −4 HP';
  assert.equal(await text('.outcome-slot'), first);
  assert.deepEqual(await announcements(), [first]);
  assert.equal(await evaluate(() => document.querySelectorAll('.enemies .actor').length), 3);
  let shift = 0;
  const scrollThumb = await center('.hand .card:not([aria-disabled="true"])');
  await touch('touchStart', scrollThumb);
  await touch('touchMove', { x: scrollThumb.x, y: scrollThumb.y - 32 });
  await frames();
  const armed = await geometry();
  // Toggle only the slot before release, controlling for unrelated actor or hand mutations.
  await evaluate(() => { document.querySelector('.outcome-slot').hidden = true; });
  shift = Math.max(shift, delta(armed, await geometry()));
  await evaluate(() => { document.querySelector('.outcome-slot').hidden = false; });
  shift = Math.max(shift, delta(armed, await geometry()));
  await touch('touchCancel');
  await shot(zh && size === '350x740' && `zh-combat-feedback-${size}`);
  await tap(recent);
  assert.equal(await text('#drawer-title'), zh ? '最近结果' : 'Recent results');
  const details = await text('.recent-results');
  assert.match(details, zh ? /回合结束.*回合结束时在手牌中.*贪婪契约.*熔炉守卫.*灼伤.*弃牌/s :
    /Turn end.*In hand at turn end.*Greed Debt.*Furnace Warden: Burn → Discard/s);
  assert.doesNotMatch(details, /index|position|顺序/i);
  await shot(zh && height === 844 && `zh-recent-results-${size}`);
  await key('Escape');
  await until(() => document.activeElement.dataset.control === 'recent-results');
  const beforeReplace = await geometry();
  await tap('[data-control="end-turn"]');
  assert.deepEqual(await announcements(), [first, first]);
  // These are separate intentional turns, not the double-tap checked by G4.
  await new Promise(resolve => setTimeout(resolve, 320));
  await tap('[data-control="end-turn"]');
  const replacement = await text('.outcome-slot');
  assert.notEqual(replacement, first);
  assert.ok(replacement);
  assert.deepEqual(await announcements(), [first, first, replacement]);
  shift = Math.max(shift, delta(beforeReplace, await geometry()));
  const start = await center('.hand .card:not([aria-disabled="true"])');
  await touch('touchStart', start);
  await touch('touchMove', { x: start.x, y: start.y - 32 });
  await new Promise(resolve => setTimeout(resolve, 200));
  const beforeExpire = await geometry();
  await new Promise(resolve => setTimeout(resolve, 5000));
  await until(() => document.querySelector('.outcome-slot').hidden);
  shift = Math.max(shift, delta(beforeExpire, await geometry()));
  assert.equal(shift, 0);
  await touch('touchCancel');
  assert.deepEqual(await announcements(), [first, first, replacement]);
  await tap('.hud [data-control="settings"]');
  await tap(`[data-setting="language-${zh ? 'en' : 'zh'}"]`);
  await key('Escape');
  assert.ok(await evaluate(() => document.querySelector('[role="status"]') === window.originalStatus));
  assert.deepEqual(await announcements(), [first, first, replacement]);
  console.log(`${locale} ${size}: upgrades, compound, defeat, arrival, 3 enemies/10 cards and sticky 48px Continue; appearance/replacement/5s expiry pre-release shift ${shift.toFixed(2)}px.`);
}

async function verifyPersistence() {
  await dimensions(390, 700);
  await load(states.remove, 'zh');
  await commit('erase-a-line', 'event');
  await checkModal('zh');
  assert.equal(await text('.outcome-row h3'), '已移除');
  assert.match(await text('.outcome-row .card-name'), /\+$/);
  assert.equal(await evaluate(() => getComputedStyle(document.querySelector('.outcome-row .card-name')).textDecorationLine), 'line-through');
  await shot('zh-outcome-remove-390x700');
  const unread = await envelope();
  await reload();
  await checkModal('zh');
  assert.deepEqual(await envelope(), unread);
  await dimensions(350, 238);
  await evaluate(() => document.querySelector('#game').style.setProperty('--safe-bottom', '28px'));
  await checkModal('zh', 28);
  assert.ok(await evaluate(() => {
    const body = document.querySelector('.outcome-body');
    body.scrollTop = body.scrollHeight;
    return body.scrollTop > 0;
  }), 'Short viewport must scroll the body without moving Continue');
  await checkModal('zh', 28);
  await dimensions(390, 700);
  await tap(localeButton);
  assert.equal(await text('.outcome-row h3'), 'Removed');
  assert.deepEqual(await envelope(), unread);
  assert.equal(await text('.outcome-status'), '');
  await key('Escape');
  await checkAcknowledged(unread.snapshot);
  await reload();
  assert.equal(await evaluate(() => document.querySelector('dialog[open]')), null);
  assert.equal((await envelope()).snapshot, unread.snapshot);
  assert.equal(await text('.outcome-status'), '');
  // Both a malformed record and a mismatched snapshot must preserve the valid run.
  for (const variant of ['malformed', 'mismatched']) {
    await evaluate((k, unread, variant) => {
      if (variant === 'malformed') unread.feedbackV1.recent[0].facts.push({ html: '<b>bad</b>' });
      else unread.feedbackV1.snapshotKey = 'not-this-run';
      localStorage.setItem(k, JSON.stringify(unread));
    }, SAVE_KEY, unread, variant);
    await reload();
    const healed = await envelope();
    assert.equal(healed.snapshot, unread.snapshot);
    assert.deepEqual(healed.feedbackV1.recent, []);
    assert.equal(healed.feedbackV1.pendingId, null);
  }
  await load(states.remove, 'en');
  await evaluate(k => {
    const original = Storage.prototype.setItem;
    window.restoreSetItem = () => { Storage.prototype.setItem = original; };
    Storage.prototype.setItem = function (name, data) {
      if (name === k) throw new DOMException('Test quota', 'QuotaExceededError');
      original.call(this, name, data);
    };
  }, SAVE_KEY);
  await commit('erase-a-line', 'event');
  await checkModal('en');
  assert.match(await text('.outcome-save-warning'), /sav/i);
  await tap(proceed);
  await until(() => !document.querySelector('dialog[open]'));
  assert.match(await text('.notice'), /sav/i);
  assert.equal(JSON.parse((await envelope()).snapshot).phase, 'event');
  await tap(recent);
  assert.match(await text('.recent-results'), /Removed/);
  await evaluate(() => window.restoreSetItem());
  // Returning to the base uses the same seed but clears history of feedback (not run receipts).
  await load(states.defeat, 'en');
  await commit('hold-clamp', 'event');
  const seed = JSON.parse((await envelope()).snapshot).seed;
  await commit('return-to-base', 'base');
  const base = await envelope();
  assert.equal(JSON.parse(base.snapshot).seed, seed);
  assert.equal(base.history.length, 1);
  assert.deepEqual(base.feedbackV1.recent, []);
  await load(states.treasure, 'en');
  await commit('open', 'chest');
  await phase('reward');
  assert.match(await text('[data-relic-result]'), /Auto/);
  assert.equal(await evaluate(() => document.querySelector('dialog[open]')), null);
  const treasure = JSON.parse((await envelope()).snapshot);
  await commit('skip-reward', 'reward');
  await phase('map');
  const after = JSON.parse((await envelope()).snapshot);
  assert.deepEqual([after.relics, after.player.gold], [treasure.relics, treasure.player.gold]);
  console.log('Atomic save before paint, unread removal reload/locale/keyboard ack, legacy/corrupt/mismatched/failed saves, same-seed reset, and single Treasure stop passed.');
}

try {
  await command('Page.navigate', { url: browser.url });
  await until(() => !!document.querySelector('.bands'));
  for (const [width, height] of [[390, 844], [390, 700], [350, 740]]) {
    for (const locale of ['zh', 'en']) await verify(width, height, locale);
  }
  await verifyPersistence();
  assert.deepEqual(browser.errors, []);
  console.log('Zero Chromium console/page/network errors.');
} finally { await browser.close(); }
