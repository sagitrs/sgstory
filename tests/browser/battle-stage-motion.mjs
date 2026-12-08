// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/battle-stage-motion.mjs [--audit-only /external/dir]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { install, navigate, pauseTravelerArt, reload, viewport, waitTravelerArt } from './worlds.mjs';
import { comparison, mountStageFixture, sizes, locales, stageCase } from '../fixtures/battle-stage.mjs';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { at, embark, loadoutFor, start, until } from '../fixtures/tower-policy.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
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
async function mount(lang, foes, motion = 'normal') {
  const query = `?motion=${++instance}`;
  await navigate(p, `/tests/fixtures/battle-stage.html${query}`);
  await p.until(query => location.search === query && document.readyState === 'complete', query);
  const config = stageCase(lang, foes, 5);
  // Exercise mirror composition alongside both Acts' authored SVGs in the audit.
  if (foes === 3) config.formation = { ...config.formation,
    enemies: [...config.formation.enemies.slice(0, 2), stageCase(lang, 1, 5).formation.enemies[0]] };
  await p.evaluate(mountStageFixture, { ...config, motion });
}

function pin(time, idle = false, action) {
  if (action) window.stageFixture.commit(action);
  for (const track of document.getAnimations()) {
    if (track instanceof CSSAnimation && !idle) continue;
    track.pause();
    track.currentTime = track instanceof CSSAnimation ? 0 : time;
  }
}
const commit = (action, time) => p.evaluate(pin, time, false, action);
const pinAt = time => p.evaluate(pin, time);
const pinNextImpact = () => p.evaluate(() => {
  const host = document.querySelector('.impact-fx');
  const observer = new MutationObserver(() => {
    if (!host.firstElementChild) return;
    observer.disconnect();
    for (const track of document.getAnimations()) {
      if (track instanceof CSSAnimation) continue;
      track.pause();
      track.currentTime = 75;
    }
  });
  observer.observe(host, { childList: true });
});
const tracks = () => p.evaluate(() => document.getAnimations().filter(track => !(track instanceof CSSAnimation)).map(track => {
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
      assert.equal(effect.angle, `rotate(${[-32, 28, -18][i]} 29 29)`);
      assert.equal(effect.dash, '0px');
    }
  }
}

async function verifyCell(w, h, lang, foes) {
  await viewport(p, w, h);
  const gate = await pauseTravelerArt(p);
  await mount(lang, foes);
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
  assert.deepEqual(attackers[0].frames.map(frame => frame.offset * 215), [0, 30, 65, 95, 215]);
  assert.ok(attack.every(track => track.frames.every(frame => frame.translate && frame.scale && !frame.transform)));
  for (const time of [30, 65, 75, 95, 130, 214]) {
    await pinAt(time);
    assert.deepEqual(await rects(), post, shiftMessage);
  }
  await pinAt(75);
  await assertEffects('slash', 'hero', ['enemy-1'], 58, 65, 160);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.deepEqual(await inventory(), clean);

  await mount(lang, foes);
  await artReady();
  await commit(end, 0);
  const turn = (await tracks()).filter(track => track.art);
  assert.deepEqual(turn.filter(track => track.who !== 'player').map(track => track.delay), [0, 110, 220].slice(0, foes));
  assert.deepEqual(turn.filter(track => track.who === 'player').map(track => [track.delay, track.duration]),
    [[64, (foes - 1) * 110 + 101], [64, (foes - 1) * 110 + 101]]);
  const afterTurn = await rects();
  for (let i = 0; i < foes; i++) {
    await pinAt(75 + i * 110);
    assert.deepEqual(await rects(), afterTurn, shiftMessage);
  }
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('.impact-slash[data-actor="enemy"]')].length), foes);
  await media(true);
  await settle();
  assert.deepEqual(await idleTracks(), []);
  await commit(strike, 75);
  assert.deepEqual((await tracks()).map(track => [track.classes, track.duration]), [[foes === 3 ? 'impact-pill impact-small' : 'impact-pill', 300]]);
  assert.deepEqual(await idleTracks(), []);
  await media(false);
  await settle();
  assert.deepEqual(p.errors, []);
}

async function verifyOtherEffects() {
  await mount('en', 3);
  await artReady();
  await commit(cleave, 75);
  await artReady();
  await assertEffects('slash', 'hero', ['enemy-1', 'enemy-2', 'enemy-3'], 58, 65, 160);
  const lunge = (await tracks()).find(track => track.art && track.who === 'player');
  assert.ok(parseFloat(lunge.frames[2].translate) > 0, 'AoE lunges toward the enemy formation');
  await commit(defend, 90);
  await assertEffects('shield', null, ['player'], 56, 0, 220);
  assert.equal(await p.evaluate(() => document.querySelectorAll('.impact-slash').length), 0);
  const brace = (await tracks()).filter(track => track.art);
  assert.equal(brace.length, 2);
  assert.deepEqual(brace[0].frames.map(frame => [frame.offset * 120, frame.scale]),
    [[0, '1'], [35, '1.03 0.97'], [120, '1']]);
  await p.evaluate(() => document.querySelector('.impact-shield').getAnimations()[0].cancel());
  await p.until(() => !document.querySelector('.impact-shield'));
  await p.evaluate(() => document.getAnimations().filter(track => !(track instanceof CSSAnimation)).forEach(track => track.play()));
  await settle();
  await mount('en', 3);
  await artReady();
  await commit(defend, 90);
  await aim();
  assert.deepEqual(await inventory(), clean, 'Immediate drag clears the previous batch');
  await cancelAim();

  await mount('en', 2, 'blocked');
  await commit(strike, 90);
  await assertEffects('shield', null, ['enemy-1'], 56, 65, 220);
  assert.deepEqual((await tracks()).filter(track => track.art && track.who === 'enemy-1').map(track => track.duration), [101]);

  await mount('en', 2, 'fallen');
  const old = await point('.enemy');
  await commit(strike, 75);
  assert.equal(await p.evaluate(() => document.querySelector('[data-target-id="enemy-1"]')), null);
  assert.deepEqual(await point('.impact-silhouette'), old);
  await p.evaluate(() => document.getAnimations().filter(track => !(track instanceof CSSAnimation)).forEach(track => track.play()));
  await settle();

  await mount('en', 1);
  await artReady();
  const gate = await pauseTravelerArt(p);
  await commit(strike, 75);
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
  assert.deepEqual(p.errors, []);
}

async function verifyProduction() {
  await viewport(p, 390, 844);
  await navigate(p, '/custom.html');
  await p.until(() => location.pathname === '/custom.html' && document.readyState === 'complete');
  await p.evaluate((key, bytes, locale) => {
    localStorage.setItem(key, bytes);
    localStorage.setItem(locale, 'en');
    history.replaceState(null, '', location.pathname);
  }, CUSTOM_SAVE_KEY, comparison()[0].bytes, LOCALE_KEY);
  await reload(p, 'combat');
  const check = async () => {
    await artReady();
    await aim('card-4', false);
    await pinNextImpact();
    await touch('touchEnd');
    await p.until(() => !!document.querySelector('.impact-slash'));
    const before = await rects();
    await aim('card-2', false);
    assert.deepEqual(await inventory(), clean);
    assert.deepEqual(await rects(), before, shiftMessage);
    await cancelAim();
    assert.ok((await idleTracks()).every(track => track.state === 'running'));
  };
  await check();

  const camp = start();
  const fight = until(embark(camp, 'tower:21', loadoutFor(camp)), state => at(state, 'fight'));
  const { state, sealedPages } = sealTowerLedgerPages(fight);
  const pages = Object.fromEntries(sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  const bytes = worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(state);
  await navigate(p, '/worlds.html');
  await p.until(() => location.pathname === '/worlds.html' && document.readyState === 'complete');
  await install(p, bytes);
  await p.evaluate(pages => {
    for (const [key, bytes] of Object.entries(pages)) localStorage.setItem(key, bytes);
  }, pages);
  await reload(p, 'combat');
  await check();
  assert.deepEqual(p.errors, []);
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
    ['01-idle-3foe', 3],
    ['02-hero-attack-slash', 1, strike, 75],
    ['03-hero-aoe-slash', 3, cleave, 75],
    ['04-hero-block-shield', 1, defend, 90],
    ['05-enemy-attack-slash', 1, end, 75],
    ['06-drag-aim-frozen', 3],
    ['07-reduced-motion', 1, strike, 75],
  ];
  for (const [w, h] of sizes) for (const lang of locales) for (const [label, foes, action, time] of states) {
    await viewport(p, w, h);
    await media(label.startsWith('07'));
    await mount(lang, foes);
    await artReady();
    if (label.startsWith('06')) await aim();
    await p.evaluate(pin, time ?? 0, true, action ?? null);
    await artReady();
    if (label.startsWith('02')) await assertEffects('slash', 'hero', ['enemy-1'], 58, 65, 160);
    if (label.startsWith('03')) await assertEffects('slash', 'hero', ['enemy-1', 'enemy-2', 'enemy-3'], 58, 65, 160);
    if (label.startsWith('04')) await assertEffects('shield', null, ['player'], 56, 0, 220);
    if (label.startsWith('05')) await assertEffects('slash', 'enemy', ['player'], 58, 65, 160);
    const path = await artifact(`${w}x${h}-${lang}-${label}.png`);
    await p.shot(path);
    images.push(path);
    if (label.startsWith('06')) await cancelAim();
  }
  assert.equal(images.length, 42);
  assert.deepEqual(p.errors, []);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), tree);
  await writeFile(await artifact('paths.txt'), `HEAD ${head}\nTree ${tree}\n${images.join('\n')}\n`);
}
try {
  if (dir) await audit();
  else {
    for (const [w, h] of sizes) for (const lang of locales) for (const foes of [1, 2, 3]) {
      try { await verifyCell(w, h, lang, foes); }
      catch (cause) { throw new Error(`${w}x${h} ${lang} ${foes} foe(s)`, { cause }); }
    }
    await verifyOtherEffects();
    await verifyProduction();
  }
  console.log(`Battle stage motion: ${dir ? '42 pinned PNGs' : `18 cells, ${shiftMessage}, zero Chromium errors`} (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); await origin.close(); }
