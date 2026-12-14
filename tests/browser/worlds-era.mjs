// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-era.mjs [external screenshots]
import assert from 'node:assert/strict';
import { attackDamage, getCardDefinition, getEnemyIntent } from '../../src/engine/effects.js';
import { createEra, currentEraEvent, currentEraNode, eraDestinations, eraDoorHints, eraQuotes, eraReachable, eraStock, resolveEraVerb } from '../../src/engine/world-era.js';
import { inspectEraPlay, previewEraPlay } from '../../src/engine/world-era-combat.js';
import { eraNodesAt } from '../../src/engine/world-era-map.js';
import { serializeEra } from '../../src/engine/world-era-serialize.js';
import { createTraveler, resolveTravelerVerb, dispatchTraveler, travelerTowerView } from '../../src/engine/traveler-run.js';
import { serializeTraveler, sealTravelerLedgerPages } from '../../src/engine/traveler-serialize.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { currentTowerEvent, quoteReturn, towerQuotes, towerStock, resolveTowerVerb } from '../../src/engine/tower-run.js';
import { memorySlot } from '../fixtures/traveler-policy.js';
import { travelerCarryKey } from '../../src/ui/traveler-storage.js';
import { policy as towerPolicy, verb as towerVerb } from '../fixtures/tower-policy.js';
import { BOX, CLASP, LAB_RARES, ordinaryEraRelic, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/worlds-era-storage.js';
import { newLoadout } from '../../src/ui/hamlet-view.js';
import { icon } from '../../src/ui/components/primitives.js';
import { eraAction, eraFightAction, end, step, verb } from '../fixtures/world-era-policy.js';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { openChromium } from './chromium.mjs';
import { assetCount, assertOtherSlots, card, carried, closeModal, control, embarkUI, encode, install, live, modal, monitor, navigate,
  playFightAction, press, raw, ready, reload, campStartKey, saved, shots, target, text, viewport, waitModal, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now();
const shot = await shots('era');
const story = '.climb-story';
const content = `${modal} .drawer-content`;
const confirm = p => press(p, `${modal} ${control('confirm-verb')}`);
const focus = (p, sel) => p.until(s => document.activeElement?.matches(s), sel);
const has = (p, sel) => p.evaluate(s => !!document.querySelector(s), sel);
const announcements = p => p.evaluate(() => window.announcements);
const settle = async p => { await p.settled(); return saved(p); };
const select = async (p, id, to) => { await press(p, card(id)); await press(p, target(to)); };
const pick = (p, id) => press(p, control(`era-pick-${id}`));
async function showCard(p, id) {
  while (!await has(p, card(id))) await press(p, control('next'));
}
const event = (s, id) => currentEraEvent(s)?.id === id;
const choice = (s, id, selection) => verb(id, currentEraEvent(s).choices.find(choice => choice.id === id).target, selection);
const room = (s, kind, star, r) => s.scene.kind === kind && currentEraNode(s)?.star === star && s.scene.r === r;
const curse = (s, id = 'heavy-memory') => s.deck.find(instance => instance.cardId === id);
const factionHeld = (s, faction) => s.items.find(id => ordinaryEraRelic(id)?.faction === faction);
const play = (id, targetId) => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId });
const cardInHand = (s, id) => s.scene.combat?.hand.find(instance => instance.cardId === id);
const world = s => s.scene.world ?? s.visits[s.scene.visit]?.world;
const atDoor = (s, id) => eraReachable(s).some(node => node.type === 'event' && door(s, [id])?.id === node.id);
function door(s, ids) {
  const n = eraReachable(s)[0];
  return n?.type === 'event' && eraNodesAt(s.seed, n.world, n.star, n.r).find(node => ids.includes(node.contentId) &&
    eraReachable(s).some(reachable => reachable.id === node.id));
}
function follow(s, done, policy = eraAction) {
  for (let n = 0; n < 1250; n++) {
    if (done(s)) return s;
    assert.ok(!n || !['base', 'previewBoundary'].includes(s.scene.kind), `missed checkpoint: ${s.seed}/${s.stars.kiln}/${JSON.stringify(s.scene)}`);
    s = step(s, policy(s));
  }
  assert.fail(`checkpoint not reached: ${s.seed}/${s.scene.kind}`);
}
const followFight = s => follow(s, next => next.scene.kind !== 'fight', eraFightAction);
const policy = s => {
  const ids = { 3: ['patchwork-repairman', 'scavenger-in-the-rubble'], 2: ['chief-tech', 'ironback-toll'] }[s.stars.kiln] ?? [];
  const desired = world(s) === 'kiln' && door(s, ids);
  if (desired) return verb('select-node', desired.id);
  if (event(s, 'scavenger-in-the-rubble') || event(s, 'ironback-toll')) return verb('attack', 'ironback');
  if (event(s, 'chief-tech')) return choice(s, 'take-clasp');
  return eraAction(s, { witness: 'custody' });
};
const start = (seed, tag) => createEra({ seed, campaignId: `era-${tag}` });
const approach = (s, id, via = policy) => follow(s, next => event(next, id), via);
const seekDoor = (s, star, id) => s.stars.kiln === star && door(s, [id]) ? verb('select-node', door(s, [id]).id) : eraAction(s);

function checkpoints() {
  const opening = start(3, 'custody');
  const refit = approach(start(0, 'refit'), 'patchwork-repairman');
  const chief = approach(opening, 'chief-tech');
  const rival = approach(chief, 'ironback-toll');
  const daughterMap = follow(rival, s => s.stars.kiln === 1 && atDoor(s, 'two-wanderers'), policy);
  const daughter = approach(daughterMap, 'two-wanderers');
  const monument = approach(daughter, 'monument-of-patches');
  const afterRing = step(monument, choice(monument, 'take-ring'));
  let secondMap, countdownHand;
  const firstFight = follow(afterRing, s => s.scene.kind === 'fight', policy);
  assert.deepEqual(firstFight.scene.combat.enemies.map(e => e.definition.id), ['clinker-red', 'clinker-ochre']);
  const clinkerHand = follow(firstFight, s => !!cardInHand(s, 'frequency-jam'), () => end);
  const heavyHand = follow(firstFight, s => !!cardInHand(s, 'heavy-memory'), () => end);
  const district = follow(afterRing, s => s.scene.kind === 'district', s => {
    if (cardInHand(s, 'heavy-memory') && curse(s).combatsRemaining === 1) countdownHand ??= s;
    if (s.scene.kind === 'map' && s.visits.at(-1).rows.at(-1).r === 8) secondMap = s;
    return policy(s);
  });
  assert.deepEqual([clinkerHand, heavyHand, countdownHand, secondMap].map(Boolean), [true, true, true, true], 'custody combat checkpoints');
  assert.ok(district.items.includes(BOX) && district.items.includes(RING));
  const boss = follow(secondMap, s => room(s, 'fight', 1, 11), policy);
  const jam = follow(boss, s => {
    const jam = cardInHand(s, 'frequency-jam');
    if (!jam) return false;
    const foe = s.scene.combat.enemies[0];
    return !inspectEraPlay(s.scene, jam.id, foe.id, s.items).reason && s.scene.combat.hand.some(instance => {
      const def = getCardDefinition(s.scene.combat, instance);
      return def.type === 'attack' && def.cost < s.scene.combat.player.energy;
    });
  }, eraFightAction);
  let construct = step(step(district, verb('next-floor')), verb('select-node', 'marsh:3:1:0'));
  construct = step(followFight(construct), verb('draft', null, null));
  construct = step(construct, verb('select-node', 'marsh:3:2:1'));
  construct = follow(construct, s => !!cardInHand(s, 'frequency-jam'), eraFightAction);
  assert.equal(construct.scene.combat.enemies[0].definition.id, 'alchemist-construct');
  const low = approach(start(19, 'low-clasp'), 'ironback-toll');
  const torg = approach(start(11, 'torg'), 'researcher', s => seekDoor(s, 3, 'researcher'));
  const drunk = step(torg, choice(torg, 'drink'));
  const hungover = follow(drunk, s => !!cardInHand(s, 'hungover'));
  const hungoverOne = follow(hungover, s => !!cardInHand(s, 'hungover') && curse(s, 'hungover').combatsRemaining === 1);
  let trader;
  for (let seed = 0; seed < 20 && !trader; seed++) {
    let s = start(seed, 'charity');
    for (let n = 0; n < 400 && !(n && s.scene.kind === 'base') && s.stars.kiln > 1; n++) {
      if (event(s, 'trader') && !factionHeld(s, 'furnace-kin')) { trader = s; break; }
      s = step(s, eraAction(s, { witness: 'charity' }));
    }
  }
  assert.ok(trader);
  const delivery = s => eraAction(s, { policy: 'deliver' });
  const upper = follow(start(0, 'supply'), s => s.scene.kind === 'junction' && s.stars.kiln === 4, delivery);
  const upper5 = follow(upper, s => s.scene.kind === 'junction' && s.stars.kiln === 5, delivery);
  const lastDelivery = follow(upper5, s => room(s, 'node', 5, 11), delivery);
  const order = step(lastDelivery, delivery(lastDelivery));
  const supply = follow(upper, s => Boolean(currentEraEvent(s)), delivery);
  const reversed = follow(upper, s => s.scene.kind === 'junction' && s.stars.kiln === 3, s =>
    room(s, 'node', 4, 11) ? verb('attack', 'colossus') : eraAction(s));
  const firstDraft = follow(opening, s => room(s, 'reward', 3, 11), policy);
  const marshEndpoint = follow(step(firstDraft, verb('skip-travel', 'marsh')), s => world(s) === 'marsh' && room(s, 'node', 3, 11), delivery);
  return { torg, refit, trader, chief, rival, low, daughter, daughterMap, monument, heavyHand, countdownHand, hungover, hungoverOne,
    secondMap, boss, jam, clinkerHand, construct, district, upper, upper5, lastDelivery, order, supply, reversed, firstDraft, marshEndpoint };
}

let nonce = 0;
async function load(p, state, lang, phase = state.scene.kind === 'fight' ? 'combat' : state.scene.kind) {
  const bytes = encode(serializeEra(state), `12-23-34-${++nonce}`);
  const projected = carried(state);
  await install(p, bytes, lang); await reload(p, projected.mode === 'tower' ? 'base' : phase);
  assert.equal(await raw(p), bytes);
  assert.deepEqual(await writes(p), []);
  assert.equal(await p.evaluate(() => document.documentElement.lang), lang === 'zh' ? 'zh-CN' : 'en');
  return projected;
}
async function openChoice(p, id) {
  if (!await has(p, control(id))) await press(p, control('event-choices'));
  assert.ok(await has(p, `${control(id)}:not([aria-disabled="true"])`), `${id} unavailable: ${await text(p, control(id))}`);
  await press(p, control(id)); await waitModal(p);
}
async function ui(p, state, action) {
  const modern = state.mode === 'tower';
  if (action.type === 'RETURN' && modern) {
    await press(p, control('hamlet-recall'));
    if (action.finalDraftCardId) await press(p, `${modal} input[name="finalDraftCardId"][value="${action.finalDraftCardId}"]`);
    await press(p, control('hamlet-confirm-return'));
    return p.settled();
  }
  if (action.type !== 'VERB') {
    if (action.type === 'PLAY_CARD') await showCard(p, action.cardInstanceId);
    return playFightAction(p, modern ? state.activeLeg : state, action);
  }
  if (await has(p, control('continue-outcome'))) await press(p, control('continue-outcome'));
  const { verbId: id, entityId, selection } = action;
  const result = (modern ? resolveTowerVerb : resolveEraVerb)(state, id, entityId, selection);
  assert.ok(result.allowed, `${id}: ${result.reasonKey}`);
  if (id === 'select-node') await press(p, control(`select-node-${entityId}`));
  else if (id === 'draft') await press(p, control(selection ?? 'skip-draft'));
  else if (id === 'buy') {
    const offer = (modern ? towerStock : eraStock)(state).find(entry => entry.slot === entityId);
    const group = { good: 'goods', card: 'cards', relic: 'relics' }[offer.kind];
    if (await has(p, control('back'))) await press(p, control('back'));
    await press(p, control(group)); await press(p, control(`buy-${entityId}`));
  } else if (['attack', 'duel', 'deliver'].includes(id)) await select(p, id === 'duel' ? 'attack' : id, entityId);
  else if (id === 'rest') {
    await press(p, control(selection ? 'upgrade' : 'heal'));
    if (selection) await pick(p, selection);
  } else if (['pass', 'enter', 'next-floor', 'extract'].includes(id)) await press(p, control(id));
  else {
    await openChoice(p, id);
    if (selection) for (const op of (modern ? currentTowerEvent : currentEraEvent)(state).choices.find(choice => choice.id === id).effects) {
      const key = ['exchange', 'salvage', 'give'].includes(op.type) ? 'give' : op.type === 'card-offer' ? 'pick' : op.type;
      for (const id of [selection[key]].flat().filter(Boolean)) await pick(p, id);
    }
  }
  if (result.requiresConfirm || (id === 'draft' && selection != null)) await confirm(p);
  await p.settled();
}

// Predict the exact promoted ledger and receipts from the pre-click storage.
async function continuation(p, command) {
  const disk = memorySlot(await raw(p));
  for (const [key, value] of await p.evaluate(() => Object.entries(localStorage))) disk.values.set(key, value);
  const slot = await disk.open();
  const { campaignId, revision } = slot.project();
  const next = slot.dispatch(command.type === 'VERB' ? { ...resolveTravelerVerb(slot.project(),
    command.verbId, command.entityId, command.selection).command, confirmed: true } : { ...command, campaignId, revision });
  assert.equal(await slot.commit(next), 'saved');
  return { state: slot.run.state, bytes: disk.raw };
}
const departure = (p, id, principal = 0) => continuation(p, towerVerb('embark', id,
  { routeKind: 'chronicle', loadout: { ...newLoadout(), principal } }));

const mutations = records => records.filter(([, operation]) => operation !== 'open');
let races = 0;
async function race(p, b, result, act, prepare = async () => {}) {
  const expected = result.bytes ? result.state : result;
  const before = await raw(p);
  await reload(b); await prepare(b);
  assert.deepEqual(await writes(b), []);
  assert.deepEqual(await announcements(b), []);
  await holdAdmission(b);
  const baseline = await mutations(await writes(p));
  const loserBaseline = mutations(await writes(b));
  await observeTurns(p, false, WORLDS_SAVE_KEY); await observeTurns(b, false, WORLDS_SAVE_KEY);
  for (const page of [p, b]) {
    await act(page);
    await page.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
  }
  assert.equal(await raw(p), before);
  await b.evaluate(() => { window.releaseAdmission = true; });
  await Promise.all([p.settled(), b.settled()]);
  assert.equal(await p.evaluate(() => window.race.queued), 1, 'primary already owned an open slot; queued only its commit');
  const published = await raw(p);
  assert.notEqual(published, before);
  assert.deepEqual(await p.evaluate(() => race.writes), [published]);
  assert.deepEqual(await b.evaluate(() => race.writes), []);
  assert.deepEqual(mutations(await writes(p)).slice(baseline.length), [['storage', 'setItem', WORLDS_SAVE_KEY], ['idb', 'put', WORLDS_SAVE_KEY]]);
  assert.deepEqual(mutations(await writes(b)), loserBaseline);
  const snapshot = JSON.parse(published).snapshot;
  if (result.bytes) assert.deepEqual(JSON.parse(snapshot), JSON.parse(JSON.parse(result.bytes).snapshot),
    'exactly one cost, prize and terminal receipt, independent of journal field insertion order');
  else assert.equal(snapshot, serializeEra(expected), 'historical writer preserves exact bytes');
  assert.deepEqual(await announcements(b), []);
  await focus(b, '.save-conflict[open] [data-reload-save]');
  await b.key('Escape'); assert.ok(await has(b, '.save-conflict[open]'));
  await reload(b, undefined, true);
  assert.equal(await raw(b), published);
  assert.deepEqual(await saved(b), expected);
  assert.deepEqual(await writes(b), []); assert.deepEqual(await announcements(b), []);
  await assertOtherSlots(b);
  races++;
}

const rects = p => p.evaluate(() => Array.from(document.querySelectorAll('.bands :is(button, .climb-story, .worlds-forecast)'), node => {
  const box = node.getBoundingClientRect(); return [box.x, box.y, box.width, box.height];
}));
async function drag(p, from, to, { event = false, cancel = false, verify = async () => {} } = {}) {
  const [a, b] = await p.evaluate((a, b) => [a, b].map(sel => {
    const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }), from, to);
  const touch = (type, touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  const frame = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const baseline = await rects(p), bytes = await raw(p), beforeWrites = await writes(p);
  async function stable() {
    await frame();
    const measured = await rects(p);
    assert.equal(measured.length, baseline.length);
    const delta = Math.max(...measured.flatMap((rect, i) => rect.map((n, j) => Math.abs(n - baseline[i][j]))));
    if (delta) {
      const names = await p.evaluate(() => Array.from(document.querySelectorAll('.bands :is(button, .climb-story, .worlds-forecast)'), n => n.dataset.testid ?? n.className));
      assert.fail(`raw pre-release DOMRect delta ${delta}: ${JSON.stringify(measured.flatMap((rect, i) =>
        rect.some((n, j) => n !== baseline[i][j]) ? [[names[i], baseline[i], rect]] : []))}`);
    }
  }
  await touch('touchStart', [{ ...a, id: 0 }]); await stable();
  for (const i of [.28, .57, .9, 1]) {
    await touch('touchMove', [{ x: a.x + (b.x - a.x) * i, y: a.y + (b.y - a.y) * i, id: 0 }]); await stable();
  }
  assert.equal(await p.evaluate(event => {
    const svg = document.querySelector(event ? '.climb-aim' : '.targeting-arrow:not(.climb-aim)');
    const curve = svg.querySelector('.arrow-curve');
    if (getComputedStyle(svg).display === 'none' || getComputedStyle(svg).visibility === 'hidden' ||
        getComputedStyle(curve).stroke !== 'rgb(255, 219, 133)' || !curve.getAttribute('d')?.includes('C')) return false;
    const box = svg.getBoundingClientRect();
    if (!event) {
      // The shared arrow may cross the battlefield; its mask must keep all intent ink clear.
      const mask = svg.querySelector('mask > path').getAttribute('d');
      return [...document.querySelectorAll('.enemy .intent')].every(node => {
        // The stage masks the entire overhead, including the intent and name.
        const ink = node.getBoundingClientRect();
        const r = node.closest('.actor-overhead').getBoundingClientRect();
        return ink.width > 0 && ink.height > 0 && r.left <= ink.left && r.top <= ink.top &&
          r.right >= ink.right && r.bottom >= ink.bottom &&
          mask.includes(`M${r.left - box.left - 2} ${r.top - box.top - 2}h${r.width + 4}v${r.height + 4}h${-r.width - 4}Z`);
      });
    }
    const obstacles = [...document.querySelectorAll('.climb-story-heading, .climb-story, .worlds-forecast, .worlds-target')]
      .map(node => node.getBoundingClientRect());
    const length = curve.getTotalLength();
    for (let i = 0; i <= 100; i++) {
      const { x, y } = curve.getPointAtLength(length * i / 100);
      if (obstacles.some(r => x + box.left >= r.left && x + box.left <= r.right && y + box.top >= r.top && y + box.top <= r.bottom)) return false;
    }
    return true;
  }, event), true, 'golden arrow protects forecast and intent ink');
  await verify(); await stable();
  assert.equal(await raw(p), bytes); assert.deepEqual(await writes(p), beforeWrites);
  if (cancel === 'second-contact') {
    await touch('touchStart', [{ ...b, id: 0 }, { x: b.x + 6, y: b.y + 16, id: 1 }]);
    await touch('touchEnd', []);
  } else await touch(cancel ? 'touchCancel' : 'touchEnd', []);
  if (cancel) { assert.equal(await raw(p), bytes); assert.deepEqual(await writes(p), beforeWrites); assert.equal(await has(p, modal), false); }
}

async function discover(p, state, verbId, entityId, shotName, keyboard = false) {
  const outcome = (state.mode === 'tower' ? resolveTowerVerb : resolveEraVerb)(state, verbId, entityId);
  assert.equal(outcome.command, null);
  const count = await writes(p), before = await raw(p);
  if (keyboard) {
    for (const sel of [card(verbId), target(entityId)]) {
      await p.evaluate(s => document.querySelector(s).focus(), sel); await p.key('Enter', 13);
    }
  } else await select(p, verbId, entityId);
  await waitModal(p); await focus(p, '.climb-reader');
  const lang = await p.evaluate(() => document.documentElement.lang);
  const lines = await text(p, '.climb-reader');
  assert.ok(lines.includes(outcome.lore[lang]));
  if (outcome.hostilityLore) { assert.ok(outcome.hostility.length); assert.ok(lines.includes(outcome.hostilityLore[lang])); }
  await p.key('Tab'); await focus(p, `${modal} ${control('close-sheet')}`);
  await p.key('Tab'); await focus(p, '.climb-reader');
  if (shotName) await shot.capture(p, shotName);
  await p.key('Escape'); await focus(p, card(verbId));
  assert.deepEqual(await writes(p), count); assert.equal(await raw(p), before);
}

async function inspectCountdown(p, state, lang, id, shotName) {
  const instance = curse(state, id), n = instance.combatsRemaining;
  const countdown = lang === 'zh' ? `不可打出 · 还剩${n}战` : `Unplayable · ${n} ${n === 1 ? 'fight' : 'fights'} left`;
  const rule = lang === 'zh' ? '在 2 场不同的战斗结算后自动移除。' : 'Clears after 2 distinct resolved fights.';
  assert.equal(await text(p, `${card(instance.id)} .card-micro`), countdown);
  assert.equal((await text(p, card(instance.id))).split(countdown).length, 2);
  await press(p, card(instance.id)); await press(p, control('details'));
  assert.equal((await text(p, content)).split(countdown).length, 2);
  assert.ok((await text(p, content)).includes(rule));
  await p.evaluate(() => document.querySelector('.worlds-sheet').addEventListener('close', () => { window.detailsClosed = true; }, { once: true }));
  await closeModal(p);
  await p.until(() => window.detailsClosed);
  if (shotName) await shot.capture(p, `${shotName}-hand`);
  await p.evaluate(() => document.querySelector('[data-control="deck"]').focus());
  await press(p, control('deck'));
  const stack = `.inspector[open] [data-inspector-stack*="${id}"]`;
  assert.equal(await text(p, `${stack} .inspector-micro`), countdown);
  await press(p, stack);
  assert.equal(await text(p, '.inspector-detail .inspector-facts dd'), countdown);
  assert.equal((await text(p, '.inspector-detail')).split(countdown).length, 2);
  assert.equal(await text(p, '.inspector-detail section p'), rule);
  if (shotName) await shot.capture(p, `${shotName}-inspector`);
  await p.key('Escape'); await focus(p, stack);
  await press(p, '.inspector[open] [data-testid="close-drawer"]'); await focus(p, control('deck'));
  assert.deepEqual(await writes(p), []);
}

async function checkButtons(p, height) {
  const notice = await p.evaluate(() => document.querySelector('.hamlet-bridge').getBoundingClientRect().height);
  assert.ok(notice > 0);
  height -= notice;
  assert.deepEqual(await p.evaluate(() => {
    const boxes = Array.from(document.querySelector('.bands').children, c => c.getBoundingClientRect());
    const stage = document.querySelector('.climb-story-stage');
    const story = document.querySelector('.climb-story');
    return [boxes.map(b => b.height), boxes.slice(1).map((b, i) => b.top - boxes[i].bottom),
      [...stage.querySelectorAll(':scope > :not(.backdrop)')].map(node => node.getBoundingClientRect().height), getComputedStyle(story).fontSize, getComputedStyle(story).lineHeight,
      story.querySelectorAll('p').length, document.querySelectorAll('[role="tab"]').length];
  }), [[54, 32, height - 402, 92, 150, 44], [6, 6, 6, 6, 6], [32, height - 510, 64], '16px', '24px', 1, 0]);
}

async function verifyJam(p, data, lang, label) {
  const { boss, jam } = data;
  await load(p, boss, lang);
  const foe = boss.scene.combat.enemies[0];
  const amount = getEnemyIntent(foe).effects.at(-1).amount;
  assert.equal(amount, 10);
  assert.match(await text(p, '.intent[data-intent="mixed"]'), new RegExp(String(attackDamage(amount, foe, boss.scene.combat.player))));
  if (jam !== boss) await load(p, jam, lang);
  const id = cardInHand(jam, 'frequency-jam').id;
  await showCard(p, id);
  const enemy = jam.scene.combat.enemies[0].id;
  await press(p, card(id));
  assert.equal(await p.evaluate(s => document.querySelector(s).dataset.dropState, target(enemy)), 'valid');
  await press(p, control('details'));
  const details = await text(p, content);
  assert.match(details, /Stunned · skips this intent|眩晕 · 跳过本次意图/);
  assert.match(details, /0 HP damage|0 生命伤害/);
  assert.match(details, /Original intent|原意图/);
  await closeModal(p);
  await drag(p, card(id), target(enemy), { verify: async () => {
    assert.match(await text(p, `${target(enemy)} [data-preview]`), /Stunned|眩晕/);
    await shot.capture(p, `${label}-aim-jam`);
  } });
  const stunned = step(jam, play(id, enemy));
  assert.deepEqual(await settle(p), stunned);
  assert.equal(stunned.scene.sidecar.stunTarget, enemy);
  assert.equal(stunned.scene.combat.enemies[0].hp, jam.scene.combat.enemies[0].hp);
  assert.match(await text(p, '.intent[data-intent="wait"]'), /Stunned|眩晕/);
  await reload(p, 'combat');
  assert.deepEqual(await writes(p), []);
  await press(p, target(enemy)); await waitModal(p);
  assert.match(await text(p, content), /Original intent|原意图/); await closeModal(p);
  const attack = stunned.scene.combat.hand.find(instance => {
    const def = getCardDefinition(stunned.scene.combat, instance);
    return def.type === 'attack' && def.cost <= stunned.scene.combat.player.energy;
  });
  await showCard(p, attack.id);
  await drag(p, card(attack.id), target(enemy), { cancel: true, verify: async () => {
    assert.match(await text(p, '.intent[data-intent="wait"]'), /Stunned|眩晕/);
    await shot.capture(p, `${label}-stunned-arrow`);
  } });
  await press(p, control('end-turn')); await p.settled();
  assert.deepEqual(await saved(p), step(stunned, end));
}

async function claspFight(p, state, lang, amount, label, dragRival) {
  await load(p, state, lang);
  if (label === '350x740-en') assert.deepEqual(await p.evaluate(() => {
    return [...document.querySelectorAll('.worlds-target strong')].map(node => {
      const source = node.firstChild;
      return [source.textContent, Array.from(source.textContent.matchAll(/\S+/g), match => {
        const range = document.createRange();
        range.setStart(source, match.index);
        range.setEnd(source, match.index + match[0].length);
        return range.getClientRects().length;
      })];
    });
  }), [['Ironback', [1]], ['Rebel Scout', [1, 1]], ['Toll Scales', [1, 1]]], 'each name wraps only between words');
  if (dragRival) {
    await drag(p, card('attack'), target('ironback'), { event: true, cancel: 'second-contact' });
    await drag(p, card('attack'), target('ironback'), { event: true, verify: () => shot.capture(p, `${label}-rival-drag`) });
  } else await select(p, 'attack', 'ironback');
  await waitModal(p);
  assert.match(await text(p, content), /44.*12/s);
  await confirm(p); await ready(p, 'combat');
  const fight = step(state, verb('attack', 'ironback'));
  assert.deepEqual(await saved(p), fight);
  const enemy = fight.scene.combat.enemies[0].id, assist = fight.scene.combat.hand[0].id;
  assert.match(assist, /^assist-/);
  const trace = previewEraPlay(fight.scene, assist, enemy, fight.items);
  assert.equal(trace.claspBlock, amount);
  await drag(p, card(assist), target(enemy), { verify: async () => {
    assert.match(await text(p, `${target('player')} [data-preview]`), new RegExp(`\\+${amount} (Block|格挡)`));
    await shot.capture(p, `${label}-clasp-${amount}`);
  } });
  const actual = await settle(p);
  assert.equal(actual.scene.combat.player.block, trace.player.blockAfter);
  assert.equal(actual.scene.sidecar.firstAttackUsed, true);
  assert.deepEqual(actual, step(fight, play(assist, enemy)));
}

function towerUICommand(state, action) {
  if (action.type === 'PLAY_CARD') {
    const { combat } = state.activeLeg.scene;
    const def = getCardDefinition(combat, combat.hand.find(card => card.id === action.cardInstanceId));
    return { ...action, targetId: def.targetMode === 'self' ? 'player' : action.targetId };
  }
  if (action.type !== 'VERB') return action;
  const { entityId, selection } = action;
  const id = action.verbId === 'duel' ? 'attack' : action.verbId;
  const result = resolveTowerVerb(state, id, entityId, id !== 'draft' && selection === null ? undefined : selection);
  return result.requiresConfirm || (id === 'draft' && selection != null) ? { ...result.command, confirmed: true } : result.command;
}

async function organic(p) {
  await install(p, null); await p.evaluate(() => history.replaceState(null, '', '#camp')); await reload(p, 'base'); await openPortal(p);
  assert.deepEqual(await writes(p), []);
  await p.evaluate(() => { const seed = document.querySelector('#worlds-seed'); seed.value = '0'; seed.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.tap(control('start-warrior')); await ready(p, 'base');
  const registered = await saved(p);
  await campStartKey(p, registered);
  assert.deepEqual(registered.actor, createTraveler({ seed: '0', campaignId: registered.campaignId }));

  // Keep the funded Chronicle and Marsh journey on the original traveler rules.
  let s = createTraveler({ seed: '0', campaignId: 'era-organic' });
  await install(p, towerEnvelopeFor(serializeTraveler(s)));
  await reload(p, 'base');
  assert.deepEqual(await saved(p), s);
  const stepTraveler = command => {
    s = sealTravelerLedgerPages(dispatchTraveler(s, { ...command, campaignId: s.campaignId, revision: s.revision })).state;
  };
  const depart = async (id, principal = 0) => {
    await embarkUI(p, id, principal);
    stepTraveler({ type: 'VERB', verbId: 'embark', entityId: id, confirmed: true,
      selection: { routeKind: 'chronicle', loadout: { ...newLoadout(), principal } } });
  };
  await depart('tower:21', 99);
  for (let n = 0; n < 160 && s.activeLeg; n++) {
    const tower = travelerTowerView(s);
    const action = towerPolicy(tower, { deliver: true });
    await ui(p, tower, action);
    stepTraveler(towerUICommand(tower, action));
  }
  assert.deepEqual(await settle(p), s);
  assert.equal(s.lastReturn.reason, 'deliver');
  assert.equal(s.stars.kiln, 4);
  await depart('side:marsh');
  const arrived = travelerTowerView(s);
  const admission = verb('select-node', 'marsh:3:1:0');
  await ui(p, arrived, admission);
  stepTraveler(towerUICommand(arrived, admission));
  assert.deepEqual(await settle(p), s);
  assert.equal(s.activeLeg.world, 'marsh');
  assert.equal(s.activeLeg.scene.entryHP, s.base.maxHP);
  await assertOtherSlots(p);
}

const data = checkpoints();
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { touchPoints: 2 });
try {
  const b = await p.newPage();
  const counters = [p, b].map(watch);
  for (const page of [p, b]) { await monitor(page); await navigate(page, '/worlds.html'); await page.until(() => !!document.querySelector('[data-arc="start"]')); }
  await organic(p);
  for (const [index, [width, height, lang]] of [[390, 844, 'en'], [390, 844, 'zh'], [350, 740, 'en'], [350, 740, 'zh']].entries()) {
    const label = `${width}x${height}-${lang === 'zh' ? 'zh-CN' : 'en'}`;
    for (const page of [p, b]) await viewport(page, width, height);
    await load(p, data.torg, lang); await checkButtons(p, height);
    assert.equal(await text(p, `${story} p`), currentEraEvent(data.torg).intro[lang === 'zh' ? 'zh-CN' : 'en']);
    for (const [id, glyph] of [['torg', 'player'], ['radio', 'observe']]) {
      assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('d'), `${target(id)} .emblem path`),
        icon(glyph).match(/ d="([^"]+)"/)[1]);
    }
    await shot.capture(p, `${label}-torg-intro`);
    await discover(p, data.torg, 'talk', 'torg', `${label}-torg-talk`, true);
    await discover(p, data.torg, 'observe', 'radio');
    await verifyJam(p, data, lang, label);
    await claspFight(p, index % 2 ? data.low : data.rival, lang, index % 2 ? 8 : 4, label, true);
    await load(p, data.daughterMap, lang);
    const hints = eraDoorHints(data.daughterMap);
    assert.equal(hints[0].hint, 'travel-pack');
    assert.deepEqual(await p.evaluate(() => Array.from(document.querySelectorAll('[data-node-type="event"]'), door =>
      [door.textContent.trim(), !!door.querySelector('svg')])), Array.from({ length: 4 }, (_, i) => [
        [...hints[0].id.split(':').slice(-2)].map(Number).reduce((r, c) => (r === 6 ? 2 : 0) + c) === i ?
          `?${lang === 'zh' ? '行囊' : 'travel pack'}` : '?', false]));
    await press(p, control(`select-node-${hints[0].id}`)); await ready(p, 'node');
    assert.deepEqual(await saved(p), data.daughter);
    await shot.capture(p, `${label}-wanderers`);
    if (index === 0) {
      const item = factionHeld(data.daughter, 'dwarven');
      const prepare = async p => { await openChoice(p, 'take-box'); await pick(p, item); };
      await prepare(p); await race(p, b, step(data.daughter, choice(data.daughter, 'take-box', { give: item })), confirm, prepare);
      assert.match(await text(p, story), /Guard/);
      const outcome = await text(p, story);
      await reload(p, 'outcome'); assert.equal(await text(p, story), outcome); assert.deepEqual(await announcements(p), []);
    }
    await load(p, data.monument, lang); await shot.capture(p, `${label}-monument`);
    if (width === 350) {
      await press(p, control('event-choices'));
      assert.equal(await p.evaluate(() => {
        const tile = document.querySelector('[data-control="buy-bearing"]');
        const { height, left, right } = tile.getBoundingClientRect();
        const price = tile.querySelector('.price').getBoundingClientRect();
        const glyph = tile.querySelector('.emblem svg').getBoundingClientRect();
        const visual = tile.querySelector('.card-visual').getBoundingClientRect();
        return height === 72 && glyph.height >= 30 && glyph.top >= visual.top && glyph.bottom <= visual.bottom &&
          price.left >= left && price.right <= right && (price.left >= glyph.right || price.bottom <= glyph.top);
      }), true, '72px cards keep the localized price and 30px icon distinct and unclipped');
    }
    const removal = data.monument.deck.filter(c => c.cardId === 'defend').slice(0, 2).map(c => c.id);
    await openChoice(p, 'strip-cards'); await pick(p, removal[0]);
    assert.ok(await has(p, control('era-pick-done'))); assert.equal(await has(p, control(`era-pick-${removal[0]}`)), false);
    await pick(p, removal[1]); assert.match(await text(p, content), /10 (HP|生命)/); await closeModal(p);
    assert.deepEqual(await writes(p), []);
    if (index === 0 || index === 1) {
      for (const [state, id] of [[data.heavyHand, 'heavy-memory'], [data.countdownHand, 'heavy-memory'],
        [data.hungover, 'hungover'], [data.hungoverOne, 'hungover']]) {
        // Bring the appropriate page forward if a large carried hand is paged.
        await load(p, state, lang);
        await showCard(p, curse(state, id).id);
        await inspectCountdown(p, state, lang, id, `${label}-${id}-${curse(state, id).combatsRemaining}`);
      }
    }
    if (index === 1) {
      await load(p, data.secondMap, lang);
      let s = data.secondMap;
      const admit = verb('select-node', eraReachable(s)[0].id);
      await ui(p, s, admit); s = step(s, admit);
      while (s.scene.kind === 'fight') {
        const action = eraFightAction(s), next = step(s, action);
        if (next.scene.kind !== 'fight') {
          assert.equal(action.type, 'PLAY_CARD');
          assert.equal(curse(s).combatsRemaining, 1); assert.equal(curse(next), undefined);
          const instance = s.scene.combat.hand.find(c => c.id === action.cardInstanceId);
          const hit = action.targetId ?? (getCardDefinition(s.scene.combat, instance).targetMode === 'all-enemies' ?
            s.scene.combat.enemies.find(enemy => enemy.hp > 0).id : 'player');
          await showCard(p, instance.id);
          await race(p, b, next, page => select(page, instance.id, hit), page => showCard(page, instance.id));
          break;
        }
        await ui(p, s, action); s = next;
      }
      assert.deepEqual(await announcements(p), ['倒计时结束，诅咒已从牌组移除。']);
      await reload(p, 'reward'); assert.equal(await text(p, live), ''); assert.deepEqual(await writes(p), []);
    }
    for (const state of [data.clinkerHand, data.construct]) {
      await load(p, state, lang);
      const id = cardInHand(state, 'frequency-jam').id;
      await showCard(p, id);
      assert.ok(await has(p, `${card(id)}[aria-disabled="true"]`));
      await press(p, card(id));
      assert.match(await text(p, '[data-stage-forecast]'), /No living, unstunned Furnace-kin target|没有存活且未眩晕的熔炉族目标/);
      for (const enemy of state.scene.combat.enemies) assert.equal(await p.evaluate(s => document.querySelector(s).dataset.dropState, target(enemy.id)), 'idle');
      assert.deepEqual(await writes(p), []);
    }
    await assertOtherSlots(p);
  }
  await load(p, data.refit, 'en');
  const attemptRefit = async () => {
    await openChoice(p, 'refit'); await pick(p, 'card-1');
    assert.match(await text(p, `${modal} h2`), /upgrade/);
    assert.equal(await has(p, control('era-pick-card-1')), false);
    await pick(p, 'card-2');
    assert.match(await text(p, content), /−60 G.*Remove Strike.*Strike → Strike\+/s);
  };
  const refitBytes = await raw(p);
  await attemptRefit(); await p.key('Escape'); await focus(p, control('refit'));
  assert.equal(await raw(p), refitBytes); assert.deepEqual(await writes(p), []);
  await attemptRefit(); await confirm(p); await ready(p, 'outcome');
  assert.deepEqual(await saved(p), step(data.refit, choice(data.refit, 'refit', { remove: ['card-1'], upgrade: ['card-2'] })));

  await load(p, data.trader, 'zh');
  await discover(p, data.trader, 'talk', 'torg', 'trader-long-talk');
  await discover(p, data.trader, 'observe', 'capture-drum');
  await openChoice(p, 'charity'); assert.equal(await text(p, content), '+30 金币');
  assert.equal(await text(p, `${control('charity')} .card-micro`), '+30 金币');
  assert.equal(await p.evaluate(s => document.querySelector(s).getAttribute('aria-disabled'), control('salvage')), 'true');
  await shot.capture(p, 'trader-charity'); await confirm(p); await ready(p, 'outcome');
  assert.deepEqual(await saved(p), step(data.trader, choice(data.trader, 'charity')));
  await load(p, data.chief, 'en');
  await shot.capture(p, 'chief-tech'); await openChoice(p, 'take-clasp');
  assert.match(await text(p, content), /−12 HP.*Steam Clasp/s); await closeModal(p);
  await load(p, data.chief, 'zh'); await press(p, control('event-choices'));
  assert.equal(await p.evaluate(() => {
    const tile = document.querySelector('[data-control="joint-trade"]');
    const priced = document.querySelector('[data-control="take-clasp"]').closest('.worlds-hand');
    return tile.getBoundingClientRect().height === 72 && priced.querySelectorAll('.card').length === 5;
  }), true);

  const districtCamp = await load(p, data.district, 'en');
  const districtRoot = await raw(p);
  assert.equal(districtCamp.origin.kind, 'carry6');
  assert.equal(districtCamp.origin.boundary.origin.kind, 'carry5');
  assert.deepEqual(districtCamp.origin.boundary.origin.boundary, data.district);
  assert.equal(districtCamp.base.treasury, data.district.gold);
  const districtRelic = districtCamp.base.vaultRelics.find(id => ordinaryEraRelic(id)?.faction === 'furnace-kin' && ordinaryEraRelic(id).rarity === 'common');
  assert.ok(districtRelic);
  await openPortal(p); await press(p, control('hamlet-destination-kiln:epilogue0'));
  await press(p, `${modal} input[name="relicIds"][value="${districtRelic}"]`);
  await p.evaluate(n => { document.querySelector('#hamlet-principal').value = n; }, Math.min(200, districtCamp.base.treasury));
  await press(p, control('hamlet-review')); await press(p, control('hamlet-depart')); await ready(p, 'district');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.era-addresses button').length), 4);
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-address-used="false"]').length), 4);
  assert.match(await text(p, control('next-floor')), /via F20 for the next floor/);
  assert.ok(await has(p, control('hamlet-recall')));
  await shot.capture(p, 'four-addresses');
  await press(p, control('items'));
  for (const id of [BOX, CLASP, RING]) assert.match(await text(p, `[data-inspector-stack*="${id}"]`), /(Dwarven|Furnace-kin) · Special/);
  await p.key('Escape'); await focus(p, control('items'));
  // Open the anvil and leave without using its service. Then enter the lab in the primary tab.
  await press(p, control('address-cold-anvil')); await p.settled();
  const anvil = await saved(p);
  await openChoice(p, 'anvil-rare');
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-control^="era-pick-"]').length), 3);
  assert.ok((await text(p, content)).includes('+')); await closeModal(p);
  const { rootDigest, chunkCount } = (await saved(p)).origin;
  const chunks = await Promise.all(Array.from({ length: chunkCount }, (_, i) => raw(p, travelerCarryKey(rootDigest, i))));
  assert.equal(chunks.join(''), districtRoot);
  assert.deepEqual(districtCamp.origin.boundary.origin.boundary.visits, data.district.visits);
  assert.deepEqual((await saved(p)).districtUses, {});
  await press(p, control('all-addresses')); await p.settled();
  await press(p, control('address-central-lab')); await p.settled();
  const lab = await saved(p);
  assert.deepEqual(lab.origin, anvil.origin);
  assert.deepEqual(lab.districtUses, anvil.districtUses);
  assert.equal(await text(p, '.climb-arrival .worlds-rating'), '0 ★ · Year +30');
  async function warning(id, pattern, picker) {
    const bytes = await raw(p), count = await writes(p);
    await openChoice(p, id);
    if (picker) await pick(p, picker);
    assert.match(await text(p, content), pattern);
    await shot.capture(p, `${id}-custody-warning`); await closeModal(p);
    assert.equal(await raw(p), bytes); assert.deepEqual(await writes(p), count);
  }
  await warning('ordinary-lab', /no longer hand it in here.*Give up/s, districtRelic);
  const decodedResult = await continuation(p, towerVerb('decode',
    currentTowerEvent(travelerTowerView(lab)).choices.find(c => c.id === 'decode').target));
  const decoded = decodedResult.state;
  await openChoice(p, 'decode');
  assert.match(await text(p, content), /Remove Frequency Jam.*Two distinct.*Senate/s);
  await race(p, b, decodedResult, confirm, page => openChoice(page, 'decode'));
  assert.equal(decoded.base.keepsakes.includes(BOX), false);
  assert.equal(decoded.activeLeg.deck.some(c => c.cardId === 'frequency-jam'), false);
  assert.equal(decoded.base.vaultRelics.filter(id => LAB_RARES.includes(id)).length, 2);
  assert.match(await text(p, story), /hissing gives way to voices/);
  await shot.capture(p, 'lab-decode-outcome');
  await reload(p, 'district'); assert.deepEqual(await writes(p), []);
  assert.match(await text(p, story), /hissing gives way to voices/);
  await press(p, control('all-addresses')); await p.settled();
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-address-used="true"]').length), 1);
  await press(p, control('address-junk-shop')); await p.settled();
  const junk = await saved(p);
  assert.ok(resolveTowerVerb(travelerTowerView(junk), 'observe', 'ironback-statue').hostility.length);
  await discover(p, travelerTowerView(junk), 'observe', 'ironback-statue'); await discover(p, travelerTowerView(junk), 'talk', 'young-shopkeeper', 'junk-prior-hostility');
  await warning('shop-uncommon', /Copper Ring.*no longer hand it in here/s);
  const memorialResult = await continuation(p, towerVerb('return-ring',
    currentTowerEvent(travelerTowerView(junk)).choices.find(c => c.id === 'return-ring').target));
  const memorial = memorialResult.state;
  await openChoice(p, 'return-ring');
  await race(p, b, memorialResult, confirm, page => openChoice(page, 'return-ring'));
  assert.equal(memorial.base.keepsakes.includes(RING), false);
  assert.ok(RING_RARES.every(id => memorial.base.vaultRelics.includes(id)));
  assert.equal(memorial.activeLeg.hp, memorial.base.maxHP);
  assert.match(await text(p, story), /Seven does not move/);
  await shot.capture(p, 'junk-ring-outcome');
  await press(p, control('all-addresses')); await p.settled();
  assert.match(await text(p, '.era-seat'), /Tapes decoded.*Permanent Furnace-kin seat/s);
  await shot.capture(p, 'district-senate-seat');
  await press(p, control('items'));
  for (const id of [...LAB_RARES, ...RING_RARES].filter(id => memorial.base.vaultRelics.includes(id))) {
    const badge = `${id === 'last-bearing' ? 'Furnace-kin' : 'Dwarven'} · Rare`;
    assert.ok((await text(p, `[data-inspector-stack*="${id}"]`)).includes(badge));
  }
  assert.ok(await has(p, '[data-card-category="cargo"][data-inspector-stack*="furnace-cipher-log"]:not([data-rarity])'));
  await shot.capture(p, 'district-reserved-rares'); await p.key('Escape');
  const { legId, reason } = quoteReturn(travelerTowerView(await saved(p)));
  const returned = await continuation(p, { type: 'RETURN', legId, reason, confirmed: true });
  await press(p, control('next-floor')); await waitModal(p);
  assert.match(await text(p, content), /Peaceful visit complete/);
  await press(p, control('hamlet-confirm-return')); await ready(p, 'base');
  assert.deepEqual(await saved(p), returned.state);
  await embarkUI(p, 'side:marsh'); await ready(p, 'junction');
  assert.equal((await saved(p)).activeLeg.world, 'marsh');

  for (const [state, star, lang] of [[data.upper, 4, 'en'], [data.upper5, 5, 'zh']]) {
    await load(p, state, lang);
    await openPortal(p);
    assert.ok((await text(p, control('hamlet-destination-tower:21'))).includes(`${star} ★ · ${lang === 'zh' ? '叛军补给线' : 'Rebel Supply Route'}`));
    assert.ok(await has(p, `${control('hamlet-destination-side:marsh')}:enabled`));
    await closePortal(p);
    await embarkUI(p);
    assert.equal(await text(p, '.worlds-rating'), `${star} ★ · ${lang === 'zh' ? '补给线' : 'Supply'}`);
    assert.ok(await p.evaluate(() => {
      const node = document.querySelector('.worlds-rating');
      const range = document.createRange(); range.selectNodeContents(node);
      const [ink, wrap] = range.getClientRects(), badge = node.getBoundingClientRect();
      return ink && !wrap && ink.left > badge.left && ink.right < badge.right && ink.top > badge.top && ink.bottom < badge.bottom;
    }), 'the carried route rating remains compact and unclipped');
    await shot.capture(p, `supply-${star}-junction`);
  }
  await load(p, data.supply, 'en');
  assert.equal(await text(p, '.climb-arrival .worlds-rating'), '4 ★ · Supply');
  await shot.capture(p, 'supply-intro');
  await load(p, data.lastDelivery, 'zh');
  await select(p, 'deliver', 'crown-anvil'); await waitModal(p);
  assert.match(await text(p, content), /5 ★.*叛军补给线.*6 ★.*新序确立/s);
  await confirm(p); await ready(p, 'base'); assert.deepEqual(await saved(p), data.order);
  await openPortal(p);
  assert.equal(await has(p, '[data-destination="preview"], [data-destination="tower:27"]'), false);
  assert.match(await text(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'), /F24 潮根渡/);
  await closePortal(p);
  const { state: newOrder } = await departure(p, 'kiln:epilogue6');
  await embarkUI(p, 'kiln:epilogue6');
  assert.deepEqual(await saved(p), newOrder);
  assert.equal(await has(p, card('attack')), false);
  assert.ok(await has(p, `${control('next-floor')}:enabled`));
  await shot.capture(p, 'new-order');
  await discover(p, travelerTowerView(newOrder), 'talk', 'keeper');

  const reversed = await load(p, data.reversed, 'en');
  const principal = Math.min(reversed.base.treasury, 200);
  const expectedTransit = await departure(p, 'tower:21', principal);
  await embarkUI(p, 'tower:21', principal);
  assert.deepEqual(await saved(p), expectedTransit.state);
  const transit = travelerTowerView(expectedTransit.state);
  const quote = towerQuotes(transit).deliver;
  assert.equal(quote.freight, eraQuotes(data.reversed).deliver.freight);
  assert.equal(quote.freight, 30);
  await select(p, 'attack', 'colossus'); await waitModal(p);
  assert.match(await text(p, content), /3 ★.*2 ★.*no loot/s); await closeModal(p);
  await select(p, 'deliver', 'crown-anvil'); await waitModal(p);
  assert.match(await text(p, content), new RegExp(`30 G freight \\+ ${quote.gold} G tribute = ${quote.total} G total`)); await closeModal(p);
  await openChoice(p, 'freight'); assert.match(await text(p, content), /30 G/);
  const { state: freight } = await continuation(p, towerVerb('freight', quote.itemId));
  await confirm(p); await ready(p, 'junction');
  assert.deepEqual(await saved(p), freight);
  assert.equal(await has(p, control('freight')), false);
  assert.equal(await has(p, control('goods')), false);

  await load(p, data.firstDraft, 'en');
  assert.ok(await has(p, control('skip-travel-marsh')));
  await openChoice(p, 'skip-travel-marsh'); await closeModal(p);
  assert.deepEqual(await writes(p), []);
  await openChoice(p, 'skip-travel-marsh'); await confirm(p); await ready(p, 'base');
  assert.deepEqual(await saved(p), step(data.firstDraft, verb('skip-travel', 'marsh')));
  await openPortal(p);
  assert.match(await text(p, '.portal-body'), /Continue your Kiln history.*2 ★.*Year \+10.*Side-Route · Glass Marsh/s);
  await shot.capture(p, 'base-unlocked-f22');

  await load(p, data.marshEndpoint, 'en');
  await select(p, 'deliver', 'prism-socket'); await waitModal(p);
  assert.match(await text(p, content), /unlock the F23 preview/);
  await confirm(p); await ready(p, 'base');
  const marshStop = await saved(p);
  assert.equal(marshStop.schema, 'worlds/5', 'the historical writer publishes its own boundary');
  assert.ok(eraDestinations(marshStop).includes('preview'));
  await openPortal(p);
  assert.ok(await has(p, '[data-destination="side:marsh"]'));
  assert.equal(await has(p, '[data-destination="preview"], [data-destination="tower:27"], [data-destination="tower:24"]'), false,
    'a Marsh clear alone does not open F24');
  await shot.capture(p, 'carried-marsh-stop');
  await closePortal(p);
  const nextMarsh = await departure(p, 'side:marsh');
  await embarkUI(p, 'side:marsh'); await ready(p, 'junction');
  assert.deepEqual(await saved(p), nextMarsh.state);
  assert.equal(races, 4);
  for (const page of [p, b]) { await assertOtherSlots(page); assert.deepEqual(page.errors, []); }
  await assetCount(); await shot.finish();
  console.log(`Worlds era: 4 locale/viewport combinations, 4 coordinated two-tab races, strict 0px pre-release delta, organic F21→F22, ${counters.reduce((sum, count) => sum + count(), 0)} allowed requests, 111 WebPs across both ledgers, zero Chromium errors (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} catch (error) {
  if (p.errors.length) console.error(JSON.stringify(p.errors, null, 2));
  throw error;
} finally { await p.close(); }
