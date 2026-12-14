// Full Chrome, DPR 1. Only the separate evidence pass seeks live animations.
import * as driver from '../fixtures/e5-driver.mjs';
import { hostArt, m0Source } from './e5-parity.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { cupTier, PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { COMBAT_PACE_KEY } from '../../src/ui/combat-pace.js';
import { PANTHEON_ART, drunkTier, keeperPose } from '../../src/ui/pantheon-art.js';
import { GAME_SOUND_KEY as sound } from '../../src/ui/audio-bus.js';
import { PANTHEON_SOUND_KEY as legacySound } from '../../src/ui/pantheon-audio.js';
import { planPantheon } from '../../src/ui/pantheon-fx.js';
import { TAVERN_KEY as key, tavernCodec } from '../../src/ui/tavern-storage.js';
import { cycles, events, fullHands, ritualEvents, parity, states, view } from '../fixtures/pantheon-feel.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { control, navigate, press, raw, text, viewport } from './worlds.mjs';

const eq = assert.deepEqual;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const pin = () => [git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^{tree}'), git('status', '--short')];
const baseline = pin(), bin = process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
const cases = { motion, ritual, storage, audio, art };
let selected, dir;
const args = process.argv.slice(2);
while (args.length) {
  const arg = args.shift();
  if (arg.startsWith('--case=')) {
    assert.ok(!selected && Object.hasOwn(cases, arg.slice(7)), arg);
    selected = arg.slice(7);
  } else {
    assert.ok(arg === '--out' && !dir && args[0] && !args[0].startsWith('--'), arg);
    assert.equal(baseline[2], '', 'Evidence requires a clean commit');
    const repo = git('rev-parse', '--show-toplevel'), target = resolve(args.shift());
    assert.ok(relative(repo, target).startsWith('../'));
    await mkdir(target, { recursive: true });
    dir = await realpath(target);
    assert.ok(relative(repo, dir).startsWith('../'));
    eq(await readdir(dir), []);
  }
}

const cinema = '#tavern-page > [data-cinema]', lobby = '.tavern-lobby';
const button = id => control('pantheon-' + id);
const slot = i => `[data-cup-slot="${i}"]`, tarot = i => `[data-tarot-slot="${i}"]`;
// Keep the shared three-second poll for short UI operations only.
async function waitTurn(p, test, ...args) {
  const deadline = p.turnDeadline ?? performance.now() + 4600;
  do {
    if (await p.evaluate(test, ...args)) return;
    await sleep(15);
  } while (performance.now() < deadline);
  throw Error('Turn timeout ' + test + JSON.stringify(p.errors));
}
const ready = (p, selector = cinema) => waitTurn(p, s => !window.loading &&
  document.querySelector(s)?.checkVisibility({ visibilityProperty: true }) &&
  !document.querySelector('[data-pending],[data-checking],[data-suspended],[data-cinema-masked],[data-pantheon-fx]'), selector);
const read = async p => tavernCodec.decode(await raw(p, key)).run.state;
const inject = (p, fn, ...args) => p.command('Page.addScriptToEvaluateOnNewDocument',
  { source: `(${fn})(...${JSON.stringify(args)})` });
const media = (p, reduce) => p.command('Emulation.setEmulatedMedia',
  { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const artPath = '/assets/art/pantheon/';
const requests = p => p.audit.filter(r => r.path.includes(artPath)).map(r => r.path);
const idleArt = p => p.until(path => {
  const urls = new Set(performance.getEntriesByType('resource').filter(e => e.name.includes(path)).map(e => e.name));
  const boxes = [...document.querySelectorAll('[data-cinema] [data-art-key]')];
  const count = document.querySelectorAll('[data-tarot-slot]').length;
  return urls.size === 22 && document.querySelectorAll('[data-art-box]').length === 3 &&
    boxes.length === 5 + 2*count && boxes.every(box => painted(box) && (box.hasAttribute('data-mini-slot') ||
      box.firstElementChild.checkVisibility({ visibilityProperty:true, opacityProperty:true })));
}, artPath);

async function go(p, url = '/tavern.html', selector = lobby) {
  await navigate(p, url);
  await p.until(path => location.pathname + location.hash === path && document.readyState === 'complete', url);
  await ready(p, selector);
}

async function load(p, state, locale = 'en') {
  delete p.turnDeadline;
  const bytes = tavernCodec.encode(state);
  await p.evaluate((key, bytes, lang, route) => {
    window.loading = true;
    localStorage.setItem(key, bytes);
    localStorage.setItem('sgstory.locale.v1', lang);
    history.replaceState(null, '', './tavern.html#' + route);
  }, key, bytes, locale, state.active ? 'table' : 'receipt');
  await p.command('Page.reload');
  await ready(p);
  eq(await p.evaluate(async () => { await document.fonts.ready; return document.documentElement.lang; }), locale);
  eq(await raw(p, key), bytes);
  eq(await p.evaluate(() => trace.runs.length), 0, 'cold read replayed a command');
  return bytes;
}

async function activate(p, e, method = 'tap') {
  const [verb, arg] = e.command;
  if (verb === 'mg-cup-card') {
    await p.tap(tarot(arg[0]));
    if (arg[2] !== 'x') await p.tap(slot(arg[2]));
  } else if (verb === 'mg-cup-take') {
    const mine = e.before.finisher === 'dionysus' ? ['0', '1', '2'].filter(i => i !== arg) : [arg];
    for (const i of mine) await p.tap(slot(i));
  }
  const sel = button(arg == null ? verb.slice(7) : 'confirm');
  const mode = await p.evaluate(() => document.querySelector('[data-cinema]').dataset.pace);
  p.turnDeadline = performance.now() + planPantheon(e, e.after, mode).duration + 250 + 2*16.67 + 300;
  if (method === 'tap') await p.tap(sel);
  else if (method === 'click') await press(p, sel);
  else {
    await p.evaluate(s => document.querySelector(s).focus(), sel);
    await p.key(method, method === 'Enter' ? 13 : 32);
  }
}

function snapshot(state) {
  const v = view(state), table = state.active ?? state.last;
  return { revision: state.revision, commandCount: table.commands.length, seed: table.seed, round: v.round,
    phase: v.phase ?? 'terminal', pose: keeperPose(v.keeperTipsy),
    tier: drunkTier(v.playerTipsy, cupTier(v.xpStart).playerMaxTipsy), scores: [v.playerTipsy, v.keeperTipsy] };
}

async function settled(p, state) {
  await ready(p);
  delete p.turnDeadline;
  eq(await read(p), state);
  const { pose, tier } = snapshot(state), v = view(state);
  const ui = await p.evaluate(() => {
    const board = document.querySelector('[data-cinema]');
    return [board.dataset.keeperPose, Number(board.dataset.drunkTier),
      ...[...board.querySelectorAll('[data-stage] [data-meter] b')].map(el => el.textContent),
      [...board.querySelectorAll('[data-rail] [data-tarot-slot] span')].map(el => el.textContent),
      [...board.querySelectorAll('[data-art-box]')].map(el => el.dataset.artKey),
      !!document.querySelector('#game[inert], #tavern-page[inert], dialog[open]'),
      document.getAnimations().filter(a => a.constructor === Animation).length, trace.flashes];
  });
  const active = state.active && v.phase !== 'claim';
  eq(ui, [pose, tier, v.playerTipsy + '/' + cupTier(v.xpStart).playerMaxTipsy, v.keeperTipsy + '/15',
    active ? v.hand.map(c => '≥' + c.min) : [],
    active ? v.tray.map((id, i) => v.phase === 'tray' ? 'brew-' + id :
      v.cups[i].id ? 'brew-' + v.cups[i].id : 'cup-cloche') : [], false, 0, 0]);
  if (active) {
    for (const c of v.cups) {
      const label = await text(p, slot(c.slot));
      if (!c.id) assert.match(label, /\?/);
      if (c.mark !== 'base') assert.ok(label.includes(c.mark === 'moon' ? '−3' : '×2'));
    }
  }
}

// Observe the real animation clock, including short Fast casts between CDP polls.
// Only weak references survive a run. No synthetic finish events or timer changes.
function probe() {
  if (!location.pathname.endsWith('/tavern.html')) return;
  const log = window.trace = { runs: [], refs: [], flashes: 0, calls: 0, masks: 0, layers: 0, announcements: [] };
  window.painted = box => {
    if (!box.dataset.artKey.startsWith('tarot-')) return box.querySelector(':scope > img')?.naturalWidth > 0;
    const canvas = box.querySelector(':scope > canvas[data-painted=true]');
    return !!canvas && canvas.getContext('2d').getImageData(canvas.width/2, canvas.height/2, 1, 1).data[3] > 0;
  };
  const native = Element.prototype.animate, timing = new WeakMap();
  Element.prototype.animate = function (frames, options) {
    const a = native.call(this, frames, options);
    timing.set(a, options);
    log.calls++;
    if (this.matches('[data-pantheon-fx]')) {
      const run = { start: performance.now(), duration: options.duration, finished: false,
        props: [...this.querySelectorAll('[data-fx]')].map(n => n.dataset.fx),
        tracks: this.getAnimations({ subtree: true }).filter(x => x !== a).map(x => {
          const el = x.effect.target, { delay = 0, duration } = timing.get(x) ?? x.effect.getTiming();
          return [el.dataset.fx, delay, duration, el.dataset.artKey ?? el.querySelector('[data-art-key]')?.dataset.artKey ??
            el.closest('[data-art-key]')?.dataset.artKey, el.textContent,
            x.effect.getKeyframes().map(f => [f.transform, f.opacity, f.computedOffset]), el.tagName, el.closest('[data-fx]')?.dataset.fx];
        }) };
      log.runs.push(run);
      if (log.loseFinish) Object.defineProperty(a, 'onfinish', { set() { log.suppressed = true; } });
      a.addEventListener('finish', () => { run.finished = true; });
    }
    return a;
  };
  // Timestamp removal synchronously, before the host repaints the published hand.
  const remove = Element.prototype.remove;
  Element.prototype.remove = function () {
    if (this.matches('[data-pantheon-fx]') && log.runs.length) log.runs.at(-1).end = performance.now();
    return remove.call(this);
  };
  const visible = () => document.querySelector('[data-cinema]')?.checkVisibility({ visibilityProperty: true });
  new MutationObserver(records => {
    for (const r of records) {
      if (r.attributeName === 'data-cinema-masked') log.masks++;
      for (const n of r.addedNodes) if (n.matches?.('[data-pantheon-fx]')) log.layers++;
      if (r.target.matches?.('.tavern-live')) {
        for (const n of r.addedNodes) if (n.textContent) log.announcements.push(n.textContent);
      }
      for (const n of r.removedNodes) {
        if (n.matches?.('[data-pantheon-fx],[data-cinema]')) {
          for (const el of [n, ...n.querySelectorAll('[data-art-key],[data-fx],img,canvas')]) log.refs.push(new WeakRef(el));
        }
      }
    }
    const layers = document.querySelectorAll('[data-pantheon-fx]');
    if (layers.length && (layers.length > 1 || visible() || !document.querySelector('#tavern-page[inert][data-cinema-masked]'))) log.flashes++;
    if (log.restored && document.querySelector('[data-checking]') && visible()) log.flashes++;
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cinema-masked','data-checking','inert'] });
  addEventListener('pageshow', e => {
    if (e.persisted) log.restored = { masked: !visible(), runs: log.runs.length, sources: window.soundLog?.voices.length };
  });
}

async function instrument(p, name) {
  p.audit = [];
  watch(p, { source: m0Source(p), audit: p.audit });
  await inject(p, probe);
  if (name !== 'motion') await inject(p, mockAudio);
  if (name === 'storage') await inject(p, protect);
  p.on('Network.responseReceived', ({ type, response }) => {
    assert.ok(type !== 'Media' && !response.mimeType.startsWith('audio/'), response.url);
  });
}

async function pace(p, id) {
  await p.tap(control('settings'));
  await press(p, control('pace-' + id));
  await press(p, control('tavern-close'));
  await ready(p);
  eq(await raw(p, COMBAT_PACE_KEY), id);
}

async function targets(p, exercise = true, corners = false) {
  const [rects, errors] = await p.evaluate(corners => {
    const errors = [];
    const measure = window.measure = () => [...document.querySelectorAll('[data-cinema] button')].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [el.dataset.control, x, y, width, height];
    });
    for (const el of document.querySelectorAll('html,body,#game,#tavern-page,[data-cinema],[data-cinema] *')) {
      if (el.clientWidth && el.checkVisibility() && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight))
        errors.push([el.tagName, el.className, el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);
    }
    for (const el of document.querySelectorAll('[data-cinema] button')) {
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2;
      const points = [[x,y],[left+3,y],[right-3,y],[x,top+3],[x,bottom-3]];
      if (corners) for (const a of [left+3,right-3]) for (const b of [top+3,bottom-3]) points.push([a,b]);
      for (const [a,b] of points) {
        if (!el.contains(document.elementFromPoint(a,b))) errors.push([el.dataset.control,a,b]);
      }
    }
    if (!window.measuring) document.addEventListener('pointerdown', e => {
      window.down = [e.target.closest('button')?.dataset.control, measure()];
    }, true);
    window.measuring = true;
    return [measure(), errors];
  }, corners);
  eq(errors, []);
  assert.ok(rects.length);
  for (const [id, x, y, w, h] of rects) {
    assert.ok(w >= 44 && h >= 44, JSON.stringify([id,w,h]));
    if (!exercise) continue;
    await touch(p, 'touchStart', { x: x + w / 2, y: y + h / 2 });
    try {
      eq(await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() =>
        resolve([window.down, measure()]))))), [[id, rects], rects], id);
    } finally { await touch(p, 'touchCancel'); }
  }
  return rects;
}

function acts(plan) {
  const at = (...names) => plan.cues.find(c => names.includes(c.kind)).at;
  const T1 = at('playerSweep'), T2 = at('essence','noDraw'), T3 = at('fade');
  return { T1,T2,T3,B:T2-T1,D:plan.duration-T3 };
}

function choreography(e, mode, run) {
  const { before, after, command } = e;
  const plan = planPantheon({ before, command }, after, mode, false);
  const { duration, props, tracks, start, end } = run;
  eq(duration, plan.duration);
  assert.ok(run.finished && Math.abs(end - start - duration) <= 2000 / 60,
    JSON.stringify({ mode, command, duration, actual: end - start, finished: run.finished }));
  const exact = (name, from, to, key) => {
    const t = tracks.find(([k, at, length, art]) =>
      k === name && at === from && length === to - from && (!key || art === key));
    assert.ok(t, JSON.stringify({ name, from, to, key, observed: tracks.filter(t => t[0] === name) }));
    return t;
  };
  const has = name => props.includes(name);
  const track = (name, at) => tracks.find(([kind, delay]) => name === kind && at === delay);
  const fast = mode === 'fast';
  eq(has('keeper-ko'), after.keeperTipsy >= 15);
  for (const name of ['overkill', 'coins']) eq(has(name), after.overkill);
  if (after.overkill) {
    eq(props.filter(k => k === 'coins').length, 6);
    eq(tracks.find(t => t[0] === 'overkill')[4], 'Overkill +' + (after.keeperTipsy-15));
  }
  if (command[0] === 'mg-cup-take') {
    const { last } = after;
    const { T1, T2, T3, B } = acts(plan);
    const time = (s,f) => fast ? f : s;
    const solo = !last.mine.length, dual = last.mine.length === 2;
    const sip = solo ? time(860,290) : time(650,210);
    const split = solo ? T1 : dual ? time(990,302) : time(1080,360);
    exact('reach', solo ? time(540,180) : time(320,105), solo ? sip : time(520,165));
    eq(has('wardSave'), last.saved);
    eq(has('wardBreak'), last.trialIds.includes('ward') && last.keeperTipsy >= 19);
    if (before.round === 9 && after.outcome === 'win' && after.keeperTipsy < 15) {
      const brew = 'brew-' + last.faces[last.mine[0] ?? last.opponent].id;
      assert.match(exact(brew,T3,duration,brew)[5].at(-1)[0], /-32px\) rotate\(10deg\) scale\(1\.1\)/);
    }
    eq(has('passout'), after.playerTipsy >= before.playerMaxTipsy);
    eq(has('shield'), solo || !!after.trialIds?.includes('ward'));
    eq(has('tether'), last.transfer > 0);
    eq(has('retract'), before.finisher === 'cupid' && !last.transfer);
    eq(has('reverse'), last.trialIds.includes('reverse') || !!after.trialIds?.includes('reverse'));
    for (const [kind, indices] of [['keeperSip', [last.opponent]], ['sip', last.mine]]) {
      eq(tracks.filter(t => t[0] === kind).length, indices.length);
      for (const [i,slot] of indices.entries()) {
        const t = exact(kind, i ? split : sip, i ? T1 : split, 'brew-' + last.faces[slot].id);
        assert.match(t[5][2][0], kind === 'sip' ? /rotate\(17deg/ : /rotate\(-22deg/);
        const gulp = solo ? time(1160,395) : !dual ? time(880,292) : i ? time(1230,369) : time(855,264);
        eq(Math.round(t[1] + t[2]*t[5][2][2]), gulp);
      }
    }
    let meters = 0;
    for (const side of ['player','keeper']) {
      const delta = last[side+'Tipsy'] - before[side+'Tipsy'];
      eq(has(side+'Delta'), !!delta);
      if (delta) {
        meters++;
        eq(exact(side+'Delta',T1,T2)[4], (delta < 0 ? '-' : '+') + Math.abs(delta));
      }
    }
    eq(tracks.filter(t => t[0] === 'meter').map(t => t.slice(1,3)), Array(meters).fill([T1,Math.round(.68*B)]));
    eq(props.filter(k => ['receive','recap'].includes(k)).length, last.received.length);
    for (const [i,id] of last.received.entries()) {
      const a = T2 + i*time(150,40), face = 'tarot-' + id;
      const front = a+time(370,120), fly = a+time(dual ? 810 : 740,250);
      const arrival = a+time(dual ? 1010 : 940,320);
      exact('essence',a,a+time(210,60));
      exact('tarotBack',a+time(120,30),a+time(290,90),'tarot-back');
      const flip = exact('flip',a+time(210,60),front,face);
      eq(flip[5].map(f => f[1]), ['0','0','1','1']);
      const hold = exact('manifest',front,fly,face);
      eq(hold[5][0].slice(0,2),hold[5][1].slice(0,2));
      const pair = PANTHEON_PAIRS.find(p => p.id === id);
      const min = after.outcome ? pair.min : after.hand[before.hand.length-last.discarded.length+i].min;
      for (const word of [pair.tarot.en, pair.drink.en, '≥'+min]) assert.ok(hold[4].includes(word),hold[4]);
      exact(after.outcome ? 'recap' : 'receive',fly,arrival,face);
      exact(after.outcome ? 'review' : 'landed',arrival,duration,face);
    }
    for (const id of last.discarded) exact('discard',T2,T2+time(240,80),'tarot-'+id);
    if (!after.outcome) {
      const unlocks = before.hand.slice(last.discarded.length).filter((old,i) =>
        before.playerTipsy < old.min && after.playerTipsy >= after.hand[i].min && !after.hand[i].locked);
      eq(tracks.filter(t => t[0] === 'unlock').map(t => t[1]),unlocks.map(() => T3-time(110,40)));
    }
    for (const id of after.trialIds ?? []) {
      const stamp = track('trial', T3);
      assert.ok(stamp && stamp[4].toLowerCase().includes(id),id);
      if (id === 'seal') eq(tracks.filter(t => t[0] === 'seal' && t[1] === T3).length,
        after.hand.filter(c => c.why === 'seal').length);
      else assert.ok(has(id === 'ward' ? 'shield' : id),id);
      if (id === 'fog') eq(tracks.filter(t => t[0] === 'fog' && t[1] === T3).map(t => t[4]), after.hand.map(c => '≋ ≥' + c.min));
    }
  } else {
    assert.ok(!has('reach') && !has('trial'));
    if (command[0] === 'mg-cup-card') {
      const id = before.hand[command[1][0]].id;
      const prop = { hermes: 'eye', zeus: 'astrolabe', heracles: 'double', hecate: 'moon',
        ares: 'ring', cupid: 'ring', dionysus: 'ring' }[id];
      const hero = fast ? 88 : 250, release = fast ? 166 : 490;
      const face = 'tarot-' + id;
      exact('cast',before.trialIds.includes('toll') ? (fast ? 30 : 90) : 0,hero,face);
      const hold = exact('hero',hero,release,face);
      assert.ok(hold[4].includes('≥'+before.hand[command[1][0]].min));
      eq(hold[5][0].slice(0,2),hold[5][1].slice(0,2));
      exact('release',release,release+Math.round(.25*(duration-release)),face);
      assert.ok(track(prop,release+(['moon','double'].includes(prop) ? Math.round(.6*(duration-release)) : 0)),id);
      eq(has('toll'), before.trialIds.includes('toll'));
    } else if (command[0] === 'mg-cup-lock') {
      const beats = fast ? [100,235,355,455] : [300,610,900,1150,1350];
      eq(plan.cues.filter(c => c.kind === 'hop').map(c => [c.at,c.at+c.duration]),
        beats.slice(1).map((stop,i) => [beats[i],stop]));
      for (const i of [0,1,2]) {
        const delay = i * (fast ? 7 : 20);
        exact('cup-cloche',delay,delay+(fast ? 66 : 190));
      }
      for (const c of plan.cues.filter(c => c.kind === 'hop')) {
        for (const name of ['far','near']) {
          const path = track(name, c.at);
          eq(path[2], c.duration);
          assert.match(path[5][3][0], name === 'far' ? /-16px/ : /,\s*8px/);
        }
      }
    } else eq(props.filter(k => k === 'vessel').length, 6);
  }
}

async function interactions(p) {
  const bytes = await load(p, states.double);
  await targets(p);
  eq(await p.evaluate(() => document.querySelectorAll('[data-cup-slot][aria-pressed=true]').length),0);
  for (const [i, picks] of [[0,'0'],[0,''],[0,'0'],[1,'01'],[2,'12'],[2,'1'],[0,'01']]) {
    await p.tap(slot(i));
    eq(await p.evaluate(() => [...document.querySelectorAll('[data-cup-slot][aria-pressed=true]')]
      .map(n => n.dataset.cupSlot).join('')), picks);
  }
  eq(await p.evaluate(() => [...document.querySelectorAll('[data-art-box] > *')].map(el =>
    getComputedStyle(el).transform)), ['none','none','none']);
  for (const on of ['false','true']) {
    await p.tap(button('sound'));
    eq(await p.evaluate(() => [document.querySelector('[data-control="pantheon-sound"]').ariaPressed,
      document.querySelector('[data-control="pantheon-confirm"]').ariaDisabled,
      document.querySelectorAll('[data-cup-slot][aria-pressed=true]').length]), [on,'false',2]);
  }
  eq(await raw(p,key), bytes);
  await p.tap(button('rules'));
  await p.until(() => document.querySelector('#tavern-sheet')?.open);
  await p.key('Escape');
  await p.until(s => document.activeElement.matches(s) && !document.querySelector('dialog[open]'), button('rules'));
  eq(await raw(p,key), bytes);
  await load(p, events.first.state);
  for (const [e, method] of [[events.first,'Enter'],[events.second,' ']]) {
    assert.match(await text(p, tarot(1)), /Judge/);
    await activate(p, e, method);
    await settled(p, e.next);
  }
  await load(p, states.trial);
  await targets(p);
  eq(await p.evaluate(() => [...document.querySelectorAll('[data-tarot-slot]')].map(n => n.dataset.locked)),
    ['false','true','true','true','true']);
}

async function motion(p, evidence) {
  await go(p);
  await viewport(p, 360, 640);
  for (const mode of ['standard','fast','reduced']) {
    await media(p, mode === 'reduced');
    if (mode === 'fast') await pace(p, mode);
    for (const [name, e] of Object.entries(events)) {
      try {
        await load(p, e.state);
        await activate(p, e);
        await settled(p, e.next);
        const log = await p.evaluate(() => [trace.runs, trace.calls, trace.masks,
          document.querySelector('[data-cinema]').getAnimations({ subtree: true }).length, trace.announcements.length]);
        eq(log[4], 1);
        if (mode === 'reduced') {
          eq(log.slice(0,4), [[],0,0,0]);
          eq(await p.evaluate(() => trace.layers), 0);
        }
        else {
          eq(log[0].length, 1);
          choreography(e, mode, log[0][0]);
        }
        if (name === 'overkill') {
          assert.match(await text(p, button('claim')), /\+6G/);
          assert.match(await text(p, button('gold')), /18G/);
          await p.tap(button('gold'));
          const receipt = tavernRules.advance(e.next, ['mg-claim','gold']);
          await settled(p, receipt);
          eq(await p.evaluate(() => trace.runs.length), log[0].length);
          await load(p, receipt);
          await settled(p, receipt);
        }
      } catch (err) { throw new Error(mode + ' ' + name, { cause: err }); }
    }
    console.log(mode, Object.keys(events).length, 'live commands passed');
  }
  await interactions(p);
  await media(p, false);
  await load(p, states.result);
  await settled(p, states.result);
  assert.match(await text(p, cinema), /85\s*→\s*100.*\+15/);
  await pace(p, 'standard');
  await load(p, cycles[0].state);
  await idleArt(p);
  eq(cycles.length, 30);
  for (const [i, e] of cycles.entries()) {
    await activate(p, e);
    if (i % 2) {
      await p.until(() => !!document.querySelector('[data-pantheon-fx]'));
      await p.tap(button('skip'));
    }
    await settled(p, e.next);
    eq(await p.evaluate(() => trace.runs.length), i + 1);
    if (!(i % 2)) choreography(e,'standard',await p.evaluate(() => trace.runs.at(-1)));
  }
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await p.evaluate(() => trace.refs.length >= 30));
  // Blink can retain the final canceled layer through the first collection.
  // Let queued animation events drain, then check the same weak references again.
  await p.command('HeapProfiler.collectGarbage');
  await sleep(100);
  await p.command('HeapProfiler.collectGarbage');
  eq(await p.evaluate(() => trace.refs.filter(ref => ref.deref() && !ref.deref().isConnected).length), 0);
  if (dir) await capture(p, evidence);
}

async function ritual(p, evidence) {
  await go(p);
  await viewport(p,360,640);
  for (const mode of ['standard','fast']) {
    if (mode === 'fast') await pace(p,mode);
    for (const [name,e] of Object.entries(ritualEvents)) {
      try {
        await load(p,e.state);
        await idleArt(p);
        await activate(p,e);
        await settled(p,e.next);
        const [runs, announcements] = await p.evaluate(() => [trace.runs, trace.announcements.length]);
        eq([runs.length, announcements],[1,1]);
        choreography(e,mode,runs[0]);
      } catch (err) { throw Error(mode+' '+name,{ cause:err }); }
    }
    console.log(mode, 'rituals passed');
  }
  await pace(p,'standard');
  await media(p,true);
  for (const [w,h,safe] of [[350,740],[360,640],[390,844],[360,640,true]]) {
    await viewport(p,w,h);
    for (const locale of ['zh-CN','en']) for (const [index,state] of fullHands.entries()) {
      const bytes = await load(p,state,locale);
      if (safe) await p.evaluate(() => {
        document.documentElement.style.setProperty('--safe-top','20px');
        document.documentElement.style.setProperty('--safe-bottom','16px');
      });
      const rects = await targets(p,false,true);
      await idleArt(p);
      eq(await targets(p,true,true),rects);
      const v = view(state), count = requests(p).length;
      eq(await p.evaluate(() => [...document.querySelectorAll('[data-tarot-art-slot]')].map(b =>
        [b.dataset.artKey,getComputedStyle(b).transform,painted(b)])),v.hand.map(c => ['tarot-'+c.id,'none',true]));
      eq(await p.evaluate(() => [document.querySelector('[data-cinema]').getAnimations({subtree:true}).length,
        getComputedStyle(document.querySelector('.pantheon-bg'),'::after').display]),[0,'none']);
      const preview = async card => {
        eq(await p.evaluate(() => {
          const visible = el => el.checkVisibility({ visibilityProperty:true,opacityProperty:true });
          const mini = document.querySelector('.mini'), r = mini.getBoundingClientRect();
          return [mini.dataset.previewSlot, r.width,r.height,
            [...mini.querySelectorAll('[data-mini-slot]')].filter(visible).map(b => [b.dataset.artKey,painted(b)]),
            [...document.querySelectorAll('[data-tarot-slot][aria-pressed=true]')].map(b => b.dataset.tarotSlot)];
        }), card ? [String(card.slot),24,36,[['tarot-'+card.id,true]],[String(card.slot)]] : [null,24,36,[],[]]);
        eq(await targets(p,false,true),rects);
      };
      await preview(null);
      for (const c of v.hand.filter(c => !c.locked)) {
        await p.tap(tarot(c.slot));
        await preview(c);
        if (index === 1 && c.slot === 2) {
          const edge = await p.evaluate(() => {
            const style = getComputedStyle(document.querySelector('.pantheon-bg'),'::before');
            return [style.inset,style.borderRadius,style.boxShadow,document.querySelector('[data-cinema]').dataset.drunkTier];
          });
          eq(edge,['0px','0px',edge[2],'3']);
          assert.match(edge[2],/192, 12, 22/);
          if (dir && !safe) await png(p,evidence,w+'x'+h+'-'+locale+'-strength',w,h,{
            locale,fixture:'Lv4 seed 20',command:null,pace:'standard',motionMode:'reduced',timestampMs:0,
            before:v,after:v,rects,maxShift:0,selected:c.slot });
          await p.tap(slot(0));
          eq(await p.evaluate(() => document.querySelector('[data-cup-slot="0"]').ariaPressed),'true');
          await preview(c);
        }
        await p.tap(tarot(c.slot));
        await preview(null);
      }
      const card = v.hand[index ? 2 : 0];
      await p.evaluate(s => document.querySelector(s).focus(),tarot(card.slot));
      await p.key('Enter',13);
      await preview(card);
      await p.key(' ',32);
      await preview(null);
      eq(requests(p).length,count);
      eq(await raw(p,key),bytes);
      eq(await p.evaluate(() => trace.runs.length),0);
    }
  }
  if (dir) {
    await viewport(p,360,640);
    await media(p,false);
    for (const mode of ['standard','fast']) {
      if (mode === 'fast') await pace(p,mode);
      await actions(p,evidence,mode,ritualFrames);
    }
    eq(evidence.length,66);
  }
}

const frames = [
  ['cloche-slam','lock',240,'cup-cloche ring'],
  ['shuffle-swap','lock',445,'far near smoke'],
  ['cup-spotlight','toast',150,''],
  ['staggered-reveal','toast',410,'reach vessel cup-cloche'],
  ['chariot-smash','smash',405,'cup-smashed shards shield'],
  ['fool-shove','overkill',435,'ring vessel reach'],
  ['judgement-peek','judgement',765,'eye beam cup-cloche vessel'],
  ['strength-double','strength',855,'lightning double'],
  ['world-sort','world',970,'astrolabe vessel'],
  ['lovers-transfer','transfer',1255,'tether caption'],
  ['moon-frost','moon',855,'frost ice moon'],
  ['overkill-stamp','overkill',({T3,D}) => T3+.76*D,'keeper-ko overkill coins'],
];

const ritualFrames = [
  ['drink','toast',({time}) => time(880,292),'sip keeperSip'],
  ['first','overkill',({time}) => time(855,264),'sip vessel'],
  ['second','overkill',({time}) => time(1230,369),'sip'],
  ['surge','critical',({T1,B}) => T1+.25*B,'tier surge card playerDelta'],
  ['reaction','toast',({T1,B}) => T1+.83*B,'keeper-flushed keeperCount'],
  ['cool','chilled',({T1,B}) => T1+.35*B,'relief playerDelta'],
  ['back','toast',({T2,time}) => T2+time(175,50),'essence tarotBack'],
  ['flip','toast',({T2,time}) => T2+time(337,109),'flip'],
  ['world','chilled',({T2,time}) => T2+time(545,185),'manifest'],
  ['burn','overflow',({T2,time}) => T2+time(120,45),'discard burn'],
  ['pair','overflow',({T2,time}) => T2+time(655,210),'manifest'],
  ['land','overflow',({T2,time}) => T2+time(1050,330),'landed receive'],
  ['hero','strength',({time}) => time(365,125),'hero'],
  ['trial','full',({T3,D}) => T3+.6*D,'trial seal shield'],
  ['draw','breach',({T3,D}) => T3+.72*D,'wardBreak keeper-ko passout'],
];

async function png(p, evidence, file, w, h, metadata) {
  const data = Buffer.from((await p.command('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  eq(data.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  eq([data.readUInt32BE(16),data.readUInt32BE(20)], [w,h]);
  assert.ok(data.length > 4096);
  const path = join(dir, file + '.png');
  await writeFile(path, data, { flag: 'wx' });
  const sha256 = createHash('sha256').update(data).digest('hex');
  evidence.push([sha256 + '  ' + path, JSON.stringify({ path,sha256,head:baseline[0],tree:baseline[1],
    ...p.environment, viewport:[w,h],dpr:1,...metadata })]);
}

async function capture(p, evidence) {
  await media(p, true);
  for (const [w,h] of [[350,740],[360,640],[390,844]]) {
    await viewport(p,w,h);
    for (const locale of ['zh-CN','en']) {
      const bytes = await load(p, states.full, locale);
      await idleArt(p);
      await settled(p, states.full);
      const rects = await targets(p);
      eq(await raw(p,key), bytes);
      await png(p, evidence, w+'x'+h+'-'+locale+'-full', w,h, { ...snapshot(states.full),
        locale,fixture:'full',command:null,pace:'standard',before:view(states.full),after:view(states.full),
        motionMode: 'reduced', timestampMs: 0, rects, maxShift: 0 });
    }
  }
  await viewport(p,360,640);
  await media(p,false);
  await actions(p,evidence,'standard',frames);
  eq(evidence.length,30);
}

async function seek(t) {
  const root = document.querySelector('[data-pantheon-fx]');
  const animations = root.getAnimations({subtree:true});
  if (!animations.length || !trace.runs.length) throw Error('Missing live playback');
  for (const a of animations) { a.pause(); a.currentTime = t; }
  await new Promise(resolve => requestAnimationFrame(resolve));
  const visible = el => el.checkVisibility({ opacityProperty:true, visibilityProperty:true });
  for (const box of root.querySelectorAll('[data-art-key]')) {
    if (!painted(box)) throw Error('Missing decoded '+box.dataset.artKey);
  }
  return [...root.querySelectorAll('[data-fx]')].filter(visible).map(el => {
    const box = el.matches('[data-art-key]') ? el : el.querySelector('[data-art-key]');
    const {left,top,right,bottom,width,height} = el.getBoundingClientRect();
    const kind = el.dataset.fx;
    if (box && (!visible(box.firstElementChild) || width <= 0 || height <= 0 ||
      right <= 0 || left >= innerWidth || bottom <= 0 || top >= innerHeight)) throw Error('Invisible '+kind);
    if (box?.dataset.artKey.startsWith('tarot-')) {
      for (const node of el.children) {
        if (node.hasAttribute('data-seal') && !visible(node)) continue; // Previous seal expires in act IV.
        const r = node.getBoundingClientRect();
        if (!visible(node) || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight)
          throw Error('Clipped '+kind+' '+node.textContent);
      }
    }
    return { kind, key:box?.dataset.artKey, text:el.textContent, left,right,top,bottom,width,height,
      animated:el.getAnimations().some(a => a.effect.getComputedTiming().progress !== null) };
  });
}

function verifyFrame(visible,name,expected,e,locale) {
  const all = kind => visible.filter(v => v.kind === kind);
  const one = kind => {
    const group = all(kind);
    assert.ok(group.length,name+' missing '+kind);
    return group[0];
  };
  for (const prop of expected.split(' ')) one(prop);
  assert.ok(!one('plaque').animated && one('table').key === 'table-backdrop');
  assert.ok(expected.split(' ').some(k => one(k).animated));
  const keys = kind => all(kind).map(v => v.key);
  if (name === 'drink') {
    assert.ok(one('sip').top > one('keeperSip').top);
    eq([one('playerCount').text,one('keeperCount').text],['0/13','0/15']);
  }
  if (name === 'first') {
    eq(keys('sip'),['brew-hecate']);
    assert.ok(keys('vessel').includes('brew-ares'));
  }
  if (name === 'second') {
    eq(keys('sip'),['brew-ares']);
    assert.ok(!keys('vessel').includes('brew-hecate'));
  }
  if (name === 'surge') {
    eq(one('playerDelta').text,'+4');
    eq(keys('card'),e.before.hand.map(c => 'tarot-'+c.id));
  }
  if (name === 'reaction') eq(one('keeperCount').text,'6/15');
  if (name === 'cool') eq([one('playerDelta').text,all('tether').length],['-3',0]);
  if (name === 'back') eq(keys('tarotBack'),['tarot-back']);
  if (name === 'flip') {
    eq(keys('flip'),['tarot-ares']);
    assert.ok(one('flip').width < one('flip').height/1.5 && !one('flip').text && !all('tarotBack').length);
  }
  if (name === 'world' || name === 'pair' || name === 'hero') {
    const hero = name === 'hero', kind = hero ? 'hero' : 'manifest';
    const ids = hero ? ['heracles'] : name === 'world' ? ['zeus'] : ['ares','hecate'];
    eq(keys(kind),ids.map(id => 'tarot-'+id));
    for (const [i,id] of ids.entries()) {
      const pair = PANTHEON_PAIRS.find(p => p.id === id), face = all(kind)[i];
      const min = hero ? e.before.hand[1].min : e.after.hand.at(i-ids.length).min;
      for (const word of [pair.tarot[locale],'≥'+min,...(hero ? [] : [pair.drink[locale],'→'])])
        assert.ok(face.text.includes(word),face.text);
      if (i) assert.ok(one(kind).right < face.left);
      if (hero) eq(all('double').length,0);
    }
  }
  if (name === 'burn') eq([one('discard').key,one('burn').text],['tarot-cupid',locale === 'en' ? 'Discard' : '弃']);
  if (name === 'land') eq([one('landed').key,one('receive').key],['tarot-ares','tarot-hecate']);
  if (name === 'trial') assert.match(one('trial').text,/Seal · Ward|封手 · 不倒/);
  if (name === 'draw') eq([...all('coins'),...all('overkill')],[]);
  if (name === 'judgement-peek') assert.ok(keys('vessel').includes('brew-hecate'));
  if (name === 'fool-shove') assert.ok(visible.some(v => v.text.includes('+12')));
  if (name === 'moon-frost') eq(all('ice').length,3);
}

async function actions(p,evidence,mode,shots) {
  const time = (s,f) => mode === 'fast' ? f : s;
  for (const locale of ['zh-CN','en']) for (const [i,[name,id,stamp,expected]] of shots.entries()) {
    const e = ritualEvents[id] ?? events[id], plan = planPantheon(e,e.after,mode);
    const times = e.command[0] === 'mg-cup-take' ? acts(plan) : {};
    const t = typeof stamp === 'number' ? stamp : Math.round(stamp({ ...times,time }));
    const bytes = await load(p,e.state,locale);
    await idleArt(p);
    const rects = await targets(p,false), count = requests(p).length;
    let saved = bytes;
    if (!expected) {
      await p.tap(slot(0));
      await sleep(t);
      assert.ok(await p.evaluate(() => {
        const box = document.querySelector('[data-art-box="0"]');
        return box.nextElementSibling.ariaPressed === 'true' && getComputedStyle(box.firstChild).transform !== 'none' &&
          getComputedStyle(box).backgroundImage !== getComputedStyle(document.querySelector('[data-art-box="1"]')).backgroundImage;
      }));
    } else {
      await activate(p,e);
      await started(p);
      const visible = await p.evaluate(seek,t);
      verifyFrame(visible,name,expected,e,locale);
      saved = await raw(p,key);
      eq(await read(p),e.next);
    }
    eq(requests(p).length,count);
    const label = shots === frames ? 'action' : 'ritual-'+mode;
    await png(p,evidence,`360x640-${locale}-${label}-${String(i+1).padStart(2,'0')}-${name}`,360,640,
      { locale,fixture:id,seed:e.state.active.seed,command:expected ? e.command : null,pace:mode,
        before:e.before,after:expected ? e.after : e.before,motionMode:mode,timestampMs:t,rects });
    if (expected) {
      await p.tap(button('skip'));
      await settled(p,e.next);
    }
    eq(await raw(p,key),saved);
  }
}

function protect() {
  const roots = ['sgstory.worlds.v1','sgstory.custom.v1','sgstory.run.v1','sgstory.kiln.v1'];
  const violation = (...args) => console.error('Protected save access', ...args);
  const get = Storage.prototype.getItem;
  const witnesses = roots.flatMap(k => [k, k + '.shard.0']);
  for (const k of witnesses) {
    if (get.call(localStorage,k) === null) localStorage.setItem(k,'witness-' + k);
  }
  window.intact = () => witnesses.every(k => get.call(localStorage,k) === 'witness-' + k);
  addEventListener('pagehide', () => { if (!intact()) violation('changed witness'); });
  window.changes = [];
  function wrap(proto, methods, index = 0) {
    for (const method of methods.split(' ')) {
      const native = proto[method];
      if (!native) continue;
      proto[method] = function (...args) {
        const id = args[index];
        if (index < 0 || roots.some(k => String(id).startsWith(k))) violation(method, id);
        if (['setItem','removeItem','add','put','delete'].includes(method)) changes.push([method,id]);
        return native.apply(this,args);
      };
    }
  }
  wrap(Storage.prototype, 'getItem setItem removeItem');
  wrap(Storage.prototype, 'key clear', -1);
  wrap(IDBObjectStore.prototype, 'get getKey delete');
  wrap(IDBObjectStore.prototype, 'add put', 1);
  wrap(IDBObjectStore.prototype, 'getAll getAllKeys count clear openCursor openKeyCursor', -1);
  wrap(IDBFactory.prototype, 'open deleteDatabase');
  if (navigator.locks) wrap(LockManager.prototype, 'request');
  for (const method of ['keys','entries','values','getOwnPropertyNames']) {
    const native = Object[method];
    Object[method] = function (target) {
      if (target === localStorage) violation(method);
      return native(target);
    };
  }
}

async function other(p, name) {
  const tab = await p.newPage();
  await instrument(tab,name);
  await go(tab);
  await p.command('Page.bringToFront');
  return tab;
}
const silence = p => p.until(() => soundLog.voices.every(v => v.disconnected));
const publication = p => p.evaluate(() => { window.releasePublication = true; });
const admission = p => p.evaluate(() => { window.releaseAdmission = true; });
const queued = p => p.until(() => race.queued === 1 && !!document.querySelector('[data-pending]'));
const written = p => p.until(() => race.writes.length === 1);
const started = p => p.until(() => !!document.querySelector('[data-control="pantheon-skip"]'));
const counts = p => p.evaluate(() => [trace.runs.length, soundLog.voices.length]);
const reload = control('tavern-reload');

async function barrier(p, gate, refresh) {
  const e = events.judgement;
  const bytes = await load(p,e.state);
  await idleArt(p);
  await observeTurns(p,true,key);
  const board = () => p.evaluate(() => [...document.querySelectorAll('[data-cup-slot],[data-art-box],[data-meter],[data-rail],.tavern-live')]
    .map(n => n.matches('[data-cup-slot]') ? [n.innerHTML,n.ariaLabel,n.ariaPressed] : n.outerHTML));
  const old = await board(), count = requests(p).length;
  const unchanged = async () => {
    eq(await board(), old);
    eq(await counts(p), [0,0]);
    eq(requests(p).length,count);
    eq(await p.evaluate(() => [trace.calls, trace.masks, trace.layers, trace.announcements.length]), [0,0,0,0]);
  };
  await holdAdmission(gate);
  try {
    await activate(p,e);
    await queued(p);
    eq(await raw(p,key),bytes);
    await unchanged();
  } finally { await admission(gate); }
  try {
    await written(p);
    eq(await read(p),e.next);
    await unchanged();
    if (refresh) await p.evaluate(k => window.dispatchEvent(new StorageEvent('storage',
      { key: k, storageArea: localStorage, newValue: localStorage.getItem(k) })), key);
  } finally { await publication(p); }
  await settled(p,e.next);
  assert.match(await text(p,slot(0)), /Hecate/);
  if (refresh) eq(await counts(p),[0,0]);
  else eq(await p.evaluate(() => trace.runs.length),1);
  // Remove observeTurns before seeding another journal.
  await p.evaluate(() => { window.loading = true; });
  await p.command('Page.reload');
  await ready(p);
}

async function races(p, gate) {
  const e = events.judgement;
  for (const fault of ['quota','stale']) {
    const bytes = await load(p,e.state);
    if (fault === 'quota') await p.evaluate(k => {
      const native = Storage.prototype.setItem;
      Storage.prototype.setItem = function (id,value) {
        if (id === k) {
          Storage.prototype.setItem = native;
          throw new DOMException('quota','QuotaExceededError');
        }
        return native.call(this,id,value);
      };
    },key);
    else await p.evaluate((k,v) => localStorage.setItem(k,v),key,tavernCodec.encode(e.next));
    await activate(p,e);
    await ready(p,reload);
    if (fault === 'quota') eq(await raw(p,key), bytes);
    else eq(await read(p),e.next);
    eq(await counts(p),[0,0]);
    eq(await text(p,'.tavern-live'),'');
  }
  await load(p,states.claim);
  const rival = await other(p,'storage');
  try {
    await press(rival,control('tavern-resume'));
    await ready(rival,button('gold'));
    for (const tab of [p,rival]) await observeTurns(tab,false,key);
    await holdAdmission(gate);
    try {
      for (const tab of [p,rival]) {
        await press(tab,button('gold'));
        await queued(tab);
        eq(await read(tab),states.claim);
      }
    } finally { await admission(gate); }
    await settled(p,tavernRules.advance(states.claim,['mg-claim','gold']));
    await ready(rival,reload);
    eq(await Promise.all([p,rival].map(t => t.evaluate(() => race.writes.length))),[1,0]);
    for (const tab of [p,rival]) eq(await counts(tab),[0,0]);
    eq(rival.errors,[]);
  } finally { await rival.closePage(); }
}

async function restore(p, writer, change) {
  const e = events.toast;
  await load(p,e.state);
  await activate(p,e);
  await started(p);
  await sleep(260);
  const before = await counts(p);
  assert.ok(before[0] === 1 && before[1] > 0);
  await p.evaluate(() => {
    if (!document.querySelector('[data-pantheon-fx]')) throw Error('missed reveal');
    location.assign('/sgstory/tavern.html');
  });
  await p.until(() => location.pathname === '/sgstory/tavern.html' && !!document.querySelector('.tavern-lobby'));
  if (change) {
    await ready(writer,control('tavern-resume'));
    await press(writer,control('tavern-resume'));
    await ready(writer,button('lock'));
    await observeTurns(writer,true,key);
    await press(writer,button('lock'));
    await written(writer);
  }
  try {
    await p.evaluate(() => history.back());
    await p.until(() => location.pathname === '/tavern.html' && !!window.trace?.restored);
    eq(await p.evaluate(() => trace.restored), { masked: true, runs: 1, sources: before[1] });
    if (change) {
      assert.ok(await p.evaluate(() => document.querySelector('[data-checking]') &&
        !document.querySelector('main').checkVisibility({ visibilityProperty: true })));
      eq(await text(p,'.tavern-live'),'');
    }
  } finally { if (change) await publication(writer); }
  if (change) {
    await ready(p,reload);
    await press(p,reload);
    await settled(p,events.toll.state);
  } else await settled(p,e.next);
  eq(await counts(p),before);
  await silence(p);
  if (!change) {
    await p.tap(button('lock'));
    await started(p);
    assert.ok((await counts(p))[1] > before[1]);
    await p.tap(button('skip'));
    await settled(p,events.toll.state);
  }
}

async function interrupt(p, gate, how) {
  const e = events.overkill;
  await load(p,e.state);
  await observeTurns(p,false,key);
  const { duration } = planPantheon(e,e.after);
  if (how === 'watchdog') await p.evaluate(() => { trace.loseFinish = true; });
  if (how === 'throw') await p.evaluate(() => {
    Element.prototype.animate = () => { window.attempted = true; throw Error('WAAPI unavailable'); };
  });
  await activate(p,e);
  if (how !== 'throw') await started(p);
  if (typeof how === 'number') {
    await p.evaluate(ms => new Promise(resolve => setTimeout(resolve,
      Math.max(0, trace.runs[0].start + ms - performance.now()))), how);
    await p.evaluate(() => addEventListener('click', () => { trace.skip = performance.now(); }, { capture:true, once:true }));
    await p.tap(button('skip'));
    await ready(p);
    assert.ok(await p.evaluate(() => trace.runs[0].end - trace.skip <= 2000/60));
    const elapsed = await p.evaluate(() => trace.runs[0].end - trace.runs[0].start);
    assert.ok(elapsed >= how - 2 && elapsed < how + 110, String(elapsed));
  } else if (['hold','double','watchdog','lost','two'].includes(how)) {
    const point = await p.evaluate((s,hold) => {
      const r = document.querySelector(s).getBoundingClientRect();
      const x = hold ? r.x+r.width/2 : innerWidth/2, y = hold ? r.y+r.height/2 : innerHeight/2;
      if (document.elementFromPoint(x,y)?.closest('button')?.dataset.control !== 'pantheon-skip') throw Error('uncovered');
      return { x,y };
    },button('gold'),how !== 'double');
    await p.evaluate(() => addEventListener('pointerdown', e => { trace.pointer = e.pointerId; }, { capture:true, once:true }));
    await touch(p,'touchStart',point);
    if (how === 'watchdog') {
      await ready(p);
      const [lost, elapsed, announcements] = await p.evaluate(() =>
        [trace.suppressed, trace.runs[0].end-trace.runs[0].start, trace.announcements.length]);
      eq([lost, announcements], [true,1]);
      assert.ok(Math.abs(elapsed-duration-250) <= 2000/60, String(elapsed));
      await silence(p);
      await settled(p,e.next);
      await p.evaluate(s => document.querySelector(s).focus(),button('rules'));
      await p.key('Enter',13);
      await p.until(() => !!document.querySelector('dialog[open]'));
      await p.key('Escape');
      await p.evaluate(() => {
        trace.leaks = [];
        for (const kind of ['pointerup','click']) document.addEventListener(kind, e => {
          if (e.pointerId === trace.pointer) trace.leaks.push(kind);
        },true);
      });
    } else if (how === 'two') {
      await touch(p,'touchStart',{ ...point,id:0 },{ x:80,y:80,id:1 });
      await touch(p,'touchEnd',{ ...point,id:0 });
      await started(p);
    } else if (how === 'lost') {
      await p.evaluate(s => document.querySelector(s).releasePointerCapture(trace.pointer),button('skip'));
      await touch(p,'touchMove',{ ...point,x:point.x+1 });
      await p.key('Escape');
    } else if (how === 'hold') {
      await waitTurn(p, () => trace.runs[0].finished && !document.querySelector('[data-pantheon-fx]')?.getAnimations({ subtree:true }).length);
      await silence(p);
    }
    await touch(p,'touchEnd');
    if (how === 'watchdog') eq(await p.evaluate(() => trace.leaks),[]);
    if (how === 'two') await p.key('Escape');
    if (how === 'double') {
      await touch(p,'touchStart',point);
      await touch(p,'touchEnd');
    }
    await sleep(380);
  } else if (how === 'hash') {
    await p.evaluate(() => { location.hash = ''; });
    await ready(p,lobby);
    await press(p,control('tavern-resume'));
  } else if (how === 'hide') {
    // Target.createTarget can put the gate in another Chrome window, leaving
    // both documents visible. Open a sibling tab using the real tap activation.
    try {
      assert.ok(await p.evaluate(() => {
        if (document.hidden) return false;
        // Capture before the document's handler removes the live overlay.
        window.addEventListener('visibilitychange', event => {
          trace.hiddenDuringPlayback = event.isTrusted && document.hidden &&
            !!document.querySelector('[data-pantheon-fx]') && !trace.runs[0].finished;
        }, { capture: true, once: true });
        window.sibling = window.open('about:blank', '_blank');
        return !!window.sibling;
      }));
      await p.until(() => document.hidden && !document.querySelector('[data-pantheon-fx]'));
      eq(await p.evaluate(() => trace.hiddenDuringPlayback), true);
    } finally {
      await p.evaluate(() => window.sibling?.close());
      await p.command('Page.bringToFront');
    }
    await p.until(() => !document.hidden);
  } else if (how === 'pace') {
    await gate.evaluate(k => localStorage.setItem(k,'fast'),COMBAT_PACE_KEY);
    await p.until(() => document.querySelector('[data-cinema]')?.dataset.pace === 'fast');
  } else if (how === 'resize') await viewport(p,390,844);
  else if (how === 'throw') await p.until(() => window.attempted === true);
  else await p.key(how, how === 'Enter' ? 13 : how === ' ' ? 32 : 27);
  await settled(p,e.next);
  await silence(p);
  eq(await p.evaluate(() => race.writes.length),1);
  if (how !== 'throw') {
    const [run] = await p.evaluate(() => trace.runs);
    assert.ok(run.end && (['hold','watchdog'].includes(how) || run.end - run.start < duration), String(how));
  }
  await p.tap(button('rules'));
  await p.until(() => !!document.querySelector('dialog[open]'));
  await p.key('Escape');
  await ready(p);
  eq(await read(p),e.next);
}

async function storage(p) {
  await go(p);
  const gate = await other(p,'storage');
  try {
    await viewport(p,360,640);
    const bytes = await load(p,events.lock.state);
    await p.evaluate(() => { changes.length = 0; });
    await p.tap(button('sound'));
    eq(await p.evaluate(() => changes), [['setItem',sound]]);
    eq(await raw(p,key),bytes);
    await p.tap(button('sound'));
    for (const refresh of [false,true]) await barrier(p,gate,refresh);
    await races(p,gate);
    const { T1,T2,T3 } = acts(planPantheon(events.overkill,events.overkill.after));
    for (const how of [0,T1+50,T2+50,T3+50,'hold','watchdog','lost','two','double','Enter',' ','Escape','hide','hash','resize','throw','pace']) {
      await interrupt(p,gate,how);
    }
    await gate.evaluate(k => localStorage.setItem(k,'standard'),COMBAT_PACE_KEY);
    await restore(p,gate,true);
    eq(await p.evaluate(() => intact()),true);
    eq(gate.errors,[]);
  } finally { await gate.closePage(); }
}

// Record scheduled source intervals against real elapsed time. Simulate onended
// so normal completion, immediate cancellation and the 12ms fade are distinct.
function mockAudio() {
  const log = window.soundLog = { contexts: 0, resumes: 0, voices: [], peak: 0 };
  const param = () => ({
    setValueAtTime(n) { this.value = n; }, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, cancelAndHoldAtTime() {},
  });
  const node = () => ({ connect() {}, disconnect() {} });
  window.AudioContext = class {
    constructor() {
      log.contexts++;
      this.state = 'suspended';
      this.sampleRate = 48000;
      this.destination = node();
    }
    // Capture the clock reading used to schedule each cue. Sampling again at
    // start() includes synthesis overhead and makes identical delays diverge.
    get currentTime() { return this.sample = performance.now() / 1000; }
    async resume() {
      log.resumes++;
      if (log.reject) throw Error('resume denied');
      this.state = 'running';
    }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
    createDynamicsCompressor() { return { ...node(), threshold:param(), knee:param(), ratio:param(), attack:param(), release:param() }; }
    createGain() { return { ...node(), gain:param() }; }
    createBuffer(n,len) { return { getChannelData: () => new Float32Array(len) }; }
    createBiquadFilter() { return { ...node(), Q:param(), frequency:param() }; }
    createStereoPanner() { return { ...node(), pan:param() }; }
    createBufferSource() { return this.createOscillator(); }
    createOscillator() {
      const record = { disconnected:false }, ctx = this;
      let timer;
      log.voices.push(record);
      return {
        frequency:param(), connect() {},
        start(at) { Object.assign(record, { at, scheduled:ctx.sample, hz:this.frequency.value ?? 'noise' }); },
        stop(end) {
          if (record.end !== undefined) record.cancelled = ctx.currentTime;
          record.end = end;
          clearTimeout(timer);
          timer = setTimeout(() => this.onended?.(), Math.ceil(1000 * (end - performance.now() / 1000)));
          const active = log.voices.filter(v => !v.disconnected);
          for (const { at } of active) {
            log.peak = Math.max(log.peak, active.filter(v => v.at <= at && at < v.end).length);
          }
        },
        disconnect() { clearTimeout(timer); record.disconnected = true; },
      };
    }
  };
}

async function offline(p) {
  const samples = await p.evaluate(async () => {
    const { mountPantheonAudio } = await import('./src/ui/pantheon-audio.js');
    const ctx = new OfflineAudioContext(2, 96000, 48000);
    // Offline contexts start suspended. Schedule into the actual offline graph
    // through the module's context factory before starting the render.
    const adapter = new Proxy(ctx, { get(target,k) {
      if (k === 'state') return 'running';
      if (k === 'resume' || k === 'close') return async () => {};
      const value = target[k];
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    const bus = mountPantheonAudio({ events:new EventTarget(), createContext: () => adapter });
    bus.unlock({ isTrusted:true });
    const cues = ['slam','slide','clink','pour','gulp','crash','bell','pulse'];
    for (const [i,id] of cues.entries()) bus.play(id,{ delayMs:[0,55,220,260,355,500,600,1050][i], pan: i%2 ? .28 : -.28 });
    const buffer = await ctx.startRendering();
    bus.dispose();
    return [0,1].map(i => {
      const data = buffer.getChannelData(i);
      const peak = arr => arr.reduce((max,n) => Math.max(max,Math.abs(n)),0);
      return [data.every(Number.isFinite),peak(data),peak(data.slice(-4800)),
        [0,220,500,1050].map(ms => peak(data.slice(ms*48,(ms+100)*48)))];
    });
  });
  for (const [finite, peak, tail, groups] of samples) {
    assert.ok(finite && peak > 0 && peak <= 1 && tail === 0 && groups.every(n => n > 0), JSON.stringify(samples));
  }
}

async function openPractice(p, id) {
  if (id === 2) await p.tap(control('play-2'));
  else await press(p, control('play-' + id));
  await p.until(() => !!document.querySelector('.minigame-scene, [data-control=job-confirm]'));
  if (await p.evaluate(() => !!document.querySelector('[data-control=job-confirm]'))) {
    await p.tap(control('job-warrior'));
    await p.tap(control('job-confirm'));
  }
}

async function audio(p) {
  await go(p);
  const initial = async () => eq(await p.evaluate(() => [soundLog.contexts,soundLog.voices.length]),[0,0]);
  await initial();
  await p.evaluate(s => document.querySelector(s).scrollIntoView({ block:'center' }), control('rules-2'));
  await p.tap(control('rules-2'));
  await p.until(() => !!document.querySelector('dialog[open]'));
  await initial();
  await press(p,control('tavern-close'));
  await p.evaluate(s => document.querySelector(s).scrollIntoView({ block:'center' }), control('play-2'));
  await openPractice(p, 2);
  await ready(p);
  await initial();
  await p.tap(button('sound'));
  await initial();
  eq(await raw(p,sound),'0');
  await p.tap(button('lock'));
  await started(p);
  await p.tap(button('skip'));
  await initial();
  await p.tap(button('sound'));
  eq(await raw(p,sound),'1');
  await offline(p);
  await p.evaluate((current,legacy) => {
    localStorage.removeItem(current);
    localStorage.setItem(legacy,'0');
  },sound,legacySound);
  await load(p,events.lock.state);
  eq(await p.evaluate(s => document.querySelector(s).ariaPressed,button('sound')),'false');
  eq(await raw(p,sound),null);
  await p.tap(button('sound'));
  eq(await raw(p,sound),'1');
  eq(await raw(p,legacySound),'0');
  for (const fault of ['missing','reject','pageOnly']) {
    await load(p,events.lock.state);
    await p.evaluate((fault,k) => {
      if (fault === 'missing') window.AudioContext = window.webkitAudioContext = undefined;
      if (fault === 'reject') soundLog.reject = true;
      if (fault === 'pageOnly') {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (id,value) {
          if (id === k) throw new DOMException('denied','SecurityError');
          return set.call(this,id,value);
        };
      }
    },fault,sound);
    if (fault === 'pageOnly') {
      await p.tap(button('sound'));
      assert.match(await text(p,'.tavern-live'),/This page only/);
      eq(await raw(p,sound),'1');
    }
    await activate(p,events.lock);
    await settled(p,events.lock.next);
    eq(await counts(p),[1,0]);
    if (fault === 'reject') eq(await p.evaluate(() => soundLog.resumes),1);
  }
  const rival = await other(p,'audio');
  try {
    for (const mode of ['standard','fast']) {
      if (mode === 'fast') await pace(p,mode);
      for (const [how,e] of [['skip',events.lock],['cancel',events.overkill],['mute',events.overkill],
        ['skip',ritualEvents.overflow],['skip',ritualEvents.reverseGift],['skip',ritualEvents.solo],
        ['skip',events.toast],['skip',events.critical]]) {
        await load(p,e.state);
        await activate(p,e);
        await started(p);
        const log = await p.evaluate(() => soundLog);
        assert.ok(log.contexts === 1 && log.peak > 0 && log.peak <= 8);
        const plan = planPantheon(e,e.after,mode);
        const first = { slam:'noise',slide:'noise',lid:620,clink:980,pour:'noise',gulp:160,deal:'noise',bell:146,
          throb:114,cool:880,condense:330,flip:'noise',burn:'noise',pulse:76,crash:95,tether:440,ward:330,seal:110 };
        if (e === ritualEvents.overflow) {
          eq(plan.audio.filter(c => ['cool','condense','burn','flip'].includes(c.id)).map(c => [c.id,c.at]),
            mode === 'fast' ? [['cool',410],['condense',580],['burn',580],['flip',670]] :
              [['cool',1400],['condense',1960],['burn',1960],['flip',2250],['flip',2400]]);
        }
        let last = -1;
        for (const cue of plan.audio) {
          const index = log.voices.findIndex((v,i) => i > last && v.hz === first[cue.id] &&
            Math.abs((v.at - v.scheduled)*1000 - cue.at) < 8);
          assert.ok(index > last, JSON.stringify({ cue, log }));
          last = index;
        }
        if (how === 'skip') await p.tap(button('skip'));
        if (how === 'cancel') await viewport(p,...(mode === 'fast' ? [390,844] : [360,640]));
        if (how === 'mute') {
          await rival.evaluate(k => localStorage.setItem(k,'0'),sound);
          await p.until(s => document.querySelector(s)?.ariaPressed === 'false',button('sound'));
        }
        await silence(p);
        const voices = await p.evaluate(() => soundLog.voices);
        const future = voices.filter(v => v.at > v.cancelled);
        assert.ok(future.length && future.every(v => v.end <= v.at && v.disconnected));
        if (how === 'mute') {
          await rival.evaluate(k => localStorage.setItem(k,'1'),sound);
          await p.until(s => document.querySelector(s)?.ariaPressed === 'true',button('sound'));
          eq(await counts(p),[1,voices.length]);
        }
        await settled(p,e.next);
      }
      await media(p,true);
      await load(p,events.overkill.state);
      await activate(p,events.overkill);
      await settled(p,states.claim);
      const voices = await p.evaluate(() => soundLog.voices);
      assert.ok(voices.length === 1 && voices[0].end - voices[0].at <= .09);
      await media(p,false);
    }
    await pace(p,'standard');
    await restore(p,rival,false);
    eq(rival.errors,[]);
  } finally { await rival.closePage(); }
}

async function secrecy(p,e) {
  // Both permutations must start with the same cache (claim warmed keeper-ko).
  await p.command('Network.clearBrowserCache');
  const start = requests(p).length;
  await load(p,e.state);
  await idleArt(p);
  const warm = requests(p).length;
  await activate(p,e);
  await started(p);
  eq(requests(p).length,warm);
  await settled(p,e.next);
  await idleArt(p);
  const board = () => p.evaluate(() => [...document.querySelectorAll('[data-cup-slot],[data-art-box]')].map(el =>
    [el.outerHTML, el.ariaLabel, getComputedStyle(el).backgroundImage, getComputedStyle(el.firstChild).transform]));
  const covered = await board();
  eq(covered.length,6);
  for (const [i,c] of e.after.cups.entries()) {
    eq(covered[i*2+1][1], (i+1) + ' · Covered cup');
    assert.match(covered[i*2][0], /cup-cloche/);
    for (const pair of PANTHEON_PAIRS) {
      for (const word of [pair.id, ...Object.values(pair.drink), ...Object.values(pair.tarot)])
        assert.ok(!covered[i*2][0].includes(word) && !covered[i*2+1][0].includes(word));
    }
    eq(c.id,null);
  }
  await p.tap(slot(1));
  await sleep(160);
  const selected = await board();
  assert.notDeepEqual(selected,covered);
  eq(await read(p),e.next);
  const [tracks, voices, feedback] = await p.evaluate(() => [trace.runs[0].tracks,
    soundLog.voices.map(v => [v.hz,Math.round((v.at - v.scheduled)*1000)]), document.querySelector('.feedback p').textContent]);
  assert.ok(voices.length > 0);
  return { covered, selected, tracks, voices, feedback, sequence:requests(p).slice(start) };
}

async function faults(p, mode) {
  const failed = new Set(), pending = [];
  const off = p.on('Fetch.requestPaused', ({ requestId,request }) => {
    failed.add(request.url);
    pending.push(['late','abort','repeat'].includes(mode) ? p.command('Fetch.continueRequest',{ requestId }) :
      p.command('Fetch.fulfillRequest',{ requestId, responseCode: mode === '404' ? 404 : 200,
        responseHeaders:[{ name:'Content-Type',value:'image/webp' }], body:Buffer.from('bad webp').toString('base64') }));
  });
  const { identifier } = await inject(p, (path, mode) => {
    const decode = HTMLImageElement.prototype.decode;
    const delay = new Promise(resolve => { window.releaseDecode = resolve; });
    const wreck = new Promise(resolve => { window.releaseWreck = resolve; });
    window.decoded = [];
    HTMLImageElement.prototype.decode = async function () {
      if (!this.src.includes(path)) return decode.call(this);
      try { await decode.call(this); }
      finally { decoded.push(this.src); }
      if (mode === 'abort' || mode === 'late') {
        await delay;
        if (this.src.endsWith('/'+window.holdKey+'.webp')) await wreck;
      }
    };
  },artPath,mode);
  await p.command('Fetch.enable',{ patterns:[{ urlPattern:'*/assets/art/pantheon/*.webp',resourceType:'Image' }] });
  const audit = () => p.evaluate(() => {
    const boxes = [...document.querySelectorAll('[data-cinema] [data-art-key]')];
    const rects = [...document.querySelectorAll('[data-cinema] button')].map(el => {
      const { x,y,width,height } = el.getBoundingClientRect();
      return [x,y,width,height];
    });
    return { rects, keys:boxes.map(b => b.dataset.artKey),
      fallback:boxes.every(b => {
        const svg = b.querySelector(':scope > svg');
        return svg && (b.hasAttribute('data-mini-slot') || svg.checkVisibility({ visibilityProperty:true, opacityProperty:true }));
      }),
      broken:[...document.images].some(n => !n.naturalWidth) };
  });
  try {
    for (const e of [events.lock, events.smash, events.toast, events.strength]) {
      // Start cold without disabling caching during the table module import.
      await p.command('Network.clearBrowserCache');
      await load(p,e.state);
      const held = e === events.smash ? 'cup-smashed' : e === events.toast ? 'tarot-back' : null;
      await p.evaluate(key => { window.holdKey = key; },held);
      await p.until(n => document.querySelectorAll('[data-mini-slot]').length === n,e.before.hand.length);
      const before = await audit();
      eq(before.keys.length,5 + 2*e.before.hand.length);
      if (mode === 'repeat') {
        await p.command('Network.setCacheDisabled',{ cacheDisabled:true });
        await idleArt(p);
        await p.evaluate(async () => {
          const img = new Image();
          img.src = './assets/art/pantheon/tarot-back.webp';
          await img.decode();
        });
        await p.until(() => performance.getEntriesByType('resource').filter(r =>
          r.name.endsWith('/tarot-back.webp') && r.transferSize > 0).length > 1);
        await p.command('Network.setCacheDisabled',{ cacheDisabled:false });
      } else assert.ok(before.fallback && !before.broken,mode);
      if (mode === 'late' || mode === 'abort') {
        await p.until(() => decoded.length === 3);
        eq(await audit(),before);
        if (mode === 'abort') {
          await activate(p,e);
          await started(p);
          await p.evaluate(() => { releaseDecode(); releaseWreck(); });
          await sleep(70);
          eq(await p.evaluate(() => decoded.length),3);
          await p.tap(button('skip'));
          await settled(p,e.next);
          await idleArt(p);
          continue;
        }
        await p.evaluate(() => releaseDecode());
        if (!held) {
          await idleArt(p);
          const after = await audit();
          eq(after.rects,before.rects);
          assert.ok(!after.broken && !after.fallback);
          continue;
        }
        // Let all other requests in this mount finish before measuring FX traffic.
        const batch = new Set(['table-backdrop','keeper-'+keeperPose(e.before.keeperTipsy),'cup-cloche',
          ...e.before.tray.map(id => 'brew-'+id),...e.before.hand.map(c => 'tarot-'+c.id),
          'tarot-back',...e.before.tray.map(id => 'tarot-'+id)]);
        await p.until(n => new Set(decoded).size === n,held === 'tarot-back' ? batch.size : 22);
        await p.until(key => decoded.some(url => url.endsWith('/'+key+'.webp')),held);
      } else if (mode !== 'repeat') {
        await p.until(() => new Set(decoded).size === 22);
        await sleep(100);
        eq(await p.evaluate(() => decoded.length),22);
        eq(await audit(),before);
        if (e === events.strength) {
          await p.tap(tarot(1));
          assert.ok(await p.evaluate(() => document.querySelector('[data-mini-slot="1"] svg')
            .checkVisibility({ visibilityProperty:true,opacityProperty:true })));
          await p.tap(tarot(1));
        }
      }
      if (!held) continue;
      const count = requests(p).length;
      await activate(p,e);
      await started(p);
      const selector = '[data-pantheon-fx] [data-art-key="'+held+'"] > svg';
      await p.until(s => document.querySelector(s)?.checkVisibility({ visibilityProperty:true, opacityProperty:true }),selector);
      await p.evaluate(s => { window.lateSVG = document.querySelector(s); releaseWreck(); },selector);
      await sleep(80);
      assert.ok(await p.evaluate(s => lateSVG.isConnected && lateSVG === document.querySelector(s),selector));
      if (mode !== 'late') assert.ok(await p.evaluate(() =>
        [...document.querySelectorAll('[data-pantheon-fx] [data-art-key]')].every(b => b.firstElementChild.matches('svg'))));
      eq(await p.evaluate(() => [...document.images].some(img => !img.naturalWidth)),false);
      eq(requests(p).slice(count),[],mode+' '+held+' '+requests(p).slice(count));
      await p.tap(button('skip'));
      await settled(p,e.next);
      if (mode === 'late' || mode === 'repeat') await idleArt(p);
      if (['404','corrupt'].includes(mode)) {
        await p.until(() => new Set(decoded.slice(22)).size === 22);
        await sleep(100);
        eq(await p.evaluate(() => decoded.length),44);
      }
    }
    eq(failed.size,22);
    await Promise.all(pending);
    // Only a network error from a deliberately missing WebP is expected.
    for (const error of p.errors.splice(0)) {
      const url = error.response?.url ?? error.entry?.url ?? error.url;
      assert.ok(mode === '404' && failed.has(url) &&
        (error.response?.status === 404 || (error.entry?.source === 'network' && /404/.test(error.entry.text)) ||
          (error.loadingFailed && error.errorText === 'net::ERR_FAILED')), JSON.stringify(error));
    }
  } finally {
    await p.command('Fetch.disable');
    off();
    await p.command('Page.removeScriptToEvaluateOnNewDocument',{ identifier });
    await p.command('Network.setCacheDisabled',{ cacheDisabled:false });
  }
}

// Full Chrome supplies an implicit root favicon for this document at both mounts.
// Record every request, then replay only the document's own GETs through the
// shared allowlist. The server log independently includes uncached transfers.
async function customAudit(p, mount, origin) {
  const tab = await p.newPage(), events = [], start = origin.requests.length;
  const path = mount + 'custom.html';
  tab.on('Network.requestWillBeSent', event => events.push(event));
  try {
    await navigate(tab,path);
    await tab.until(path => location.pathname === path && document.readyState === 'complete' &&
      !!document.querySelector('.bands[data-phase]'),path);
    await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  } finally { await tab.closePage(); }
  eq(tab.errors,[]);
  const allowed = new Set();
  watch({ url:p.url, on(name, check) {
    if (name !== 'Network.requestWillBeSent') return;
    for (const event of events) {
      const { url, method } = event.request;
      eq(method,'GET');
      assert.ok(!url.includes(artPath),url);
      if (url !== origin.url + 'favicon.ico') check(event);
      allowed.add(new URL(url).pathname);
    }
  } });
  assert.ok(allowed.has(path));
  const transfers = origin.requests.slice(start);
  assert.ok(transfers.some(r => r.path === path));
  for (const r of transfers) {
    eq(r.method,'GET');
    assert.ok(!r.path.includes(artPath) && (r.path === '/favicon.ico' || allowed.has(r.path)),r.path);
  }
  await p.command('Page.bringToFront');
}

async function art(p, evidence, origin) {
  const { entries } = JSON.parse(await readFile(new URL('../../assets/art/pantheon/ledger.json', import.meta.url)));
  eq(entries.length,22);
  eq(entries.map(e => e.key),Object.keys(PANTHEON_ART));
  // Audit Custom before the Story entry shell starts its background preload.
  for (const mount of ['/','/sgstory/']) await customAudit(p,mount,origin);
  for (const mount of ['/','/sgstory/']) {
    const start = requests(p).length;
    for (const url of ['', 'index.html', 'worlds.html']) {
      await navigate(p,mount+url);
      // The launcher replaces itself with ./worlds.html#start on both mounts.
      await p.until(path => location.pathname === path && document.readyState === 'complete',mount+'worlds.html');
    }
    await hostArt({ ...driver, binary: bin }, origin, mount);
    await navigate(p,mount+'kiln.html');
    await p.until(path => location.pathname === path && document.readyState === 'complete',mount+'kiln.html');
    await go(p,mount+'tavern.html');
    await press(p,control('rules-2'));
    await p.until(() => !!document.querySelector('dialog[open] [data-pantheon]'));
    await press(p,control('tavern-close'));
    for (const id of [1,3]) {
      await p.evaluate(k => { localStorage.removeItem(k); window.loading = true; },key);
      await p.command('Page.reload');
      await ready(p,lobby);
      await openPractice(p, id);
      await ready(p,'.minigame-scene');
      await press(p,control('settings'));
      await press(p,control('tavern-back'));
      await ready(p,lobby);
    }
    eq(requests(p).length,start);
    for (const state of [states.claim,states.result]) {
      await load(p,state);
      await p.until(() => document.querySelectorAll('[data-cinema] img').length === 2);
      await sleep(120);
      eq(requests(p).slice(start).filter(r => r.includes('/tarot-')),[]);
    }
    for (const mode of ['standard','fast']) {
      if (mode === 'fast') await pace(p,mode);
      const first = await secrecy(p,parity[0]);
      eq(await secrecy(p,parity[1]),first);
      eq([...new Set(first.sequence)].sort(),entries.map(e => mount+e.path).sort());
    }
    const dimensions = await p.evaluate(async paths => Promise.all(paths.map(async path => {
      const img = new Image();
      img.src = path;
      await img.decode();
      return [img.naturalWidth,img.naturalHeight];
    })),entries.map(e => mount+e.path));
    eq(dimensions,entries.map(e => e.canvas));
    eq(p.errors,[]);
    await pace(p,'standard');
  }
  for (const mode of ['404','corrupt','late','abort','repeat']) await faults(p,mode);
}

for (const name of selected ? [selected] : Object.keys(cases)) {
  const start = performance.now(), evidence = [];
  const origin = await portalOrigin({ cacheControl:'private, max-age=60' });
  let p;
  try {
    p = await openChromium(bin,{ url:origin.url, touchPoints:2 });
    const browser = (await p.command('Browser.getVersion')).product;
    const font = execFileSync('fc-match',['-f','%{family} v%{fontversion} (%{file})','sans-serif:lang=zh-cn'],{ encoding:'utf8' });
    p.environment = { browser,font };
    const header = ['HEAD '+baseline[0],'Tree '+baseline[1],'Browser '+browser,'Font '+font];
    console.log(name,...header);
    await instrument(p,name);
    await cases[name](p,evidence,origin);
    eq(p.errors,[]);
    if (dir) {
      eq(pin(),baseline);
      const file = evidence.length ? 'paths.txt' : name+'.txt';
      await writeFile(join(dir,file),[...header,...evidence.flat(),''].join('\n'),{ flag:'wx' });
      eq(pin(),baseline);
    }
  } finally {
    await p?.close();
    await origin.close();
  }
  const elapsed = performance.now() - start;
  assert.ok(elapsed <= 180000,name+' exceeded 180 seconds');
  console.log(name,'passed in',(elapsed/1000).toFixed(2)+'s');
}
