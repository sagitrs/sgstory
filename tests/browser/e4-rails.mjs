import assert from 'node:assert/strict';
import { contextModel } from '../../src/ui/context-model.js';
import { fixture } from '../fixtures/arc-build-flow.mjs';
import { key, rootOf } from '../fixtures/arc-journeys.mjs';

const desktop = { width: 1280, height: 800 };
const rail = 'aside[data-context-rail]';
const hand = '.hand [data-card-id]';
const strike = '[data-card-id="card-4"]';
const frames = p => p.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));

function install(locale, k, save) {
  localStorage.clear();
  localStorage.setItem('sgstory.locale.v1', locale);
  if (save) for (const [name, bytes] of [[k, save.root], ...save.parts]) localStorage.setItem(name, bytes);
  const trace = window.railTrace = { reads: [], writes: [], audio: [], opens: 0 };
  for (const [method, log] of [['getItem', 'reads'], ['setItem', 'writes']]) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function (name, ...args) {
      trace[log].push(name);
      return original.call(this, name, ...args);
    };
  }
  const show = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    trace.opens++;
    return show.call(this);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    trace.audio.push(performance.now());
    return start.apply(this, args);
  };
}

async function load(h, p, name, sample, save) {
  await h.configure(p, sample);
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + install + ')(...' + JSON.stringify([sample.locale, key,
      save && { root: save.root, parts: save.parts }]) + ')',
  });
  await p.command('Page.navigate', { url: p.url + name + '.html' });
  await p.until((name, locale) => (window.__SG_RELEASE__?.entryKey ?? location.pathname.split('/').at(-1).split('.')[0]) === name &&
    document.documentElement?.lang === locale && document.querySelector('#game button') &&
    (innerWidth < 960 || document.querySelector('aside[data-context-host]:not([hidden])')), name, sample.locale);
  await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await frames(p);
  if (h.buildId) assert.equal(await p.evaluate(() => window.__SG_RELEASE__.buildId), h.buildId);
}

async function layout(p, host) {
  await frames(p);
  const { width, height } = p.sample;
  const wide = width >= 960 && height >= 600;
  const data = await p.evaluate(selector => {
    const game = document.querySelector('#game');
    const box = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height, getComputedStyle(node).transform];
    };
    const rails = [...document.querySelectorAll(selector)].map((node, i) => ({
      side: node.dataset.contextRail, host: node.dataset.contextHost, box: box(node),
      sibling: node === (i ? game.nextElementSibling?.nextElementSibling : game.nextElementSibling),
      text: node.innerText, visible: node.checkVisibility(), inert: node.inert,
      overflow: node.scrollHeight > node.clientHeight, tab: node.tabIndex, label: node.ariaLabel,
      unsafe: node.matches('[aria-live],[role=button]') || !!node.querySelector(
        'button,input,form,a,[role=button],[aria-live],[role=status],[role=alert],[title],[hidden],[data-card-id],[data-cup],[data-vein]'),
      html: node.outerHTML,
    }));
    return { game: box(game), rails, width: innerWidth, height: innerHeight,
      scroll: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) };
  }, rail);
  assert.deepEqual([data.width, data.height], [width, height]);
  assert.ok(data.scroll <= width);
  const w = host === 'index' ? 420 : width < 500 ? width : 390;
  const ht = host === 'index' || width < 500 ? height : Math.min(height, 844);
  assert.deepEqual(data.game, [(width - w) / 2, (height - ht) / 2, w, ht, 'none'], host);
  assert.deepEqual(data.rails.map(r => r.side), wide ? ['left', 'right'] : []);
  for (const r of data.rails) {
    assert.equal(r.host, host);
    assert.ok(r.visible && r.sibling && r.text && !r.unsafe && !r.inert, JSON.stringify(r));
    assert.doesNotMatch(r.html, /drawPile|drawOrder|hiddenCup|cupOrder|veinMap|veinLayout|futureDrop|card-\d+|未揭示|隐藏杯|隐藏矿脉/i);
    assert.equal(r.tab, r.overflow ? 0 : -1);
    if (r.overflow) assert.ok(r.label);
    const [x, y, rw, rh, transform] = r.box;
    assert.equal(transform, 'none');
    assert.equal(rw, Math.min(292, width / 2 - 239));
    assert.equal(x, width / 2 + (r.side === 'left' ? -219 - rw : 219));
    assert.ok(rh > 0 && rh <= ht && y >= 0 && y + rh <= height);
    delete r.html;
  }
  return data;
}

async function focus(p, selector, index = 0) {
  const point = await p.evaluate((sel, i) => {
    const el = document.querySelectorAll(sel)[i];
    el.focus({ preventScroll: true });
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, selector, index);
  await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await frames(p);
  assert.ok(await p.evaluate((sel, i) => document.activeElement === document.querySelectorAll(sel)[i], selector, index));
  return p.evaluate(() => ({
    source: document.querySelector('[data-context-source]')?.dataset.contextSource,
    lines: [...document.querySelectorAll('.context-rail-right .context-rail-lines li')].map(n => n.innerText),
    log: [...document.querySelectorAll('.context-rail-log li')].map(n => n.innerText),
    opens: window.railTrace.opens,
  }));
}

async function fight(h, p, sample) {
  const save = await fixture('quick');
  await load(h, p, 'worlds', sample, save);
  await p.until(() => !!document.querySelector('[data-card-id=card-9]'));
  await p.tap('[data-card-id=card-9]');
  await p.tap('[data-target-id=player]');
  await p.until(k => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).revision === 1, key);
  await p.settled();
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(i => i.checkVisibility()).map(i => i.decode()));
    await Promise.allSettled(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime))
      .map(a => a.finished));
  });
  // Tab from the preceding public HUD control into the first remaining card.
  await p.evaluate(sel => {
    const buttons = [...document.querySelectorAll('#game button:enabled')].filter(b => b.checkVisibility() && b.tabIndex >= 0);
    buttons[buttons.indexOf(document.querySelector(sel)) - 1].focus({ preventScroll: true });
  }, strike);
  await p.key('Tab');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.cardId), 'card-4');
  const card = await focus(p, strike);
  const stage = await layout(p, 'worlds');
  if (sample.width >= 960) {
    assert.match(stage.rails[0].text, /F21/);
    checkCard(card, 27);
  }
  return { stage, card };
}

function checkCard(card, hp) {
  assert.equal(card.opens, 0);
  assert.equal(card.source, 'focus');
  assert.equal(card.lines.length, 5);
  assert.match(card.lines[1], /^(费用 |Cost )1$/);
  assert.match(card.lines.at(-1), new RegExp('.+ · .+33→' + hp));
  assert.equal(card.log.length, 1);
  assert.match(card.log[0], /0\s*→\s*5/);
}

async function capture(h, opts, p, network) {
  const frame = opts.frame;
  assert.equal(frame.id, '07-fight-context');
  const result = await fight(h, p, frame);
  if (frame.width < 960) {
    await p.tap(strike);
    await focus(p, strike);
    assert.ok(await p.evaluate(() => {
      const forecast = document.querySelector('.battle-forecast[data-priority=card]');
      return forecast?.checkVisibility() && forecast.innerText.trim();
    }));
  }
  const geometry = await h.geometry(p, strike);
  const meta = await p.evaluate(k => ({
    buildId: window.__SG_RELEASE__.buildId, font: getComputedStyle(document.querySelector('#game')).font,
    text: document.body.innerText, ...window.railTrace, after: JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).revision,
    frameMs: performance.now(), pace: localStorage.getItem('sgstory.combat.pace.v1') ?? 'standard',
  }), key);
  assert.equal(meta.after, 1);
  assert.deepEqual(p.errors, []);
  const row = await h.capture(p, frame, { ...geometry, ...meta, prefix: opts.prefix, seed: 0, seedType: 'number',
    fixture: 'quick', steps: ['Warrior F21', 'Defend → player', 'Focus Strike card-4',
      ...(frame.width < 960 ? ['Tap Strike for forecast'] : [])],
    before: 0, revision: meta.after, network });
  assert.deepEqual(Object.keys(row), h.indexFields);
  return result;
}

async function rotate(h, p) {
  const snapshot = () => p.evaluate((sel, k) => {
    const cards = [...document.querySelectorAll(sel)];
    window.originalHand ??= cards;
    return { raw: localStorage.getItem(k), ids: cards.map(c => c.dataset.cardId),
      same: cards.every((c, i) => c === window.originalHand[i]),
      selection: cards.filter(c => c.ariaPressed === 'true').map(c => c.dataset.cardId),
      focus: document.activeElement.dataset.cardId };
  }, hand, key);
  await p.tap(strike);
  await focus(p, strike);
  const before = await snapshot();
  assert.deepEqual(before.selection, ['card-4']);
  assert.equal(rootOf({ root: before.raw }).revision, 1);
  const sizes = [[959, 800], [960, 800], [959, 800], [768, 1024], [1024, 768], [768, 1024],
    [1280, 800], [390, 844], [1280, 800]];
  const layouts = [];
  for (const [width, height] of sizes) {
    await h.configure(p, { ...p.sample, width, height });
    layouts.push(await layout(p, 'worlds'));
    assert.deepEqual(await snapshot(), before);
  }
  await p.key('Escape');
  const point = (await h.geometry(p, strike)).hits[0].points[0];
  const mouse = (type, buttons, y) => p.command('Input.dispatchMouseEvent',
    { type, x: point.x, y, button: 'left', buttons, clickCount: 1 });
  await p.evaluate(() => addEventListener('pointerdown', e => { window.dragId = e.pointerId; }, { once: true }));
  await mouse('mousePressed', 1, point.y);
  await mouse('mouseMoved', 1, point.y - 110);
  await p.until(s => document.querySelector(s).hasPointerCapture(window.dragId) &&
    !!document.querySelector('[data-stage-aiming]'), strike);
  await h.configure(p, { width: 390, height: 844 });
  await frames(p);
  assert.ok(await p.evaluate(s => !document.querySelector(s).hasPointerCapture(window.dragId) &&
    !document.querySelector('[data-stage-aiming]'), strike));
  await mouse('mouseReleased', 0, point.y - 110);
  await frames(p);
  const after = await snapshot();
  assert.equal(after.raw, before.raw);
  assert.ok(after.same);
  assert.deepEqual(after.selection, []);
  return layouts;
}

async function inspect(h, p, sample) {
  const first = await fight(h, p, sample);
  const second = await focus(p, '[data-card-id=card-11]');
  checkCard(second, 25);
  assert.notEqual(second.lines[0], first.card.lines[0]);
  await p.evaluate(() => {
    window.railUpdates = 0;
    new MutationObserver(() => window.railUpdates++).observe(document.querySelector('.context-rail-right'),
      { subtree: true, childList: true });
  });
  let decoded;
  const press = await h.press(p, strike, { group: '#game button', hold: async () => {
    decoded = await p.evaluate(async () => {
      const images = [...document.images].filter(i => i.checkVisibility());
      await Promise.all(images.map(i => i.decode()));
      return images.map(i => [i.currentSrc, i.naturalWidth, i.naturalHeight]);
    });
    assert.ok(decoded.length && decoded.every(([, w, h]) => w && h));
    await frames(p);
    assert.equal(await p.evaluate(() => document.querySelector('[data-context-source]').dataset.contextSource), 'selected');
  } });
  assert.ok(await p.evaluate(() => window.railUpdates > 0));
  const details = '[data-control=details]';
  await p.tap(details);
  await p.until(() => document.querySelector('dialog[open]')?.contains(document.activeElement) &&
    document.querySelectorAll('aside[inert]').length === 2);
  await p.key('Escape');
  await p.until(() => !document.querySelector('dialog[open],aside[inert]') &&
    document.activeElement.dataset.cardId === 'card-4');
  await p.key('Escape');
  const rotations = await rotate(h, p);
  await load(h, p, 'worlds', sample, await fixture('fork'));
  const doors = [];
  for (const i of [0, 1]) {
    const door = await focus(p, '[data-arc-door] [data-arc-choice-key]', i);
    const expected = await p.evaluate(i => {
      const node = document.querySelectorAll('[data-arc-door]')[i];
      return [node.querySelector('h3').textContent.trim(), node.querySelector('.arc-stage-door-facts').textContent];
    }, i);
    assert.equal(door.opens, 0);
    assert.equal(door.source, 'focus');
    assert.equal(door.lines[0], expected[0]);
    assert.ok(door.lines[1].includes(expected[1]));
    doors.push(door);
  }
  assert.notDeepEqual(doors[0].lines, doors[1].lines);
  // K (eed98fe) required Details once per card for these two forecasts.
  const drawers = { baseline: 2, observed: second.opens + doors[1].opens };
  assert.ok(drawers.observed < drawers.baseline);
  return { first, second, press, decoded, rotations, doors, drawers };
}

// These live boards have covered cups or unrevealed veins. Even on focus the
// rails may contain only public route copy and the default inspection hint.
async function hiddenBoards(h, p, sample) {
  const checks = [];
  for (const [name, selector] of [['cup-live', '[data-control=cup-drink]'], ['dig-live', '[data-control^=dig-cell-]:enabled']]) {
    const save = await fixture(name);
    await load(h, p, 'worlds', sample, save);
    const card = await focus(p, selector);
    const view = await layout(p, 'worlds');
    const expected = contextModel({ host: 'worlds', locale: sample.locale });
    assert.deepEqual(card.lines, expected.right.lines);
    assert.deepEqual(card.log, []);
    assert.equal(card.source, 'static');
    const route = await p.evaluate(() => [...document.querySelectorAll('.context-rail-left li')].map(n => n.innerText));
    assert.equal(route.length, 1);
    assert.ok(route[0].startsWith('F' + save.summary.depth.split(':')[1]));
    checks.push({ name, view });
  }
  return checks;
}

export async function run(h, opts) {
  const origin = opts.root ? await h.releaseOrigin({ root: opts.root }) : await h.portalOrigin();
  try {
    const p = await h.openChromium(h.binary, { url: new URL(opts.prefix, origin.url).href });
    try {
      const results = [];
      if (opts.audit) return await capture(h, opts, p, origin.requests);
      for (const locale of ['zh-CN', 'en']) {
        const sample = { ...desktop, locale };
        const hosts = {};
        for (const name of ['index', 'worlds', 'custom', 'tavern', 'classic', 'kiln']) {
          await load(h, p, name, sample, name === 'worlds' ? await fixture('quick') : null);
          hosts[name] = await layout(p, name);
        }
        results.push({ locale, hosts, inspection: await inspect(h, p, sample),
          privacy: await hiddenBoards(h, p, sample) });
        assert.deepEqual(p.errors, []);
      }
      return results;
    } finally { await p.close(); }
  } finally { await origin.close(); }
}
