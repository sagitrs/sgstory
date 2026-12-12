// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/battle-stage-motion.mjs [--audit-only /external/dir]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { closeModal, control, install, monitor, navigate, pauseTravelerArt, press, reload, viewport, waitTravelerArt, writes } from './worlds.mjs';
import { comparison, mountStageFixture, sizes, locales, stageCase } from '../fixtures/battle-stage.mjs';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { at, embark, loadoutFor, start, until } from '../fixtures/tower-policy.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { COMBAT_PACE_KEY as KEY } from '../../src/ui/combat-pace.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';

const clock = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 2 && args[0] === '--audit-only', 'Expected --audit-only /external/dir');
let dir, head, tree;
if (args.length) {
  const checkout = await realpath(git('rev-parse', '--show-toplevel'));
  const path = resolve(args[1]);
  const external = candidate => {
    const rel = relative(checkout, candidate);
    assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Audit output must be outside the checkout');
  };
  external(path);
  for (let parent = path; ; parent = dirname(parent)) {
    try { external(resolve(await realpath(parent), relative(parent, path))); break; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  assert.equal(git('status', '--porcelain'), '', 'Audit requires a clean committed checkout');
  head = git('rev-parse', 'HEAD');
  tree = git('rev-parse', 'HEAD^{tree}');
  await mkdir(path, { recursive: true });
  dir = await realpath(path);
  external(dir);
}
const origin = await portalOrigin();
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
const hero = '.hero .standee';
const strike = { type: 'PLAY_CARD', cardInstanceId: 'card-1', targetId: 'enemy-1' };
const defend = { type: 'PLAY_CARD', cardInstanceId: 'card-2', targetId: 'player' };
const cleave = { type: 'PLAY_CARD', cardInstanceId: 'card-3', targetId: null };
const end = { type: 'END_TURN' };
const media = reduced => p.command('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
});
const frames = () => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const touch = (type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
async function cancelAim() {
  await touch('touchCancel');
  await p.until(() => !document.querySelector('[data-stage-aiming]'));
}
const point = selector => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);
const artReady = () => waitTravelerArt(p, hero, 'traveler-male-warrior');
const rects = () => p.evaluate(() => [...document.querySelectorAll('.battle-stage :is(.actor, .actor-face, .standee, [data-stage-aim])')]
  .map(node => node.getBoundingClientRect().toJSON()));
const idleTracks = () => p.evaluate(() => document.querySelector('.battlefield').getAnimations({ subtree: true })
  .filter(track => track instanceof CSSAnimation && track.animationName.startsWith('stage-breathe-'))
  .map(track => ({ name: track.animationName, target: track.effect.target.tagName, state: track.playState,
    delay: track.effect.getTiming().delay, duration: track.effect.getTiming().duration, time: track.currentTime })));
const inventory = () => p.evaluate(() => ({ nodes: document.querySelector('.impact-fx').childElementCount,
  impactAnimations: document.getAnimations().filter(track => track.effect.target.closest('.actor, .impact-fx') &&
    !(track instanceof CSSAnimation && track.animationName.startsWith('stage-breathe-'))).length }));
const clean = { nodes: 0, impactAnimations: 0 };
const settle = () => p.until(() => !document.querySelector('.impact-fx > *') &&
  document.getAnimations().every(track => track instanceof CSSAnimation));
const shiftMessage = '0.00px unrounded shift on .actor, .actor-face, .standee and [data-stage-aim]';

let instance = 0;
async function mount(lang, foes, motion = 'normal', pace) {
  const query = `?motion=${++instance}`;
  await navigate(p, `/tests/fixtures/battle-stage.html${query}`);
  await p.until(query => location.search === query && document.readyState === 'complete', query);
  const config = stageCase(lang, foes, 5);
  // Exercise mirror composition alongside both Acts' authored SVGs in the audit.
  if (foes === 3) config.formation = { ...config.formation,
    enemies: [...config.formation.enemies.slice(0, 2), stageCase(lang, 1, 5).formation.enemies[0]] };
  await p.evaluate(mountStageFixture, { ...config, motion, pace });
}

function pin(time, idle = false, action, redraw = true) {
  if (action) {
    window.stageFixture.commit(action, redraw);
    window.pinnedImpact = document.getAnimations().filter(track => !(track instanceof CSSAnimation));
  }
  const idleTracks = idle ? document.getAnimations().filter(track => track instanceof CSSAnimation) : [];
  for (const track of [...idleTracks, ...(window.pinnedImpact ?? [])]) {
    track.pause();
    track.currentTime = track instanceof CSSAnimation ? 0 : time;
  }
}
const commit = (action, time) => p.evaluate(pin, time, false, action);
const pinAt = time => p.evaluate(pin, time);
const resumePinned = () => p.evaluate(() =>
  window.pinnedImpact.filter(track => track.playState !== 'idle').forEach(track => track.play()));
const pinNextImpact = () => p.evaluate(() => {
  const host = document.querySelector('.impact-fx');
  const observer = new MutationObserver(() => {
    if (!host.firstElementChild) return;
    observer.disconnect();
    window.pinnedImpact = document.getAnimations().filter(track => !(track instanceof CSSAnimation));
    for (const track of window.pinnedImpact) {
      track.pause();
      track.currentTime = 0;
    }
  });
  observer.observe(host, { childList: true });
});
const tracks = () => p.evaluate(() => window.pinnedImpact.filter(track => track.playState !== 'idle').map(track => {
  const node = track.effect.target;
  return { tag: node.tagName, classes: node.getAttribute('class'), who: node.closest('.actor')?.dataset.targetId,
    art: node.matches('.standee > :is(img, svg)'), ...track.effect.getTiming(), frames: track.effect.getKeyframes() };
}));

async function aim(id = 'card-1', checkReticle = true) {
  const from = await point(`[data-card-id="${id}"]`), to = await point('.enemy');
  await touch('touchStart', from);
  await touch('touchMove', { x: from.x, y: from.y - 36 });
  await touch('touchMove', to);
  await p.until(() => document.querySelector('.battlefield').hasAttribute('data-stage-aiming') &&
    document.querySelector('.enemy').dataset.dropState === 'active');
  if (!checkReticle) return;
  assert.ok(await p.evaluate(() => {
    const root = document.querySelector('#game').getBoundingClientRect();
    const chest = document.querySelector('.enemy [data-stage-aim]').getBoundingClientRect();
    const endpoint = document.querySelector('.arrow-curve').getAttribute('d').split(' ').slice(-2).map(Number);
    return endpoint[0] === chest.x - root.x && endpoint[1] === chest.y - root.y;
  }), 'Drag reticle exactly follows the fixed chest anchor');
}

async function assertMirror() {
  const mirrors = await p.evaluate(() => [...document.querySelectorAll('.enemy img[data-mirror]')].map(img => {
    const style = getComputedStyle(img), rect = img.getBoundingClientRect(), frame = img.parentElement.getBoundingClientRect();
    return { transform: style.transform, x: rect.x + rect.width / 2, anchor: frame.x + frame.width / 2,
      origin: parseFloat(style.transformOrigin), half: img.offsetWidth / 2 };
  }));
  assert.ok(mirrors.length);
  for (const mirror of mirrors) {
    assert.equal(mirror.transform, 'matrix(-1, 0, 0, 1, 0, 0)');
    assert.ok(Math.abs(mirror.x - mirror.anchor) < .001, JSON.stringify(mirror));
    assert.ok(Math.abs(mirror.origin - mirror.half) < .51, JSON.stringify(mirror));
  }
}

async function assertEffects(kind, actor, ids, diameter, delay, duration) {
  const effects = await p.evaluate((kind, ids, diameter) => {
    const field = document.querySelector('.impact-fx').getBoundingClientRect();
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    return [...document.querySelectorAll(`.impact-${kind}`)].map((node, index) => {
      const aim = document.querySelector(`[data-target-id="${ids[index]}"] [data-stage-aim]`).getBoundingClientRect();
      const style = getComputedStyle(node);
      const { delay, duration } = node.getAnimations()[0].effect.getTiming();
      return { actor: node.dataset.actor ?? null, delay, duration, opacity: Number(style.opacity),
        centered: Math.abs(parseFloat(style.left) + field.x - clamp(aim.x - diameter / 2, field.left, field.right - diameter)) < .001 &&
          Math.abs(parseFloat(style.top) + field.y - clamp(aim.y - diameter / 2, field.top, field.bottom - diameter)) < .001,
        size: [parseFloat(style.width), parseFloat(style.height)],
        angle: node.firstElementChild.getAttribute('transform'), dash: style.strokeDashoffset,
        passThrough: style.pointerEvents === 'none' };
    });
  }, kind, ids, diameter);
  assert.equal(effects.length, ids.length);
  for (const [i, effect] of effects.entries()) {
    assert.equal(effect.actor, actor);
    assert.equal(effect.delay, delay);
    assert.equal(effect.duration, duration);
    assert.ok(effect.opacity >= .85 && effect.centered && effect.passThrough, JSON.stringify(effect));
    assert.deepEqual(effect.size, [diameter, diameter]);
    if (kind === 'slash') {
      assert.equal(effect.angle, `rotate(${[-32, 28, -18][i]} 28 28)`);
      assert.equal(effect.dash, '0px');
    }
  }
}

async function verifyCell(w, h, lang, foes, pace) {
  const fast = pace === 'fast';
  const sample = fast ? 40 : 145;
  const contact = fast ? 32 : 135;
  const stagger = fast ? 0 : 260;
  const duration = fast ? 95 : 375;
  const recoilDuration = fast ? 69 : 166;
  await viewport(p, w, h);
  const gate = await pauseTravelerArt(p);
  await mount(lang, foes, 'normal', fast ? 'fast' : undefined);
  const pending = await gate.take();
  const baseline = await rects();
  let running = await idleTracks();
  const enemies = running.filter(track => track.name === 'stage-breathe-enemy');
  assert.deepEqual(enemies.map(track => track.delay), [0, -900, -1700].slice(0, foes));
  assert.ok(enemies.every(track => track.duration === 3100));
  assert.equal(running.filter(track => track.name === 'stage-breathe-hero' && track.duration === 2800).length, 2);
  assert.equal(running.filter(track => track.name === 'stage-breathe-shadow').length, foes + 1);
  assert.ok(running.every(track => track.state === 'running'));
  await frames();
  assert.ok((await idleTracks()).every((track, i) => track.time > running[i].time));
  assert.deepEqual(await rects(), baseline, shiftMessage);
  if (foes !== 2) await assertMirror();
  await aim();
  await frames();
  const paused = await idleTracks();
  assert.ok(paused.every(track => track.state === 'paused'), JSON.stringify(paused));
  assert.deepEqual(await rects(), baseline, shiftMessage);
  await pending.resume();
  await artReady();
  await gate.stop();
  assert.deepEqual(await idleTracks(), paused, 'WebP reveal preserves the paused breathing clock');
  assert.deepEqual(await rects(), baseline, shiftMessage);
  await cancelAim();
  assert.ok((await idleTracks()).every(track => track.state === 'running'));
  assert.deepEqual(await rects(), baseline, shiftMessage);
  await aim();
  await pinNextImpact();
  await touch('touchEnd');
  await p.until(() => !!document.querySelector('[data-released] .impact-slash'));
  await pinAt(0);
  assert.ok(!(await p.evaluate(() => document.querySelector('.battlefield').hasAttribute('data-stage-aiming'))));
  const post = await rects();
  const attack = (await tracks()).filter(track => track.art);
  assert.equal(attack.length, 3);
  const attackers = attack.filter(track => track.who === 'player');
  assert.equal(attackers.length, 2);
  assert.deepEqual(attackers[0].frames, attackers[1].frames);
  assert.equal(attackers[0].duration, duration);
  assert.deepEqual(attackers[0].frames.map(frame => Math.round(frame.offset * duration)),
    fast ? [0, 32, 95] : [0, 60, 135, 195, 375]);
  assert.ok(attack.every(track => track.frames.every(frame => frame.translate && frame.scale && !frame.transform)));
  await pinAt(sample);
  await assertEffects('slash', 'hero', ['enemy-1'], fast ? 46 : 72, contact, fast ? 95 : 220);
  const effects = await tracks();
  assert.deepEqual(effects.filter(track => track.classes === 'impact-card-fly').map(track => track.duration), fast ? [] : [120]);
  assert.deepEqual(effects.filter(track => track.classes === 'impact-afterimage').map(track => [track.delay, track.duration]),
    fast ? [] : [[85, 140]]);
  const pill = effects.find(track => track.classes?.startsWith('impact-pill'));
  assert.equal(pill.duration, fast ? 240 : 540);
  assert.equal(pill.frames.at(-1).transform, `translateY(-${fast ? 8 : 14}px)`);
  for (const time of fast ? [16, 32, 40, 94, 99] : [55, 60, 135, 145, 195, 299, 374]) {
    await pinAt(time);
    assert.deepEqual(await rects(), post, shiftMessage);
  }
  await commit(defend, fast ? 45 : 110);
  await assertEffects('shield', null, ['player'], fast ? 46 : 66, 0, fast ? 120 : 290);
  assert.ok(!(await tracks()).some(track => track.classes === 'impact-slash' || track.classes === 'impact-afterimage'));
  await aim('card-5', false);
  assert.deepEqual(await inventory(), clean, 'Immediate drag clears the previous batch');
  await cancelAim();
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.deepEqual(await inventory(), clean);

  await mount(lang, foes, 'normal', fast ? 'fast' : undefined);
  await artReady();
  await commit(end, 0);
  const turn = (await tracks()).filter(track => track.art);
  assert.deepEqual(turn.filter(track => track.who !== 'player').map(track => track.delay), [0, stagger, stagger * 2].slice(0, foes));
  const heroRecoil = turn.filter(track => track.who === 'player');
  assert.equal(heroRecoil.length, 2);
  for (const track of heroRecoil) {
    assert.equal(track.delay, contact - 1);
    assert.equal(track.duration, (foes - 1) * stagger + recoilDuration);
    const segments = fast ? [[0, 1, 69]] : Array.from({ length: foes }, (_, i) =>
      [0, 1, 61, 166].map(time => time + i * stagger));
    assert.deepEqual(track.frames.map(frame => Math.round(frame.offset * track.duration)), segments.flat());
  }
  const afterTurn = await rects();
  for (let i = 0; i < foes; i++) {
    await pinAt(sample + i * stagger);
    assert.deepEqual(await rects(), afterTurn, shiftMessage);
  }
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('.impact-slash[data-actor="enemy"]')].length), foes);
  await media(true);
  await settle();
  assert.deepEqual(await idleTracks(), []);
  await commit(strike, sample);
  assert.deepEqual((await tracks()).map(track => [track.classes, track.duration]), [[foes === 3 ? 'impact-pill impact-small' : 'impact-pill', 300]]);
  assert.deepEqual(await idleTracks(), []);
  await media(false);
  await settle();
  assert.deepEqual(p.errors, []);
}

async function verifyOtherEffects() {
  await mount('en', 3);
  await artReady();
  await commit(cleave, 145);
  await artReady();
  await assertEffects('slash', 'hero', ['enemy-1', 'enemy-2', 'enemy-3'], 72, 135, 220);
  const lunge = (await tracks()).find(track => track.art && track.who === 'player');
  assert.ok(parseFloat(lunge.frames[2].translate) > 0, 'AoE lunges toward the enemy formation');
  await commit(defend, 110);
  await assertEffects('shield', null, ['player'], 66, 0, 290);
  assert.equal(await p.evaluate(() => document.querySelectorAll('.impact-slash').length), 0);
  const brace = (await tracks()).filter(track => track.art);
  assert.equal(brace.length, 2);
  assert.deepEqual(brace[0].frames.map(frame => [Math.round(frame.offset * 190), frame.scale]),
    [[0, '1'], [45, '1.05 0.95'], [190, '1']]);
  await p.evaluate(() => document.querySelector('.impact-shield').getAnimations()[0].cancel());
  await p.until(() => !document.querySelector('.impact-shield'));
  await resumePinned();
  await settle();
  await mount('en', 3);
  await artReady();
  await commit(defend, 110);
  await aim();
  assert.deepEqual(await inventory(), clean, 'Immediate drag clears the previous batch');
  await cancelAim();

  await mount('en', 2, 'blocked');
  await commit(strike, 135 + 110);
  await assertEffects('shield', null, ['enemy-1'], 66, 135, 290);
  assert.deepEqual((await tracks()).filter(track => track.art && track.who === 'enemy-1').map(track => track.duration), [166]);

  await mount('en', 2, 'fallen');
  const old = await point('.enemy');
  await commit(strike, 145);
  assert.equal(await p.evaluate(() => document.querySelector('[data-target-id="enemy-1"]')), null);
  assert.deepEqual(await point('.impact-silhouette'), old);
  await resumePinned();
  await settle();

  for (const pace of ['standard', 'fast']) {
    await mount('en', 1, 'normal', pace);
    await artReady();
    const gate = await pauseTravelerArt(p);
    await commit(strike, pace === 'fast' ? 40 : 145);
    const decode = await gate.take();
    const before = await rects();
    const playerPose = () => p.evaluate(() => [...document.querySelectorAll('.hero .standee > :is(img, svg)')]
      .map(node => [getComputedStyle(node).translate, getComputedStyle(node).scale]));
    const beforeReveal = await playerPose();
    assert.deepEqual(beforeReveal[0], beforeReveal[1]);
    await decode.resume();
    await artReady();
    await gate.stop();
    assert.deepEqual(await playerPose(), beforeReveal);
    assert.deepEqual(await rects(), before, shiftMessage);
  }
  assert.deepEqual(p.errors, []);
}

async function verifyAfterimageRequests() {
  const requests = [];
  const off = p.on('Network.requestWillBeSent', ({ request }) => requests.push(request.url));
  const afterimage = () => p.evaluate(() => {
    const ghost = document.querySelector('.impact-afterimage');
    const art = ghost.firstElementChild;
    const style = getComputedStyle(art);
    const mask = ['--focus-x', '--focus-y', '--radius-x', '--radius-y'].map(name => style.getPropertyValue(name));
    return { tag: art.localName, mirror: art.hasAttribute('data-mirror'), feather: ghost.hasAttribute('data-feather'),
      persona: ghost.hasAttribute('data-persona'), transform: style.transform, mask,
      passThrough: style.pointerEvents === 'none', opacity: Number(getComputedStyle(ghost).opacity) };
  });
  try {
    // Isolate effects from the normal repaint's image loads.
    for (const pending of [false, true]) {
      const gate = pending ? await pauseTravelerArt(p) : null;
      await mount('en', 1);
      const decode = await gate?.take();
      if (!pending) await artReady();
      const cdpStart = requests.length, httpStart = origin.requests.length;
      await p.evaluate(pin, 145, false, strike, false);
      const ghost = await afterimage();
      assert.equal(ghost.tag, pending ? 'svg' : 'img');
      assert.ok(ghost.persona && ghost.passThrough && ghost.opacity > .2);
      await frames();
      assert.deepEqual(requests.slice(cdpStart), []);
      assert.deepEqual(origin.requests.slice(httpStart), []);
      if (pending) {
        await decode.resume();
        await artReady();
        await gate.stop();
        assert.equal((await afterimage()).tag, 'svg');
      }
    }
    await mount('en', 1);
    await artReady();
    const mask = await p.evaluate(() => {
      const style = getComputedStyle(document.querySelector('.enemy img[data-mirror]'));
      return ['--focus-x', '--focus-y', '--radius-x', '--radius-y'].map(name => style.getPropertyValue(name));
    });
    const cdpStart = requests.length, httpStart = origin.requests.length;
    await p.evaluate(pin, 145, false, end, false);
    const mirror = await afterimage();
    assert.ok(mirror.mirror && mirror.feather && mirror.passThrough);
    assert.equal(mirror.transform, 'matrix(-1, 0, 0, 1, 0, 0)');
    assert.deepEqual(mirror.mask, mask);
    await frames();
    assert.deepEqual(requests.slice(cdpStart), []);
    assert.deepEqual(origin.requests.slice(httpStart), []);
  } finally { off(); }
}

async function verifyProduction() {
  await monitor(p);
  await viewport(p, 390, 844);
  const check = async pace => {
    await artReady();
    await aim('card-4', false);
    await pinNextImpact();
    await touch('touchEnd');
    await p.until(() => !!document.querySelector('.impact-slash'));
    const fast = pace === 'fast';
    const after = await tracks();
    assert.equal(after.find(track => track.classes === 'impact-slash').duration, fast ? 95 : 220);
    assert.equal(after.some(track => track.classes === 'impact-card-fly'), !fast);
    assert.equal(after.some(track => track.classes === 'impact-afterimage'), !fast);
    const before = await rects();
    await aim('card-2', false);
    assert.deepEqual(await inventory(), clean);
    assert.deepEqual(await rects(), before, shiftMessage);
    await cancelAim();
    assert.ok((await idleTracks()).every(track => track.state === 'running'));
  };
  const checkModes = async reset => {
    await p.evaluate(key => localStorage.removeItem(key), KEY);
    await reset();
    await reload(p, 'combat');
    await check('standard');
    await reset();
    await reload(p, 'combat');
    await openSettings(p);
    await choosePace(p, 'fast');
    await checkSettings(p, 'en', 'fast');
    await closeModal(p);
    assert.deepEqual(await writes(p), [['storage', 'setItem', KEY]]);
    await check('fast');
  };
  await navigate(p, '/custom.html');
  await p.until(() => location.pathname === '/custom.html' && document.readyState === 'complete');
  const custom = comparison()[0].bytes;
  await checkModes(() => p.evaluate((key, bytes, locale) => {
    localStorage.setItem(key, bytes);
    localStorage.setItem(locale, 'en');
    history.replaceState(null, '', location.pathname);
  }, CUSTOM_SAVE_KEY, custom, LOCALE_KEY));

  const camp = start();
  const fight = until(embark(camp, 'tower:21', loadoutFor(camp)), state => at(state, 'fight'));
  const { state, sealedPages } = sealTowerLedgerPages(fight);
  const pages = Object.fromEntries(sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  const bytes = worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(state);
  await navigate(p, '/worlds.html');
  await p.until(() => location.pathname === '/worlds.html' && document.readyState === 'complete');
  await checkModes(async () => {
    await install(p, bytes);
    await p.evaluate(pages => {
      for (const [key, bytes] of Object.entries(pages)) localStorage.setItem(key, bytes);
    }, pages);
  });
  assert.deepEqual(p.errors, []);
}

const settingsDialog = '.worlds-sheet[open][data-sheet="preferences"]';
const pagesWithSettings = ['/worlds.html#camp', '/custom.html'];

async function loadSettingsPage(page, path, lang) {
  await navigate(page, path);
  await page.until(path => new URL(path, location.origin).pathname === location.pathname &&
    document.querySelector('[data-control="settings"]'), path);
  await page.evaluate((localeKey, lang, key) => {
    localStorage.setItem(localeKey, lang === 'zh-CN' ? 'zh' : lang);
    localStorage.removeItem(key);
    window.reloadingSettings = true;
  }, LOCALE_KEY, lang, KEY);
  await page.command('Page.reload');
  await page.until(() => !window.reloadingSettings && document.querySelector('[data-control="settings"]'));
}

async function checkSettings(page, lang, pace, pageOnly = false) {
  const result = await page.evaluate(dialog => {
    const sheet = document.querySelector(dialog);
    const field = sheet?.querySelector('.combat-pace');
    if (!field) return null;
    const bound = sheet.getBoundingClientRect();
    const area = sheet.querySelector('.drawer-content');
    const opts = [...field.querySelectorAll('button')];
    const status = field.querySelector('[data-pace-status]');
    const description = field.querySelector('[data-pace-description]');
    const line = document.createRange();
    line.selectNodeContents(description);
    return {
      legend: field.querySelector('legend').textContent,
      description: description.textContent,
      descriptionLines: new Set([...line.getClientRects()].map(rect => rect.top)).size,
      selected: opts.map(node => [node.dataset.paceChoice, node.getAttribute('aria-pressed')]),
      status: [status.hidden, status.textContent],
      afterAppearance: field.previousElementSibling.matches('.traveler-appearance'),
      fits: bound.left >= 0 && bound.top >= 0 && bound.right <= innerWidth && bound.bottom <= innerHeight &&
        area.scrollWidth <= area.clientWidth && field.scrollWidth <= field.clientWidth,
    };
  }, settingsDialog);
  const zh = lang === 'zh-CN';
  const fast = pace === 'fast';
  assert.deepEqual(result, {
    legend: zh ? '战斗动画' : 'Combat Animations',
    description: fast ? (zh ? '效率优先：压缩动作时长与等待间隔，快速连出更跟手。' :
      'Compressed hit timings with no stagger for rapid play.') : (zh ?
      '默认演出：卡牌飞影、大步冲刺与敌人依次出手，打击感更强。' : 'Full dash, card launch trail, and sequential enemy turns.'),
    descriptionLines: 1,
    selected: [['standard', String(!fast)], ['fast', String(fast)]],
    status: [!pageOnly, pageOnly ? (zh ? '仅本页生效' : 'This page only') : ''],
    afterAppearance: true,
    fits: true,
  });
}

const openSettings = page => press(page, control('settings'));
const choosePace = (page, pace) => press(page, `${settingsDialog} ${control(`pace-${pace}`)}`);
const waitPace = (page, pace) => page.until(pace =>
  document.querySelector(`[data-pace-choice="${pace}"][aria-pressed="true"]`), pace);

async function verifySettings() {
  await p.evaluate(key => localStorage.removeItem(key), CUSTOM_SAVE_KEY);
  await install(p, null);
  for (const [w, h] of sizes) for (const lang of locales) for (const path of pagesWithSettings) {
    await viewport(p, w, h);
    await loadSettingsPage(p, path, lang);
    await openSettings(p);
    await checkSettings(p, lang, 'standard');
    assert.deepEqual(await writes(p), [], 'Opening the page and Settings make zero writes');
    await p.evaluate(dialog => { window.paceField = document.querySelector(`${dialog} .combat-pace`); }, settingsDialog);
    await choosePace(p, 'fast');
    await checkSettings(p, lang, 'fast');
    await choosePace(p, 'standard');
    await checkSettings(p, lang, 'standard');
    assert.ok(await p.evaluate(() => window.paceField.isConnected && window.paceField.closest('dialog').open));
    assert.deepEqual(await writes(p), [['storage', 'setItem', KEY], ['storage', 'setItem', KEY]]);
    await choosePace(p, 'fast');
    await p.evaluate(() => { window.reloadingSettings = true; });
    await p.command('Page.reload');
    await p.until(() => !window.reloadingSettings && document.querySelector('[data-control="settings"]'));
    await openSettings(p);
    await checkSettings(p, lang, 'fast');
    assert.deepEqual(await writes(p), [], 'Reload reads the saved pace without writing');
    await p.evaluate(key => {
      const native = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('Quota exceeded', 'QuotaExceededError');
        return native.call(this, name, value);
      };
    }, KEY);
    await choosePace(p, 'standard');
    await checkSettings(p, lang, 'standard', true);
    assert.equal(await p.evaluate(key => localStorage.getItem(key), KEY), 'fast');
    assert.deepEqual(await writes(p), []);
  }
  await loadSettingsPage(p, '/worlds.html#camp', 'en');
  const second = await p.newPage();
  try {
    await monitor(second);
    await loadSettingsPage(second, '/custom.html', 'en');
    await openSettings(p);
    await openSettings(second);
    await choosePace(p, 'fast');
    await waitPace(second, 'fast');
    await checkSettings(second, 'en', 'fast');
    assert.deepEqual(await writes(second), []);
    await choosePace(second, 'standard');
    await waitPace(p, 'standard');
    await checkSettings(p, 'en', 'standard');
    assert.deepEqual(await writes(p), [['storage', 'setItem', KEY]]);
    assert.deepEqual(second.errors, []);
  } finally { await second.closePage(); }
}

const images = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Output must be an unlinked regular file: ${path}`);
  return path;
}
async function audit() {
  const states = [
    ['03-standard-card-launch', strike, 55],
    ['04-standard-dash-slash', strike, 145],
    ['05-standard-block-shield', defend, 110],
    ['06-fast-attack-slash', strike, 40, 'fast'],
  ];
  for (const [w, h] of sizes) for (const lang of locales) {
    await viewport(p, w, h);
    const shot = async label => {
      const path = await artifact(`${w}x${h}-${lang}-${label}.png`);
      await p.shot(path);
      images.push(path);
    };
    await loadSettingsPage(p, '/worlds.html#camp', lang);
    await openSettings(p);
    await checkSettings(p, lang, 'standard');
    await p.evaluate(() => document.fonts.ready.then(() => undefined));
    await shot('01-settings-pace-standard');
    await choosePace(p, 'fast');
    await checkSettings(p, lang, 'fast');
    await shot('02-settings-pace-fast');
    for (const [label, action, time, pace] of states) {
      await mount(lang, 1, 'normal', pace);
      await artReady();
      await p.evaluate(pin, time, true, action);
      await artReady();
      if (time === 55) {
        assert.ok(await p.evaluate(() => {
          const fly = document.querySelector('.impact-card-fly');
          const style = getComputedStyle(fly);
          const field = fly.parentElement.getBoundingClientRect();
          const card = fly.getBoundingClientRect();
          return Number(style.opacity) > .8 && card.bottom < field.bottom && card.top > field.top;
        }));
      } else if (time === 145) {
        await assertEffects('slash', 'hero', ['enemy-1'], 72, 135, 220);
        assert.ok(await p.evaluate(() => Number(getComputedStyle(document.querySelector('.impact-afterimage')).opacity) > .2));
      } else if (time === 110) {
        await assertEffects('shield', null, ['player'], 66, 0, 290);
        assert.match(await p.evaluate(() => document.querySelector('.impact-pill').textContent), /\+5/);
      } else {
        await assertEffects('slash', 'hero', ['enemy-1'], 46, 32, 95);
        assert.ok(await p.evaluate(() => !document.querySelector('.impact-afterimage, .impact-card-fly')));
      }
      await shot(label);
    }
  }
  assert.equal(images.length, 36);
  assert.deepEqual(p.errors, []);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), tree);
  await writeFile(await artifact('paths.txt'), `HEAD ${head}\nTree ${tree}\n${images.join('\n')}\n`);
}
try {
  if (dir) await audit();
  else {
    for (const [w, h] of sizes) for (const lang of locales) for (const pace of ['standard', 'fast']) {
      for (const foes of [1, 2, 3]) {
        try { await verifyCell(w, h, lang, foes, pace); }
        catch (cause) { throw new Error(`${w}x${h} ${lang} ${pace} ${foes} foe(s)`, { cause }); }
      }
    }
    await verifyOtherEffects();
    await verifyAfterimageRequests();
    await verifyProduction();
    await verifySettings();
  }
  console.log(`Battle stage motion: ${dir ? '36 pinned PNGs' : `36 combat cells and 12 Settings cells, ${shiftMessage} in both modes, zero afterimage requests and Chromium errors`} (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); await origin.close(); }
