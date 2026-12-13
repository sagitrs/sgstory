// T owns scheduling, slot installation, physical input, G2 and the PNG index.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { arcTower } from '../../src/engine/arc-run.js';
import { holdAdmission } from './r3-races.mjs';
import { action, control, end, key } from '../fixtures/arc-journeys.mjs';

const choice = id => `[data-arc-choice-key="${id}"]`;
const zone = id => `[data-inspector-action="zone"][data-value="${id}"]`;
const take = action('draft-take'), skip = choice('draft/-/-'), relic = action('relic-detail');
const rest = choice('rest/-/-'), sound = control('combat-sound');
const preference = 'sgstory.sound.v1', legacy = 'sgstory.pantheon.sound.v1';
const flash = '[data-rivet-flash][data-impact-kind="rivet"]';
const pill = '.impact-pill[data-impact-kind="rivet"]';
const numbers = '.cost,.energy,.vitals,.intent,.health,.gold,[data-number],[data-arc-cost],[data-arc-shortfall],.card-micro';
const visible = (p, selector) => p.evaluate(s => !!document.querySelector(s)?.checkVisibility(), selector);
const wait = (p, selector) => p.until(s => document.querySelector(s)?.checkVisibility(), selector);
const focused = (p, selector) => p.until(s => document.activeElement.matches(s), selector);
const readText = (p, selector = 'body') => p.evaluate(s => {
  const node = document.querySelector(s);
  if (!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) throw Error('Not visible ' + s);
  return node.innerText.replace(/\s+/g, ' ').trim();
}, selector);
function includes(text, ...expected) {
  for (const pattern of expected) assert.match(text, pattern);
}

// Installed before T's seed script. Ignore fixture setup, including its clear,
// then observe actual Storage calls and Web Audio nodes without replacing either.
function observe(slot, denyContext) {
  const t = window.quality = { calls: [], voices: [], contexts: [], restored: false, hidden: 0 };
  addEventListener('pageshow', e => { t.restored = e.persisted; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) t.hidden++; });
  for (const op of ['getItem', 'setItem', 'removeItem', 'clear']) {
    const native = Storage.prototype[op];
    Storage.prototype[op] = function (...args) {
      const track = window.arcWrites && this === localStorage;
      if (track) t.calls.push([op, args[0]?.startsWith(slot + '.') ? slot + '.*' : args[0]]);
      if (track && op === 'setItem' && args[0] === slot && t.rejectSave)
        throw new DOMException('Story quota', 'QuotaExceededError');
      const result = native.apply(this, args);
      if (track && op === 'setItem' && args[0] === slot) {
        t.saved = JSON.parse(JSON.parse(args[1]).snapshot).revision;
        t.base = null;
      }
      return result;
    };
  }
  const Native = window.AudioContext;
  window.AudioContext = window.webkitAudioContext = class extends Native {
    constructor(...args) {
      if (denyContext) { t.denied = true; throw new Error('Audio unavailable'); }
      super(...args);
      t.contexts.push(this);
    }
  };
  const clock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime').get;
  Object.defineProperty(BaseAudioContext.prototype, 'currentTime', { configurable: true, get() {
    const now = clock.call(this);
    t.base ??= now;
    return now;
  } });
  const destinations = new WeakMap(), frequencies = new WeakMap(), sources = new WeakMap();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (...args) {
    destinations.set(this, args[0]);
    return connect.apply(this, args);
  };
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (...args) {
    frequencies.set(this, args[0]);
    return set.apply(this, args);
  };
  for (const type of [AudioScheduledSourceNode, AudioBufferSourceNode]) {
    for (const op of ['start', 'stop']) {
      if (!Object.hasOwn(type.prototype, op)) continue;
      const native = type.prototype[op];
      type.prototype[op] = function (...args) {
        const result = native.apply(this, args);
        const at = args[0] ?? 0;
        if (op === 'start') {
          let node = this;
          while (node && !node.frequency) node = destinations.get(node);
          const voice = { start: at, base: t.base, hz: frequencies.get(node?.frequency), wave: node?.type,
            revision: t.saved, ended: false };
          sources.set(this, voice);
          t.voices.push(voice);
          this.addEventListener('ended', () => { voice.ended = true; }, { once: true });
        } else if (sources.has(this)) {
          const voice = sources.get(this);
          voice.planned ??= at;
          voice.end = at;
        }
        return result;
      };
    }
  }
}

async function monitor(p, deny = false) {
  p.on('Network.responseReceived', ({ type, response }) => {
    assert.ok(type !== 'Media' && !response.mimeType.startsWith('audio/'), response.url);
  });
  await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + observe + ')(' + JSON.stringify(key) + ',' + deny + ')',
  });
}

async function evidence(p) {
  const data = await p.evaluate(() => ({
    calls: quality.calls, contexts: quality.contexts.map(c => c.state), voices: quality.voices,
    hidden: quality.hidden, restored: quality.restored,
  }));
  assert.ok(data.contexts.length <= 1);
  assert.ok(data.calls.some(([op, k]) => op === 'getItem' && k === key));
  for (const [op, id] of data.calls) {
    assert.notEqual(op, 'clear');
    assert.doesNotMatch(id, /^sgstory\.(tavern|custom|run|kiln)\.v1(?:\.|$)/);
    if (id === legacy) assert.equal(op, 'getItem');
  }
  const mount = p.sample.prefix.replace(/\/$/, '') || '/';
  assert.ok(p.network.length && p.network.every(request => request.prefix === mount && request.path.startsWith(p.sample.prefix)));
  return data;
}

async function tabTo(h, selector) {
  const { p } = h;
  for (let n = 0; n < 40; n++) {
    if (await p.evaluate(s => document.activeElement.matches(s), selector)) return;
    await h.keyboard(p, 'Tab');
  }
  assert.fail('Unreachable by Tab ' + selector);
}

async function draft(h, state, check) {
  const { p } = h, { draft } = p.fixture.summary;
  const chisel = state === 4, rogue = state === 2;
  const keys = draft.map(id => 'draft/-/' + id);
  const selected = choice(keys[chisel ? 1 : 0]);
  const rows = await p.evaluate(() => [...document.querySelectorAll('button[data-arc-choice-key^="draft/-/"]')]
    .filter(e => e.dataset.arcChoiceKey !== 'draft/-/-' && e.checkVisibility())
    .map(e => [e.dataset.arcChoiceKey, e.querySelector('.card-face[data-surface=draft] .cost')?.innerText]));
  assert.deepEqual(rows.map(r => r[0]), keys, 'E3 requires all three draft choices on the first screen');
  if (!chisel) assert.deepEqual(rows.map(r => r[1]), ['1', '0', '1']);
  else assert.equal(rows[1][1], '2');
  await readText(p, skip);
  assert.ok(await visible(p, take + ':is(:disabled,[aria-disabled=true])'));
  const footer = () => p.evaluate((...selectors) => selectors.map(s =>
    document.querySelector(s).getBoundingClientRect().toJSON()), skip, take);
  await check('initial');
  const initial = await footer();
  if (p.sample.mode === 'keyboard') {
    await tabTo(h, selected);
    await h.keyboard(p, 'Tab');
    await h.keyboard(p, 'Tab', { shift: true });
    await focused(p, selected);
    await h.keyboard(p, 'Enter', { repeat: true });
    await wait(p, selected + '[aria-pressed=true]');
    await h.keyboard(p, 'Escape');
    await wait(p, selected + '[aria-pressed=false]');
    await tabTo(h, selected);
    await h.keyboard(p, 'Space');
  } else await h.press(p, selected);
  await wait(p, selected + '[aria-pressed=true]');
  await wait(p, take + ':enabled:not([aria-disabled=true])');
  await h.unchanged(p);
  assert.deepEqual(await footer(), initial, 'Draft footer moved on selection');
  const text = await readText(p);
  if (chisel) {
    includes(text, /千锻凿|Forge Chisel/i, /0\s*阶|阶\s*0|rank\s*0/i, /\b11\b/, /\b13\b/,
      /结算|带回|settle|clear|bring back/i);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('button')].filter(b =>
      b.checkVisibility() && /^(upgrade|强化|升级)/i.test(b.innerText.trim())).map(b => b.innerText)), []);
    return;
  }
  const count = p.fixture.summary.cards.filter(c => c.cardId === draft[0] && !c.upgraded).length;
  includes(text, new RegExp(count + '\\s*→\\s*' + (count + 1)));
  const hint = await readText(p, selected + ' .card-hint');
  if (rogue) includes(hint, /weak|虚弱/i, /poison|毒/i);
  else includes(hint, /Twin Cut|双斩/i, /(?:\+|多)\s*4/);
  assert.ok((await readText(p, relic)).length);
  if (!rogue) {
    includes(await readText(p, relic), /炉裙|Slag Apron/i, /5\s*点?\s*(甲|格挡|Block)/i);
    const scaledEnglish = p.sample.locale === 'en' && ['scale', 'combined'].includes(p.sample.mode);
    assert.ok(await p.evaluate((s, allowWrap) => {
      const range = document.createRange();
      const node = document.querySelector(s);
      range.selectNodeContents(node.querySelector('span') ?? node);
      const lines = [...range.getClientRects()].filter(r => r.width && r.height).map(r => r.y + r.height / 2);
      if (!lines.length) return false;
      if (allowWrap) return new Set(lines.map(y => Math.round(y / 10))).size <= 2;
      return Math.max(...lines) - Math.min(...lines) < 10;
    }, relic, scaledEnglish), scaledEnglish ? 'Slag Apron must occupy one or two lines' : 'Slag Apron must occupy one line');
  }
  if (state === 3) {
    await h.press(p, relic);
    await h.settle(p);
    const detail = await readText(p, await visible(p, 'dialog[open]') ? 'dialog[open]' : 'body');
    includes(detail, /Slag Apron|炉裙/i, /开局|战斗开始|battle start|start of (?:each )?(?:battle|combat)/i,
      /5\s*(点)?\s*(甲|格挡|Block)/i, /搭配|组合|联动|防守够用|先出攻击|攻击牌|synerg|combo|pair|attack/i);
  }
}

async function inspector(h, check) {
  const { p } = h;
  if (p.sample.mode === 'keyboard' || p.sample.width >= 600 && !p.sample.formal) {
    const card = '.hand [data-card-id="card-9"]';
    await tabTo(h, card);
    await h.keyboard(p, 'Enter');
    await wait(p, card + '[aria-pressed=true]');
    await h.keyboard(p, 'Escape');
    await wait(p, card + '[aria-pressed=false]');
    await h.unchanged(p);
  }
  await h.press(p, control('deck'));
  await wait(p, zone('run') + '[aria-pressed=true]');
  const grid = () => p.evaluate(() => {
    const body = document.querySelector('.inspector-body'), r = body.getBoundingClientRect();
    const tile = [...body.querySelectorAll('[data-inspector-stack]')].find(t => t.getBoundingClientRect().bottom > r.top);
    return { top: body.scrollTop, left: body.scrollLeft, x: r.x + r.width / 2, y: r.y + r.height / 2,
      filter: document.querySelector('.inspector-chips [aria-pressed=true]').dataset.value,
      first: tile?.dataset.inspectorStack };
  });
  const initial = await grid();
  assert.deepEqual([initial.top, initial.left], [0, 0]);
  await check('deck');
  await p.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: initial.x, y: initial.y, deltaX: 0, deltaY: 180 });
  await p.until(() => document.querySelector('.inspector-body').scrollTop > 0);
  await delay(250);
  const before = await grid();
  assert.ok(before.first && before.top >= 1, 'rev42 requires real overflow');
  for (const id of ['drawPile', 'items', 'run']) {
    await h.press(p, zone(id));
    await wait(p, zone(id) + '[aria-pressed=true]');
    await h.settle(p);
    if (id === 'drawPile') {
      includes(await readText(p, '.inspector-summary'), /2/, /hidden|隐藏/i);
      const tiles = await p.evaluate(() => [...document.querySelectorAll('[data-inspector-stack]')].map(e => e.outerHTML));
      assert.equal(tiles.length, 2);
      assert.doesNotMatch(tiles.join(''), /card-\d+|data-(?:index|order|instance)|top card|牌顶/i);
      includes(await readText(p, '.inspector-grid'), /strike|打击/i, /twin cut|双斩/i);
    }
    if (id === 'items') await wait(p, '[data-inspector-action=primary][data-value=relics][aria-pressed=true]');
  }
  const after = await grid();
  await focused(p, zone('run'));
  assert.deepEqual([after.filter, after.first, after.left], [before.filter, before.first, 0]);
  assert.ok(after.top >= 1 && Math.abs(after.top - before.top) <= 1);
  return { from: before.top, to: after.top, filter: after.filter };
}

async function legacyPairs(h) {
  const { p } = h;
  const edit = 'button[data-arc-local="legacy-edit"]';
  const pages = `[data-arc=legacy] ${edit}[data-legacy-kind="page"]:enabled`;
  async function turnPage(direction) {
    const labels = await p.evaluate(s => [...document.querySelectorAll(s)]
      .filter(b => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map(b => b.innerText), pages);
    const index = labels.findIndex(label => direction.test(label));
    assert.ok(index >= 0, 'Missing enabled legacy page control ' + direction);
    await h.press(p, pages, { index });
    await h.settle(p);
  }
  // Pending order places the upgraded Twin Cut last and Grit first.
  // Walk the actual two-card pages in both directions, retaining selection.
  for (const id of ['card-11', 'card-12']) {
    const row = `[data-arc=legacy] li[data-arc-card="${id}"]`;
    const keep = `${row} ${edit}[data-legacy-kind="keep"]`;
    const fallback = `[data-arc=legacy] button:is([data-arc-value="${id}"],[data-arc-value="group:${id}"])`;
    const direction = id === 'card-11' ? /下(?:一)?页|next/i : /上(?:一)?页|prev/i;
    for (let n = 1; n < p.fixture.summary.pending.ids.length && !await visible(p, row); n++)
      await turnPage(direction);
    includes(await readText(p, row + ' .card-face[data-surface=legacy]'),
      id === 'card-11' ? /双斩\s*\+|Twin Cut\s*\+/i : /斗志|Grit/i);
    await h.press(p, await visible(p, keep) ? keep : fallback);
    await h.unchanged(p);
  }
  for (const key of ['strike', 'defend']) {
    await h.press(p, `[data-arc=legacy] ${edit}[data-legacy-kind="add-slot"][data-legacy-key="${key}"]:enabled`);
    await h.settle(p);
  }
  includes(await readText(p, '[data-arc=legacy]'), /双斩\s*\+|Twin Cut\s*\+/i, /斗志|Grit/i,
    /(?:攻|attack|atk)[^\d]*6\s*→\s*6/i, /(?:防|defen[cs]e|def)[^\d]*4\s*→\s*3/i);
  for (const id of ['legacy-submit', 'legacy-skip']) await wait(p, action(id) + ':enabled:not([aria-disabled=true])');
}

// Sample the real C2 track. Its cleanup uses rAF, independently of the WAAPI
// compositor. Hold that pending callback only in the isolated audit document.
function observeImpact(flash, pill, frameMs) {
  const t = window.quality, raf = window.requestAnimationFrame;
  if (frameMs != null) window.requestAnimationFrame = fn => raf.call(window, time => {
    if (!t.frozen) fn(time);
  });
  const observer = new MutationObserver(() => {
    const dot = document.querySelector(flash), label = document.querySelector(pill);
    if (!dot || !label || t.impact) return;
    observer.disconnect();
    const track = dot.getAnimations()[0];
    t.impact = { duration: track?.effect.getTiming().duration ?? 0, text: label.innerText,
      at: document.timeline.currentTime, revision: t.saved };
    if (frameMs != null && track) {
      const epoch = track.startTime;
      // Let C2 publish all due facts, then remove rAF rounding on the
      // compositor tracks using their own common document time origin.
      const freeze = time => {
        if (time < epoch + frameMs) return raf.call(window, freeze);
        for (const a of document.getAnimations()) {
          if (a.startTime == null) continue;
          const seek = epoch + frameMs - a.startTime;
          a.pause();
          a.currentTime = seek;
        }
        t.frozen = true;
        window.requestAnimationFrame = raf;
      };
      raf.call(window, freeze);
    } else {
      const sample = time => {
        if (dot.isConnected && label.isConnected && Number(getComputedStyle(dot).opacity) > 0)
          t.impact.lastVisible = time - t.impact.at;
        if (dot.isConnected && time - t.impact.at < 1000) raf.call(window, sample);
        else t.impact.removed = !dot.isConnected;
      };
      raf.call(window, sample);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function cue(voices, revision, mode, fast, fire) {
  const parts = voices.filter(v => v.revision === revision);
  if (mode === 'mute') return assert.deepEqual(parts, []);
  if (mode === 'reduced') {
    assert.ok(parts.length <= 1 && parts.every(v => v.hz === 660));
    return;
  }
  const expected = fire ? [[760, 0, fast ? 75 : 145, 'bandpass'], [1650, 42, 36, 'highpass']]
    : [[1320, 0, fast ? 55 : 88, 'triangle'], [1980, 0, 48, 'sine']];
  for (const [index, [hz, offset, duration, wave]] of expected.entries()) {
    const matches = parts.filter(v => v.hz === hz);
    assert.equal(matches.length, fast && index ? 0 : 1, JSON.stringify({ revision, hz, parts }));
    for (const v of matches) {
      assert.equal(v.wave, wave);
      assert.ok(Math.abs(1000 * (v.start - v.base) - offset) < 8);
      assert.ok(Math.abs(1000 * (v.planned - v.start) - duration) < .01);
    }
  }
  if (!fire) assert.ok(!parts.some(v => [570, 1140].includes(v.hz)), 'duplicate block');
}

async function rivet(h, check, frameMs, fast) {
  const { p } = h;
  await h.press(p, action('refit-card-12'));
  await h.press(p, action('refit-accept'));
  await h.committed(p, { type: 'ARC', op: 'refit', id: 'card-12' });
  await wait(p, end);
  await h.press(p, end);
  await wait(p, end + '[data-end-armed]');
  await h.unchanged(p);
  await delay(360);
  await h.press(p, end);
  await h.committed(p, { type: 'END_TURN' });
  await delay(550);
  const card = '.hand [data-card-id="card-12"]';
  await wait(p, card + ' [data-rivet=ready]');
  await check('ready');
  await h.press(p, card);
  await h.unchanged(p);
  assert.ok(!(await evidence(p)).voices.some(v => v.hz === 1320 || v.hz === 1980));
  await p.evaluate(observeImpact, flash, pill, frameMs);
  await h.press(p, '[data-target-id=player]');
  await h.committed(p, { type: 'PLAY_CARD', cardInstanceId: 'card-12', targetId: 'player' });
  await p.until(freeze => freeze ? quality.frozen : quality.impact?.removed, frameMs != null);
  const impact = await p.evaluate(() => quality.impact);
  assert.equal(impact.revision, 57);
  assert.equal(impact.duration, p.sample.mode === 'reduced' ? 0 : fast ? 80 : 160);
  includes(impact.text, /\+3\s*(Block|甲)/i);
  if (frameMs != null) {
    assert.equal(frameMs, 80);
    impact.frameMs = await p.evaluate(s => document.querySelector(s).getAnimations()[0].currentTime, flash);
    assert.ok(Math.abs(impact.frameMs - frameMs) < .001);
    assert.ok(await p.evaluate((...selectors) => selectors.every(s => {
      const nodes = document.querySelectorAll(s), n = nodes[0], b = n.getBoundingClientRect();
      return nodes.length === 1 && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        b.width > 0 && b.height > 0 && b.top >= 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
    }), flash, pill));
  } else {
    assert.ok(impact.lastVisible >= 0);
    if (impact.duration) assert.ok(Math.abs(impact.lastVisible - impact.duration) <= 45, JSON.stringify(impact));
  }
  cue((await evidence(p)).voices, 57, p.sample.mode, fast, false);
  return impact;
}

async function prepare(h, state, check, frameMs, fast) {
  const { p } = h;
  if (state <= 4) return draft(h, state, check);
  if (state === 5) return inspector(h, check);
  if (state === 6) {
    includes(await readText(p), /R6\s*\/\s*11/i, /1\s*\/\s*2/, /缺.*炉芯|No .*core/i, /\S+\s*→\s*\S+/);
    for (const door of p.fixture.summary.doors) {
      const row = `[data-arc-door="${door.id}"]`;
      for (const kind of ['risk', 'gain'])
        assert.ok(await readText(p, row + ` [data-arc-door-${kind}="${door[kind + 'Key']}"]`));
    }
  } else if (state === 7) {
    await h.press(p, choice('smith/-/-'));
    await wait(p, control('arc-card-0'));
    await h.press(p, control('arc-card-0'));
    await wait(p, control('confirm-verb'));
    await h.press(p, control('confirm-verb'));
    await h.committed(p, { type: 'ARC', op: 'smith', id: 'card-11', confirmed: true });
    await wait(p, action('shop-leave'));
    includes(await readText(p), /(?:^|\D)5\s*(G|金币|金)/i, /(?:差|short)\s*25\s*G|25\s*G\s*short/i,
      /Sealed Forge Core|封[印存]炉芯/i, /已用|用过|used|spent/i);
    assert.equal(await visible(p, choice('smith/-/-') + ':enabled:not([aria-disabled=true])'), false);
  } else if (state === 8) {
    includes(await readText(p), /膝|knee brace/i, /Bardin|巴林/i, /7\s*HP/i, /强化|upgrade/i, /交出.*遗物|give.*relic/i);
    await readText(p, action('more'));
    await readText(p, action('event-leave'));
  } else if (state === 9) {
    includes(await readText(p), /campfire|篝火/i, /69\s*→\s*80/, /\+11/, /Heavy Hand|千钧一击/i,
      /19\s*→\s*26/, /\+7/);
    await readText(p, rest);
    await readText(p, choice('rest/-/upgrade'));
  } else if (state === 10) await legacyPairs(h);
  else if (state === 11) return rivet(h, check, frameMs, fast);
  else {
    assert.equal(state, 12);
    includes(await readText(p, '[data-arc=letter]'), /林姆|Lim/i, /交付|送到|deliver/i, /打出过|you played/i,
      /铜名牌|brass names|bronze nameplate/i);
    includes(await readText(p, '.card-face[data-surface=keepsake]'), /Strike|打击/i);
    includes(await readText(p, action('letter-close')), /营|camp|F20/i);
  }
}

const restIntent = { type: 'VERB', verbId: 'rest', entityId: null, confirmed: true };

async function campfire(h, revision, fast) {
  const { p } = h;
  if (revision === 44) includes(await readText(p), /80\s*→\s*80/, /满|full/i);
  assert.deepEqual((await evidence(p)).voices, []);
  await h.press(p, rest, { edge: revision === 44 ? 8 : 0 });
  const state = await h.committed(p, restIntent);
  const leg = arcTower(state).activeLeg;
  assert.equal(leg.scene.combat?.player.hp ?? leg.hp, 80);
  await delay(300);
  await h.unchanged(p);
  const { voices } = await evidence(p);
  cue(voices, revision + 1, p.sample.mode, fast, true);
  assert.ok(voices.every(v => v.revision === revision + 1 && v.ended));
  await h.reload(p);
  await delay(180);
  assert.deepEqual((await evidence(p)).voices, []);
  return voices;
}

// Two owners share the game's real, gesture-unlocked context. Intersect actual
// source lifetimes, including tails and future starts canceled before onset.
async function stress() {
  const { mountGameAudio } = await import('./src/ui/audio-bus.js');
  const t = window.quality, [ctx] = t.contexts;
  if (ctx?.state !== 'running') throw Error('Missing unlocked AudioContext');
  const [a, b] = [0, 1].map(() => mountGameAudio({ storage: localStorage, events: window }));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let peak = 0, error = 0;
  const start = t.voices.length;
  const pending = () => t.voices.slice(start).filter(v => v.end > Math.max(v.start, ctx.currentTime));
  for (let i = 0; i < 30; ++i) {
    const batch = new AbortController(), short = i % 2 === 1;
    const first = t.voices.length;
    t.base = null;
    function play(owner, id, delayMs, offsets) {
      const from = t.voices.length;
      owner.play(id, { signal: batch.signal, short, delayMs });
      const parts = t.voices.slice(from);
      if (parts.length !== offsets.length) throw Error('Missing parts ' + id);
      parts.forEach((v, j) => {
        error = Math.max(error, Math.abs(1000 * (v.start - t.base) - delayMs - offsets[j]));
      });
    }
    play(a, 'legacy.rivet', 20, short ? [0] : [0, 0]);
    play(a, 'combat.break', 20, [0, 0]);
    play(b, 'slam', 20, [0, 0, 0]);
    play(b, 'deal', 20, [0]);
    if (short) play(b, 'confirm', 20, [0]);
    a.play('combat.draw', { signal: batch.signal, delayMs: 20 });
    play(a, 'rest.fire', 300, short ? [0] : [0, 42]);
    const emitted = t.voices.slice(first);
    if (!emitted.some(v => v.hz === 1320 && v.end > v.start) ||
        !emitted.some(v => v.hz === 2800 && v.end > v.start)) throw Error('Lost impact');
    for (const v of emitted)
      peak = Math.max(peak, emitted.filter(w => w.start <= v.start && v.start < w.end).length);
    if (i < 2) {
      await wait(35);
      if (ctx.currentTime <= emitted[0].start) throw Error('Audio clock did not cross onset');
    }
    if (short) a.setEnabled(false);
    else batch.abort();
    if (i < 2 || pending().length) await wait(30);
    if (pending().length) throw Error('Active or queued sources after cancellation');
    if (short) a.setEnabled(true);
  }
  a.dispose();
  b.dispose();
  return { peak, error, sources: t.voices.length - start, pending: pending().length };
}

async function lifecycle(h) {
  const { p } = h;
  const name = '05-inspector-return';
  await h.load(p, name, { prefs: { [legacy]: '0' } });
  const enabled = (tab, on) => wait(tab, sound + `[aria-pressed="${on}"]`);
  await enabled(p, false);
  assert.ok((await evidence(p)).calls.some(([op, k]) => k === legacy && op === 'getItem'));
  await h.press(p, sound);
  await enabled(p, true);
  assert.deepEqual(await p.evaluate((...keys) => keys.map(k => localStorage.getItem(k)), preference, legacy), ['1', '0']);
  await h.press(p, action('pause'));
  await wait(p, '[data-arc=pause]');
  await h.press(p, action('pause'));
  await wait(p, end);
  await h.unchanged(p);
  await p.until(() => quality.contexts[0]?.state === 'running');
  const report = await p.evaluate(stress);
  assert.equal(report.peak, 8);
  assert.ok(report.error < 8 && report.pending === 0);
  console.log('live audio', report);
  await h.unchanged(p);
  await evidence(p);

  await h.load(p, name, { prefs: { [legacy]: '1' } });
  await h.press(p, '.hand [data-card-id="card-9"]');
  await h.press(p, '[data-target-id=player]');
  await h.committed(p, { type: 'PLAY_CARD', cardInstanceId: 'card-9', targetId: 'player' });
  const starts = (await evidence(p)).voices.length;
  assert.ok(starts > 0);
  await p.command('Page.bringToFront');
  await p.until(() => !document.hidden);
  const { windowId } = await p.command('Browser.getWindowForTarget');
  const setWindowState = windowState => p.command('Browser.setWindowBounds', { windowId, bounds: { windowState } });
  const other = await h.peer();
  try {
    const { windowId: otherWindowId } = await other.command('Browser.getWindowForTarget');
    await monitor(other);
    await h.load(other, p.fixture, { peer: true });
    await other.command('Page.bringToFront');
    // Chrome 144 may open the peer in a separate window, leaving both pages visible.
    try {
      if (otherWindowId !== windowId) await setWindowState('minimized');
      await p.until(() => document.hidden && quality.hidden > 0);
      await h.press(other, sound);
      await enabled(other, false);
      await enabled(p, false);
    } finally {
      if (otherWindowId !== windowId) await setWindowState('normal');
    }
    await p.command('Page.bringToFront');
    await p.until(() => !document.hidden);
    await h.unchanged(p);
    const resumed = await evidence(p);
    assert.equal(resumed.voices.length, starts);
    const now = await p.evaluate(() => quality.contexts[0].currentTime);
    assert.ok(resumed.voices.every(v => v.ended || v.end <= now));
    await h.unchanged(other);
    await evidence(other);
  } finally {
    try { await other.closePage(); }
    finally { await p.command('Page.bringToFront'); }
  }

  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.evaluate(() => { quality.original = true; });
  await p.command('Page.navigate', { url: new URL(p.sample.prefix + 'index.html', p.url).href });
  await p.until(() => !window.quality?.original && document.querySelector('[data-control=end-turn]'));
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex].id });
  await p.until(() => window.quality?.original && quality.restored);
  await enabled(p, false);
  await h.unchanged(p);
  await delay(250);
  assert.equal((await evidence(p)).voices.length, starts);
}

async function race(h) {
  const { p } = h;
  await h.load(p, '09-campfire');
  const other = await h.peer();
  await monitor(other);
  const tabs = [p, other];
  for (const tab of tabs) await tab.command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await h.load(other, p.fixture, { peer: true });
  assert.equal(await p.evaluate(async slot => {
    const { waitForSaveTurn } = await import('./src/ui/storage.js');
    return (await waitForSaveTurn(slot, { requireCoordinator: true })).status;
  }, key), 'ready');
  await holdAdmission(p);
  try {
    for (const tab of tabs) {
      await h.press(tab, rest);
      await tab.until(() => !!document.querySelector('#game[data-save-pending]'));
      assert.deepEqual(await tab.evaluate(() => [arcWrites, quality.voices]), [[], []]);
    }
  } finally {
    await p.evaluate(() => { window.releaseAdmission = true; });
  }
  await Promise.all(tabs.map(tab => tab.settled()));
  const counts = await Promise.all(tabs.map(tab => tab.evaluate(k => arcWrites.filter(([, id]) => id === k).length, key)));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  const winner = tabs[counts.indexOf(1)], loser = tabs[counts.indexOf(0)];
  await h.committed(winner, restIntent);
  await wait(loser, '.save-conflict[open]');
  assert.deepEqual(await h.read(loser), winner.before);
  assert.deepEqual((await evidence(loser)).voices, []);
  cue((await evidence(winner)).voices, 38, 'standard', false, true);
  await h.unchanged(winner);
  await other.closePage();
  await p.command('Page.bringToFront');
}

async function rejected(h) {
  const { p } = h;
  await h.load(p, '09-campfire');
  await p.evaluate(() => { quality.rejectSave = true; });
  await h.press(p, rest);
  await p.until(k => quality.calls.some(([op, id]) => op === 'setItem' && id === k), key);
  await p.settled();
  assert.equal((await h.read(p)).root, p.before.root);
  assert.deepEqual((await evidence(p)).voices, []);
  const other = await h.peer();
  await monitor(other, true);
  await h.load(other, '09-campfire');
  await h.press(other, rest);
  await h.committed(other, restIntent);
  assert.equal(await other.evaluate(() => quality.denied), true);
  assert.deepEqual((await evidence(other)).voices, []);
  await other.closePage();
  await p.command('Page.bringToFront');
}

// Measure fixed drawer regions separately. The grid deliberately contains
// clipped rows. Only fully exposed tiles are actionable in this viewport.
async function drawer(p, measure, state, hold) {
  const tiles = await p.evaluate(() => {
    const r = document.querySelector('.inspector-body').getBoundingClientRect();
    return [...document.querySelectorAll('.inspector-grid > button')].flatMap((e, i) => {
      const b = e.getBoundingClientRect();
      return b.top >= r.top && b.bottom <= r.bottom ? ['.inspector-grid > button:nth-child(' + (i + 1) + ')'] : [];
    });
  });
  const scopes = ['.inspector-header', '.inspector-zones', '.inspector-chips', '.inspector-summary', '.inspector-footer', ...tiles];
  const combined = { state };
  for (const scope of scopes) {
    const g = await measure(p, state, { scope, hold, numbers, allowScroll: state.endsWith('return') && tiles.includes(scope) });
    for (const field of ['text', 'clip', 'rects', 'hits', 'scroll', 'errors', 'holds'])
      (combined[field] ??= []).push(...g[field] ?? []);
    combined.focus = g.focus;
  }
  const offset = await p.evaluate(() => {
    const b = document.querySelector('.inspector-body');
    return [b.className, b.scrollTop, b.scrollLeft, b.scrollWidth, b.clientWidth];
  });
  assert.equal(offset[2], 0);
  assert.ok(offset[3] <= offset[4]);
  combined.scroll.push(offset);
  return combined;
}

async function inputChecks(h) {
  const { p } = h;
  const card = choice('draft/-/grit');
  await h.press(p, take, { cancel: true });
  await h.drag(p, take, card);
  await h.unchanged(p);
  await h.load(p, '01-warrior-draft');
  await h.press(p, take);
  await h.unchanged(p);
  // Chrome 144 can lose subsequent single-touch pointer events on this
  // target even after reload. Keep the two-contact sequence in its own tab.
  const peer = await h.peer();
  try {
    await monitor(peer);
    const twin = choice('draft/-/twin-cut');
    await h.load(peer, '01-warrior-draft', { peer: true, selector: twin });
    assert.deepEqual(peer.before, p.before);
    const points = await Promise.all([card, twin].map(s => h.point(peer, s)));
    await peer.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await peer.command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await h.settle(peer);
    await h.unchanged(peer);
    assert.equal(await peer.evaluate(() => document.querySelectorAll('[data-arc-choice-key][aria-pressed=true]').length), 0);
    await evidence(peer);
  } finally {
    await peer.closePage();
    await p.command('Page.bringToFront');
  }
  await h.unchanged(p);
  for (const edge of [0, 4]) {
    await h.load(p, '01-warrior-draft');
    await h.press(p, card, { edge });
    await h.unchanged(p);
    await h.press(p, take, { edge });
    await h.committed(p, { type: 'VERB', verbId: 'draft', entityId: null, selection: 'grit', confirmed: true });
    await h.unchanged(p);
    await evidence(p);
  }
}

async function fixedLeave(h, state) {
  const { p } = h;
  const leave = action(state === 7 ? 'shop-leave' : 'event-leave');
  const box = () => p.evaluate(s => document.querySelector(s).getBoundingClientRect().toJSON(), leave);
  const before = await box();
  for (const expanded of [true, false]) {
    await h.press(p, action('more'));
    await wait(p, action('more') + `[aria-expanded="${expanded}"]`);
    await h.settle(p);
    assert.deepEqual(await box(), before);
  }
  await h.unchanged(p);
}

const mounts = new Map();
function compareMounts(h, state, g) {
  const { width, height, locale, mode, prefix } = h.sample;
  const id = JSON.stringify([h.candidateSha, width, height, locale, mode, state]);
  const view = { text: g.text.map(t => [t.value, t.size]), rects: g.rects };
  if (prefix === '/') mounts.set(id, view);
  else if (mounts.has(id)) {
    assert.deepEqual(view, mounts.get(id), 'mount changed visible content or geometry ' + id);
    mounts.delete(id);
  }
}

export async function run(h, { caseId, fixture, measure, capture }) {
  const { p, sample, FORMAL_STATES } = h;
  const audit = caseId === 'audit';
  assert.ok(audit ? sample.formal : caseId === 'quality');
  await monitor(p);
  const extended = !audit && sample.mode === 'standard' && sample.width === 360;
  for (const formal of audit ? [sample.formal] : FORMAL_STATES) {
    const { id } = formal, state = Number(id.slice(0, 2));
    const f = await fixture(id);
    assert.deepEqual([f.revision, f.seed, f.job], [formal.revision, formal.seed, formal.job]);
    await h.load(p, f);
    const check = async phase => {
      const name = phase ? id + '-' + phase : id;
      if (state === 5 && phase !== 'initial') return drawer(p, measure, name, !audit);
      return measure(p, name, { numbers, hold: !audit, ...(state === 11 && !phase && { scope: '.bands' }) });
    };
    if ([5, 7, 10, 11].includes(state)) await check('initial');
    const detail = await prepare(h, state, check, audit ? formal.frameMs : null, false);
    const g = await check();
    assert.equal(p.revision, formal.captureRevision);
    await h.unchanged(p);
    const trace = await evidence(p);
    if (audit) {
      const steps = [...f.commands, ...p.steps, { interaction: formal.shot, detail }];
      await capture(p, id, { frameMs: formal.frameMs, measurement: g, steps, audio: trace.voices });
    } else {
      compareMounts(h, id, g);
      console.log(JSON.stringify({ id, revision: p.revision, sample, detail, calls: trace.calls,
        audio: trace.voices, network: p.network, geometry: g }));
    }
    if (state === 3 || state === 5) {
      await h.keyboard(p, 'Escape');
      await focused(p, state === 3 ? relic : control('deck'));
      await h.unchanged(p);
    }
    if (audit) continue;
    if (state === 1 && extended) await inputChecks(h);
    if (state === 7 || state === 8) await fixedLeave(h, state);
    if (state === 9) {
      for (const fast of extended ? [false, true] : [false]) for (const revision of [37, 44]) {
        if (fast || revision !== 37) await h.load(p, 'S', { revision, pace: fast ? 'fast' : 'standard' });
        console.log('rest', revision, fast, await campfire(h, revision, fast));
      }
    }
    if (state === 11 && extended) {
      await h.load(p, f, { pace: 'fast' });
      console.log('fast rivet', await rivet(h, check, null, true));
    }
    await evidence(p);
  }
  if (extended) {
    await lifecycle(h);
    await race(h);
    await rejected(h);
  }
}
