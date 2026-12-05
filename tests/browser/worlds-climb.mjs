// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-climb.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { climbAction, fightAction } from '../fixtures/world-climb-policy.js';
import { climbReward, climbStock, createClimb, dispatchWorldsV4, resolveClimbVerb } from '../../src/engine/world-climb.js';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { generateClimbMap } from '../../src/engine/world-climb-map.js';
import { climbRelic } from '../../src/worlds/climb-relics.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/worlds-climb-storage.js';
import { assetCount, assertOtherSlots, card, closeModal, control, encode, install, live, modal, monitor, navigate,
  playFightAction, press, raw, ready, reload, saved, shots, target, text, viewport, waitModal, watch, writes } from './worlds.mjs';

const clock = performance.now();
const shot = await shots('climb');
const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
const phase = state => state.scene.kind === 'fight' ? 'combat' : state.scene.kind;
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId, ...(selection !== undefined && { selection }) });
const apply = (state, action) => dispatchWorldsV4(state, { ...action, campaignId: state.campaignId, revision: state.revision,
  ...(action.type === 'VERB' && { confirmed: true }) });
const rngGraph = (state, world = state.scene.world) => generateClimbMap(state.seed, world, CLIMB_EVENTS).rows;
const routeNode = (s, row, find = () => true) => rngGraph(s)[row - 1].find(find).id;
const choose = (p, id) => press(p, control(`select-node-${id}`));
const confirm = p => press(p, `${modal} ${control('confirm-verb')}`);
const after = async p => { await p.settled(); return saved(p); };
const select = async (p, id, targetId) => { await press(p, card(id)); await press(p, target(targetId)); };
const story = '.climb-story';
const announcement = lang => lang === 'zh' ? '你终于清醒了。醉酒已移除。' : 'Your head clears. Hungover left your deck.';
const curseText = (lang, n) => lang === 'zh' ? `不可打出 · 还剩${n}战` : `Unplayable · ${n} ${n === 1 ? 'fight' : 'fights'} left`;
const waitFocus = (p, selector) => p.until(sel => document.activeElement?.matches(sel), selector);
const has = (p, selector) => p.evaluate(sel => !!document.querySelector(sel), selector);
const curse = s => s.deck.find(c => c.cardId === 'hungover');
const node = (s, r, filter) => apply(s, verb('select-node', routeNode(s, r, filter)));
const forge = ({ seed = 5, heroId = 'warrior', id }) => createClimb({ seed, heroId, campaignId: id.toLowerCase() });
const requireVictory = (s, action) => {
  const next = apply(s, action);
  assert.notEqual(next.scene.kind, 'base', `policy defeated on ${s.scene.world}:${s.scene.r}`);
  return next;
};
function runUntil(s, stop, policy, limit = 330) {
  for (let i = 0; !stop(s) && i < limit; i++) s = requireVictory(s, policy(s));
  assert.ok(stop(s), `checkpoint not reached: ${s.seed}/${s.scene.kind}/${s.scene.r}`);
  return s;
}
function lastAction(s) {
  for (let i = 0; i < 80; i++) {
    assert.equal(s.scene.kind, 'fight');
    const action = fightAction(s);
    const next = requireVictory(s, action);
    if (next.scene.kind !== 'fight') return { state: s, action, next };
    s = next;
  }
  throw new Error('No last combat action');
}
function afterDraft(s, chooseCard = () => null) {
  const { next } = lastAction(s);
  return apply(next, verb('draft', null, chooseCard(climbReward(next))));
}
function preTorg(id, { seed = 5, heroId = 'warrior', elite = false } = {}) {
  const start = apply(forge({ seed, heroId, id }), verb('enter'));
  const one = afterDraft(node(start, 1), offers => offers.includes('backstab') ? 'backstab' : null);
  return afterDraft(node(one, 2, entry => entry.type === (elite ? 'elite' : 'normal')),
    offers => offers.includes('backstab') ? 'backstab' : null);
}
function torg(s) { return routeNode(s, 3, n => n.contentId === 'researcher'); }
let stamp = 0, races = 0, requests = 0, publications = 0;
async function load(p, state, lang, expected = phase(state)) {
  const bytes = encode(state, `12-23-34-${++stamp}`);
  await install(p, bytes, lang);
  await reload(p, expected);
  assert.equal(await raw(p), bytes);
  assert.deepEqual(await writes(p), []);
  assert.equal(await p.evaluate(() => document.documentElement.lang), lang === 'zh' ? 'zh-CN' : 'en');
  return state;
}

async function race(p, b, expected, act, prepare = async () => {}) {
  const bytes = await raw(p);
  await reload(b);
  assert.deepEqual(await writes(b), []);
  await prepare(b);
  assert.deepEqual(await writes(b), [], 'losing tab picker/dialog does not write');
  const countWrites = async page => (await writes(page)).filter(entry => entry[0] === 'storage' && entry[1] === 'setItem').length;
  const primaryWrites = await countWrites(p);
  const metaWrites = async page => (await writes(page)).filter(entry => entry[0] === 'idb' && entry[1] === 'put').length;
  const primaryMeta = await metaWrites(p);
  await holdAdmission(b);
  await observeTurns(p, false, WORLDS_SAVE_KEY);
  await observeTurns(b, false, WORLDS_SAVE_KEY);
  for (const page of [p, b]) {
    await act(page);
    await page.until(() => window.race.queued >= 1 && document.querySelector('#game[data-save-pending]'));
  }
  assert.equal(await raw(p), bytes, 'both real tabs are blocked on admission');
  await b.evaluate(() => { window.releaseAdmission = true; });
  await Promise.all([p.settled(), b.settled()]);
  assert.equal(await p.evaluate(() => window.race.queued), 1, 'primary tab queued its commit directly, without reopening the slot');
  assert.equal(await countWrites(p), primaryWrites + 1);
  assert.equal(await countWrites(b), 0);
  assert.equal(await metaWrites(p), primaryMeta + 1);
  assert.equal(await metaWrites(b), 0);
  assert.deepEqual(await saved(p), expected);
  assert.deepEqual(await b.evaluate(() => window.announcements), []);
  await waitFocus(b, '[data-reload-save]');
  await b.key('Escape');
  assert.ok(await has(b, '.save-conflict[open]'));
  await reload(b, undefined, true);
  assert.deepEqual(await writes(b), []);
  assert.equal(await raw(p), await raw(b));
  await assertOtherSlots(p); await assertOtherSlots(b);
  races++; publications++;
}

async function checkGeometry(p, height, lang) {
  const geometry = () => p.evaluate(() => [...document.querySelectorAll('.bands :is(button, .climb-story, .climb-story-heading, .worlds-targets, .worlds-forecast)')]
    .map(node => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }));
  const baseline = await geometry();
  assert.deepEqual(await p.evaluate(() => {
    const boxes = [...document.querySelector('.bands').children].map(c => c.getBoundingClientRect());
    const scene = document.querySelector('.climb-story');
    return [[...boxes].map(b => b.height), boxes.slice(1).map((b, i) => b.top - boxes[i].bottom),
      scene.getBoundingClientRect().height, getComputedStyle(scene).fontSize, getComputedStyle(scene).lineHeight,
      scene.tabIndex, scene.getAttribute('role'), scene.querySelectorAll('p').length];
  }), [[54, 32, height - 402, 92, 150, 44], [6, 6, 6, 6, 6], height - 510, '16px', '24px', 0, 'region', 2]);
  await p.evaluate(() => { document.querySelector('.climb-story').scrollTop = 200; });
  assert.deepEqual(await geometry(), baseline, 'story scroll moved hit rectangles');
  if (height === 740 && lang === 'en') assert.ok(await p.evaluate(() => document.querySelector('.climb-story').scrollTop > 0));
  return geometry;
}

async function dragAttack(p, victim, shotName, hp = 44) {
  const selectors = [card('attack'), target(victim)];
  const points = await p.evaluate(selectors => selectors.map(sel => {
    const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }), selectors);
  const rectangles = () => p.evaluate(() => [...document.querySelectorAll('.bands :is(button, .climb-story-heading, .climb-story, .worlds-forecast)')]
    .map(node => node.getBoundingClientRect().toJSON()));
  const frame = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  const baseline = await rectangles();
  const move = (type, touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  await move('touchStart', [points[0]]);
  await frame(); assert.deepEqual(await rectangles(), baseline);
  for (const ratio of [.28, .57, .9, 1]) {
    await move('touchMove', [{ x: points[0].x + ratio * (points[1].x - points[0].x), y: points[0].y + ratio * (points[1].y - points[0].y) }]);
    await frame(); assert.deepEqual(await rectangles(), baseline, 'pre-release hit-rect delta must equal 0.00px');
  }
  assert.equal(await p.evaluate(() => {
    const svg = document.querySelector('.climb-aim');
    const curve = svg.querySelector('.arrow-curve');
    if (getComputedStyle(svg).display === 'none' || getComputedStyle(curve).stroke !== 'rgb(255, 219, 133)' ||
        !curve.getAttribute('d')?.includes('C') || !curve.getAttribute('marker-end')) return false;
    const bounds = svg.getBoundingClientRect();
    const obstacles = [...document.querySelectorAll('.climb-story-heading, .climb-story, .worlds-forecast, .worlds-target')]
      .map(node => node.getBoundingClientRect());
    for (let i = 0; i <= 100; i++) {
      const { x, y } = curve.getPointAtLength(i / 100 * curve.getTotalLength());
      if (obstacles.some(box => x + bounds.left >= box.left && x + bounds.left <= box.right &&
          y + bounds.top >= box.top && y + bounds.top <= box.bottom)) return false;
    }
    return true;
  }), true, 'Bezier is visible and avoids the story, heading, forecast, and hit zones');
  assert.ok((await text(p, '[data-forecast-lane="narrative"]')).includes(String(hp)));
  if (shotName) await shot.capture(p, shotName);
  await move('touchEnd', []);
  await waitModal(p);
}

async function readerAndDiscovery(p) {
  const bytes = await raw(p), count = await writes(p);
  await p.tap(control('read-story'));
  await waitFocus(p, '.climb-reader');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.climb-reader p')].map(node => node.textContent)),
    await p.evaluate(() => [...document.querySelectorAll('.climb-story p')].map(node => node.textContent)));
  await p.key('Tab'); await waitFocus(p, `${modal} ${control('close-sheet')}`);
  await p.key('Tab'); await waitFocus(p, '.climb-reader');
  await p.key('Escape'); await waitFocus(p, control('read-story'));
  for (const [action, hit] of [['talk', 'torg'], ['observe', 'radio']]) {
    await select(p, action, hit); await waitModal(p); await closeModal(p);
    await waitFocus(p, card(action));
  }
  await press(p, control('items'));
  assert.ok(await has(p, '.inspector[open]'));
  await p.key('Escape'); await waitFocus(p, control('items'));
  await select(p, 'attack', 'torg'); await waitModal(p);
  assert.match(await text(p, `${modal} .drawer-content`), /24/);
  await closeModal(p);
  assert.deepEqual(await writes(p), count);
  assert.equal(await raw(p), bytes);
}

async function tradePicker(p, tier, input, outputPattern, capture) {
  if (!(await has(p, control(`trade-${tier}`)))) await press(p, control('offer-parts'));
  const before = await writes(p);
  await p.tap(control(`trade-${tier}`));
  await waitModal(p);
  assert.match(await text(p, `${modal} .drawer-content`), /\d/);
  await waitFocus(p, control(`climb-pick-${input}`));
  if (capture) await shot.capture(p, capture);
  await p.tap(control(`climb-pick-${input}`));
  assert.match(await text(p, `${modal} .drawer-content`), outputPattern);
  assert.deepEqual(await writes(p), before);
}
async function outcomeMap(p) {
  const bytes = await raw(p), count = await writes(p);
  await press(p, control('continue-outcome'));
  await ready(p, 'map');
  await waitFocus(p, '[data-node-status="reachable"]');
  assert.equal(await raw(p), bytes);
  assert.deepEqual(await writes(p), count);
}

async function finishLive(p, initial, { finish = true, inspectHand } = {}) {
  for (let state = initial, i = 0; i < 80; i++) {
    if (inspectHand) await inspectHand(state.scene.combat.hand);
    const action = fightAction(state);
    const expected = requireVictory(state, action);
    if (!finish && expected.scene.kind !== 'fight') return { state, action, expected };
    await playFightAction(p, state, action);
    const actual = await saved(p);
    assert.deepEqual(actual, expected);
    if (actual.scene.kind !== 'fight') return actual;
    state = actual;
  }
  throw new Error('Live combat did not resolve');
}

async function fightClick(p, state, action) {
  if (action.type === 'END_TURN') return press(p, control('end-turn'));
  const hit = action.targetId ?? 'player';
  await select(p, action.cardInstanceId, hit);
}

async function drinkRoute(p, b, map, lang, name, raceClear, raceDraft) {
  await load(p, map, lang);
  await choose(p, torg(map)); await ready(p, 'node');
  await select(p, 'share-a-drink', 'torg');
  assert.match(await text(p, `${modal} .drawer-content`), /150/);
  await confirm(p); await ready(p, 'outcome');
  const drank = await saved(p);
  assert.equal(drank.gold, map.gold + 150);
  assert.equal(curse(drank).combatsRemaining, 2);
  assert.match(await text(p, story), lang === 'zh' ? /醉酒/ : /Hungover/);
  await shot.capture(p, `${name}-drink-outcome`);
  await outcomeMap(p);
  await choose(p, 'kiln:4:0'); await ready(p, 'node');
  const buy = async (group, slot, price) => {
    const bytes = await raw(p);
    await press(p, control(group));
    const el = control(`buy-${slot}`);
    assert.match(await text(p, `${el} .price`), new RegExp(`${price}`));
    assert.equal(await raw(p), bytes);
    await press(p, el); await waitModal(p);
    assert.match(await text(p, `${modal} .drawer-content`), new RegExp(`${price}`));
  };
  await buy('goods', 'good', 30);
  await confirm(p); await p.settled();
  assert.ok(await has(p, `${control('buy-good')}[aria-disabled="true"]`));
  await press(p, control('back'));
  const stock = climbStock(await saved(p));
  for (const [group, type, prices] of [['cards', 'card', [50, 75, 140]], ['relics', 'relic', [80, 125, 200]]]) {
    await press(p, control(group));
    const offers = stock.filter(offer => offer.kind === type);
    for (const offer of offers) {
      assert.ok(prices.includes(offer.price));
      assert.match(await text(p, `${control(`buy-${offer.slot}`)} .price`), new RegExp(`${offer.price}`));
    }
    if (group === 'relics') await shot.capture(p, `${name}-shop-subhand`);
    await press(p, control('back'));
  }
  await press(p, control('pass')); await ready(p, 'map');
  await choose(p, 'kiln:5:0'); await ready(p, 'combat');
  const first = await saved(p);
  assert.equal(curse(first).combatsRemaining, 2);
  await press(p, control('settings')); await press(p, control('extract-combat')); await ready(p, 'base');
  assert.equal(curse(await saved(p)).combatsRemaining, 2);
  await press(p, control('enter')); await ready(p, 'map');
  await choose(p, 'kiln:5:0'); await ready(p, 'combat');
  let state = await saved(p);
  const instanceId = curse(state).id;
  let showedCurse = false;
  async function inspectCurse(n, capture = false) {
    await press(p, control('deck'));
    const tile = `.inspector[open] [data-inspector-stack*="hungover"]`;
    assert.equal(await text(p, `${tile} .inspector-micro`), curseText(lang, n));
    await press(p, tile);
    assert.equal(await text(p, '.inspector-detail .inspector-facts dd'), curseText(lang, n));
    assert.equal((await text(p, '.inspector-detail')).split(curseText(lang, n)).length, 2, 'detail shows the countdown once');
    if (capture) await shot.capture(p, `${name}-hungover-inspector`);
    await press(p, '.inspector[open] [data-testid="close-drawer"]'); await waitFocus(p, control('deck'));
  }
  async function assertCurseTile(n) {
    const tile = card(instanceId);
    assert.equal(await text(p, `${tile} .card-micro`), curseText(lang, n));
    assert.equal((await text(p, tile)).split(curseText(lang, n)).length, 2, 'combat tile shows the countdown once');
    assert.ok(await has(p, `${tile}[aria-disabled="true"]`));
  }
  for (let i = 0; state.scene.kind === 'fight' && i < 80; i++) {
    if (!showedCurse && state.scene.combat.hand.some(c => c.id === instanceId)) {
      await assertCurseTile(2);
      await shot.capture(p, `${name}-hungover-hand`);
      const changes = await writes(p);
      await inspectCurse(2, true);
      assert.deepEqual(await writes(p), changes);
      showedCurse = true;
    }
    const action = fightAction(state);
    await playFightAction(p, state, action);
    state = await saved(p);
    assert.notEqual(state.scene.kind, 'base');
  }
  assert.ok(showedCurse);
  assert.equal(curse(state).combatsRemaining, 1);
  await inspectCurse(1);
  const offer = climbReward(state);
  assert.equal(offer.length, 3);
  for (const id of offer) {
    const selector = control(id);
    for (const feature of ['.art', '.rarity-type', '.card-rule', '.cost']) assert.ok(await has(p, `${selector} ${feature}`));
    assert.match(await p.evaluate(s => document.querySelector(s).getAttribute('aria-label'), selector), lang === 'zh' ? /职业|异界/ : /Class|World/);
  }
  await shot.capture(p, `${name}-draft`);
  if (raceDraft) await race(p, b, apply(state, verb('draft', null, offer[0])), page => press(page, control(offer[0])));
  else {
    await press(p, control('skip-draft')); await ready(p, 'map');
    assert.deepEqual(await saved(p), apply(state, verb('draft', null, null)));
  }
  await choose(p, 'kiln:6:0'); await ready(p, 'node');
  await press(p, control('pass')); await ready(p, 'outcome'); await outcomeMap(p);
  await choose(p, 'kiln:7:0'); await ready(p, 'combat');
  const current = await saved(p);
  assert.equal(curse(current).combatsRemaining, 1);
  let showedFinalTick = false;
  const remainder = await finishLive(p, current, { finish: !raceClear, async inspectHand(hand) {
    if (!showedFinalTick && hand.some(c => c.id === instanceId)) {
      await assertCurseTile(1);
      showedFinalTick = true;
    }
  } });
  assert.ok(showedFinalTick, 'the second resolved fight showed the one-fight countdown');
  if (raceClear) {
    assert.ok(curse(remainder.state));
    await race(p, b, remainder.expected, page => fightClick(page, remainder.state, remainder.action));
  }
  assert.equal(curse(await saved(p)), undefined);
  assert.equal(await text(p, live), announcement(lang));
  assert.equal(await text(p, '.notice'), announcement(lang));
  assert.deepEqual(await p.evaluate(() => window.announcements.filter(Boolean)), [announcement(lang)]);
  await reload(p, 'reward');
  assert.equal(await text(p, live), '');
  assert.deepEqual(await writes(p), []);
  await press(p, control('skip-draft')); await ready(p, 'map');
  await choose(p, 'kiln:8:0'); await ready(p, 'node');
  let rest = await saved(p);
  const heal = resolveClimbVerb(rest, 'rest', null, null).params.heal;
  assert.match(await text(p, `${control('heal')} .card-micro`), new RegExp(`\\+${heal}`));
  await press(p, control('heal'));
  assert.match(await text(p, `${modal} .drawer-content`), new RegExp(`\\+${heal}`));
  await closeModal(p);
  await press(p, control('upgrade')); await waitModal(p);
  assert.match(await text(p, `${modal} .drawer-content`), /→/);
  await shot.capture(p, `${name}-rest-upgrade`);
  await press(p, control('climb-pick-card-1'));
  assert.match(await text(p, `${modal} .drawer-content`), /→/);
  await confirm(p); await ready(p, 'map');
  assert.deepEqual(await saved(p), apply(rest, verb('rest', null, 'card-1')));
}

async function rivals(p, lang, name, id) {
  const start = preTorg(id, { seed: 805, heroId: 'rogue', elite: true });
  assert.ok(start.deck.some(c => c.cardId === 'backstab'), 'legal draft supplied an Innate');
  const early = apply(start, verb('select-node', torg(start)));
  const shop = node(apply(early, verb('pass')), 4);
  const map = afterDraft(node(apply(shop, verb('pass')), 5));
  const rival = node(map, 6, n => n.contentId === 'two-hands');
  const allied = node(map, 6, n => n.contentId === 'two-aprons');
  for (const [index, id] of ['shelter-guard', 'valve-keeper'].entries()) {
    await load(p, rival, lang, 'node');
    if (!index) {
      await press(p, control('event-choices'));
      assert.ok(await has(p, control('back')));
      await press(p, control('back'));
      await dragAttack(p, id, `${name}-rival-attack-drag`);
    } else { await select(p, 'attack', id); await waitModal(p); }
    const sheet = await text(p, `${modal} .drawer-content`);
    assert.match(sheet, /44/); assert.match(sheet, /10/); assert.match(sheet, /0 (?:HP|生命)/);
    assert.equal(await raw(p), encode(rival, JSON.parse(await raw(p)).revision));
    await confirm(p); await ready(p, 'combat');
    const fight = await saved(p);
    assert.equal(fight.scene.combat.enemies.length, 1);
    assert.equal(fight.scene.combat.enemies[0].definition.id, id);
    assert.equal(fight.scene.combat.turn, 1);
    assert.ok(fight.scene.combat.hand[0].id.startsWith('assist-'));
    assert.equal(fight.scene.combat.hand[1].cardId, 'backstab');
    assert.match(await text(p, `.hand ${card(fight.scene.combat.hand[0].id)}`), lang === 'zh' ? /助阵·仅本战/ : /Ally · This battle/);
    if (!index) await shot.capture(p, `${name}-rival-ally-opening`);
    else {
      const finished = await finishLive(p, fight);
      assert.equal(finished.scene.kind, 'map');
      await ready(p, 'outcome');
      const ending = await text(p, story);
      assert.match(ending, lang === 'zh' ? /守卫撑住阀轮/ : /Guard braces the wheel/);
      await reload(p, 'outcome');
      assert.equal(await text(p, story), ending);
      assert.deepEqual(await writes(p), []);
    }
  }
  await load(p, allied, lang, 'node');
  const opponent = await p.evaluate(() => document.querySelector('.worlds-targets [data-target-id]').dataset.targetId);
  await select(p, 'attack', opponent); await waitModal(p);
  assert.match(await text(p, `${modal} .drawer-content`), /26.*36.*62/s);
  await confirm(p); await ready(p, 'combat');
  const fight = await saved(p);
  assert.deepEqual(fight.scene.combat.enemies.map(e => e.maxHp), [26, 36]);
  assert.equal(fight.scene.combat.hand.some(c => c.id.startsWith('assist-')), false);
  await shot.capture(p, `${name}-allied-combat`);
}

async function liveCommand(p, state, action) {
  if (action.type !== 'VERB') return playFightAction(p, state, action);
  const { verbId, entityId, selection } = action;
  if (verbId === 'select-node') await choose(p, entityId);
  else if (verbId === 'draft') await press(p, control(selection ?? 'skip-draft'));
  else if (verbId.startsWith('trade-')) {
    await tradePicker(p, verbId.slice(6), selection, /×[12]/);
    await confirm(p);
  } else if (verbId === 'rest') {
    await press(p, control(selection ? 'upgrade' : 'heal'));
    if (selection) await press(p, control(`climb-pick-${selection}`));
    await confirm(p);
  } else if (verbId === 'buy') {
    const stock = climbStock(state).find(entry => entry.slot === entityId);
    await press(p, control(({ good: 'goods', card: 'cards', relic: 'relics' })[stock.kind]));
    await press(p, control(`buy-${entityId}`)); await confirm(p);
    await p.settled(); await press(p, control('back'));
  } else if (['attack', 'deliver'].includes(verbId)) {
    await select(p, verbId, entityId); await confirm(p);
  } else await press(p, control(verbId));
  await p.settled();
  if (await has(p, control('continue-outcome'))) await outcomeMap(p);
}

function fullPolicy(state) {
  const { kind, r, world } = state.scene;
  if (kind === 'map' && world === 'kiln' && state.floors.kiln.rows.length === 2) return verb('select-node', torg(state));
  if (kind === 'node' && world === 'kiln' && r === 3) {
    return verb('trade-common', 'torg', state.items.find(id => climbRelic(id)?.rarity === 'common'));
  }
  if (kind === 'node' && [3, 6].includes(r)) return verb('pass');
  return climbAction(state, { deliver: world === 'marsh', tradeTiers: [], events: CLIMB_EVENTS });
}

async function passage(p, lang, name, id, full) {
  let state = forge({ id });
  if (!full) state = runUntil(state, s => s.scene.kind === 'stop' && s.scene.world === 'kiln', fullPolicy);
  await load(p, state, lang);
  const seen = new Set();
  for (let i = 0; state.scene.kind !== 'previewBoundary' && i < 250; i++) {
    const { kind, world, r } = state.scene;
    if (kind === 'stop') {
      assert.ok(!(await has(p, card('attack'))));
      if (world === 'kiln') {
        assert.match(await text(p, '.worlds-rating'), /0 ★/);
        assert.match(await text(p, story), lang === 'zh' ? /留了一席/ : /Senate/);
        await shot.capture(p, `${name}-f21-senate`);
      } else assert.match(await text(p, '.worlds-rating'), /6 ★/);
    }
    if (world === 'marsh' && kind === 'map' && !seen.has(world)) {
      seen.add(world);
      assert.equal(state.hp, 80);
      await shot.capture(p, `${name}-f22-map`);
    }
    if (kind === 'node' && [10, 11].includes(r)) {
      const quotes = await text(p, '.climb-quotes');
      assert.match(quotes, world === 'kiln' ? /78.*50/s : /107.*30/s);
      if (world === 'kiln' && r === 11) assert.match(quotes, lang === 'zh' ? /缺少/ : /Missing/);
    }
    const action = fullPolicy(state);
    const expected = requireVictory(state, action);
    await liveCommand(p, state, action);
    state = await saved(p);
    assert.deepEqual(state, expected);
  }
  assert.equal(state.scene.kind, 'previewBoundary');
  assert.deepEqual(state.chaosByWorld, { kiln: 0, marsh: 6 });
  assert.match(await text(p, 'h1'), lang === 'zh' ? /预览/ : /Preview/);
  await shot.capture(p, `${name}-f23-threshold`);
}

async function emptyShop(p, lang, id) {
  const policy = s => {
    const { world, kind, r } = s.scene;
    if (kind === 'map' && world === 'marsh' && s.floors.marsh.rows.length === 2) {
      return verb('select-node', routeNode(s, 3, n => n.contentId === 'sunken-case'));
    }
    if (kind === 'node' && world === 'marsh' && r === 3) return verb('recover-knot', 'case');
    return climbAction(s, { deliver: true, events: CLIMB_EVENTS });
  };
  const event = runUntil(forge({ id, seed: 9 }), s => s.scene.kind === 'node' && s.scene.world === 'marsh' && s.scene.r === 3, policy);
  await load(p, event, lang);
  assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-hand button').length), 4);
  assert.equal(await p.evaluate(() => {
    const price = document.querySelector('[data-control="buy-glass"] .price').getBoundingClientRect();
    const icon = document.querySelector('[data-control="buy-glass"] .emblem svg').getBoundingClientRect();
    const art = document.querySelector('[data-control="buy-glass"] .art').getBoundingClientRect();
    return icon.height >= 30 && icon.top >= art.top && icon.bottom <= art.bottom &&
      (price.left >= icon.right || price.bottom <= icon.top);
  }), true, '72px cards keep the price clear of the unclipped 30px icon');
  const state = runUntil(event, s => s.scene.world === 'marsh' && s.scene.r === 4, policy);
  await load(p, state, lang);
  await press(p, control('relics'));
  assert.match(await text(p, control('buy-relic-a')), lang === 'zh' ? /空缺/ : /Empty/);
  assert.ok(await has(p, `${control('buy-relic-a')}[aria-disabled="true"]`));
  assert.equal(await has(p, `${control('buy-relic-a')} .price`), false);
  await press(p, control('buy-relic-a'));
  assert.equal(await has(p, modal), false);
  await press(p, control('back')); await press(p, control('goods'));
  assert.match(await text(p, `${control('buy-good')} .price`), /20/);
  assert.deepEqual(await writes(p), []);
}

try {
  const p = browser, b = await browser.newPage();
  const counters = [p, b].map(watch);
  for (const page of [p, b]) { await monitor(page); await navigate(page); await ready(page, 'brief'); assert.deepEqual(await writes(page), []); }
  await p.evaluate(() => {
    const seed = document.querySelector('#worlds-seed');
    seed.value = 'climb-live-start'; seed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.tap(control('start-warrior')); await ready(p, 'base');
  const fresh = await saved(p);
  assert.deepEqual(fresh, createClimb({ seed: 'climb-live-start', campaignId: fresh.campaignId }));
  let combinations = 0;
  for (const [width, height, lang] of [[390, 844, 'en'], [390, 844, 'zh'], [350, 740, 'en'], [350, 740, 'zh']]) {
    const name = `${width}x${height}-${lang === 'zh' ? 'zh-CN' : 'en'}`;
    for (const page of [p, b]) await viewport(page, width, height);
    const map = preTorg(`torg-${name}`, combinations === 1 ? { seed: 257, heroId: 'rogue', elite: true } : {});
    await load(p, map, lang);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.climb-route li')].map(row => row.querySelectorAll('[data-node-id]').length)),
      [1, 2, 2, 1, 1, 2, 2, 1, 1, 1, 1]);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-node-type="event"]')]
      .map(door => [door.textContent.trim(), door.childElementCount, Boolean(door.querySelector('svg'))])),
    Array.from({ length: 4 }, () => ['?', 1, false]));
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-node-status="reachable"]').length), 2);
    await shot.capture(p, `${name}-f21-map`);
    await choose(p, torg(map)); await ready(p, 'node');
    const state = await saved(p);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.worlds-hand button')].map(n => n.dataset.control ?? n.dataset.cardId)),
      ['offer-parts', 'share-a-drink', 'talk', 'observe', 'attack']);
    assert.equal(await p.evaluate(() => document.querySelectorAll('[role="tab"]').length), 0);
    const geometry = await checkGeometry(p, height, lang);
    const atStart = await geometry();
    await select(p, 'talk', 'torg'); await closeModal(p);
    assert.deepEqual(await geometry(), atStart);
    await dragAttack(p, 'torg', null, 24);
    await closeModal(p);
    assert.deepEqual(await geometry(), atStart);
    await p.evaluate(() => { document.querySelector('.climb-story').scrollTop = 0; });
    await shot.capture(p, `${name}-torg`);
    await readerAndDiscovery(p);
    await press(p, control('offer-parts'));
    assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-hand button').length), 4);
    assert.match(await text(p, `${control('trade-rare')} .card-micro`), /×2/);
    assert.ok(await has(p, `${control('trade-uncommon')}[aria-disabled="true"]`));
    await press(p, control('trade-uncommon'));
    assert.match(await text(p, '[data-forecast-lane="mechanics"]'), lang === 'zh' ? /熔炉族/ : /Furnace-kin/);
    await shot.capture(p, `${name}-torg-offer-parts`);
    const tier = combinations === 1 ? 'rare' : 'common';
    const input = state.items.find(id => climbRelic(id).rarity === tier);
    const expected = apply(state, verb(`trade-${tier}`, 'torg', input));
    const pattern = lang === 'zh' ? /随机未拥有.*×[12]/ : /Random unowned.*×[12]/;
    const newlyOwned = expected.items.filter(id => !state.items.includes(id) && climbRelic(id));
    await tradePicker(p, tier, input, pattern, `${name}-torg-sacrifice`);
    const prize = relic => climbRelic(relic).name[lang === 'zh' ? 'zh-CN' : 'en'];
    for (const id of newlyOwned) assert.ok(!(await text(p, `${modal} .drawer-content`)).includes(prize(id)));
    if (combinations === 0) await race(p, b, expected, confirm, page => tradePicker(page, tier, input, pattern));
    else { await confirm(p); await ready(p, 'outcome'); }
    assert.deepEqual(await saved(p), expected);
    const outcome = await text(p, story);
    assert.match(outcome, lang === 'zh' ? /破译铜片/ : /Decoded Brass Strip/);
    for (const id of newlyOwned) assert.ok(outcome.includes(prize(id)));
    if (lang === 'zh') assert.doesNotMatch(outcome, /[a-z]{2}/i);
    await shot.capture(p, `${name}-torg-exchange-outcome`);
    const bytes = await raw(p);
    await reload(p, 'outcome');
    assert.equal(await raw(p), bytes);
    assert.equal(await text(p, story), outcome);
    assert.deepEqual(await writes(p), []);
    await press(p, control('items'));
    const relicTile = '.inspector[open] [data-card-category="relic"]';
    const badge = lang === 'zh' ? /矮人 · (罕见|稀有)/ : /Dwarven · (Uncommon|Rare)/;
    assert.match(await text(p, relicTile), badge);
    assert.ok(await has(p, '.inspector [data-card-category="cargo"]:not([data-rarity])'));
    await shot.capture(p, `${name}-item-badges`);
    await press(p, relicTile);
    assert.match(await text(p, '.inspector-detail .inspector-pills'), badge);
    assert.match(await text(p, '.inspector-detail .inspector-hook'), /\d/);
    await press(p, '.inspector[open] [data-testid="close-drawer"]'); await waitFocus(p, control('items'));
    await outcomeMap(p);
    if (combinations === 1) {
      const opening = apply(forge({ id: `last-hit-${name}` }), verb('enter'));
      await load(p, opening, lang);
      // Play up to the last hit so the primary tab already owns an open slot.
      // Its commit, not a slot open, must be first in the admission queue.
      await choose(p, routeNode(opening, 1));
      await ready(p, 'combat');
      const last = await finishLive(p, await saved(p), { finish: false });
      assert.equal(last.action.type, 'PLAY_CARD');
      await race(p, b, last.expected, page => fightClick(page, last.state, last.action));
    }
    await drinkRoute(p, b, map, lang, name, combinations === 3, combinations === 2);
    await rivals(p, lang, name, `rivals-${name}`);
    await emptyShop(p, lang, `empty-${name}`);
    await passage(p, lang, name, `passage-${name}`, combinations === 0);
    await assertOtherSlots(p); await assertOtherSlots(b);
    combinations++;
  }
  for (const page of [p, b]) assert.deepEqual(page.errors, []);
  requests = counters.reduce((sum, count) => sum + count(), 0);
  await assetCount(); await shot.finish();
  assert.equal(races, 4);
  console.log(`Worlds climb: ${combinations} locale/viewport journeys, ${races} two-tab races (${publications} durable publications), 0.00px pre-release shift, ${requests} allowed requests, 107 WebPs, no Chromium errors (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); }
