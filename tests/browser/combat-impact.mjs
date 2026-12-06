// CHROMIUM_BIN=/path/to/chromium node tests/browser/combat-impact.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchWithOutcome } from '../../src/engine/run.js';
import { serializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { openChromium } from './chromium.mjs';
import { card, control, dimensions, rcInput, target } from './rc-input.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
const external = path => {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshot directory must be external');
};
async function physicalPath(path) {
  try { return await realpath(path); }
  catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return join(await physicalPath(dirname(path)), relative(dirname(path), path));
  }
}
if (out) { external(out); external(await physicalPath(out)); await mkdir(out, { recursive: true }); }
const { states, normal } = proportionsFixtures();
const fixture = (scenario = 'strike') => {
  const state = structuredClone(states.combat);
  const cleave = { id: `card-${state.nextCardId++}`, cardId: 'cleave', upgraded: false };
  state.deck.push(cleave);
  const { combat } = state;
  combat.hand[2] = cleave;
  combat.drawPile.push(normal[2]);
  combat.player.block = 0;
  combat.player.statuses = {};
  const node = state.graph.nodes.find(node => node.id === state.currentNodeId);
  const encounter = state.registry.find(pack => pack.floor === state.floor).pools.enemies.normal.find(e => e.id === node.contentId);
  for (const [index, enemy] of combat.enemies.entries()) {
    enemy.hp = Math.min(enemy.maxHp, 28);
    enemy.block = 0;
    enemy.statuses = {};
    if (scenario === 'turn' || scenario === 'defeat') {
      const effects = index === 1 ? [{ type: 'status', status: 'strength', amount: 1 }] :
        [{ type: 'attack', amount: index === 0 ? 4 : 6 }];
      const intent = { type: index === 1 ? 'buff' : 'attack', name: encounter.enemies[index].intents[0].name, effects };
      enemy.definition.intents = encounter.enemies[index].intents = [intent];
      enemy.intentIndex = 0;
    }
  }
  if (scenario === 'kill' || scenario === 'recenter') combat.enemies[1].hp = 3;
  if (scenario === 'kill') combat.enemies[0].hp = combat.enemies[2].hp = 0;
  if (scenario === 'blocked') combat.enemies[1].block = 8;
  if (scenario === 'defeat') state.player.hp = combat.player.hp = 3;
  if (scenario === 'burn') {
    combat.hand[2] = { id: `temp-${combat.nextTempId++}`, cardId: 'cinder-burn', upgraded: false };
    combat.drawPile.push(cleave);
  }
  return { state, cleave };
};
const play = (id, targetId) => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId });
const end = { type: 'END_TURN' };
const host = '.impact-fx';
const fx = selector => `${host} ${selector}`;
const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until } = browser;
const input = await rcInput(browser);
const { checked, tap, point, pointer } = input;
const frame = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const media = reduced => command('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
});
const idle = () => evaluate(sel => ({ nodes: document.querySelector(sel).childElementCount,
  animations: document.getAnimations().filter(a => a.effect.target.closest(`${sel}, .actor-face`)).length }), host);
const clean = async () => assert.deepEqual(await idle(), { nodes: 0, animations: 0 });

async function load(state, locale) {
  let envelope;
  assert.ok(saveRun({ setItem: (_, value) => { envelope = value; } }, state, []));
  await evaluate((key, raw, lang, locale) => {
    localStorage.setItem(key, raw);
    localStorage.setItem(lang, locale);
    window.reloading = true;
  }, SAVE_KEY, envelope, LOCALE_KEY, locale);
  await command('Page.reload');
  await until((sel, locale) => !window.reloading && document.querySelector(sel) && document.documentElement.lang === locale &&
    !document.querySelector('#game[data-save-pending]'), host, locale === 'zh' ? 'zh-CN' : 'en');
  await evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('#game img')].map(image => image.decode().catch(() => {})));
  });
  await frame();
  await clean();
  await evaluate(sel => {
    const matches = node => node.closest(`${sel}, .actor-face`);
    const animate = Element.prototype.animate;
    // Pin the actual WAAPI tracks before the compositor's first sample. Tests
    // can inspect exact contact keyframes and capture the real page at a known time.
    window.fxHandles = [];
    Element.prototype.animate = function (...args) {
      const handle = animate.apply(this, args);
      if (matches(this)) {
        window.fxHandles.push(handle);
        if (!window.fxNatural) { handle.pause(); handle.currentTime = 0; }
      }
      return handle;
    };
    window.writes = [];
    new MutationObserver(records => window.writes.push(...records.map(r => r.target.textContent)))
      .observe(document.querySelector('.outcome-status'), { childList: true });
    window.focuses = [];
    document.addEventListener('focusin', e => window.focuses.push(e.target.tagName));
  }, host);
}
const timeline = ms => evaluate(ms => {
  for (const handle of window.fxHandles) if (handle.playState !== 'idle') handle.currentTime = ms;
}, ms);
const boxes = () => evaluate(() => Object.fromEntries([...document.querySelectorAll('.hand [data-card-id], .stage [data-target-id]')]
  .map(el => { const r = el.getBoundingClientRect(); return [el.dataset.cardId ?? el.dataset.targetId, [r.left, r.top, r.width, r.height]]; })));
const rectFor = selector => evaluate(sel => {
  const { left, top, width, height } = document.querySelector(sel).getBoundingClientRect();
  return [left, top, width, height];
}, selector);
const pillInfo = () => evaluate(sel => [...document.querySelectorAll(sel)].map(node => {
  const { left, top, width, height } = node.getBoundingClientRect();
  const { color, fontSize, fontWeight, fontVariantNumeric, backgroundColor, opacity, transform } = getComputedStyle(node);
  return { text: node.textContent, rect: [left, top, width, height], color, fontSize, fontWeight, fontVariantNumeric,
    backgroundColor, opacity: +opacity, transform, icons: node.querySelectorAll('svg').length };
}), fx('.impact-pill'));
function anchored(rect, tile, stage) {
  const [x, y, w, h] = rect;
  const [tx, ty, tw, th] = tile;
  const [sx, sy, sw, sh] = stage;
  const near = (a, b) => Math.abs(a - b) < .08;
  assert.ok(near(x + w / 2, tx + tw / 2), `column center: ${rect}, ${tile}`);
  assert.ok(near(y + h / 2, ty + th / 3), `tile upper third: ${rect}, ${tile}`);
  assert.ok(x >= Math.max(tx, sx) && x + w <= Math.min(tx + tw, sx + sw) &&
    y >= Math.max(ty, sy) && y + h <= Math.min(ty + th, sy + sh), `popup outside visible tile: ${rect}, ${tile}, ${stage}`);
}
function metrics(pill, dense, color = 'rgb(255, 172, 161)') {
  assert.equal(pill.fontSize, dense ? '16px' : '18px');
  assert.equal(pill.fontWeight, '800');
  assert.equal(pill.fontVariantNumeric, 'tabular-nums');
  assert.equal(pill.backgroundColor, 'rgb(23, 24, 32)');
  assert.equal(pill.color, color);
  assert.equal(pill.icons, 1);
}
const tracks = () => evaluate(() => window.fxHandles.filter(a => a.playState !== 'idle').map(a => ({
  actor: a.effect.target.closest('.actor')?.dataset.targetId, className: a.effect.target.className,
  duration: a.effect.getTiming().duration, delay: a.effect.getTiming().delay,
  frames: a.effect.getKeyframes().map(({ computedOffset, transform, opacity }) => ({ offset: computedOffset, transform, opacity })),
})));
const translate = value => value.match(/[-\d.]+(?=px)/g)?.map(Number) ?? [0, 0];
function towards(value, from, to, distance) {
  const [x, y] = translate(value);
  const dx = to[0] + to[2] / 2 - from[0] - from[2] / 2;
  const dy = to[1] + to[3] / 2 - from[1] - from[3] / 2;
  const length = Math.hypot(dx, dy);
  assert.ok(Math.abs(x - distance * dx / length) < .0001 && Math.abs(y - distance * dy / length) < .0001,
    `motion ${value} does not point from ${from} to ${to}`);
}
const assertHost = () => evaluate(sel => {
  const host = document.querySelector(sel);
  return host.parentElement.id === 'game' && document.querySelectorAll(sel).length === 1 &&
    host.getAttribute('aria-hidden') === 'true' && getComputedStyle(host).overflow === 'hidden' &&
    +getComputedStyle(host).zIndex < +getComputedStyle(document.querySelector('.targeting-arrow')).zIndex &&
    !host.querySelector('button, a, [tabindex], [id], [data-target-id], [data-card-id], [aria-live]') &&
    [...host.querySelectorAll('*'), host].every(node => getComputedStyle(node).pointerEvents === 'none') &&
    !document.querySelector('.actor[data-feedback]') &&
    [...document.querySelectorAll('.actor')].every(actor => !actor.getAnimations().length && getComputedStyle(actor).transform === 'none');
}, host);

async function drag(id, victim, { active = false } = {}) {
  const before = await boxes();
  const from = await point(card(id));
  const to = await point(target(victim));
  await pointer('touch', 'down', from);
  await pointer('touch', 'move', to);
  assert.equal(await evaluate(sel => document.querySelector(sel).dataset.armed, card(id)), 'true');
  assert.deepEqual(await boxes(), before, '0.00 px unrounded shift before release');
  assert.equal((await idle()).nodes > 0, active, 'preview must not create or clear the running batch');
  await pointer('touch', 'up', to);
}
async function checkPublished(state, command) {
  const next = dispatchWithOutcome(state, command).state;
  assert.equal((await input.read()).envelope.snapshot, serializeState(next));
  return next;
}
async function scenario(name, locale, reduced, screenshot) {
  const { state, cleave } = fixture(name);
  await load(state, locale);
  const old = await boxes();
  const oldBattle = await rectFor('.battlefield');
  const victim = 'enemy-2';
  const id = (name === 'aoe' ? cleave : normal[0]).id;
  await checked(1, () => name === 'turn' ? tap(control('end-turn')) : drag(id, victim), name);
  const next = await checkPublished(state, name === 'turn' ? end : play(id, name === 'aoe' ? null : victim));
  const resting = await boxes();
  await timeline(90);
  const pills = await pillInfo();
  const motion = await tracks();
  assert.ok(await assertHost());
  assert.deepEqual(await boxes(), resting, 'post-commit targets moved from their new resting layout');
  const expected = name === 'turn' ? ['−10'] : name === 'aoe' ? ['−7', '−7', '−7'] :
    ['kill', 'recenter'].includes(name) ? ['−3'] : name === 'blocked' ? [locale === 'zh' ? '格挡' : 'Blocked'] : ['−6'];
  assert.deepEqual(pills.map(p => p.text), expected);
  const actorIds = name === 'turn' ? ['player'] : name === 'aoe' ? ['enemy-1', victim, 'enemy-3'] : [victim];
  for (const [i, pill] of pills.entries()) {
    const tile = actorIds[i];
    anchored(pill.rect, resting[tile] ?? old[tile], oldBattle);
    metrics(pill, name !== 'kill', name === 'blocked' ? 'rgb(185, 226, 255)' : undefined);
    assert.equal(pill.opacity, 1);
  }
  if (reduced) {
    assert.equal(motion.length, pills.length);
    for (const animation of motion) {
      assert.equal(animation.delay, 0);
      assert.equal(animation.duration, 300);
      assert.deepEqual(animation.frames.map(f => f.offset), [0, 40 / 300, 220 / 300, 1]);
      assert.ok(animation.frames.every(f => f.transform === undefined));
    }
    await timeline(270);
    const fading = await pillInfo();
    fading.forEach((pill, i) => {
      assert.deepEqual(pill.rect, pills[i].rect);
      assert.equal(pill.transform, 'none');
      assert.ok(pill.opacity > 0 && pill.opacity < 1);
    });
  } else {
    const face = actor => motion.find(a => a.actor === actor);
    const pillTracks = motion.filter(a => a.className.includes('impact-pill'));
    for (const pill of pillTracks) {
      assert.equal(pill.duration, 420);
      assert.deepEqual(pill.frames.map(f => f.offset), [0, 160 / 420, 1]);
      assert.deepEqual(translate(pill.frames.at(-1).transform), [-10]);
    }
    if (name === 'turn') {
      assert.equal(face('enemy-2'), undefined);
      for (const [i, foe] of ['enemy-1', 'enemy-3'].entries()) {
        const { duration, frames } = face(foe);
        assert.equal(duration, 150 + i * 100);
        const contact = frames.find(f => f.offset === (60 + i * 100) / duration);
        assert.ok(contact);
        towards(contact.transform, resting[foe], resting.player, 7);
      }
      assert.equal(face('player').frames.filter(f => f.transform !== 'translate(0px, 0px)').length, 2);
      assert.equal(motion.filter(a => a.className === 'impact-tint').length, 1);
    } else {
      if (name === 'kill') {
        assert.deepEqual(motion.map(track => track.className).sort(), ['impact-pill', 'impact-silhouette'],
          'Reward must not get a leftover hero overlay');
      } else {
        const actor = face('player');
        assert.equal(actor.duration, 150);
        assert.equal(actor.frames[1].offset, .4);
        if (name === 'aoe') assert.equal(actor.frames[1].transform, 'translate(0px, -8px)');
        else towards(actor.frames[1].transform, resting.player, resting[victim] ?? old[victim], 8);
      }
      for (const foe of actorIds) {
        if (resting[foe]) towards(face(foe).frames[1].transform, resting.player, resting[foe], 3);
        else {
          const silhouette = motion.find(a => a.className === 'impact-silhouette' && a.frames[1].transform === undefined);
          assert.equal(silhouette.duration + silhouette.delay, 150);
          assert.deepEqual(await rectFor(`${fx('.impact-silhouette')}[data-kind="damage"]`), old[foe]);
        }
      }
    }
    if (screenshot && out) await browser.shot(join(out, `${locale}-390x844-${name}.png`));
  }
  if (name === 'kill') {
    assert.equal(next.phase, 'reward');
    await point(target('reward'));
    assert.equal(await input.present(target(victim)), false);
    assert.equal(await evaluate(() => window.writes.length), 0, 'no added announcement for an ordinary kill');
    await checked(1, async () => { await tap(card('skip-reward')); await tap(target('reward')); }, 'use Reward while impact is active');
    await clean();
  }
  if (name === 'recenter') {
    assert.notDeepEqual(resting['enemy-3'], old['enemy-3']);
    const focus = await evaluate(() => document.activeElement.tagName);
    assert.equal(await evaluate(() => window.writes.length), 0);
    const second = normal[3].id;
    await checked(1, () => drag(second, 'enemy-3', { active: true }), 'hit-test and play a surviving target while FX is active');
    await checkPublished(next, play(second, 'enemy-3'));
    await timeline(90);
    assert.deepEqual((await pillInfo()).map(p => p.text), ['−6'], 'replace the previous batch');
    assert.equal(await evaluate(() => document.activeElement.tagName), focus);
    assert.equal(await evaluate(() => window.writes.length), 0, 'no extra SR announcement for ordinary hits');
    assert.ok(await evaluate(() => window.focuses.every(tag => tag === 'H1')), 'FX must never focus an element');
  }
}

async function lifecycle() {
  await media(false);
  const { state } = fixture('strike');
  await load(state, 'en');
  // Stress one persistent host in a single document. Use the rendered keyboard
  // activation path to avoid running the real-pointer matrix 105 more times.
  const runStress = async start => evaluate(async ({ strike, victim, host, start }) => {
    const q = s => document.querySelector(s);
    const click = s => { const node = q(s); if (!node) throw Error(`Missing: ${s}`); node.click(); };
    const initial = q(host);
    const game = q('#game');
    const settled = () => {
      if (!game.hasAttribute('data-save-pending')) return;
      return new Promise(resolve => {
        const observer = new MutationObserver(() => {
          if (game.hasAttribute('data-save-pending')) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(game, { attributes: true, attributeFilter: ['data-save-pending'] });
      });
    };
    let batchListenerAdds = 0;
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (...args) {
      batchListenerAdds++;
      return add.apply(this, args);
    };
    const play = id => { click(`.hand [data-card-id="${id}"]`); click(`[data-target-id="${victim}"]`); };
    for (let i = start; i < start + 15; i++) {
      const mark = window.fxHandles.length;
      const id = i === 0 ? strike : q('.hand [data-card-type="attack"]')?.dataset.cardId;
      if (!id) throw Error(`No strike on retry ${i}`);
      play(id);
      await settled();
      if (!initial.childElementCount) throw Error(`No FX on cycle ${i}`);
      click('[data-control="settings"]');
      if (initial.childElementCount) throw Error('FX still present under settings');
      click('[data-setting="retry"]');
      click('[data-setting="confirm"]');
      await settled();
      if (q('.bands').dataset.phase !== 'blessing') throw Error('Retry did not publish');
      click('.hand [data-card-id="kiln-tithe"]');
      click('[data-target-id="altar"]');
      await settled();
      click('[data-target-id="f21-r1-n0"]');
      await settled();
      if (initial !== q(host) || initial.childElementCount || document.getAnimations().some(a => a.effect.target.closest(`${host}, .actor-face`)) ||
        window.fxHandles.slice(mark).some(a => a.oncancel || a.onfinish || a.playState !== 'idle')) throw Error(`Leak on cycle ${i}`);
    }
    EventTarget.prototype.addEventListener = add;
    return batchListenerAdds;
  }, { strike: normal[0].id, victim: 'enemy-2', host, start });
  for (let i = 0; i < 105; i += 15) assert.equal(await runStress(i), 0, `batch listeners on cycles ${i + 1}–${i + 15}`);
  await clean();

  async function start() {
    await load(state, 'en');
    await checked(1, () => drag(normal[0].id, 'enemy-2'), 'lifecycle strike');
    assert.ok((await idle()).nodes);
  }
  for (const event of ['scroll', 'visibilitychange', 'resize', 'motion', 'inspector', 'finish', 'cancel']) {
    await start();
    if (event === 'motion') { await media(true); await frame(); await media(false); }
    else if (event === 'inspector') await tap(control('deck'));
    else await evaluate(event => {
      if (event === 'finish' || event === 'cancel') window.fxHandles.forEach(handle => handle[event]());
      else (event === 'scroll' ? document.querySelector('.stage-content') : event === 'resize' ? window : document)
        .dispatchEvent(new Event(event));
    }, event);
    await frame();
    await clean();
    assert.ok(await evaluate(() => window.fxHandles.every(a => !a.oncancel && !a.onfinish)));
  }

  const defeat = fixture('defeat').state;
  await load(defeat, 'en');
  const old = await boxes();
  const oldBattle = await rectFor('.battlefield');
  await checked(1, () => tap(control('end-turn')), 'fatal End Turn');
  assert.equal((await checkPublished(defeat, end)).phase, 'defeat');
  await timeline(90);
  const [fatalPill] = await pillInfo();
  assert.equal(fatalPill.text, '−3');
  anchored(fatalPill.rect, old.player, oldBattle);
  const defeatTracks = await tracks();
  assert.deepEqual(defeatTracks.map(track => track.className).sort(), ['impact-pill impact-small', 'impact-silhouette']);
  assert.deepEqual(await rectFor(fx('.impact-silhouette')), old.player);
  await point(target('base'));

  await load(states.combat, 'en');
  const curse = await point(card(normal[2].id));
  await checked(0, async () => {
    await pointer('touch', 'down', curse);
    await pointer('touch', 'move', await point(target('enemy-2')));
    await pointer('touch', 'up', await point(target('enemy-2')));
  }, 'rejected curse');
  await clean();

  await load(state, 'en');
  await evaluate(() => { window.fxNatural = true; });
  await checked(1, () => drag(normal[0].id, 'enemy-2'), 'natural finish');
  assert.ok((await idle()).nodes);
  await until(sel => !document.querySelector(sel).childElementCount, host);
  await clean();
  assert.ok(await evaluate(() => window.fxHandles.every(a => !a.oncancel && !a.onfinish)));

  const burn = fixture('burn').state;
  await load(burn, 'en');
  await checked(1, () => tap(control('end-turn')), 'End Turn with a sourced outcome');
  await checkPublished(burn, end);
  assert.equal(await evaluate(() => window.writes.length), 1, 'preserve one existing polite announcement');

  // Hold the real transaction after its localStorage write. The new save is
  // visible on disk, but neither the battlefield update nor FX may publish yet.
  await load(state, 'en');
  const strike = normal[0].id;
  await evaluate(key => {
    const transaction = IDBDatabase.prototype.transaction;
    const set = Storage.prototype.setItem;
    let turn;
    IDBDatabase.prototype.transaction = function (store, mode, ...options) {
      const tx = transaction.call(this, store, mode, ...options);
      if (this.name === 'sgstory.save-coordinator' && store === 'slots' && mode === 'readwrite') turn = tx;
      return tx;
    };
    Storage.prototype.setItem = function (name, value) {
      set.call(this, name, value);
      if (this !== localStorage || name !== key || !turn) return;
      IDBDatabase.prototype.transaction = transaction;
      Storage.prototype.setItem = set;
      const slots = turn.objectStore('slots');
      const hold = () => { slots.get('test-hold-impact').onsuccess = hold; };
      hold();
      window.abortImpactWrite = () => turn.abort();
    };
  }, SAVE_KEY);
  await drag(strike, 'enemy-2');
  await until(() => !!window.abortImpactWrite && !!document.querySelector('#game[data-save-pending]'));
  const saved = dispatchWithOutcome(state, play(strike, 'enemy-2')).state;
  assert.equal((await input.read()).envelope.snapshot, serializeState(saved));
  assert.ok(await input.present(card(strike)), 'keep the old battlefield during the write');
  await clean();
  await evaluate(() => window.abortImpactWrite());
  await browser.settled();
  assert.ok(await input.present('.save-conflict[open]'));
  assert.ok(await input.present(card(strike)), 'an aborted write must not publish');
  await clean();

  // A stale baseline is unpublished. An ordinary write failure before any
  // durable change, on the other hand, still allows memory-only play.
  await load(state, 'en');
  await evaluate(key => localStorage.removeItem(key), SAVE_KEY);
  await drag(strike, 'enemy-2');
  await browser.settled();
  assert.ok(await input.present('.save-conflict[open]'));
  await clean();
  await load(state, 'en');
  const raw = (await input.read()).raw;
  await evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) { if (name === key) throw new Error('storage failure'); set.call(this, name, value); };
  }, SAVE_KEY);
  await drag(strike, 'enemy-2');
  await browser.settled();
  assert.equal((await input.read()).raw, raw);
  assert.deepEqual((await pillInfo()).map(p => p.text), ['−6']);
  assert.equal(await input.present(card(normal[0].id)), false, 'memory-only play must publish');
  console.log('105 play/interrupt/reset cycles; finish/cancel, modal, resize, scroll, visibility, motion and R3 publication passed.');
}

try {
  await command('Page.navigate', { url: browser.url });
  await input.phase('base');
  for (const [width, height] of [[390, 844], [390, 700], [350, 740]]) {
    await dimensions(browser, width, height);
    for (const locale of ['zh', 'en']) {
      for (const reduced of [false, true]) {
        await media(reduced);
        for (const name of ['strike', 'kill', 'aoe', 'turn', 'recenter', 'blocked']) {
          await scenario(name, locale, reduced, width === 390 && height === 844 && ['strike', 'kill', 'aoe', 'turn'].includes(name));
        }
      }
      console.log(`${locale === 'zh' ? 'zh-CN' : locale} ${width}×${height}: six scenarios × normal/reduced, unrounded hit-rect shift 0.00 px.`);
    }
  }
  await lifecycle();
  assert.deepEqual(browser.errors, [], 'Chromium errors');
  console.log('Zero Chromium console/page/network errors.');
} finally {
  await browser.close();
}
