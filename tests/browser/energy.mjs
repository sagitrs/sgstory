// CHROMIUM_BIN=/path/to/chromium node tests/browser/energy.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { openChromium } from './chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
function assertExternal(path) {
  const local = relative(repo, path);
  assert.ok(isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
}
if (out) {
  assertExternal(out);
  await mkdir(out, { recursive: true });
  assertExternal(await realpath(out));
}

const { states, worst } = proportionsFixtures();
const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until } = browser;
const frames = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function load(locale, energy, maxEnergy, dense = false) {
  const state = structuredClone(dense ? states.worst : states.combat);
  Object.assign(state.combat.player, { energy, maxEnergy, ...(dense && { block: 12 }) });
  state.player.maxEnergy = maxEnergy;
  await evaluate((saveKey, snapshot, localeKey, lang) => {
    localStorage.setItem(saveKey, JSON.stringify({ snapshot, history: [] }));
    localStorage.setItem(localeKey, lang);
    window.pendingReload = true;
  }, SAVE_KEY, serializeState(state), LOCALE_KEY, locale);
  await command('Page.reload');
  await until(lc => !window.pendingReload && document.querySelector('#game')?.dataset.phase === 'combat' &&
    document.documentElement.lang === lc, locale === 'zh' ? 'zh-CN' : 'en');
  await browser.settled();
  await evaluate(() => document.fonts.ready.then(() => true));
}
async function shot(name) {
  if (!out) return;
  await frames();
  await browser.shot(join(out, `${name}.png`));
}

function luminance([r, g, b]) {
  const linear = [r, g, b].map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function contrast({ background, colors }) {
  // Opaque sRGB gradient, with every channel brightest at the same stop.
  // This bounds the contrast across the fill, without counting the text-shadow.
  const stops = [...background.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map(match => match.slice(1).map(Number));
  assert.match(background, /^radial-gradient\(circle(?: in srgb)?, /);
  assert.equal(stops.length, 2);
  let [light, dark] = stops;
  if (luminance(light) < luminance(dark)) [light, dark] = stops.toReversed();
  assert.ok(light.every((value, i) => value >= dark[i]), background);
  return Math.min(...colors.map(color => (luminance(color.match(/\d+/g).map(Number)) + .05) / (luminance(light) + .05)));
}

async function measureEnergy() {
  return evaluate(() => {
    const orb = document.querySelector('.energy');
    const current = orb.querySelector('strong');
    const max = orb.querySelector('small');
    const label = orb.querySelector(':scope > span');
    const style = getComputedStyle(orb);
    const textStyles = [current, max, label].map(el => getComputedStyle(el));
    const box = el => el.getBoundingClientRect().toJSON();
    const bounds = box(orb);
    const radius = bounds.width / 2 - parseFloat(style.borderLeftWidth);
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.lang = document.documentElement.lang;
    const padding = [current, max, label].map((el, i) => {
      // Range gives the text's advance box; check the ink, not the font's
      // ascender/descender space. A zero-size inline box locates the baseline.
      const node = el.firstChild;
      const marker = document.createElement('i');
      marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      el.prepend(marker);
      const baseline = marker.getBoundingClientRect().top;
      marker.remove();
      const { fontSize, fontWeight, fontFamily, letterSpacing } = textStyles[i];
      ctx.font = `${fontWeight} ${fontSize} ${fontFamily}`;
      ctx.letterSpacing = letterSpacing === 'normal' ? '0px' : letterSpacing;
      const range = document.createRange();
      range.selectNodeContents(node);
      const { left: start, right: end } = range.getBoundingClientRect();
      const ink = ctx.measureText(node.data);
      const left = start - ink.actualBoundingBoxLeft;
      const right = end - ink.width + ink.actualBoundingBoxRight;
      const top = baseline - ink.actualBoundingBoxAscent;
      const bottom = baseline + ink.actualBoundingBoxDescent;
      return radius - Math.hypot(Math.max(cx - left, right - cx), Math.max(cy - top, bottom - cy));
    });
    return {
      bounds, row: box(orb.parentElement), hero: box(document.querySelector('.hero')),
      piles: [...document.querySelectorAll('.piles button')].map(box),
      state: orb.dataset.energyState, digits: orb.dataset.energyDigits ?? null, values: [current.firstChild.data, max.textContent, label.textContent],
      background: style.backgroundImage, border: style.borderTop, glow: style.boxShadow,
      colors: textStyles.map(text => text.color), sizes: textStyles.map(text => parseFloat(text.fontSize)),
      weight: Number(textStyles[0].fontWeight), tabular: textStyles.slice(0, 2).every(text => text.fontVariantNumeric === 'tabular-nums'),
      padding,
    };
  });
}

async function checkEnergy(width, locale, energy, maxEnergy, expected) {
  const actual = await measureEnergy();
  const context = `${width}px ${locale} ${energy}/${maxEnergy}`;
  const { bounds: orb, hero, piles, row } = actual;
  const wide = energy >= 10 || maxEnergy >= 10;
  assert.equal(actual.state, expected, context);
  assert.equal(actual.digits, wide ? 'wide' : null, context);
  assert.deepEqual(actual.values, [String(energy), `/${maxEnergy}`, locale === 'zh' ? '能量' : 'Energy'], context);
  assert.equal(orb.width, orb.height, context);
  assert.ok(orb.width >= (width === 350 ? 56 : 60) && orb.width <= 64, context);
  assert.equal(row.height, 66, context);
  assert.equal(hero.height, row.height, context);
  assert.ok(orb.top > row.top && orb.bottom < row.bottom && orb.left > hero.right && orb.right < piles[0].left, context);
  assert.deepEqual(piles.map(({ width, height }) => [width, height]), [[44, 44], [44, 44], [44, 44]], context);
  assert.equal(actual.weight, 850, context);
  assert.ok(actual.tabular, context);
  const [current, max, label] = actual.sizes;
  assert.ok(wide ? current >= 21 && current <= 22 : current >= 26 && current <= 28, context);
  assert.equal(max, wide ? 11 : 12, context);
  assert.equal(label, 10, context);
  actual.contrast = contrast(actual);
  assert.ok(actual.contrast >= 4.5, `${context}: minimum text contrast ${actual.contrast}:1`);
  assert.ok(actual.padding.every(px => px > 0), `${context}: text inset from inner rim ${actual.padding.join(', ')}px`);
  return actual;
}

const hitRects = () => evaluate(() => [...document.querySelectorAll('.actor, .hand [data-card-id]')]
  .map(el => el.getBoundingClientRect().toJSON()));
const point = selector => evaluate(sel => {
  const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);
const touch = (type, point) => command('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
async function checkDenseHero(locale, energy) {
  await load(locale, energy, 3, true);
  const actual = await checkEnergy(350, locale, energy, 3, energy === 3 ? 'ready' : 'over');
  const idle = await hitRects();
  assert.equal(idle.length, 14, 'Three enemies, one hero and ten cards');
  await touch('touchStart', await point(`[data-card-id="${worst[1].id}"]`));
  await touch('touchMove', await point('.hero'));
  await until(() => Boolean(document.querySelector('.hero [data-preview]:not([hidden])')));
  const hero = await evaluate(() => {
    const panel = document.querySelector('.hero');
    const bounds = panel.getBoundingClientRect();
    const rect = el => el.getBoundingClientRect();
    const contains = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right &&
      inner.top >= outer.top && inner.bottom <= outer.bottom;
    const children = [...panel.querySelectorAll('.actor-name, .vitals, .hp-bar, [data-preview], .chip')];
    const boxes = children.map(rect);
    const textClipping = children.flatMap(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = rect(el);
      return [...range.getClientRects()].filter(text => !contains(bounds, text) || text.left < box.left || text.right > box.right)
        .map(() => el.textContent.trim());
    });
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const overlap = boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b, j) =>
      overlaps(a, b) ? [[children[i].className, children[i + j + 1].className]] : []));
    const forecast = document.querySelector('[data-line-preview]:not([hidden]), [data-forecast-dock]:not([hidden])');
    const controls = [...document.querySelectorAll('.energy, .piles')];
    return {
      overflow: panel.scrollWidth > panel.clientWidth || panel.scrollHeight > panel.clientHeight,
      outside: boxes.some(box => !contains(bounds, box)), textClipping, overlap,
      chips: panel.querySelectorAll('.chip').length, enemies: document.querySelectorAll('.enemy').length,
      shield: panel.querySelector('.shield').textContent.trim(), preview: panel.querySelector('[data-preview]').textContent,
      controlsVisible: Boolean(forecast) && controls.every(el => !overlaps(rect(forecast), rect(el))),
      hit: document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === panel,
    };
  });
  assert.deepEqual(hero, {
    overflow: false, outside: false, textClipping: [], overlap: [], chips: 3, enemies: 3, shield: '12',
    preview: locale === 'zh' ? '护甲 12→16 (+4)' : 'BLK 12→16 (+4)', controlsVisible: true, hit: true,
  });
  assert.deepEqual(await hitRects(), idle, 'Unrounded pre-release hit rectangles');
  if ((locale === 'zh' && energy === 3) || (locale === 'en' && energy === 12)) {
    await shot(`${locale}-350x740-worst-${energy === 3 ? 'ready' : 'wide'}`);
  }
  await touch('touchCancel');
  report(`${locale} 350x740 dense ${energy}/3 with live preview`, actual);
}

function report(context, { bounds, row, hero, piles, contrast, padding }) {
  const format = ({ x, y, width, height }) => `${width}×${height} @ (${x}, ${y})`;
  console.log(`${context}: orb ${format(bounds)}; row ${row.height}px; hero ${format(hero)}; piles ${piles.map(format).join(', ')}; ` +
    `contrast ≥ ${contrast.toFixed(2)}:1; inset ≥ ${Math.min(...padding).toFixed(2)}px.`);
}

try {
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await command('Page.navigate', { url: browser.url });
  await until(() => Boolean(document.querySelector('#game .hand')));
  for (const [width, height] of [[390, 844], [350, 740]]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    for (const locale of ['zh', 'en']) {
      const looks = [];
      for (const [energy, maxEnergy, state] of [[3, 3, 'ready'], [0, 3, 'empty'], [7, 3, 'over'], [12, 3, 'over'], [12, 10, 'over']]) {
        await load(locale, energy, maxEnergy);
        const actual = await checkEnergy(width, locale, energy, maxEnergy, state);
        if (energy < 10) {
          looks.push(actual);
          if (width === 390) await shot(`${locale}-390x844-${state}`);
        }
        report(`${locale} ${width}x${height} ${energy}/${maxEnergy}`, actual);
      }
      for (const property of ['background', 'border', 'glow']) assert.equal(new Set(looks.map(look => look[property])).size, 3, property);
      assert.equal(looks[0].border, '2px solid rgb(255, 228, 156)');
      if (width === 350) for (const energy of [3, 12]) await checkDenseHero(locale, energy);
    }
  }
  assert.deepEqual(browser.errors, []);
  console.log('20 energy cases and 4 dense hero previews passed; unrounded pre-release hit-rect shift 0.00px; zero Chromium errors.');
} finally {
  await browser.close();
}
