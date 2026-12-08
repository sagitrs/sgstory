// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/modern-battlefield.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { card, closeModal, control, monitor, navigate, pauseTravelerArt, raw, target, viewport, waitModal, waitTravelerArt, writes } from './worlds.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { comparison, locales, mountStageFixture, sizes, stageCase } from '../fixtures/battle-stage.mjs';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';

const clock = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const checkout = await realpath(git('rev-parse', '--show-toplevel'));
function external(path) {
  const rel = relative(checkout, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Refusing output inside checkout: ${path}`);
}
async function outputDir(arg) {
  if (!arg) return null;
  const path = resolve(arg);
  external(path);
  for (let parent = path; ; parent = dirname(parent)) {
    try { external(resolve(await realpath(parent), relative(parent, path))); break; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  await mkdir(path, { recursive: true });
  const dir = await realpath(path);
  external(dir);
  return dir;
}
const dir = await outputDir(process.argv[2]);
const images = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Output must be an unlinked regular file: ${path}`);
  return path;
}
async function capture(p, name) {
  if (!dir) return;
  const path = await artifact(`${name}.png`);
  await p.shot(path);
  images.push(path);
}

const rows = ['.hud', '.battle-header', '.battlefield', '.battle-bar', '.battle-forecast', '.hand', '.battle-actions'];
const point = (p, selector) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);
const hitRects = p => p.evaluate(selectors => [...document.querySelectorAll(selectors)].map(el => el.getBoundingClientRect().toJSON()),
  '.actor, .hand .card, .battle-actions button, .battle-header button, .battle-bar button');
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const hero = '.hero .standee';
const mountArt = p => p.evaluate(async () => {
  const { syncTravelerStandees } = await import('./src/ui/battle-standees.js');
  syncTravelerStandees(document.querySelector('.battle-stage'), 'male');
});
const artGeometry = p => p.evaluate(() => [...document.querySelectorAll(
  '.actor-face, .actor-footplate, .battle-bar, .targeting-arrow, [data-stage-aim]')].map(node => node.getBoundingClientRect().toJSON()));

async function layout(p, w, h, lang, foes, cards) {
  const board = await p.evaluate(rows => {
    const box = el => el.getBoundingClientRect().toJSON();
    const all = s => [...document.querySelectorAll(s)];
    const hit = all('.actor');
    const fits = (a, b) => a.left >= b.left - .05 && a.top >= b.top - .05 && a.right <= b.right + .05 && a.bottom <= b.bottom + .05;
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const field = box(document.querySelector('.battlefield'));
    return {
      viewport: [innerWidth, innerHeight, document.documentElement.lang], rows: rows.map(s => box(document.querySelector(s))),
      actors: hit.map(box), nested: all('.actor button').length,
      art: hit.map(el => [el.querySelector('.actor-face').children.length,
        Boolean(el.querySelector('.actor-face > .standee :is(img,svg)')),
        el.querySelector('.actor-face').parentNode === el.querySelector('.actor-footplate').parentNode,
        getComputedStyle(el).backgroundColor, box(el.querySelector('.standee')).height,
        getComputedStyle(el).gridTemplateRows, [...el.children].map(node => [node.className, box(node).width, box(node).height])]),
      collisions: hit.flatMap((actor, i) => hit.slice(0, i).filter(other => overlaps(box(actor), box(other))).map(other => other.dataset.targetId)),
      targetFit: hit.every(el => fits(box(el), field)),
      inkOverflow: hit.flatMap(el => [...el.querySelectorAll('.intent, .vitals, .hp-bar, .lab-doom-strip, .chip')]
        .filter(node => !node.closest('[hidden]') && !fits(box(node), box(el))).map(node => [node.className, node.textContent.trim(), box(node)])),
      touched: hit.every(el => { const r = box(el); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el; }),
      pileSizes: all('.piles button').map(box).map(r => [r.width, r.height]),
      invalid: document.querySelector('.bands').innerText.match(/\b(?:NaN|undefined)\b/g) ?? [],
      small: all('.bands button').filter(el => el.checkVisibility({ visibilityProperty: true }))
        .filter(el => box(el).width < 44 || box(el).height < 44).map(el => el.dataset.testid),
      handRows: all('.hand .card-row').map(r => [r.children.length, box(r).height]),
      documentOverflow: [document.documentElement, document.body, document.querySelector('#game'), document.querySelector('.bands')]
        .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
      intent: document.querySelector('.enemy .intent').textContent.trim(),
      footOverlap: hit.flatMap(el => {
        const ink = [...el.querySelectorAll('.vitals, .hp-bar, .lab-doom-chip, .lab-executes, .status-list .chip')]
          .filter(node => !node.closest('[hidden]'));
        return ink.flatMap((node, i) => ink.slice(0, i)
          .filter(other => overlaps(box(node), box(other))).map(other => [node.textContent, other.textContent]));
      }),
      doom: document.querySelector('.lab-executes:not([hidden])')?.textContent,
      status: document.querySelector('.enemy .status-list').textContent.trim(),
    };
  }, rows);
  assert.deepEqual(board.viewport, [w, h, lang]);
  assert.deepEqual(board.rows.map(r => r.height), [52, 44, h - 418, 48, 44, 150, 44]);
  for (let i = 1; i < board.rows.length; i++) assert.equal(board.rows[i - 1].bottom + 6, board.rows[i].top);
  const field = board.rows[2], H = field.height, W = field.width;
  assert.equal(W, w - 16);
  assert.equal(board.rows.at(-1).bottom, h);
  assert.equal(board.nested, 0);
  assert.ok(board.targetFit && board.touched, JSON.stringify(board));
  assert.ok(board.art.every(([count, art, siblings, bg, h]) => count === 1 && art && siblings && bg === 'rgba(0, 0, 0, 0)' && h > 22),
    JSON.stringify(board.art));
  assert.deepEqual(board.inkOverflow, []);
  assert.deepEqual(board.footOverlap, []);
  if (foes === 3) {
    assert.equal(board.doom, lang === 'zh-CN' ? '行动后处决' : 'Executes after action');
    assert.match(board.status, /\+3/);
  }
  assert.deepEqual(board.collisions, []);
  assert.deepEqual(board.small, []);
  assert.deepEqual(board.invalid, []);
  assert.ok(board.pileSizes.length === 3 && board.pileSizes.every(([w, h]) => w >= 44 && h >= 44));
  assert.deepEqual(board.handRows, [[3, 72], [2, 72]]);
  assert.deepEqual(board.documentOverflow, [[0, 0], [0, 0], [0, 0], [0, 0]]);
  if (foes === 1) assert.match(board.intent, /7×2/);
  const player = [.15, .56, .29, Math.min(158, H * .7)];
  const side = y => [.84, y, .3, Math.min(144, H * .5 - 4)];
  const positions = [player, ...{
    1: [[.74, .5, .43, Math.min(186, H * .84)]],
    2: [[.5, .63, .34, Math.min(156, H * .68)], [.84, .36, .3, Math.min(144, H * .64)]],
    3: [[.5, .56, .34, Math.min(156, H * .68)], side(.25), side(.75)],
  }[foes]];
  assert.equal(board.actors.length, positions.length);
  for (const [i, r] of board.actors.entries()) {
    const [x, y, width, height] = positions[i];
    const actual = [r.x + r.width / 2 - field.x, r.y + r.height / 2 - field.y, r.width, r.height];
    const expected = [x * W, y * H, width * W, height];
    assert.ok(actual.every((n, i) => Math.abs(n - expected[i]) < .05), JSON.stringify({ actual, expected }));
  }
  const paged = await p.evaluate(() => Number(document.querySelector('.pager')?.dataset.pages ?? 1));
  assert.equal(paged, cards / 5);
}

const origin = await portalOrigin();
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
try {
  for (const [w, h] of sizes) for (const lang of locales) for (const foes of [1, 2, 3]) for (const cards of [5, 10]) {
    const name = `${w}x${h}-${lang}-${foes}foe-${cards}hand`;
    try {
      await viewport(p, w, h);
      // A fresh real document avoids duplicate handlers between fixture cells.
      await navigate(p, `/custom.html#fixture-${name}`);
      await p.until(id => location.hash === `#fixture-${id}` && document.readyState === 'complete', name);
      await p.evaluate(mountStageFixture, stageCase(lang, foes, cards));
      await layout(p, w, h, lang, foes, cards);
      const strike = card('card-1'), enemy = target('enemy-1');
      const baseline = await hitRects(p);
      if (cards === 10) {
        await p.tap(control('next')); await p.until(() => !!document.querySelector('[data-card-id="card-6"]'));
        await p.tap(control('prev')); assert.deepEqual(await hitRects(p), baseline, 'Page changes do not move hit boxes');
      }
      await p.tap(enemy);
      await p.until(() => document.querySelector('dialog').open);
      await p.evaluate(() => document.querySelector('dialog').close());
      await p.tap(strike);
      assert.deepEqual(await hitRects(p), baseline, 'Tap-select changes no hit rectangle');
      await p.tap(control('details'));
      await p.until(() => document.querySelector('dialog').open);
      await p.evaluate(() => document.querySelector('dialog').close());
      await p.key('Escape');
      const artBefore = await artGeometry(p);
      const gate = w === 360 && foes === 3 ? await pauseTravelerArt(p) : null;
      await mountArt(p);
      let pending;
      if (gate) {
        pending = await gate.take();
        assert.equal(pending.path, '/assets/art/standees/traveler-male-warrior.webp');
        assert.ok(await p.evaluate(s => {
          const node = document.querySelector(s);
          return node.querySelector('.standee-overlay').hidden && getComputedStyle(node.querySelector('svg')).visibility === 'visible';
        }, hero));
      } else await waitTravelerArt(p, hero, 'traveler-male-warrior');
      assert.deepEqual(await artGeometry(p), artBefore);
      assert.deepEqual(await hitRects(p), baseline);
      await capture(p, `${name}-idle`);
      const from = await point(p, strike), to = await point(p, enemy);
      const aim = async () => {
        await touch(p, 'touchStart', from);
        await touch(p, 'touchMove', { ...from, y: from.y - 36 });
        assert.deepEqual(await hitRects(p), baseline);
        await touch(p, 'touchMove', to);
        await p.until(() => document.querySelector('.targeting-arrow').style.visibility === 'visible' &&
          document.querySelector('.enemy').dataset.dropState === 'active');
        assert.deepEqual(await hitRects(p), baseline, 'Literal 0.00px delta (unrounded) on every hit button');
        assert.ok(await p.evaluate(() => {
          const board = document.querySelector('#game').getBoundingClientRect();
          const chest = document.querySelector('.enemy [data-stage-aim]').getBoundingClientRect();
          const curve = document.querySelector('.arrow-curve');
          const [x, y] = curve.getAttribute('d').split(' ').slice(-2).map(Number);
          return x === chest.x - board.x && y === chest.y - board.y && getComputedStyle(curve).stroke === 'rgb(255, 219, 133)' &&
            ![...document.querySelectorAll('.enemy :is(.vitals, .hp-bar, .chip)')].some(el => {
              const r = el.getBoundingClientRect();
              return chest.x >= r.left && chest.x <= r.right && chest.y >= r.top && chest.y <= r.bottom;
            });
        }), 'Gold arrow aims at the chest, outside the readouts');
      };
      await aim();
      if (pending) {
        const aimed = await artGeometry(p);
        const curve = await p.evaluate(() => document.querySelector('.arrow-curve').getAttribute('d'));
        await pending.resume();
        await waitTravelerArt(p, hero, 'traveler-male-warrior');
        assert.deepEqual(await artGeometry(p), aimed);
        assert.deepEqual(await hitRects(p), baseline, 'Decode during drag causes 0.00px unrounded hit-rect shift');
        assert.equal(await p.evaluate(() => document.querySelector('.arrow-curve').getAttribute('d')), curve);
        await gate.stop();
      }
      await capture(p, `${name}-aim`);
      await touch(p, 'touchCancel');
      assert.deepEqual(await hitRects(p), baseline);
      assert.equal(await p.evaluate(() => document.querySelector('#game').dataset.released), undefined);
      await aim();
      await touch(p, 'touchEnd');
      await p.until(() => !!document.querySelector('#game[data-released] .impact-pill'));
      await p.evaluate(() => {
        // Freeze the released contact frame so captures are timing-independent.
        for (const animation of document.querySelector('#game').getAnimations({ subtree: true })) {
          if (!(animation.effect.target.matches('.standee > :is(img, svg, .standee-shadow), .impact-fx > *'))) continue;
          animation.pause();
          const { delay } = animation.effect.getTiming();
          animation.currentTime = animation instanceof CSSAnimation ? 0 : Math.max(75, delay);
        }
      });
      assert.deepEqual((await hitRects(p)).slice(0, foes + 1), baseline.slice(0, foes + 1));
      await capture(p, `${name}-post-FX`);
      assert.deepEqual(p.errors, []);
    } catch (err) { throw new Error(name, { cause: err }); }
  }

  const real = await p.newPage();
  try {
    const audit = [];
    const count = watch(real, { audit });
    await monitor(real);
    await viewport(real, 390, 844);
    await navigate(real, '/custom.html');
    await real.until(() => !!document.querySelector('.bands[data-phase]'));
    for (const lang of locales) {
      const page = lang === 'en' ? '/custom.html' : '/sgstory/custom.html';
      const prefix = lang === 'en' ? '/' : '/sgstory/';
      const signature = [];
      for (const { heroId, seed, bytes, formation } of comparison()) {
        const start = audit.length;
        await real.evaluate((slot, bytes, langKey, lang) => {
          localStorage.setItem(slot, bytes); localStorage.setItem(langKey, lang);
          history.replaceState(null, '', location.pathname);
          window.beforeReload = true;
        }, CUSTOM_SAVE_KEY, bytes, LOCALE_KEY, lang);
        if (await real.evaluate(() => location.pathname) === page) await real.command('Page.reload');
        else await navigate(real, page);
        await real.until(path => location.pathname === path && !window.beforeReload && !!document.querySelector('.battlefield'), page);
        await waitTravelerArt(real, hero, `traveler-male-${heroId}`);
        assert.deepEqual(audit.slice(start).filter(event => event.path.includes('/assets/art/standees/')).map(event => event.path),
          [`${prefix}assets/art/standees/traveler-male-${heroId}.webp`]);
        await real.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(img => img.decode())); });
        assert.equal(await real.evaluate(() => document.documentElement.lang), lang);
        assert.equal(await real.evaluate(() => document.querySelector('.hero .standee').dataset.standee), heroId);
        assert.deepEqual(await real.evaluate(() => [...document.querySelectorAll('.enemy .standee')].map(el => el.dataset.standee)), formation);
        await capture(real, `traveler-seed-${seed}-${lang}-${heroId}`);
        await real.tap('.enemy'); await waitModal(real); await closeModal(real);
        await real.tap(control('drawPile'));
        await real.until(() => !!document.querySelector('.inspector[open]'));
        await real.tap('.inspector [data-testid="close-drawer"]');
        await real.until(() => !document.querySelector('.inspector[open]'));
        await real.tap(control('floor-pack')); await waitModal(real); await closeModal(real);
        assert.equal(await raw(real, CUSTOM_SAVE_KEY), bytes);
        assert.deepEqual(await writes(real), []);
        signature.push(await real.evaluate(() => document.querySelector('.hero .standee-overlay').currentSrc));
      }
      assert.notEqual(...signature);
    }
    assert.ok(count() > 0);
    assert.deepEqual(real.errors, []);
  } finally { await real.closePage(); }
  if (dir) {
    assert.equal(images.length, 112);
    await writeFile(await artifact('paths.txt'), `HEAD ${git('rev-parse', 'HEAD')}\nTree ${git('rev-parse', 'HEAD^{tree}')}\n${images.join('\n')}\n`);
  }
  console.log(`Modern battlefield: 36 cells, 0.00px pre-release shift, 4 matched Traveler views, ${images.length} PNGs (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); await origin.close(); }
