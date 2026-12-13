import { PANTHEON_PAIRS } from '../engine/pantheon-cup-duel.js';
import { drunkTier, keeperPose, paintPantheonArt, PANTHEON_ART } from './pantheon-art.js';

// Presentation only. The host retains ownership of publication, masking and focus restoration.
const slots = [0, 1, 2];
const cardTimes = {
  hermes: [1000, 340], hecate: [950, 330], dionysus: [900, 300], ares: [850, 300],
  heracles: [950, 330], zeus: [1200, 410], cupid: [900, 310],
};
const lock = 'mg-cup-lock', reroll = 'mg-cup-reroll', card = 'mg-cup-card', take = 'mg-cup-take';

const validId = id => typeof id === 'string' && Object.hasOwn(cardTimes, id);
const validTrials = ids => Array.isArray(ids) && [...ids].every(id => typeof id === 'string' && Object.hasOwn(trialNames, id));
const validTray = tray => Array.isArray(tray) && tray.length === 3 && slots.every(i => validId(tray[i]));
const validCups = cups => Array.isArray(cups) && cups.length === 3 && slots.every(i => {
  const c = cups[i];
  return c && (c.id === null ? c.value === null : validId(c.id) && Number.isInteger(c.value));
});

function valid(view, act) {
  if (!view || !Array.isArray(act) || !Number.isInteger(view.round) || view.round < 1 || view.round > 9 ||
      ![view.playerTipsy, view.keeperTipsy, view.playerMaxTipsy].every(n => Number.isInteger(n) && n >= 0) ||
      !Array.isArray(view.cups) || !Array.isArray(view.hand) || !validTrials(view.trialIds) || !validTray(view.tray) ||
      !Number.isInteger(view.handCap) || view.handCap < view.hand.length || view.handCap > 5 ||
      ![...view.hand].every(c => validId(c?.id) && Number.isInteger(c.min))) return false;
  const [verb, arg] = act;
  if (verb === lock || verb === reroll)
    return act.length === 1 && view.phase === 'tray' && (verb === lock || !view.rerolled);
  if (act.length !== 2 || typeof arg !== 'string' || !validCups(view.cups)) return false;
  if (verb === take) return ['play', 'pick'].includes(view.phase) && /^[012]$/.test(arg);
  return verb === card && view.phase === 'play' && /^[0-4]-[012x]$/.test(arg) &&
    Array.isArray(view.choices?.[card]) && view.choices[card].includes(arg) && !!view.hand[arg[0]];
}

// Project nested records too. Neither copying the whole scene nor enumerating extra keys is safe.
function snapshot(v) {
  const { phase, round, playerTipsy, keeperTipsy, playerMaxTipsy, keeperMaxTipsy, xpStart, handCap,
    rerolled, finisher, outcome, overkill, last } = v;
  return { phase, round, playerTipsy, keeperTipsy, playerMaxTipsy, keeperMaxTipsy, xpStart, handCap,
    rerolled, finisher, outcome, overkill, tray: [...v.tray], trialIds: [...v.trialIds],
    hand: v.hand.map(({ slot, id, min, locked, why }) => ({ slot, id, min, locked, why })),
    cups: v.cups.map(({ slot, id, value, mark }) => ({ slot, id, value, mark })),
    choices: Object.fromEntries([card, take].filter(k => v.choices?.[k]).map(k => [k, [...v.choices[k]]])),
    last: last && { round: last.round, trialIds: [...last.trialIds], faces: last.faces.map(({ id, value }) => ({ id, value })),
      mine: [...last.mine], opponent: last.opponent, smashed: last.smashed, received: [...last.received],
      discarded: [...last.discarded], tax: last.tax, transfer: last.transfer, saved: last.saved,
      playerTipsy: last.playerTipsy, keeperTipsy: last.keeperTipsy } };
}

export function capturePantheon(root, before, command, locale) {
  try {
    if (!root?.querySelector || !['zh', 'en'].includes(locale) || !valid(before, command)) return null;
    const find = selector => root.querySelector(selector);
    const board = find('[data-cinema]') ?? root;
    const cups = slots.map(i => find(`[data-art-box="${i}"]`) ?? find(`[data-cup-slot="${i}"]`));
    const places = board.querySelectorAll?.('.tarot > *') ?? [];
    const hand = Array.from({ length: 5 }, (_, i) => places[i] ?? find(`[data-tarot-slot="${i}"]`));
    const keeper = find('.pantheon-keeper-art') ?? find('[data-stage]');
    const player = find('[data-meter="player"]'), rival = find('[data-meter="keeper"]'), rail = find('[data-rail]');
    const origin = root.getBoundingClientRect();
    function box(node) {
      const r = node === root ? origin : node.getBoundingClientRect();
      const x = (r.x ?? r.left) - (origin.x ?? origin.left), y = (r.y ?? r.top) - (origin.y ?? origin.top);
      if (![x, y, r.width, r.height].every(Number.isFinite) || r.width <= 0 || r.height <= 0)
        throw new Error('Missing stage geometry');
      return { x, y, w: r.width, h: r.height };
    }
    const rects = { board: box(board), cups: cups.map(box), hand: hand.map(box), keeper: box(keeper),
      playerMeter: box(player), keeperMeter: box(rival), rail: box(rail) };
    return { before: structuredClone(snapshot(before)), command: [...command], rects, locale };
  } catch {
    return null;
  }
}

function shuffle({ cue, sound, time, fast, duration }) {
  const drop = time(190, 66), start = time(300, 100);
  for (const slot of slots) {
    const delay = slot * time(20, 7);
    cue('drop', delay, drop + delay, { slot });
    cue('squash', drop + delay, start, { slot });
    cue('dust', drop + delay, start, { slot });
  }
  sound('slam', drop);
  cue('settle', drop, start);
  cue('smoke', drop, time(460, 155));
  const beats = fast ? [100, 235, 355, 455] : [300, 610, 900, 1150, 1350];
  for (let i = 1; i < beats.length; i++) {
    const left = (i - 1) % 2;
    cue('hop', beats[i - 1], beats[i], { slots: [left, left + 1] });
    sound('slide', beats[i - 1], left ? .28 : -.28);
  }
  cue('brake', beats.at(-1), duration);
}

function cast({ cue, sound, time, duration, before, after, arg }) {
  const source = Number(arg[0]), id = before.hand[source].id;
  const slot = arg[2] === 'x' ? undefined : Number(arg[2]);
  const rise = before.trialIds.includes('toll') ? time(90, 30) : 0;
  const hero = time(250, 88), start = time(490, 166);
  const beat = fraction => start + Math.round((duration - start) * fraction);
  if (rise) {
    cue('toll', 0, rise, { value: after.playerTipsy - before.playerTipsy });
    sound('seal', 0);
    if (drunkTier(before.playerTipsy, before.playerMaxTipsy) < 3 &&
        drunkTier(after.playerTipsy, before.playerMaxTipsy) === 3) sound('throb', rise);
  }
  const data = { slot: source, face: id };
  cue('cast', rise, hero, data);
  sound('flip', rise);
  cue('hero', hero, start, data);
  cue('release', start, beat(.25), data);
  for (let i = source + 1; i < before.hand.length; i++)
    cue('shift', start, duration, { slots: [i, i - 1] });
  if (id === 'hermes') {
    cue('eye', start, beat(.65), { slot });
    cue('peek', start, beat(.8), { slot });
    sound('peek', beat(.45));
    after.cups.forEach((c, i) => {
      if (!before.cups[i].id && c.id)
        cue('reveal', beat(i === slot ? .45 : .68), duration, { slot: i, face: c.id, value: c.value });
    });
    cue('inspect', beat(.8), duration, { slot });
  } else if (id === 'zeus') {
    cue('astrolabe', start, duration);
    sound('orbit', start);
    before.cups.forEach((c, i) => {
      if (!c.id) cue('collapse', start, beat(.5), { slot: i });
    });
    after.cups.forEach(({ id: face, value }, i) => {
      if (!face) return;
      const from = before.cups.findIndex(c => c.id === face);
      if (from >= 0) cue('known', start, duration, { slots: [from, i], face, value });
      else cue('fan', beat(.5), duration, { slot: i, face, value });
    });
  } else if (id === 'heracles' || id === 'hecate') {
    const ice = id === 'hecate';
    cue(ice ? 'frost' : 'lightning', start, duration, { slot });
    if (ice) cue('ice', beat(.36), duration, { slot, value: 3 });
    cue(ice ? 'moon' : 'double', beat(.6), duration, { slot, value: ice ? -3 : 2 });
    sound(ice ? 'frost' : 'crack', beat(.6), (slot - 1) * .28);
  } else {
    cue({ ares: 'hoop', dionysus: 'twins', cupid: 'rings' }[id], start, duration);
  }
}

const pan = i => (i - 1) * .28;

function validTake(before, after, choice) {
  const l = after.last;
  if (!l || l.round !== before.round || !validTrials(l.trialIds) ||
      ![l.mine, l.faces, l.received, l.discarded].every(Array.isArray) ||
      ![l.playerTipsy, l.keeperTipsy, l.transfer].every(n => Number.isInteger(n) && n >= 0) ||
      typeof l.saved !== 'boolean' || (l.saved && l.keeperTipsy !== 12)) return false;
  const { mine, faces, opponent, smashed, received, discarded } = l;
  const n = mine.length, d = discarded.length, count = before.hand.length - d;
  if (n > 2 || received.length !== n || faces.length !== 3 ||
      !slots.every(i => validId(faces[i]?.id) && Number.isInteger(faces[i].value)) ||
      !slots.includes(opponent) || (n ? smashed !== null : !slots.includes(smashed) || smashed === opponent) ||
      (n === 2 ? opponent : n ? mine[0] : smashed) !== choice ||
      new Set([opponent, ...mine]).size !== n + 1 ||
      ![...mine].every((i, j) => slots.includes(i) && received[j] === faces[i].id) ||
      count < 0 || ![...discarded].every((id, i) => id === before.hand[i].id)) return false;
  if (after.outcome) return ['win', 'draw', 'points-loss', 'passout'].includes(after.outcome) &&
    [undefined, 'claim', 'terminal'].includes(after.phase) &&
    (after.round === undefined || after.round === before.round);
  if (l.playerTipsy >= before.playerMaxTipsy || l.keeperTipsy >= 15 ||
      after.phase !== 'tray' || after.round !== before.round + 1 || !validTrials(after.trialIds) ||
      !Array.isArray(after.hand) || after.hand.length !== count + n || after.hand.length > before.handCap) return false;
  return received.every((id, i) => {
    const target = count + i, h = after.hand[target];
    return h?.id === id && h.slot === target && Number.isInteger(h.min);
  });
}

function ritual(before, after, time) {
  const l = after.last, n = l.mine.length, active = l.trialIds.length > 0;
  const incoming = after.phase === 'tray' && after.round > before.round && after.trialIds.length > 0;
  const A = !n ? time(1460, 500) : n === 2 ? time(1400, 410) :
    before.finisher === 'cupid' ? time(1480, 420) : time(1080, 360);
  const B = active ? time(720, 180) : time(560, 170);
  const C = !n ? time(560, 180) : n === 2 ? time(1160, 360) : time(940, 320);
  const D = after.outcome ? time(680, 150) : l.saved || incoming ? time(620, 150) :
    active ? time(460, 150) : time(220, 90);
  return { T1: A, T2: A + B, T3: A + B + C, duration: A + B + C + D, B, D, incoming,
    down: !l.saved && l.keeperTipsy >= 15, out: l.playerTipsy >= before.playerMaxTipsy };
}

function drinkRound({ before, after, cue, sound, time, fast, T1, T2, duration }) {
  const { mine, opponent, smashed, faces, transfer, trialIds } = after.last;
  const solo = !mine.length, dual = mine.length === 2;
  const reach = solo ? time(540, 180) : time(320, 105);
  const meet = solo ? time(860, 290) : time(520, 165);
  const sip = solo ? meet : time(650, 210);
  const firstEnd = solo ? T1 : dual ? time(990, 302) : time(1080, 360);
  function open(slot, at, stop) {
    cue(before.cups[slot].id ? 'glint' : 'lid', at, at + time(180, 60), { slot });
    cue('brew', at, stop, { slot, face: faces[slot].id, value: faces[slot].value });
  }
  if (solo) {
    const crack = time(230, 80), scatter = time(510, 170), slot = smashed;
    cue('hammer', 0, crack, { slot });
    cue('crack', crack, scatter, { slot });
    cue('shards', crack, scatter, { slot, value: 7 });
    cue('drops', crack, scatter, { slot, value: 3 });
    cue('wreck', time(290, 100), duration, { slot });
    cue('shield', time(350, 120), T2);
    sound('crash', crack, pan(slot));
  } else {
    mine.forEach((i, j) => open(i, 0, j ? firstEnd : meet));
    sound('lid', 0, pan(mine[0]));
    if (dual) cue('shove', reach, meet, { slot: opponent });
    const clink = time(580, 185);
    for (const slot of [mine[0], opponent])
      cue('meet', meet, sip, { slot, face: faces[slot].id });
    cue('clink', clink, sip);
    cue('sparks', clink, sip, { value: 4 });
    sound('clink', clink);
  }
  cue('reach', reach, meet, { slot: opponent });
  open(opponent, reach, meet);
  sound('lid', reach, pan(opponent));
  if (trialIds.includes('reverse')) cue('reverse', sip, firstEnd, { slot: opponent });
  cue('keeperSip', sip, firstEnd, { slot: opponent, face: faces[opponent].id });
  mine.forEach((slot, i) => cue('sip', i ? firstEnd : sip, i ? T1 : firstEnd, { slot, face: faces[slot].id }));
  const near = pan(mine[0] ?? opponent);
  sound('pour', solo ? sip : time(680, 220), near);
  sound('gulp', solo ? time(1160, 395) : dual ? time(855, 264) : time(880, 292), near);
  if (dual) {
    if (!fast) sound('pour', firstEnd + 30, pan(mine[1]));
    sound('gulp', time(1230, 369), pan(mine[1]));
  }
  if (before.finisher === 'cupid') {
    const at = time(1030, 340);
    cue(transfer ? 'tether' : 'retract', at, T1, { slot: mine[0], value: transfer });
    if (transfer) sound('tether', at);
  }
}

function reaction({ before, after, cue, sound, fast, T1, T2, B, down, out }) {
  const l = after.last, beat = f => T1 + Math.round(f * B);
  for (const side of ['player', 'keeper']) {
    const value = l[side + 'Tipsy'], delta = value - before[side + 'Tipsy'];
    cue(side + 'Sweep', T1, beat(.68), { value });
    if (delta) cue(side + 'Delta', T1, T2, { value: delta });
  }
  const delta = l.playerTipsy - before.playerTipsy;
  if (delta > 0) {
    const tier = drunkTier(l.playerTipsy, before.playerMaxTipsy);
    cue('surge', T1, beat(.85), { value: tier });
    if (!fast && tier === 3 && !down && !out) sound('pulse', beat(.18));
    else sound('throb', T1);
  } else if (delta < 0) {
    cue('relief', T1, beat(.85));
    sound('cool', T1);
  } else if (!l.playerTipsy) {
    for (const slot of l.mine) if (l.faces[slot].value < 0) cue('silver', T1, beat(.45), { slot });
  }
  cue('keeperReact', beat(.28), beat(.78));
  cue('pose', beat(.45), beat(.78));
}

function drawRound({ before, after, cue, sound, time, fast, T2, T3 }) {
  const { mine, discarded, received } = after.last;
  const d = discarded.length, dual = mine.length === 2;
  if (!mine.length) {
    cue('noDraw', T2, T3, { slot: after.last.smashed });
    return;
  }
  sound('condense', T2);
  if (d) {
    sound('burn', T2);
    discarded.forEach((face, slot) => cue('discard', T2, T2 + time(240, 80), { slot, face }));
    for (let i = d; i < before.hand.length; i++)
      cue('shift', T2 + time(240, 80), T2 + time(440, 145), { slots: [i, i - d] });
  }
  received.forEach((face, i) => {
    const at = T2 + i * time(150, 40), source = mine[i], target = before.hand.length - d + i;
    const data = { face, slots: [source, target] };
    const edge = at + time(290, 90), front = at + time(370, 120);
    const flight = at + time(dual ? 810 : 740, 250), arrival = at + time(dual ? 1010 : 940, 320);
    cue('essence', at, at + time(210, 60), data);
    cue('tarotBack', at + time(120, 30), edge, data);
    cue('flip', at + time(210, 60), front, data);
    if (!fast || !i) sound('flip', edge, pan(source));
    cue('manifest', front, flight, data);
    cue(after.outcome ? 'recap' : 'receive', flight, arrival, data);
    if (!after.outcome) sound('deal', arrival - 50, pan(source));
  });
}

function finale({ before, after, cue, sound, time, T3, D, duration, incoming, down, out }) {
  const l = after.last, beat = f => T3 + Math.round(f * D);
  if (l.trialIds.length) cue('disperse', T3, duration);
  if (incoming) {
    cue('trial', T3, beat(.3), { face: after.trialIds.join('+') });
    sound('seal', T3);
  }
  const ward = l.saved || (l.trialIds.includes('ward') && l.keeperTipsy >= 19);
  if (ward) {
    cue(l.saved ? 'wardSave' : 'wardBreak', T3, beat(.2), { value: l.keeperTipsy });
    sound('ward', T3);
  }
  const impact = ward ? beat(.2) : T3;
  if (down || out) {
    const hit = impact + time(58, 16);
    cue('hitstop', impact, hit);
    cue('jolt', hit, hit + time(110, 35));
    sound('bell', hit);
    if (out) cue('passout', hit, duration);
    if (down) {
      cue('ko', hit, duration);
      cue('stars', hit, duration, { value: 2 });
      if (!out && after.overkill === true && after.outcome === 'win') {
        cue('overkill', beat(.44), duration, { value: l.keeperTipsy - 15 });
        cue('coins', beat(.44), duration, { value: 6 });
      }
    }
  } else if (after.outcome && before.round === 9) {
    if (after.outcome === 'win') cue('salute', impact, duration, { face: l.faces[l.mine[0] ?? l.opponent].id });
    cue('points', impact, duration);
  }
  cue('fade', T3, duration);
}

function validResult(before, after, action, arg) {
  if (action === take) return validTake(before, after, Number(arg));
  if (after.round !== before.round) return false;
  if (action === lock) return after.phase === 'play';
  if (action === reroll) return after.phase === 'tray' && after.rerolled && validTray(after.tray);
  return ['pick', 'play'].includes(after.phase) && Array.isArray(after.hand) &&
    after.hand.length === before.hand.length - 1 && validCups(after.cups) &&
    after.playerTipsy === before.playerTipsy + Number(before.trialIds.includes('toll'));
}

export function planPantheon(shot, after, pace = 'standard', reduced = false) {
  const empty = { duration: 0, cues: [], audio: [] };
  if (!['standard', 'fast'].includes(pace) || !shot || !after || !valid(shot.before, shot.command)) return empty;
  const { before, command: [action, arg] } = shot;
  if (!validResult(before, after, action, arg)) return empty;
  if (reduced) return { ...empty, audio: [{ at: 0, id: 'deal', pan: 0 }] };
  const fast = pace === 'fast', time = (a, b) => fast ? b : a;
  const acts = action === take && ritual(before, after, time);
  const duration = acts ? acts.duration : action === lock ? time(1450, 500) :
    action === reroll ? time(240, 90) : time(...cardTimes[before.hand[arg[0]].id]);
  const cues = [], audio = [];
  const cue = (kind, at, end, data) => cues.push({ kind, at, duration: end - at, ...data });
  const sound = (id, at, pan = 0) => audio.push({ id, at, pan });
  const clock = { before, after, arg, fast, duration, cue, sound, time };
  if (action === lock) shuffle(clock);
  if (action === card) cast(clock);
  if (acts) {
    for (const act of [drinkRound, reaction, drawRound, finale]) act({ ...clock, ...acts });
  }
  if (action === reroll) {
    cue('trayOut', 0, time(118, 44));
    cue('trayIn', time(95, 35), duration);
    sound('slide', 0);
    sound('deal', time(180, 66));
  }
  const order = (a, b) => a.at - b.at;
  return { duration, cues: cues.sort(order), audio: audio.sort(order) };
}

// Boxes stay in the captured coordinate system. All motion is local to decorative children.
const center = (b, w, h, dx = 0, dy = 0) => ({ x: b.x + (b.w - w) / 2 + dx, y: b.y + (b.h - h) / 2 + dy, w, h });
const move = (x = 0, y = 0, scale = 1, angle = 0, opacity = 1) => ({
  transform: `translate(${x}px,${y}px) rotate(${angle}deg) scale(${scale})`, opacity,
});
const still = move(), hidden = move(0, 0, 1, 0, 0);
function toward(a, b, scale = 1, angle = 0, opacity = 1) {
  return move(b.x - a.x + (b.w - a.w) / 2, b.y - a.y + (b.h - a.h) / 2, scale, angle, opacity);
}
const samples = [0, .18, .35, .5, .65, .82, 1];
function arc(a, b, height, zoom = 1, shadow = false) {
  return samples.map(u => {
    const t = u * u * (3 - 2 * u), lift = 4 * u * (1 - u);
    return { ...move((b.x - a.x) * t, (b.y - a.y) * t + (shadow ? 0 : height * lift),
      1 + (zoom - 1) * lift, 0, shadow ? 1 - .7 * lift : 1), offset: u };
  });
}

function element(parent, tag, styles, decorative = true) {
  const el = parent.ownerDocument.createElement(tag);
  Object.assign(el.style, { position: 'absolute', boxSizing: 'border-box', ...styles });
  if (decorative) {
    el.style.pointerEvents = 'none';
    el.setAttribute('aria-hidden', 'true');
    el.draggable = false;
  }
  parent.appendChild(el);
  return el;
}

const brass = '#ffd48a', rose = '#ff97a5', blue = '#99d8ff';
const colors = { hermes: '#68decb', hecate: blue, dionysus: '#b47ae1', ares: '#f0643c',
  heracles: '#ffb739', zeus: '#538cf4', cupid: '#f45f89' };
const shapes = {
  'cup-cloche': 'M6 87V79H11Q12 32 46 27V22A7 7 0 1 1 54 22V27Q88 32 89 79H94V87Z M11 79H89 M25 67Q26 44 42 39',
  'cup-smashed': 'M5 84Q45 70 95 83Q74 95 5 84M25 80L14 51L39 72L45 56L57 78L75 62L71 84Z M82 77L91 62L95 74Z',
  eye: 'M4 50Q48 0 96 50Q48 100 4 50Z M35 50A15 15 0 1 1 65 50A15 15 0 1 1 35 50',
  lightning: 'M54 0L26 49L46 45L24 98L56 57L82 84L64 40L48 38L72 4Z',
  hammer: 'M42 2H58V56H86L93 94H7L14 56H42Z M12 84H88',
  sleeve: 'M8 0H92L85 45L72 85H28L15 45Z M15 45H85L78 72H22Z',
  palm: 'M19 2H82L90 56L74 91H26L4 39L16 32L30 54Z',
  fingers: 'M7 14Q36 0 90 15L88 79Q80 93 69 77L65 38L63 90Q54 99 46 90L42 39L40 84Q29 94 23 75L20 37L8 58Z',
  shield: 'M12 13L50 3L88 13V52Q83 81 50 98Q17 81 12 52Z',
  astrolabe: 'M5 50A45 45 0 1 1 95 50A45 45 0 1 1 5 50 M50 4L87 73H13Z M50 96L13 27H87Z M2 50H98 M50 2V98',
};
function glyph(el, path, fill = '#884728', stroke = brass, extra = '') {
  // Only constant artwork goes through the SVG parser. All captions use textContent.
  el.innerHTML = `<svg aria-hidden="true" style="pointer-events:none;width:100%;height:100%" viewBox="0 0 100 100">
    <path d="${path}" fill="${fill}" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/>${extra}</svg>`;
}
function sealIcon(overlay) {
  const icon = element(overlay, 'div', { position: 'relative', width: '32px', height: '32px' });
  glyph(icon, 'M8 53H92', 'none', '#172338', `
    <g fill="#263449" stroke="#d9e6f6" stroke-width="5">
      <rect x="3" y="44" width="26" height="18" rx="9"/>
      <rect x="71" y="44" width="26" height="18" rx="9"/>
      <path d="M17 53H34M66 53H83M34 44V32a16 16 0 0 1 32 0V44" fill="none" stroke-width="8"/>
    </g>
    <rect x="25" y="39" width="50" height="42" rx="7" fill="#ac6425" stroke="#ffda8a" stroke-width="5"/>
    <path fill="#29180e" d="M46 60a7 7 0 1 1 8 0l2 11H44Z"/>`);
  return overlay;
}
function fallback(el, key) {
  if (shapes[key]) return glyph(el, shapes[key]);
  if (key.startsWith('keeper-')) {
    const ko = key === 'keeper-ko';
    return glyph(el, ko ? 'M4 93Q1 55 31 64Q50 27 72 65Q98 58 96 93Z' :
      'M5 94Q2 62 27 56L26 30Q50 1 74 30L73 56Q98 62 95 94Z', '#632e21', '#c78554',
      ko ? '<path fill="#cc723b" d="M20 70Q47 40 80 70L61 89H33Z"/><path stroke="#311" d="M32 69l10 3m16 0l10-3"/>' :
      '<path fill="#c6642d" d="M26 44L50 54L74 44L65 81L50 94L34 81Z"/><path stroke="white" stroke-width="4" d="M35 38h7m16 0h7"/>');
  }
  const color = colors[key.slice(5)] ?? brass;
  glyph(el, 'M19 24Q20 61 44 65V80L29 87H71L56 80V65Q80 61 81 24Z M24 43H76', '#673c2d', brass,
    `<ellipse cx="50" cy="24" rx="31" ry="8" fill="${color}" stroke="#ffe8ae" stroke-width="3"/>
     <path fill="${color}" d="M50 37L60 48L50 60L40 48Z"/>`);
}

const pairs = Object.fromEntries(PANTHEON_PAIRS.map(({ id, tarot, drink, min }) => [id, { tarot, drink, min }]));
const emblems = { hermes: '◉', hecate: '☾', dionysus: '♊', ares: '☸', heracles: '♌', zeus: '✵', cupid: '♥' };
const trialNames = { fog: ['迷雾', 'Fog'], seal: ['封手', 'Seal'], toll: ['杯税', 'Toll'],
  reverse: ['逆饮', 'Reverse'], ward: ['不倒', 'Ward'] };
const signed = n => n > 0 ? '+' + n : String(n);
const cardStyle = { border: '2px solid #d6a05a', borderRadius: '7px', background: 'linear-gradient(135deg,#652735,#231827)',
  boxShadow: 'inset 0 0 0 3px #34201b,inset 0 0 0 4px #ab7543,0 3px 7px #110b0a' };

function stage(layer, shot, after, plan, animate, signal, paintArt, fast) {
  const { before, rects: r, command: [action, arg] } = shot;
  const { board, keeper, rail, cups, hand, playerMeter, keeperMeter } = r;
  const { cues, duration: end } = plan;
  const item = kind => cues.find(c => c.kind === kind);
  const at = kind => item(kind)?.at ?? end;
  const t = (zh, en) => shot.locale === 'en' ? en : zh;
  const lang = shot.locale === 'en' ? 'en' : 'zh-CN';
  const last = action === take ? after.last : null;
  const finish = c => c.at + c.duration;
  const T3 = at('fade');
  const B = last ? Math.min(at('essence'), at('noDraw')) - at('playerSweep') : 0;
  const middle = cups[1], table = center(middle, board.w, middle.h);
  const contact = center(middle, 6, 6, 0, -middle.h * .18);
  const close = center(rail, middle.w, middle.h, 0, -middle.h * .62);
  const shieldBox = center(rail, 88, 60, 0, -rail.h / 2 - 34);
  const mouth = center(keeper, middle.w, middle.h, 0, keeper.h * .22);

  function piece(kind, b, style = {}) {
    const e = element(layer, 'div', { left: b.x - board.x + 'px', top: b.y - board.y + 'px',
      width: b.w + 'px', height: b.h + 'px', ...style });
    e.dataset.fx = kind;
    return e;
  }
  // Unfilled intervals permit exact hand-offs between independent moving props.
  function show(e, start, stop, frames = [still, still]) {
    if (start === 0 && stop === end && frames[0] === still && frames.length === 2 && frames[1] === still) return e;
    e.style.opacity = '0';
    if (stop > start) animate(e, frames, { delay: start, duration: stop - start });
    return e;
  }
  function art(key, b, kind = key) {
    const e = piece(kind, b);
    if (paintArt) paintArt(key, e, signal, true);
    if (!e.firstChild) fallback(e, key);
    return e;
  }
  function label(b, text, color = brass, kind = 'caption', style = {}) {
    const e = piece(kind, b, { display: 'grid', placeItems: 'center', textAlign: 'center',
      font: 'bold 14px/1.15 system-ui', textShadow: '0 1px 3px #110b09', color, ...style });
    e.textContent = text;
    return e;
  }
  function ring(b, color = brass, kind = 'ring') {
    return piece(kind, b, { border: '3px solid ' + color, borderRadius: '50%', boxShadow: '0 0 9px ' + color });
  }
  function symbol(kind, b, fill, stroke) {
    const e = piece(kind, b);
    glyph(e, shapes[kind], fill, stroke);
    return e;
  }
  function vessel(i, c, start, stop, frames, kind = 'vessel') {
    const b = cups[i];
    const e = art(c.id ? 'brew-' + c.id : 'cup-cloche', b, kind);
    show(e, start, stop, frames);
    if (c.mark === 'moon') show(ring(center(b, b.w * .78, 18, 0, -b.h * .21), blue), start, stop, frames);
    const mark = c.mark === 'moon' ? '−3' : c.mark === 'double' ? '×2' : '';
    const text = [!c.id ? (i + 1) + ' ?' : '', c.value != null ? signed(c.value) : '',
      c.id && c.mark === 'moon' ? '' : mark].filter(Boolean).join(' ');
    if (text) show(label(center(b, b.w, 23, 0, c.id ? -b.h * .28 : b.h * .38), text,
      c.value < 0 ? blue : brass, 'cupValue', { textShadow: '0 1px 2px #150a04,0 0 4px #150a04' }), start, stop, frames);
  }

  // A single measured showcase for both faces. Reserve the brew caption below the card.
  const dual = last?.mine.length === 2;
  const top = Math.max(playerMeter.y + playerMeter.h, keeperMeter.y + keeperMeter.h) + 8;
  const bottom = Math.min(rail.y, ...hand.map(h => h.y)) - 8;
  const width = Math.min(dual || fast ? 96 : 112, (bottom - top - 20) / 1.5,
    (board.w - (dual ? 28 : 16)) / (dual ? 2 : 1));
  if (!(width > 0)) throw new Error('No showcase space');
  function showcase(i = 0) {
    const b = center(middle, width, width * 1.5, 0, -12);
    const pad = dual ? (width + 12) / 2 : 0;
    b.x = Math.max(board.x + 8 + pad, Math.min(board.x + board.w - 8 - pad - width, b.x)) + (i ? pad : -pad);
    b.y = Math.max(top, Math.min(bottom - 20 - b.h, b.y));
    return b;
  }
  function paintTarot(kind, b, id, min, hero = false, brew = false) {
    const e = piece(kind, b, { background: '#27171b', borderRadius: '6px', boxShadow: '0 3px 7px #110b0a' });
    const inner = element(e, 'div', { inset: '0' });
    inner.dataset.artKey = 'tarot-' + id;
    paintArt?.('tarot-' + id, inner, signal, true);
    if (!inner.firstChild) {
      Object.assign(inner.style, cardStyle);
      const outline = { hermes: shapes.eye, ares: shapes.hammer, heracles: shapes.shield,
        hecate: 'M71 9A45 45 0 1 0 89 77A41 41 0 0 1 71 9Z',
        cupid: 'M50 90L10 46C-8 11 35 1 50 28C65 1 108 11 90 46Z',
        dionysus: 'M8 24H43Q40 52 26 52V76H14H38 M57 24H92Q90 52 75 52V76H63H87',
        back: 'M50 6L88 50L50 94L12 50Z M50 24L69 50L50 76L31 50Z' };
      glyph(inner, outline[id] ?? shapes.astrolabe, 'none', colors[id] ?? brass);
    }
    if (min == null) return e;
    const pair = pairs[id];
    function plate(text, bottom, font, height, extra) {
      const line = element(e, 'div', { left: '0', width: '100%', bottom, background: '#281611f7',
        color: '#ffe6b3', font: 'bold ' + font + 'px/' + height + 'px system-ui',
        textAlign: 'center', letterSpacing: '-.25px', borderRadius: '3px', whiteSpace: 'nowrap', ...extra });
      line.textContent = text;
    }
    plate(hero ? pair.tarot[lang] : pair.tarot[lang].replace(/^The /, '').replace('Judgement', 'Judge'),
      hero ? '19px' : '2px', hero ? 15 : 11, hero ? 19 : 16);
    plate((hero ? emblems[id] + ' ' : '') + '≥' + min, hero ? '2px' : 'auto', 13, 17,
      hero ? {} : { top: '2px', width: '25px' });
    if (brew) plate(pair.drink[lang] + ' →', '-20px', 13, 20, { color: colors[id] });
    return e;
  }
  function glow(b, start, stop, kind) {
    show(piece(kind, b, { boxShadow: 'inset 0 0 12px #ffbf4a,0 0 8px #ffbf4a', borderRadius: '6px' }),
      start, stop, [hidden, still, hidden]);
  }

  const bg = piece('table', center(board, board.w + 8, board.h + 8), {
    background: 'radial-gradient(ellipse at 15% 18%,#bb5a27,transparent 23%),linear-gradient(#17232c,#382526 29%,#693b24 31%,#321c16 83%,#15141a)' });
  if (paintArt) paintArt('table-backdrop', bg, signal, true);
  if (item('jolt') || item('settle')) {
    const c = item('jolt') ?? item('settle');
    animate(bg, c.kind === 'jolt' ? [still, move(3), move(-2), still] : [still, move(0, 1), still],
      { delay: c.at, duration: c.duration });
  }
  const fromPose = keeperPose(before.keeperTipsy), pose = item('pose');
  const toPose = last && last.keeperTipsy < 15 ? keeperPose(last.keeperTipsy) : fromPose;
  const portrait = art('keeper-' + fromPose, keeper);
  const react = item('keeperReact');
  if (react) {
    const change = finish(pose);
    show(portrait, 0, react.at);
    show(portrait, react.at, change, [still, move(0, -6, .95, -3),
      { ...move(0, -3, .98), offset: (pose.at - react.at) / react.duration }, hidden]);
    const next = art('keeper-' + toPose, keeper);
    show(next, pose.at, change, [hidden, still]);
    show(next, change, at('ko'));
  }
  const tiers = n => drunkTier(n, before.playerMaxTipsy);
  const oldTier = tiers(before.playerTipsy), newTier = tiers(last?.playerTipsy ?? after.playerTipsy);
  const edge = (kind, color) => piece(kind, board, { boxShadow: 'inset 0 0 36px 6px ' + color });
  const tierAt = item('toll') ? at('cast') : at('playerSweep');
  if (oldTier >= 2) show(edge('tier', '#9d152685'), 0, tierAt);
  if (newTier >= 2 && tierAt < end) show(edge('tier', '#9d152685'), tierAt, end);

  for (const [side, b, max] of [['player', playerMeter, before.playerMaxTipsy], ['keeper', keeperMeter, 15]]) {
    piece('plaque', b, { background: '#25171add', border: '1px solid #cc9758', borderRadius: '10px' });
    label(center(b, b.w, 18, 0, -b.h * .29), side === 'player' ? t('玩家', 'You') : t('司炉人', 'Keeper'),
      brass, 'side', { fontSize: '12px' });
    const old = before[side + 'Tipsy'];
    const sweep = item(side + 'Sweep') ?? (side === 'player' && item('toll'));
    const bar = center(b, b.w, 7, 0, b.h * .26);
    piece('track', bar, { background: '#181214' });
    const fill = piece('meter', bar, { background: '#ed8648', transformOrigin: 'left' });
    const level = n => ({ transform: 'scaleX(' + Math.min(n / max, 1) + ')' });
    fill.style.transform = level(old).transform;
    const delta = sweep ? (last ?? after)[side + 'Tipsy'] - old : 0;
    const steps = Math.min(6, Math.abs(delta));
    const tick = i => sweep.at + Math.round((last ? .68 * B : sweep.duration) * i / steps);
    for (let i = 0; i <= steps; i++) {
      const n = i ? old + Math.sign(delta) * Math.round(Math.abs(delta) * i / steps) : old;
      show(label(b, n + '/' + max, brass, side + 'Count'), i ? tick(i) : 0, i === steps ? end : tick(i + 1));
    }
    if (delta) animate(fill, [level(old), level(old + delta)],
      { delay: sweep.at, duration: sweep.duration, fill: 'forwards' });
  }

  const trialIds = last?.trialIds ?? before.trialIds;
  if (trialIds.length) {
    const badge = label(center(board, board.w, 20, 0, 14 - board.h / 2),
      trialIds.map(id => t(...trialNames[id])).join(' · '), brass, 'activeTrial');
    show(badge, 0, T3);
    if (T3 < end) show(badge, T3, end, [still, move(0, -10, 1.1, 0, 0)]);
  }
  function playable(view, i) {
    return view.phase === 'play' && !view.hand[i].locked && !view.hand[i].why &&
      view.choices?.[card]?.some(choice => choice.startsWith(i + '-'));
  }
  before.hand.forEach((c, i) => {
    const b = hand[i], old = paintTarot('card', b, c.id, c.min);
    const removed = cues.find(x => x.slot === i && ['cast', 'discard'].includes(x.kind));
    const shift = cues.find(x => x.kind === 'shift' && x.slots[0] === i);
    const j = shift?.slots[1] ?? i;
    const next = after.outcome ? null : after.hand?.[j];
    const update = last ? T3 : action === lock ? at('brake') : at('release');
    const slide = shift && action === card;
    const exit = removed?.at ?? shift?.at ?? (next && next.min !== c.min ? update : end);
    show(old, 0, exit);
    if (c.why === 'seal') {
      const chain = element(old, 'div', { inset: '0', display: 'grid', placeItems: 'center',
        background: '#17233855' });
      chain.dataset.seal = '';
      sealIcon(chain);
      if (T3 < end) show(chain, 0, T3);
    }
    if (playable(before, i)) show(piece('playable', b, { border: '2px solid #ffcd70' }), 0, Math.min(update, exit));
    if (removed) return;
    if (shift) {
      show(old, shift.at, finish(shift), [still, toward(b, hand[j])]);
      show(old, finish(shift), next && next.min !== c.min ? update : end, [toward(b, hand[j]), toward(b, hand[j])]);
    }
    if (!next) return;
    if (next.why === 'seal' && c.why !== 'seal' && action === card)
      show(sealIcon(piece('seal', hand[j], { display: 'grid', placeItems: 'center' })),
        update, end, slide ? [toward(hand[j], b), still] : undefined);
    if (next.min !== c.min && update < end)
      show(paintTarot('card', hand[j], next.id, next.min), update, end);
    const legal = playable(after, j);
    if (legal && update < end) {
      const rim = piece('playable', hand[j], { border: '2px solid #ffcd70' });
      show(rim, update, end, slide ? [toward(hand[j], b), still] : undefined);
    }
    if (last ? before.playerTipsy < c.min && last.playerTipsy >= next.min && !next.locked :
      legal && !playable(before, i)) {
      if (slide) show(piece('unlock', hand[j], { boxShadow: 'inset 0 0 12px #ffbf4a' }), update, end,
        [toward(hand[j], b, 1, 0, 0), move((b.x - hand[j].x) * .5), hidden]);
      else glow(hand[j], Math.max(0, update - (fast ? 40 : 110)), end, 'unlock');
    }
  });
  for (const i of slots) {
    const b = cups[i], c = before.cups[i];
    if (action !== lock) piece('shadow', center(b, b.w * .81, 12, 0, b.h * .38),
      { background: 'radial-gradient(ellipse,#170c0b,transparent 72%)' });
    if (action === lock) {
      const landed = cues.find(x => x.kind === 'squash' && x.slot === i).at;
      vessel(i, { id: before.tray[i] }, 0, landed);
      show(label(center(b, b.w, 18, 0, b.h * .42), pairs[before.tray[i]].drink[lang]), 0, landed);
      label(center(b, b.w, 20, 0, -b.h * .85), pairs[before.tray[i]].drink[lang], brass, 'menu');
    } else if (action === card) {
      const effect = cues.find(x => (x.slot === i && ['peek', 'reveal', 'collapse', 'moon', 'double'].includes(x.kind))
        || (x.kind === 'known' && x.slots[0] === i));
      vessel(i, c, 0, effect?.at ?? end);
      if (effect && ['double', 'moon'].includes(effect.kind)) vessel(i, after.cups[i], effect.at, end);
    } else if (action === take) {
      const brew = cues.find(x => x.kind === 'brew' && x.slot === i);
      vessel(i, c, 0, brew?.at ?? (i === after.last.smashed ? at('wreck') : end));
    }
  }

  function particles(kind, origin, count, start, stop) {
    const coin = kind === 'coins', drop = kind === 'drops';
    for (let i = 0; i < count; i++) {
      const dir = 2 * (i + .5) / count - 1;
      const e = piece(kind, center(origin, coin ? 14 : 8, drop ? 10 : 13), {
        background: coin ? '#ffd054' : drop ? '#af3b55' : kind === 'shards' ? '#ac6541' : '#ffe296',
        border: '1px solid #ffdfa1', borderRadius: coin || drop ? '50%' : 0,
        clipPath: coin || drop ? 'none' : 'polygon(0 0,100% 30%,42% 100%)' });
      e.dataset.particle = kind;
      show(e, start, stop, samples.map(u => ({
        ...move(dir * u * (coin ? 120 : 62), u * 38 - 4 * u * (1 - u) * (35 + i % 3 * 14),
          1, dir * 310 * u, u < .82 ? 1 : 0), offset: u,
      })));
    }
  }

  function reach(b, start, stop) {
    const shoulder = center(keeper, 1, 1, (b.x < keeper.x ? -1 : 1) * keeper.w * .26, keeper.h * .32);
    const rim = center(b, 1, 1, 0, -b.h * .28);
    const dx = rim.x - shoulder.x, dy = rim.y - shoulder.y, length = Math.hypot(dx, dy);
    const angle = -Math.atan2(dx, dy) * 180 / Math.PI;
    const arm = piece('reach', { x: shoulder.x - 26, y: shoulder.y, w: 52, h: length },
      { transformOrigin: '50% 0', zIndex: '3' });
    for (const [key, top, height] of [['sleeve', 0, 86], ['palm', 78, 18], ['fingers', 92, 12]]) {
      const part = element(arm, 'div', { width: '100%', height: height + '%', top: top + '%', transformOrigin: 'top' });
      glyph(part, shapes[key], key === 'sleeve' ? '#613526' : '#c2744c');
      part.firstChild.setAttribute('preserveAspectRatio', 'none');
      if (key === 'fingers') animate(part, [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.56)' }],
        { delay: start + (stop - start) * .62, duration: (stop - start) * .25, fill: 'forwards' });
    }
    const stretch = n => ({ opacity: 1, transform: `rotate(${angle}deg) scaleY(${n})` });
    show(arm, start, stop, [stretch(.14), { ...stretch(1), offset: .62 }, stretch(1), { ...stretch(.45), opacity: 0 }]);
  }

  function drink(c, b, stop) {
    const near = c.slot !== last.opponent, second = c.slot === last.mine[1];
    const dest = near ? close : mouth;
    const scale = near ? 1.22 : .72, tilt = near ? 17 : -22;
    const cup = art('brew-' + c.face, b, c.kind);
    const resting = !near && item('shove') ? move(0, -22) : still;
    const lift = toward(b, dest, scale);
    if (c.kind === 'meet') {
      const touch = center(contact, b.w, b.h, 0, (near ? 1 : -1) * b.h * .29);
      show(cup, c.at, stop, [resting, { ...toward(b, touch, .86, near ? 8 : -8),
        offset: (at('sparks') - c.at) / c.duration }, lift]);
      return;
    }
    const gulp = plan.audio.filter(a => a.id === 'gulp')[Number(second)].at;
    const peak = (gulp - c.at) / c.duration;
    show(cup, c.at, stop, [second || !item('clink') ? resting : lift,
      { ...lift, offset: peak * .5 }, { ...toward(b, dest, scale, tilt), offset: peak },
      toward(b, dest, scale, tilt), near ? toward(b, center(dest, b.w, b.h, 0, b.h), scale, 0, 0) : hidden]);
    if (near) {
      const grip = element(cup, 'div', { bottom: '1%', left: '18%', width: '36%', height: '26%' });
      glyph(grip, shapes.fingers, '#c2744c');
    }
    const liquid = element(cup, 'div', { left: '28%', top: '23%', width: '44%', height: '4%',
      background: colors[c.face], borderRadius: '50%' });
    animate(liquid, [0, -tilt, -tilt, 0].map(a => ({ transform: 'rotate(' + a + 'deg)' })),
      { delay: c.at, duration: c.duration });
    particles('drops', center(dest, 2, 2, (near ? 1 : -1) * b.w * .3, -b.h * .2), 2, gulp, stop);
    show(piece('swallow', center(dest, 18, 5), { background: '#e0a360', borderRadius: '50%' }),
      gulp, stop, [still, move(0, 14, .7, 0, 0)]);
  }

  function trialStamp(c) {
    const ids = c.face.split('+');
    const names = 'R' + after.round + ' · ' + ids.map(id => t(...trialNames[id])).join(' · ');
    const wax = label(center(table, 145, 46), names, '#fff1d4', 'trial',
      { background: '#8c2733', borderRadius: '50%', border: '3px double #ffb878' });
    show(wax, c.at, finish(c), [move(0, -12, 1.4, -10, 0), move(0, 0, .93), still]);
    show(wax, finish(c), end);
    function stampEffect(el) {
      show(el, c.at, finish(c), [hidden, still]);
      show(el, finish(c), end);
    }
    for (const id of ids) {
      if (id === 'seal' || id === 'fog') after.hand.forEach((h, i) => {
        if (id === 'seal' && h.why !== 'seal') return;
        const b = hand[i];
        stampEffect(id === 'seal' ?
          sealIcon(piece('seal', b, { background: '#21263965', display: 'grid', placeItems: 'center' })) :
          label(center(b, b.w, 18, 0, -b.h * .35), '≋ ≥' + h.min, '#d2e5ff', id,
            { background: '#212639', fontSize: '12px' }));
      });
      if (id === 'ward') stampEffect(symbol('shield', center(keeperMeter, 24, 24, 0, keeperMeter.h * .45), '#46576b', blue));
      if (id === 'reverse') stampEffect(ring(center(keeperMeter, 30, 18, 0, keeperMeter.h * .45), '#79e2b3'));
      if (id === 'toll' || id === 'reverse') {
        const b = id === 'toll' ? playerMeter : keeperMeter;
        stampEffect(label(center(b, b.w, 24, 0, b.h * .42), { toll: '+1', reverse: '↓' }[id],
          brass, id, { fontSize: '11px' }));
      }
    }
  }

  const focus = item('cast') ?? item('essence');
  if (focus) {
    const stop = last ? T3 : finish(item('release'));
    const shade = piece('dim', { ...board, y: top, h: bottom - top }, {
      background: 'linear-gradient(transparent, #130807 20%, #130807 88%, transparent)' });
    show(shade, focus.at, stop, [{ opacity: 0 }, { opacity: .44, offset: .17 }, { opacity: .44, offset: .8 }, { opacity: 0 }]);
  }
  function tarotTrack(c, run) {
    const { kind, face, slots: [source, target] } = c;
    const i = last.mine.indexOf(source), hero = showcase(i), cup = cups[source];
    if (kind === 'recap' && !i) show(piece('rail', rail, { background: '#281611' }), c.at, end);
    const min = after.outcome ? pairs[face].min : after.hand[target].min;
    const rim = center(cup, 24, 24, 0, -cup.h * .28);
    const anchor = center(hero, 24, 24);
    const narrow = { transform: 'scaleX(.015)', opacity: 1 };
    const flat = { transform: 'scaleX(1)', opacity: 1 };
    if (kind === 'essence') {
      const ember = label(rim, emblems[face], colors[face], kind, {
        fontSize: '22px', borderRadius: '50%', boxShadow: '0 0 15px 5px ' + colors[face] });
      for (const lag of [0, .08, .16]) {
        const mote = lag ? piece('trail', center(rim, 10, 10), {
          background: colors[face], boxShadow: '0 0 12px ' + colors[face], borderRadius: '50%' }) : ember;
        const frames = arc(rim, anchor, -44, 1.35);
        run(mote, frames.map((frame, j) => ({ ...frame, offset: j ? lag + (1 - lag) * frame.offset : 0,
          opacity: j === frames.length - 1 ? 0 : lag ? .65 : 1 })));
      }
      run(ring(center(rim, 42, 12), colors[face]), [still, move(0, -18, .35, 0, 0)]);
    } else if (kind === 'tarotBack') {
      const back = paintTarot(kind, hero, 'back');
      const flip = cues.find(x => x.kind === 'flip' && x.slots[0] === source);
      run(back, [move(0, 8, .6, 0, 0), { ...flat, offset: (flip.at - c.at) / c.duration }, narrow]);
    } else if (kind === 'flip') {
      const front = paintTarot(kind, hero, face);
      const back = cues.find(x => x.kind === 'tarotBack' && x.slots[0] === source);
      const edge = (finish(back) - c.at) / c.duration;
      run(front, [{ ...narrow, opacity: 0 }, { ...narrow, opacity: 0, offset: edge },
        { ...narrow, offset: edge }, flat]);
    } else if (kind === 'manifest') {
      run(paintTarot(kind, hero, face, min, true, true));
    } else {
      const recap = kind === 'recap', arrival = finish(c);
      const h = Math.min(rail.h, 90), w = h / 1.5;
      const dest = recap ? center(rail, w, h, dual ? (i - .5) * (w + 12) : 0) : hand[target];
      run(paintTarot(kind, hero, face, min, true), [still, toward(hero, dest, Math.min(dest.w / hero.w, dest.h / hero.h))]);
      show(paintTarot(recap ? 'review' : 'landed', dest, face, min), arrival, end);
      if (!recap) {
        glow(dest, arrival, Math.min(end, arrival + (fast ? 80 : 190)), 'landing');
        if (after.trialIds.includes('fog')) show(label(center(dest, 16, 16, dest.w / 3, -dest.h / 3),
          '≋', blue, 'mist'), arrival, end);
      } else if (!i) {
        show(label(center(rail, rail.w, 20, 0, -rail.h / 2 - 11), t('本局回顾', 'This round')), c.at, end);
      }
    }
  }

  for (const c of cues) {
    const { kind, slot, face, value, at: start, duration } = c;
    const stop = start + duration, b = cups[slot] ?? middle;
    const run = (el, frames) => show(el, start, stop, frames);
    const stamp = [move(0, -8, 1.6, -6, 0), move(0, 0, .92), still, still];
    const fade = [hidden, still, hidden];
    switch (kind) {
      case 'trayOut': case 'trayIn':
        for (const i of slots) {
          const outgoing = kind === 'trayOut';
          vessel(i, { id: (outgoing ? before : after).tray[i] }, start, stop, outgoing ?
            [still, move(-14, 0, 1, 0, 0)] : [move(14, -4, 1, 0, 0), { ...move(0, 1), offset: .65 + .12 * i }, still]);
        }
        break;
      case 'drop':
        run(art('cup-cloche', b), [move(0, -32), move(0, -26), still]);
        break;
      case 'squash': {
        const lid = art('cup-cloche', b);
        lid.style.transformOrigin = '50% 88%';
        run(lid, [still, { transform: 'scaleY(.97)' }, move(0, -2), still]);
        break;
      }
      case 'dust':
        run(ring(center(b, b.w, 13, 0, b.h * .38), '#d6ad80'), [still, move(0, 0, 1 + 24 / b.w, 0, 0)]);
        break;
      case 'smoke':
        run(piece(kind, table, { background: 'radial-gradient(ellipse,#8a989d,#5b5148ad,transparent)' }),
          [move(-40, 0, 1, 0, 0), still, move(40, 0, 1, 0, 0)]);
        show(label(center(table, board.w, 24, 0, -middle.h * .72), t('已洗乱', 'Shuffled')), start, end);
        break;
      case 'hop': {
        const [a, z] = c.slots, idle = 3 - a - z;
        for (const i of slots) {
          const target = i === idle ? i : i === a ? z : a;
          run(piece('shadow', center(cups[i], cups[i].w * .78, 11, 0, cups[i].h * .38),
            { background: '#190d0baa', borderRadius: '50%' }), arc(cups[i], cups[target], 0, 1, i !== idle));
        }
        run(art('cup-cloche', cups[idle]));
        run(art('cup-cloche', cups[a], 'far'), arc(cups[a], cups[z], -16, .92));
        run(art('cup-cloche', cups[z], 'near'), arc(cups[z], cups[a], 8, 1.045));
        break;
      }
      case 'brake':
        for (const i of slots) {
          run(art('cup-cloche', cups[i]), [still, move(i - 1, 1), still]);
          run(label(center(cups[i], 40, 20, 0, -cups[i].h * .42), String(i + 1) + ' ?'), [hidden, still]);
        }
        break;
      case 'cast': case 'hero': case 'release': {
        const hero = showcase(), old = hand[slot], target = cups[arg[2]] ?? middle;
        const tarot = paintTarot(kind, hero, face, before.hand[slot].min, true);
        if (kind === 'cast') {
          glow(old, start, stop, 'lift');
          run(tarot, [toward(hero, old, Math.min(old.w / hero.w, old.h / hero.h)), still]);
        } else if (kind === 'hero') run(tarot);
        else run(tarot, [still, toward(hero, target, .2, 8, 0)]);
        break;
      }
      case 'discard': {
        const burn = paintTarot(kind, hand[slot], face, before.hand[slot].min);
        burn.style.boxShadow = 'inset 0 0 9px #ff5e0a,0 0 12px #ff5e0a';
        const frames = [still, still, move(0, -25, .82, -12, 0)];
        run(burn, frames);
        run(label(center(hand[slot], hand[slot].w, 18), t('弃', 'Discard'), brass, 'burn',
          { background: '#812d12dd', fontSize: '12px' }), frames);
        break;
      }
      case 'hoop': case 'twins': case 'rings':
        if (kind === 'hoop') {
          run(symbol('hammer', center(middle, 48, 60)), [move(0, -45, 1, -22, 0), still]);
          run(label(center(table, board.w, 24, 0, middle.h * .58), t('选一杯砸碎', 'Choose one to smash')), stamp);
        }
        if (kind === 'rings') run(label(table, t('转赠', 'Gift'), rose), stamp);
        for (const dx of kind === 'hoop' ? [0] : [-1, 1]) {
          const x = dx * middle.w * (kind === 'twins' ? .6 : .21);
          const hoop = ring(center(table, middle.w * .8, kind === 'rings' ? 65 : 32, x), kind === 'rings' ? rose : brass);
          if (kind === 'twins') {
            hoop.style.boxShadow = '0 0 14px 4px ' + colors.dionysus;
            run(hoop, [move(-x, 0, .4), move(-x / 2, -35, .8, dx * 18), still]);
          } else run(hoop, [move(dx * 26, 12, .5, 0, 0), move(0, -8), still]);
        }
        break;
      case 'eye':
        run(symbol(kind, center(b, 52, 52, 0, -b.h * .38)),
          [toward(b, showcase(), .55, 0, 0), still, hidden]);
        run(piece('beam', b, { background: 'linear-gradient(#ffce61,transparent)', clipPath: 'polygon(50% 5%,90% 90%,10% 90%)' }), fade);
        break;
      case 'peek': {
        const lid = art('cup-cloche', b);
        lid.style.zIndex = '2';
        run(lid, [still, { ...move(0, -b.h * .45), offset: (at('reveal') - start) / duration },
          move(0, -b.h * .7, 1, -8, 0)]);
        break;
      }
      case 'inspect':
        run(label(b, t('查验', 'Peek')), stamp);
        break;
      case 'reveal':
        vessel(slot, after.cups[slot], start, stop, [hidden, still, still]);
        break;
      case 'lightning':
        run(label(center(b, 45, 45, 0, -b.h * .25), '♌', brass, 'lion', { fontSize: '38px' }), fade);
        run(symbol('lightning', b, '#d23520'), fade);
        break;
      case 'crack':
        run(symbol('lightning', b, '#d23520'), fade);
        break;
      case 'ice':
        for (const i of slots) run(piece(kind, center(b, 18, 38, (i - 1) * 22, -b.h * .19),
          { clipPath: 'polygon(50% 0,100% 85%,0 100%)', background: 'linear-gradient(110deg,white,#54bfff)' }),
        [move(0, 28, .3), still]);
        break;
      case 'frost':
        run(label(b, '☾', blue, 'crescent', { fontSize: '46px' }), [move(0, -36), still, hidden]);
        run(piece(kind, b, { background: 'linear-gradient(transparent,#8fe4ffad)', borderRadius: '45%' }),
          [move(0, 26, .5, 0, 0), still]);
        break;
      case 'moon': case 'double':
        run(label(b, kind === 'moon' ? '−3' : '×2', kind === 'moon' ? blue : brass, kind, { fontSize: '26px' }), stamp);
        break;
      case 'astrolabe':
        run(symbol(kind, center(table, board.w, board.w), 'none'), [move(0, 0, .12), move(0, 0, .8, 80, .6), move(0, 0, 1, 145, 0)]);
        break;
      case 'collapse':
        vessel(slot, before.cups[slot], start, stop, [still, toward(b, middle, .65, 0, 0)]);
        break;
      case 'fan': case 'known': {
        const i = c.slots?.[1] ?? slot, from = cups[c.slots?.[0] ?? 1];
        vessel(i, after.cups[i], start, stop, [toward(cups[i], from, kind === 'fan' ? .55 : 1),
          move((from.x - cups[i].x) / 2, -18), still]);
        break;
      }
      case 'lid': {
        const lid = art('cup-cloche', b);
        lid.style.zIndex = '2';
        run(ring(center(b, b.w * .68, 15, 0, -b.h * .28), brass), fade);
        run(lid, [still, move(0, 2, 1, -8), move(0, -b.h * .62, .84, -21, 0)]);
        break;
      }
      case 'glint': case 'shove':
        run(ring(center(b, b.w, 26)), kind === 'shove' ? [move(0, 25), move(0, -25), hidden] : fade);
        break;
      case 'brew': {
        const known = before.cups[slot].id;
        const pushed = item('shove')?.slot === slot;
        const frames = pushed ? [known ? still : hidden, { ...still, offset: known ? .72 : .36 }, move(0, -22)] :
          known ? undefined : [hidden, { ...still, offset: .15 }, still];
        vessel(slot, { id: face, value, mark: before.cups[slot].mark }, start, stop, frames);
        break;
      }
      case 'reach': reach(b, start, stop); break;
      case 'hammer': run(symbol(kind, b), [move(0, -90), still]); break;
      case 'wreck': run(art('cup-smashed', b)); break;
      case 'shield':
        run(symbol(kind, shieldBox), stamp);
        run(label(shieldBox, t('免饮', 'No drink')), stamp);
        break;
      case 'coins': case 'drops': case 'shards': case 'sparks':
        particles(kind, kind === 'sparks' ? contact : b, value, start, stop);
        break;
      case 'clink':
        run(ring(center(contact, 24, 14), brass, kind), [still, move(0, 0, 2, 0, 0)]);
        break;
      case 'meet': case 'sip': case 'keeperSip': drink(c, b, stop); break;
      case 'reverse': case 'retract':
        for (const d of [-1, 1]) {
          const hoop = ring(center(kind === 'reverse' ? mouth : close, b.w * .86, 37), kind === 'retract' ? rose : d < 0 ? '#35be88' : '#9852cc');
          run(hoop, kind === 'retract' ? [still, move(0, 35, .1)] : [still, move(0, 18, 1, d * 180), hidden]);
        }
        run(label(center(kind === 'reverse' ? mouth : table, 156, 22, 0, mouth.h * .45),
          kind === 'reverse' ? t('逆饮', 'Reverse ↓') : t('保留降温', 'Cooling kept'), blue, kind), fade);
        break;
      case 'tether': {
        const origin = center(close, 10, 10, 0, -close.h * .24);
        const dx = mouth.x + mouth.w / 2 - origin.x, dy = mouth.y + mouth.h / 2 - origin.y;
        for (const offset of [-3, 3]) run(piece(kind, { ...origin, x: origin.x + offset, w: Math.hypot(dx, dy), h: 2 },
          { borderTop: '2px dotted ' + rose, transformOrigin: 'left', rotate: Math.atan2(dy, dx) + 'rad' }),
        [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }]);
        run(label(center(origin, 104, 24), t('+' + value + ' 转赠', 'Gift +' + value), rose), [still, move(dx, dy)]);
        break;
      }
      case 'toll': case 'playerDelta': case 'keeperDelta': {
        const meter = kind === 'keeperDelta' ? keeperMeter : playerMeter;
        run(label(center(meter, 48, 22, 0, meter.h / 2 + 17), signed(value), value < 0 ? blue : brass, kind,
          { background: value < 0 ? '#183450' : '#703718', borderRadius: '50%' }), [move(0, 6, .7), still, move(0, -4)]);
        break;
      }
      case 'surge': case 'relief': {
        const hot = kind === 'surge';
        run(edge(kind, hot ? '#ffac42' : blue),
          [hidden, { ...still, offset: Math.round(.25 * B) / duration }, hidden]);
        if (hot && value >= 2 && !fast) {
          run(edge('pulse', '#ae0d20'), [hidden, still, hidden, still, hidden]);
          run(edge('ghost', '#e84d82'), [hidden, move(2, 0, 1, 1.2, .38), move(-2, 0, 1, -1, .24), hidden]);
        }
        break;
      }
      case 'silver':
        run(ring(center(b, b.w * .7, 16, 0, -b.h * .28), blue, kind), fade);
        break;
      case 'essence': case 'tarotBack': case 'flip': case 'manifest': case 'receive': case 'recap':
        tarotTrack(c, run);
        break;
      case 'noDraw':
        run(symbol('shield', shieldBox), [still, move(0, 30, .3, 0, 0)]);
        run(ring(center(b, b.w, 16, 0, b.h * .3)), fade);
        run(label(table, t('免饮 · 未得牌', 'Shielded · No draw')), stamp);
        break;
      case 'wardSave': case 'wardBreak': {
        run(ring(keeperMeter, '#bccbd3'), kind === 'wardSave' ? stamp : [still, move(0, 0, 1.4, -20, 0)]);
        const result = label(center(keeperMeter, keeperMeter.w, 20, 0, keeperMeter.h * .42),
          kind === 'wardSave' ? t('不倒 → 12', 'Last Stand → 12') : t('穿盾', 'Broken'), blue, kind, { fontSize: '10px' });
        run(result, stamp);
        show(result, stop, end);
        break;
      }
      case 'hitstop':
        run(edge(kind, '#ffde95'), [still, still]);
        break;
      case 'passout':
        run(piece(kind, board, { background: 'linear-gradient(transparent 60%,#0d0807dd)' }), [hidden, move(0, 3)]);
        break;
      case 'ko': run(art('keeper-ko', keeper), [move(0, -3), still]); break;
      case 'stars':
        for (const d of [-1, 1]) run(label(center(keeper, 24, 24, d * 28, -keeper.h * .25), '✦'),
          [move(-d * 10, 8, .5), move(d * 10, -6, 1.2, 60)]);
        break;
      case 'overkill':
        run(label(center(table, 195, 62), t('超醉 +', 'Overkill +') + value,
          '#30190c', kind, { background: '#ffd16b', border: '4px double #7b4316', borderRadius: '30px', textShadow: 'none' }), stamp);
        break;
      case 'salute': run(art('brew-' + face, middle), [still, move(0, -32, 1.1, 10)]); break;
      case 'points':
        run(label(center(table, board.w, 28, 0, middle.h * .43),
          after.outcome === 'win' ? t('点数胜', 'Points win') :
            after.outcome === 'draw' ? t('平局', 'Draw') : t('点数负', 'Points loss')), stamp);
        break;
      case 'trial': trialStamp(c); break;
      case 'fade':
        run(piece(kind, board, { background: '#150b0738' }), [still, hidden]);
        break;
    }
  }
}

// With no-store, Chrome can transfer the same WebP again even for cloneNode().
// If the stage already saw repeated transfers, paint the batch off-document:
// B1 then supplies its complete SVGs without attempting connected image clones.
const artURLs = new Set([
  ...Object.values(PANTHEON_ART).map(entry => entry.src),
  ...[...Object.keys(pairs), 'back'].map(id =>
    new URL('../../assets/art/pantheon/tarot-' + id + '.webp', import.meta.url).href),
]);
function repeatedArtTransfers(doc) {
  const timing = doc.defaultView?.performance;
  return !!timing?.getEntriesByName && [...artURLs].some(src =>
    timing.getEntriesByName(src, 'resource').filter(e => e.initiatorType === 'img' && e.transferSize > 0).length > 1);
}

// A press can outlive the overlay. Keep only its id and phase, never the stage.
// A new pointerdown starts a different sequence even if the browser reuses the id.
function guardRelease(target, id, released, signal) {
  if (!target?.addEventListener || signal?.aborted) return;
  const events = ['pointerdown', 'pointercancel', 'pointerup', 'click', 'blur', 'pagehide'];
  let timer;
  function clear() {
    clearTimeout(timer);
    for (const name of events) target.removeEventListener(name, filter, { capture: true });
    signal?.removeEventListener('abort', clear);
  }
  function filter(e) {
    if (e.type === 'pagehide' || (e.type === 'blur' && e.target === target)) return clear();
    if (e.pointerId !== id) return;
    if (e.type === 'pointerdown' || e.type === 'pointercancel') return clear();
    if (e.type === 'pointerup' && !released) {
      released = true;
      timer = setTimeout(clear, 350);
    } else if (e.type === 'click' && released && e.detail !== 0) clear();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  for (const name of events) target.addEventListener(name, filter, { capture: true });
  signal?.addEventListener('abort', clear, { once: true });
  if (released) timer = setTimeout(clear, 350);
}

export function playPantheon({ shot, after, overlay, pace, reduced, audio, signal, onFinish, paintArt = paintPantheonArt }) {
  const plan = planPantheon(shot, after, pace, reduced);
  const batch = new AbortController(), animations = [], held = new Set();
  const pending = new Map();
  const doc = overlay?.ownerDocument;
  const events = doc?.defaultView?.addEventListener ? doc.defaultView : doc;
  let active = true, layer, watchdog, waiting = false;
  const flow = {
    get active() { return active; },
    skip: () => finish('skip'),
    cancel: () => finish('cancel'),
  };

  function stop() {
    batch.abort();
    for (const animation of animations.splice(0)) {
      try { animation.cancel(); } catch { /* Continue releasing the rest of the batch. */ }
    }
    try { audio?.stop(); } catch { /* Audio is optional. */ }
  }
  function forget(id) {
    held.delete(id);
    clearTimeout(pending.get(id));
    pending.delete(id);
  }
  function blurred() {
    held.clear();
    for (const id of pending.keys()) forget(id);
    if (waiting) finish('done');
  }
  function finish(reason, deadline = false) {
    if (!active) return;
    if (!deadline && reason === 'done' && (held.size || pending.size)) {
      if (!waiting) {
        waiting = true;
        stop();
      }
      return;
    }
    active = false;
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', flow.cancel);
    events?.removeEventListener?.('blur', blurred);
    events?.removeEventListener?.('pagehide', flow.cancel);
    if (reason !== 'cancel') {
      for (const id of held) guardRelease(events, id, false, signal);
      for (const id of pending.keys()) guardRelease(events, id, true, signal);
    }
    held.clear();
    for (const id of pending.keys()) forget(id);
    if (!waiting) stop();
    layer?.remove();
    if (reduced && reason === 'done' && plan.audio.length) {
      // Use the host lifetime for the single 46ms paper tap. The visual batch is already closed.
      try { audio?.play('deal', { delayMs: 0, pan: 0, signal }); } catch { /* Silent fallback. */ }
    }
    onFinish?.(reason);
  }
  function animate(el, frames, options) {
    const animation = el.animate(frames, options);
    animations.push(animation);
    return animation;
  }
  function consume(event) {
    event.preventDefault();
    event.stopPropagation();
  }
  function controls() {
    const skip = element(layer, 'button', { inset: '0', width: '100%', height: '100%', pointerEvents: 'auto',
      background: 'transparent', border: 'none', padding: '0', cursor: 'pointer', touchAction: 'none',
      outlineOffset: '-4px', zIndex: '10' }, false);
    skip.type = 'button';
    skip.dataset.control = 'pantheon-skip';
    const name = shot.locale === 'en' ? 'Skip' : '跳过';
    skip.setAttribute('aria-label', name);
    element(skip, 'span', { right: '8px', bottom: '8px', padding: '10px 16px', color: '#fff1d4',
      border: '1px solid #ffd48a', borderRadius: '23px', background: '#211712', font: 'bold 14px system-ui' }).textContent = name;
    skip.addEventListener('focus', () => { skip.style.outline = '3px solid #ffd48a'; });
    skip.addEventListener('blur', () => { skip.style.outline = ''; });
    skip.addEventListener('pointerdown', e => {
      e.stopPropagation();
      forget(e.pointerId);
      held.add(e.pointerId);
      try { skip.setPointerCapture?.(e.pointerId); } catch { /* Capture may already be lost. */ }
    });
    skip.addEventListener('pointercancel', e => {
      forget(e.pointerId);
      if (waiting) finish('done');
    });
    skip.addEventListener('lostpointercapture', e => {
      // Implicit capture loss after pointerup must leave its click timer intact.
      if (!held.delete(e.pointerId)) return;
      guardRelease(events, e.pointerId, false, signal);
      if (waiting) finish('done');
    });
    skip.addEventListener('pointerup', e => {
      e.stopPropagation();
      const id = e.pointerId;
      if (!held.delete(id)) return;
      pending.set(id, setTimeout(() => {
        forget(id);
        if (waiting) finish('done');
      }, 350));
    });
    skip.addEventListener('click', e => {
      consume(e);
      if (pending.has(e.pointerId)) forget(e.pointerId);
      if (!held.size && !pending.size) finish(waiting ? 'done' : 'skip');
    });
    skip.addEventListener('keydown', e => {
      if (['Enter', ' ', 'Escape'].includes(e.key)) {
        consume(e);
        if (!e.repeat) flow.skip();
      }
    });
    skip.focus({ preventScroll: true });
  }

  if (signal?.aborted) flow.cancel();
  else if (!plan.duration || !overlay) finish('done');
  else {
    signal?.addEventListener('abort', flow.cancel, { once: true });
    try {
      const { x, y, w, h } = shot.rects.board;
      events?.addEventListener?.('blur', blurred);
      events?.addEventListener?.('pagehide', flow.cancel);
      const parent = repeatedArtTransfers(doc) ? doc.createDocumentFragment() : overlay;
      layer = element(parent, 'div', { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px',
        overflow: 'hidden', isolation: 'isolate', pointerEvents: 'none', zIndex: '20' }, false);
      layer.dataset.pantheonFx = '';
      stage(layer, shot, after, plan, animate, batch.signal, paintArt, pace === 'fast');
      if (parent !== overlay) overlay.appendChild(layer);
      controls();
      // A common timeline ends even when the final visible cue finishes early.
      const clock = animate(layer, [{ opacity: 1 }, { opacity: 1 }], { duration: plan.duration });
      clock.onfinish = () => finish('done');
      watchdog = setTimeout(() => finish('done', true), plan.duration + 250);
      for (const { id, at, pan } of plan.audio) {
        try {
          const options = { delayMs: at, pan, signal: batch.signal };
          if (id === 'gulp' && pace === 'fast') options.short = true;
          if (id === 'bell' && plan.cues.some(c => c.kind === 'overkill')) options.overkill = true;
          audio?.play(id, options);
        } catch { /* Continue silently. */ }
      }
    } catch {
      finish('done');
    }
  }
  return flow;
}
