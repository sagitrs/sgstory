// CHROMIUM_BIN=... FONTCONFIG_FILE=... [TRAVELER_SHOTS_DIR=/external/path] node tests/browser/traveler-jobs.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { classifyCard, canEmbark, canOffer } from '../../src/engine/job-policy.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { currentTowerEvent, resolveTowerVerb, towerStock } from '../../src/engine/tower-run.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { previewJobSwitch, resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { projectTravelerCarry, sealTravelerLedgerPages, serializeTraveler, splitTravelerCarry } from '../../src/engine/traveler-serialize.js';
import { createCustomRun } from '../../src/engine/custom-run.js';
import { customCodec, CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { loadRun, saveRun, SAVE_KEY } from '../../src/ui/storage.js';
import { towerEnvelopeFor, towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { travelerCarryKey, WORLDS_SAVE_KEY, worldsTravelerCodec } from '../../src/ui/traveler-storage.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { chisel, embark as oldEmbark, recall, select as oldSelect, start as oldStart, toCamp, verb } from '../fixtures/tower-policy.js';
import { loadoutFor as act2Loadout, policy as act2Policy, readyForAct2 } from '../fixtures/tower-act2-policy.js';
import { loadoutFor as act3Loadout, policy as act3Policy, readyForAct3 } from '../fixtures/tower-act3-policy.js';
import { act, embark, scene, start, swap, until } from '../fixtures/traveler-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, closePortal, control, install, modal, monitor, navigate, openPortal, press, raw, ready, reload,
  saved, target, text, viewport, waitTravelerArt, writes } from './worlds.mjs';

const clock = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const auditOnly = process.argv[2] === '--audit-only';
const out = process.env.TRAVELER_SHOTS_DIR ?? process.argv[auditOnly ? 3 : 2];
assert.ok(!auditOnly || out, '--audit-only needs an external screenshot directory');
let dir;
if (out) {
  const outside = path => {
    const rel = relative(git('rev-parse', '--show-toplevel'), path);
    assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Use an external audit directory');
  };
  outside(resolve(out));
  await mkdir(out, { recursive: true });
  dir = await realpath(out);
  outside(dir);
}
const paths = [];
const digest = raw => createHash('sha256').update(raw).digest('hex');
const wire = raw => JSON.parse(JSON.parse(raw).snapshot);
const camp = '[data-portal-camp]';
const badge = '[data-testid="traveler-identity"]';
const training = 'hamlet-building-training-hall';
const click = (p, id) => press(p, control(id));
const has = (p, selector) => p.evaluate(s => !!document.querySelector(s), selector);
const noWrites = async p => assert.deepEqual(await writes(p), []);
const storedWrites = async p => (await writes(p)).filter(([kind]) => kind === 'storage').map(([, op, key]) => {
  assert.equal(op, 'setItem'); return key;
});
const stock = s => towerStock(travelerTowerView(s));
const fixture = async (v, name) => (await readFile(new URL(`../fixtures/worlds-v${v}/${name}.json`, import.meta.url), 'utf8')).trimEnd();

function record(state, legacy = false, inherited) {
  const sealed = legacy ? sealTowerLedgerPages(state, { maxPageBytes: 1600 }) : sealTravelerLedgerPages(state);
  const pages = Object.fromEntries((legacy ? sealed.sealedPages : sealed.pages).map(page =>
    [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  if (inherited) {
    Object.assign(pages, inherited.pages);
    splitTravelerCarry(inherited.bytes).forEach((bytes, i) => { pages[travelerCarryKey(state.origin.rootDigest, i)] = bytes; });
  }
  const store = { getItem: key => pages[key] ?? null }, readPage = (id, i) => store.getItem(towerPageKey(id, i));
  return { state: sealed.state, pages, bytes: legacy ? worldsTowerCodec(store).encode(sealed.state) :
    towerEnvelopeFor(serializeTraveler(sealed.state, { readPage,
      readChunk: (hash, i) => store.getItem(travelerCarryKey(hash, i)),
      decodeLegacyRoot: bytes => worldsTowerCodec(store).decode(bytes).run })) };
}
const legacy = record(toCamp(oldEmbark(oldStart(32), 'tower:21', { principal: 99 }), { deliver: true }, s => {
  const { scene, deck, principalLeft, earnedLeft } = s.activeLeg;
  if (scene.kind === 'reward') {
    const id = scene.draft.find(id => id === 'thousand-forge-chisel') ??
      scene.draft.find(id => classifyCard({ id }).category === 'job:warrior');
    if (id) return verb('draft', null, id);
  }
  const sale = towerStock(s).find(o => o.id === 'thousand-forge-chisel' && !o.sold && !o.unavailable);
  if (sale && sale.price <= principalLeft + earnedLeft) return verb('buy', sale.slot);
  if (scene.kind === 'rest' && chisel(deck)) return verb('rest', null, chisel(deck).id);
  for (const choice of currentTowerEvent(s)?.choices ?? []) {
    if (!choice.effects.some(e => e.type === 'remove') || choice.effects.some(e => e.type === 'upgrade')) continue;
    const selection = { remove: ['card-1'] }, target = choice.target ?? null;
    if (resolveTowerVerb(s, choice.id, target, selection).allowed) return verb(choice.id, target, selection);
  }
}), true);
const locked = legacy.state.base.vaultCards.find(card => classifyCard({ id: card.cardId }).category === 'job:warrior');
assert.ok(locked && chisel(legacy.state.base.vaultCards).forgeRank > 0 && legacy.state.base.core.length === 9);
const commission = record(act(embark(start(4), {}, 'f21-3', 'commission'), 'recall'));

async function load(p, { bytes, pages = {} }, locale = 'en', hash = '', phase = 'base', cold = true) {
  await install(p, bytes, locale);
  await p.evaluate((pages, hash, key, cold) => {
    for (const part of Object.keys(localStorage)) if (part.startsWith(`${key}.page.`) || part.startsWith(`${key}.carry8.`)) localStorage.removeItem(part);
    for (const [part, value] of Object.entries(pages)) localStorage.setItem(part, value);
    history.replaceState(null, '', `./worlds.html${hash}`);
    if (!cold) {
      window.writes = [];
      dispatchEvent(new StorageEvent('storage', { key: null }));
    }
  }, pages, hash, WORLDS_SAVE_KEY, cold);
  if (cold) await reload(p, phase);
  else await ready(p, phase);
  await noWrites(p);
  assert.equal(await raw(p), bytes);
}
const checkpoint = p => p.evaluate(key => ({ bytes: localStorage.getItem(key), pages: Object.fromEntries(Object.keys(localStorage)
  .filter(part => part.startsWith(`${key}.page.`) || part.startsWith(`${key}.carry8.`)).map(part => [part, localStorage.getItem(part)])) }), WORLDS_SAVE_KEY);
async function compare(p, review = false) {
  await click(p, 'camp-outfitter');
  if (review) await click(p, 'traveler-review');
}
async function applySwitch(p) {
  await click(p, 'traveler-confirm'); await ready(p, 'base');
  assert.equal(await has(p, modal), false);
  return saved(p);
}
async function prepareEmbark(p, id = 'tower:21', section = 'chronicle') {
  await openPortal(p, section); await click(p, `hamlet-destination-${id}`);
}
async function depart(p, phase = 'junction') {
  await click(p, 'hamlet-review'); await click(p, 'hamlet-depart'); await ready(p, phase);
}
async function returnToCamp(p) {
  await click(p, 'hamlet-recall'); await click(p, 'hamlet-confirm-return'); await ready(p, 'base');
}
async function checkCarry(p, original, prior, switched) {
  const { origin, ledgerHead, legacyLedgerHead } = switched;
  assert.equal(origin.kind, 'carry');
  assert.equal(origin.rootDigest, digest(original));
  const keys = Array.from({ length: origin.chunkCount }, (_, i) => travelerCarryKey(origin.rootDigest, i));
  const { pages } = await checkpoint(p);
  assert.equal(keys.map(key => pages[key]).join(''), original);
  const page = towerPageKey(switched.campaignId, prior.ledgerHead.pageCount);
  assert.deepEqual(await storedWrites(p), [...keys, page, WORLDS_SAVE_KEY]);
  assert.equal(JSON.parse(pages[page]).entries[0].jobId, prior.initialJobId);
  assert.equal(ledgerHead.pageCount, prior.ledgerHead.pageCount + 1);
  assert.deepEqual(legacyLedgerHead, prior.legacyLedgerHead);
  assert.deepEqual(switched.base, swap(prior, switched.equippedJobId).base);
  for (const key of ['chronicleLedger', 'stars', 'kilnBranch', 'milestones', 'lastReturn']) assert.deepEqual(switched[key], prior[key]);
}
async function snap(p, width, height, lang, state) {
  const label = `${width}x${height}-${lang}-${state}`;
  const audit = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    const shown = el => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[hidden]');
    const controls = [...document.querySelectorAll('button, a[href], input, summary, select')].filter(shown);
    const tiny = controls.flatMap(el => {
      const hit = el.matches('input:is([type="checkbox"], [type="radio"])') ? el.closest('label') : el;
      const { width, height } = hit.getBoundingClientRect();
      return width < 44 || height < 44 ? [[el.dataset.control ?? el.dataset.targetId ?? el.id, width, height]] : [];
    });
    const scrollers = 'html, body, #game, .bands, .camp-stage, .portal-body, dialog[open], .drawer-content, .battlefield';
    return { dims: [innerWidth, innerHeight, document.documentElement.lang], tiny,
      overflow: [...document.querySelectorAll(scrollers)].filter(shown).flatMap(el =>
        el.scrollWidth > el.clientWidth ? [[el.className || el.tagName, el.scrollWidth - el.clientWidth]] : []),
      invalid: document.body.innerText.match(/\b(?:undefined|NaN)\b/g) ?? [] };
  });
  assert.deepEqual(audit, { dims: [width, height, lang], tiny: [], overflow: [], invalid: [] }, label);
  if (dir) {
    const path = join(dir, `${label}.png`);
    await p.shot(path); paths.push(path);
  }
}
const node = '[data-node-status="reachable"]';
const selectNode = p => press(p, node);
const hitRects = p => p.evaluate(() => [...document.querySelectorAll('.bands button')].map(el => {
  const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height];
}));
async function aim(p, s) {
  const { scene, combatItems } = s.activeLeg;
  const foe = scene.combat.enemies[0].id;
  const match = scene.combat.hand.slice(0, 5).find(c => {
    const test = inspectTowerPlay(scene, c.id, foe, combatItems);
    return test.reason === null && test.targetMode === 'single-enemy';
  });
  assert.ok(match);
  const point = sel => p.evaluate(sel => {
    const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, sel);
  await p.evaluate(() => document.fonts.ready.then(() => true));
  const from = await point(card(match.id)), to = await point(target(foe)), before = await hitRects(p);
  const touch = (type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', from); await touch('touchMove', { ...from, y: from.y - 35 });
  assert.deepEqual(await hitRects(p), before);
  await touch('touchMove', to);
  await p.until(() => !!document.querySelector('.targeting-arrow[style*="visible"]') && !!document.querySelector('.actor[data-drop-state="active"]'));
  assert.deepEqual(await hitRects(p), before, '0.00px unrounded pre-release hit-rect shift');
  return async () => { await touch('touchCancel'); assert.deepEqual(await hitRects(p), before); };
}

async function matrix(p) {
  let rogueCamp, rogueFight, warriorRestored, fight;
  for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) for (const lang of ['en', 'zh-CN']) {
    await viewport(p, w, h);
    const zh = lang === 'zh-CN';
    const capture = state => snap(p, w, h, lang, state);
    const identity = id => zh ? `旅人 · ${id === 'warrior' ? '战士' : '盗贼'}` : `Traveler · ${id === 'warrior' ? 'Warrior' : 'Rogue'}`;
    await load(p, legacy, lang, '', 'base', !rogueCamp);
    assert.equal(await text(p, badge), identity('warrior'));
    assert.equal(await p.evaluate(() => document.querySelectorAll('.hamlet-building').length), 4);
    assert.equal(await has(p, control('traveler-job')), false);
    await capture('01-camp-warrior-badge');
    await click(p, training);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.camp-building-sheet [data-hamlet-track] button')]
      .map(el => el.dataset.control)), ['hamlet-upgrade-card-case', 'hamlet-upgrade-instruction']);
    assert.equal(await has(p, `${modal} [data-control^="traveler-"]`), false);
    await closeModal(p);
    await compare(p);
    await waitTravelerArt(p, '.traveler-outfit .standee', 'traveler-male-warrior', 'traveler-male-rogue');
    const prior = projectTravelerCarry(legacy.state, legacy.bytes), quote = previewJobSwitch(prior, 'rogue');
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.traveler-outfit')].map(el => [
      el.querySelector('.standee').dataset.standee, Number(el.querySelector('[data-job-hp]').textContent),
      Number(el.querySelector('[data-job-max]').textContent), Number(el.querySelector('[data-job-core-count]').dataset.jobCoreCount)])),
    [['warrior', quote.oldHP, quote.oldMax, prior.base.core.length], ['rogue', quote.newHP, quote.newMax, quote.coreCount]]);
    assert.ok(await has(p, '[data-job-vault-diff="locks"]'));
    await capture('02-outfitter-job-preview');
    await click(p, 'traveler-review');
    assert.equal(await text(p, '[data-job-hp-warning]'), zh ? '换职后有 10 点当前生命超出上限，将不保留' :
      'Switching lowers max HP; 10 current HP above the new cap will not be kept');
    await capture('03-switch-hp-warning');
    await closeModal(p); await noWrites(p);
    if (!rogueCamp) {
      await compare(p, true);
      const rogue = await applySwitch(p);
      await checkCarry(p, legacy.bytes, prior, rogue);
      rogueCamp = await checkpoint(p);
    } else await load(p, rogueCamp, lang, '', 'base', false);
    assert.equal(await text(p, badge), identity('rogue'));
    assert.equal(await text(p, '.camp-balances .health'), '♥ 70/70');
    await capture('04-camp-rogue-badge');
    await click(p, 'hamlet-vault');
    const lock = zh ? '需要战士' : 'Requires Warrior';
    assert.equal(await text(p, '[data-job-locked] .traveler-lock'), lock);
    await capture('05-vault-cross-job-lock');
    if (!rogueFight) {
      await click(p, 'vault-card-inspect'); assert.equal(await text(p, '.selected-card-detail .traveler-lock'), lock);
      await closeModal(p);
      await prepareEmbark(p, 'tower:22');
      assert.equal(await text(p, `.hamlet-field:has([value="${locked.id}"]) small`), lock);
      assert.ok(await has(p, `input[value="${locked.id}"]:disabled`));
      await depart(p); await selectNode(p); await ready(p, 'combat');
      fight = await saved(p);
      rogueFight = await checkpoint(p);
    } else await load(p, rogueFight, lang, '', 'combat', false);
    assert.equal(fight.activeLeg.jobId, 'rogue');
    assert.ok(!fight.activeLeg.ownedLoans.cardIds.includes(locked.id));
    await waitTravelerArt(p, '.hero .standee', 'traveler-male-rogue');
    assert.equal(await text(p, badge), identity('rogue'));
    const cancel = await aim(p, fight);
    await capture('07-rogue-combat-offers'); await cancel();
    const awayBytes = await raw(p), afterAim = await writes(p);
    await navigate(p, '/sgstory/worlds.html#camp');
    await p.until(() => !!document.querySelector('[data-portal-camp="away"]'));
    await compare(p);
    assert.equal(await text(p, '[data-job-reason]'), zh ? '旅人仍在远征中。回到 F20 后才能换职。' :
      'Your Traveler is away. Return to F20 before switching jobs.');
    assert.ok(await has(p, `${control('traveler-review')}:disabled`));
    await capture('06-switch-disabled-away'); await closeModal(p);
    assert.equal(await raw(p), awayBytes); assert.deepEqual(await writes(p), afterAim);
    if (!warriorRestored) {
      await load(p, rogueCamp, lang);
      await compare(p);
      assert.ok(await has(p, '[data-job-vault-diff="unlocks"]'));
      await click(p, 'traveler-review');
      const restored = await applySwitch(p);
      assert.deepEqual(restored.base, { ...prior.base, hp: 70, nextId: prior.base.nextId + quote.coreCount });
      warriorRestored = await checkpoint(p);
      for (const [key, value] of Object.entries(legacy.pages)) assert.equal(warriorRestored.pages[key], value);
    } else await load(p, warriorRestored, lang, '', 'base', false);
    assert.equal(await text(p, badge), identity('warrior'));
    await capture('08-legacy-v7-to-v8-camp');
  }
}

async function inheritanceAndGuards(p) {
  for (const [v, name] of [[1, 'base'], [2, 'base'], [3, 'base'], [4, 'order-stop'], [5, 'base'], [6, 'base'], [7, null]]) {
    const bytes = name ? towerEnvelopeFor(await fixture(v, name)) : legacy.bytes;
    const pages = name ? {} : legacy.pages;
    assert.equal(wire(bytes).schema, `worlds/${v}`);
    const decoded = worldsTravelerCodec({ getItem: key => pages[key] ?? null }).decode(bytes).run.state;
    const projected = projectTravelerCarry(decoded, bytes);
    await load(p, { bytes, pages }); await compare(p, true); await noWrites(p);
    await checkCarry(p, bytes, projected, await applySwitch(p));
  }
  for (const old of [record(oldSelect(oldEmbark(oldStart(0), 'tower:21')), true),
    { bytes: towerEnvelopeFor(await fixture(6, 'mid-combat')) }]) {
    await load(p, old, 'en', '', 'combat');
    const v = wire(old.bytes).schema;
    await waitTravelerArt(p, '.hero .standee', 'traveler-male-warrior');
    await click(p, 'end-turn'); await ready(p, 'combat');
    assert.equal(wire(await raw(p)).schema, v);
    await returnToCamp(p);
    const boundary = await raw(p);
    assert.equal(wire(boundary).schema, v);
    assert.ok(!(await storedWrites(p)).some(key => key.includes('.carry8.')));
    await reload(p, 'base'); await noWrites(p);
    await compare(p, true);
    assert.equal((await applySwitch(p)).schema, 'worlds/8');
  }
  for (const [checkpoint, reason] of [[{ bytes: null }, /Register/], [{ bytes: '{unreadable' }, /Recover/], [commission, /open commission/]]) {
    await load(p, checkpoint, 'en', '#camp');
    await compare(p);
    assert.match(await text(p, '[data-job-reason]'), reason);
    assert.ok(await has(p, `${control('traveler-review')}:disabled`));
    await closeModal(p); await noWrites(p);
  }
}

async function shopAndOffers(p) {
  for (const job of ['warrior', 'rogue']) {
    const route = embark(start(3, job), { principal: 99 });
    const reward = until(route, s => scene(s) === 'reward');
    const v = reward.activeLeg;
    assert.ok(v.scene.draft.every(id => canOffer(job, { kind: 'draft', worldId: v.world }, { id })));
    await load(p, record(reward), 'en', '', 'reward');
    assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-hand [data-card-lod="draft"]').length), v.scene.draft.length);
    const shop = until(route, s => scene(s) === 'shop');
    const original = stock(shop);
    assert.ok(original.filter(o => o.kind === 'card').every(o => canOffer(job, { kind: 'shop', worldId: 'kiln' }, o)));
    await load(p, record(shop), job === 'warrior' ? 'en' : 'zh-CN', '', 'node');
    await click(p, 'cards'); const slot = control('buy-class-card');
    const originalName = await text(p, `${slot} .card-name`);
    await returnToCamp(p); await compare(p, true); await applySwitch(p);
    await prepareEmbark(p); await depart(p, 'map'); await selectNode(p); await ready(p, 'node'); await click(p, 'cards');
    const reason = job === 'warrior' ? 'Not available to this job' : '此货位不适用当前职业';
    assert.equal(await text(p, `${slot} .card-micro`), reason);
    assert.equal(await text(p, `${slot} .card-name`), originalName);
    assert.ok(await has(p, `${slot}[aria-disabled="true"]`));
    const bytes = await raw(p); await click(p, 'buy-class-card'); assert.equal(await raw(p), bytes);
    await returnToCamp(p); await compare(p, true); await applySwitch(p);
    await prepareEmbark(p); await depart(p, 'map'); await selectNode(p); await ready(p, 'node'); await click(p, 'cards');
    assert.equal(await text(p, `${slot} .card-name`), originalName);
    assert.deepEqual(stock(await saved(p)), original);
  }
  const act2Camp = readyForAct2(0, 'warrior'), act3Camp = readyForAct3(32, 'warrior');
  for (const [floor, job, factions, driver, loadout, boundary] of [
    ['tower:24', 'warrior', ['elves', 'old-gods'], act2Policy, act2Loadout, act2Camp],
    ['tower:27', 'rogue', ['humans', 'demons'], act3Policy, act3Loadout, act3Camp],
  ]) {
    const unlocked = record(boundary, true);
    await load(p, unlocked);
    if (job === 'rogue') { await compare(p, true); await applySwitch(p); }
    await prepareEmbark(p, floor); await depart(p); await selectNode(p); await ready(p, 'combat');
    await waitTravelerArt(p, '.hero .standee', `traveler-male-${job}`);
    const tags = await p.evaluate(() => [...document.querySelectorAll('.enemy:has(.standee svg) .tower-faction')].map(el => el.dataset.faction));
    assert.ok(tags.length && tags.every(tag => factions.includes(tag)));
    assert.doesNotMatch(await p.evaluate(() => document.body.innerText), /\b(?:undefined|NaN)\b/);
    let carried = projectTravelerCarry(unlocked.state, unlocked.bytes);
    if (job !== carried.equippedJobId) carried = swap(carried, job);
    const learning = s => currentTowerEvent(travelerTowerView(s))?.choices.find(choice =>
      choice.effects.some(e => e.type === 'card') && resolveTravelerVerb(s, choice.id, choice.target ?? null).allowed);
    const view = travelerTowerView(carried);
    const legal = { ...view, base: { ...view.base, vaultCards: view.base.vaultCards.filter(card => canEmbark(job, card)) } };
    const gear = { ...loadout(legal, 99), principal: 99 };
    const event = until(embark(carried, gear, floor), s => Boolean(learning(s)), s => driver(travelerTowerView(s)));
    const choice = learning(event), worldId = event.activeLeg.world;
    const grants = choice.effects.filter(e => e.type === 'card');
    assert.ok(grants.every(({ cardId: id }) => canOffer(job, { kind: 'event', worldId }, { id })));
    await load(p, record(event, false, unlocked), 'en', '', 'node', false);
    if (await has(p, control('event-choices'))) await click(p, 'event-choices');
    await click(p, choice.id);
    if (await has(p, `${modal} ${control('confirm-verb')}`)) await click(p, 'confirm-verb');
    await p.settled();
    const learned = await saved(p);
    for (const { cardId } of grants) assert.ok(learned.activeLeg.deck.some(card => card.cardId === cardId));
  }
}

async function races(a, b) {
  await load(a, legacy);
  await navigate(b, '/sgstory/worlds.html#camp'); await ready(b, 'base');
  await compare(a, true); await prepareEmbark(b, 'tower:22'); await click(b, 'hamlet-review');
  await Promise.all([a, b].map(noWrites));
  await holdAdmission(a);
  await Promise.all([a, b].map(p => observeTurns(p, false, WORLDS_SAVE_KEY)));
  try {
    await click(a, 'traveler-confirm');
    await click(b, 'hamlet-depart');
    await Promise.all([a, b].map(p => p.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'))));
    assert.equal(await raw(a), legacy.bytes);
  } finally { await a.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
  const counts = await Promise.all([a, b].map(p => p.evaluate(() => race.writes.length)));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  const [winner, loser] = counts[0] ? [a, b] : [b, a];
  await loser.until(() => document.querySelector('.save-conflict')?.open);
  assert.deepEqual(await storedWrites(loser), []);
  const won = await saved(winner);
  assert.equal(won.revision, legacy.state.revision + 1);
  const prior = projectTravelerCarry(legacy.state, legacy.bytes);
  const expected = winner === a ? swap(prior, 'rogue') : embark(prior, {}, 'tower:22');
  assert.deepEqual(won, { ...expected, ledgerHead: won.ledgerHead });
  await reload(loser, winner === a ? 'base' : 'junction', true);
  assert.deepEqual(await saved(loser), won); await noWrites(loser);
}

async function isolation(p, other) {
  const custom = customCodec.encode(createCustomRun({ seed: 11, runId: 'untouched', packIds: ['f21-3'] }));
  await p.evaluate((key, bytes) => localStorage.setItem(key, bytes), CUSTOM_SAVE_KEY, custom);
  await load(p, legacy); // Also installs authentic Classic and Kiln saves.
  // Normalize the archived Classic fixture up front: Classic's own approved
  // compatibility repair is not a Story write and isn't the isolation witness.
  const archived = await raw(p, SAVE_KEY);
  const { state, history } = loadRun({ getItem: () => archived });
  let classic;
  assert.ok(saveRun({ setItem: (_, bytes) => { classic = bytes; } }, state, history));
  await p.evaluate((key, bytes) => localStorage.setItem(key, bytes), SAVE_KEY, classic);
  const slots = [CUSTOM_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY];
  const bytes = await Promise.all(slots.map(key => raw(p, key)));
  const clean = async () => {
    const actual = await Promise.all(slots.map(key => raw(p, key)));
    assert.deepEqual(actual.map(digest), bytes.map(digest), 'Custom, Classic and Kiln slots stay byte-identical');
  };
  await compare(p, true); const rogue = await applySwitch(p); await clean();
  await click(p, 'hamlet-vault'); await click(p, `hamlet-salvage-${locked.id}`);
  const gold = resolveTravelerVerb(rogue, 'salvage-card', locked.id).params.camp.gold;
  await click(p, 'confirm-verb'); await ready(p, 'base');
  const salvaged = await saved(p);
  assert.equal(salvaged.base.treasury, rogue.base.treasury + gold);
  assert.ok(!salvaged.base.vaultCards.some(c => c.id === locked.id)); await clean();
  const story = await raw(p);
  for (const mode of ['custom', 'classic', 'kiln']) {
    const path = `/sgstory/${mode}.html`;
    await navigate(other, path);
    await other.until(path => location.pathname === path && !!document.querySelector('.bands[data-phase], [data-testid="hud"]'), path);
    assert.equal(await has(other, '[data-testid="traveler-identity"], [data-control="traveler-job"], .traveler-outfit'), false);
    assert.equal(await raw(other), story);
    await clean();
  }
}

const server = await portalOrigin();
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: server.url });
try {
  watch(p); await monitor(p); await navigate(p, '/sgstory/worlds.html#camp'); await ready(p, 'base');
  await matrix(p);
  console.log('Traveler Jobs: 48 geometry states, exact HP/core/Vault preview and 0.00px aim shift.');
  assert.deepEqual(p.errors, []);
  if (dir) {
    assert.equal(paths.length, 48);
    // Keep the manifest in viewport/locale/state order, independent of workflow order.
    const state = path => path.match(/-(\d\d)-[^/]+\.png$/)[1];
    for (let i = 0; i < paths.length; i += 8) paths.splice(i, 8, ...paths.slice(i, i + 8).sort((a, b) => state(a).localeCompare(state(b))));
    const manifest = join(dir, 'paths.txt');
    await writeFile(manifest, `HEAD ${git('rev-parse', 'HEAD')}\nTree ${git('rev-parse', 'HEAD^{tree}')}\n${paths.join('\n')}\n`);
    console.log(`Traveler Jobs: 48 PNGs, ${manifest}`);
  }
  if (!auditOnly) {
    await inheritanceAndGuards(p);
    console.log('Traveler Jobs: v1–v7 legacy carry, pinned active legs, and refusal states.');
    await shopAndOffers(p);
    console.log('Traveler Jobs: per-job offers, preserved shop slots, and Act II/III faction standees.');
    const b = await p.newPage(); watch(b); await monitor(b);
    await races(p, b); await b.closePage(); assert.deepEqual(b.errors, []);
    const other = await p.newPage();
    await isolation(p, other); await other.closePage();
    assert.deepEqual(p.errors, []); assert.deepEqual(other.errors, []);
  }
  console.log(`Traveler Jobs: ${auditOnly ? 'visual audit' : 'inheritance v1–v7, shop custody, Story CAS and mode isolation'} (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); await server.close(); }
