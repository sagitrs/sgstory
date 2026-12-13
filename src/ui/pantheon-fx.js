import { keeperPose, paintPantheonArt, PANTHEON_ART } from './pantheon-art.js';

// Presentation only. The host retains ownership of publication, masking and focus restoration.
const slots = [0, 1, 2];
const cardTimes = {
  ares: [180, 70], dionysus: [170, 60], hermes: [330, 110], heracles: [250, 85],
  zeus: [460, 145], cupid: [180, 68], hecate: [300, 100],
};
const lock = 'mg-cup-lock', reroll = 'mg-cup-reroll', card = 'mg-cup-card', take = 'mg-cup-take';

function valid(view, act) {
  if (!view || !Array.isArray(act) || !Number.isInteger(view.round) || view.round < 1 ||
      ![view.playerTipsy, view.keeperTipsy, view.playerMaxTipsy].every(Number.isFinite) ||
      ![view.cups, view.hand, view.trialIds, view.tray].every(Array.isArray) ||
      view.tray.length !== 3 || !view.tray.every(id => typeof id === 'string' && Object.hasOwn(cardTimes, id)) ||
      !Number.isInteger(view.handCap) || view.handCap < view.hand.length || view.handCap > 5 || view.hand.length > 5 || !view.hand.every(c => c && Object.hasOwn(cardTimes, c.id))) return false;
  const [verb, arg] = act;
  if (verb === lock || verb === reroll)
    return act.length === 1 && view.phase === 'tray' && (verb === lock || !view.rerolled);
  if (act.length !== 2 || typeof arg !== 'string' || view.cups.length !== 3 ||
      !view.cups.every(c => c && (c.id === null ? c.value === null : Object.hasOwn(cardTimes, c.id)))) return false;
  if (verb === take) return ['play', 'pick'].includes(view.phase) && /^[012]$/.test(arg);
  return verb === card && view.phase === 'play' && /^[0-4]-[012x]$/.test(arg) &&
    view.choices?.[card]?.includes(arg) && !!view.hand[arg[0]];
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
    const hand = Array.from({ length: Math.max(before.handCap, places.length) },
      (_, i) => find(`[data-tarot-slot="${i}"]`) ?? places[i]);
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
  const drop = time(110, 35), start = time(155, 50);
  for (const slot of slots) {
    const delay = slot * time(12, 4);
    cue('drop', delay, drop, { slot });
    cue('squash', drop + delay, start, { slot });
    cue('dust', drop + delay, start + time(30, 10), { slot });
  }
  sound('slam', drop);
  cue('settle', drop, start);
  cue('smoke', drop, start + time(75, 24));
  const beats = fast ? [50, 122, 185, 240] : [155, 335, 500, 650, 760];
  for (let i = 1; i < beats.length; i++) {
    const left = (i - 1) % 2;
    cue('hop', beats[i - 1], beats[i], { slots: [left, left + 1] });
    sound('slide', beats[i - 1], left ? .28 : -.28);
  }
  cue('brake', beats.at(-1), duration);
}

function cast({ cue, sound, time, duration, before, after, arg }) {
  const id = before.hand[arg[0]].id, slot = Number(arg[2]);
  const start = before.trialIds.includes('toll') ? time(36, 12) : 0;
  const beat = fraction => Math.max(start, Math.round(duration * fraction));
  if (start) {
    cue('toll', 0, beat(.48), { value: 1 });
    sound('seal', 0);
  }
  cue('cast', start, beat(.52), { slot: Number(arg[0]), face: id });
  if (id === 'hermes') {
    cue('eye', start, beat(.65), { slot });
    cue('peek', start, beat(.8), { slot });
    sound('peek', beat(.45));
    after.cups.forEach((c, i) => {
      if (!before.cups[i].id && c.id)
        cue('reveal', beat(i === slot ? .45 : .68), duration, { slot: i, face: c.id, value: c.value });
    });
    cue('inspect', beat(.72), duration, { slot });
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
    sound('deal', start);
  }
}

function toast({ before, after, cue, sound, time, duration }) {
  const { mine, opponent, smashed, faces, transfer, trialIds, saved, received, discarded,
    playerTipsy, keeperTipsy } = after.last;
  const meet = time(380, 120), clink = time(415, 132), deal = time(670, 214), impact = time(880, 280);
  const lift = time(220, 70), sip = time(440, 140);
  function open(slot, at) {
    const known = before.cups[slot].id;
    cue(known ? 'glint' : 'lid', at, at + time(100, 32), { slot });
    cue('brew', known ? 0 : at, meet, { slot, face: faces[slot].id, value: faces[slot].value });
  }
  mine.forEach(i => open(i, 0));
  if (mine.length) sound('lid', 0);
  if (smashed !== null) {
    const slot = smashed;
    cue('hammer', 0, time(95, 30), { slot });
    cue('crack', time(95, 30), time(155, 49), { slot });
    cue('wreck', time(155, 49), duration, { slot });
    cue('shards', time(160, 51), time(360, 115), { slot, value: 7 });
    cue('drops', time(160, 51), time(360, 115), { slot, value: 3 });
    cue('shield', time(155, 49), impact);
    sound('crash', time(95, 30), (slot - 1) * .28);
  }
  cue('reach', lift, clink, { slot: opponent });
  open(opponent, lift);
  sound('lid', lift, (opponent - 1) * .28);
  if (mine.length === 2) cue('shove', lift, meet, { slot: opponent });
  if (mine.length) {
    cue('sparks', clink, time(510, 162), { value: 4 });
    sound('clink', clink);
  }
  if (trialIds.includes('reverse')) cue('reverse', meet, time(535, 170), { slot: opponent });
  if (transfer > 0) {
    cue('tether', time(535, 170), deal, { slot: mine[0], value: transfer });
    sound('tether', time(535, 170));
  } else if (before.finisher === 'cupid') cue('retract', meet, deal, { slot: mine[0] });
  cue('keeperSip', meet, deal, { slot: opponent, face: faces[opponent].id });
  mine.forEach((slot, i) => cue('sip', meet, deal, { slot, face: faces[slot].id, value: i * time(70, 22) }));
  // One shared pour for a simultaneous toast. Fool has two distinct near-lens swallows.
  for (let i = 0; i < Math.max(1, mine.length); i++) {
    const delay = i * time(70, 22);
    sound('pour', sip + delay);
    sound('gulp', time(535, 170) + delay);
  }
  for (const [side, value] of [['player', playerTipsy], ['keeper', keeperTipsy]]) {
    cue(side + 'Sweep', sip, deal, { value });
    cue(side + 'Delta', time(510, 162), impact, { value: value - before[side + 'Tipsy'] });
  }

  discarded.forEach((face, slot) => cue('discard', deal, deal + time(62, 20), { slot, face }));
  received.forEach((face, i) => {
    const at = deal + i * time(45, 16);
    const target = before.hand.length - discarded.length + i;
    cue(after.phase === 'tray' ? 'receive' : 'recap', at, impact, { slots: [mine[i], target], face });
    sound('deal', impact - time(60, 20) + i * time(45, 16));
  });

  const down = !saved && keeperTipsy >= 15, out = playerTipsy >= before.playerMaxTipsy;
  const hit = impact + time(42, 12);
  if (saved || (trialIds.includes('ward') && keeperTipsy >= 19)) {
    cue(saved ? 'wardSave' : 'wardBreak', impact, duration, { value: keeperTipsy });
    sound('ward', impact);
  }
  if (down || out) {
    cue('hitstop', impact, hit);
    cue('jolt', hit, hit + time(100, 32));
    sound('bell', hit);
    if (out) cue('passout', hit, duration);
    if (down) {
      cue('ko', hit, duration);
      cue('stars', hit + time(60, 19), duration, { value: 2 });
      if (!out && after.overkill === true) {
        cue('overkill', hit + time(48, 15), duration, { value: keeperTipsy - 15 });
        cue('coins', hit + time(48, 15), duration, { value: 6 });
      }
    }
  } else if (after.outcome === 'win' && before.round === 9) cue('salute', impact, duration, { face: faces[mine[0] ?? opponent].id });
  else if (after.phase === 'tray' && after.round > before.round && after.trialIds.length) {
    const at = duration - time(150, 48);
    cue('trial', at, duration, { face: after.trialIds.join('+') });
    sound('seal', at);
  }
}

export function planPantheon(shot, after, pace = 'standard', reduced = false) {
  const empty = { duration: 0, cues: [], audio: [] };
  if (!shot || !after || !valid(shot.before, shot.command)) return empty;
  const { before, command: [action, arg] } = shot;
  if (action === take ? !after.last || after.last.round !== before.round :
      after.round !== before.round || (action === lock && after.phase !== 'play') ||
      (action === reroll && !after.rerolled) || (action === card && after.hand?.length !== before.hand.length - 1)) return empty;
  if (reduced) return { ...empty, audio: [{ at: 0, id: 'deal', pan: 0 }] };
  const fast = pace === 'fast', time = (a, b) => fast ? b : a;
  const duration = action === take ? time(1100, 350) : action === lock ? time(820, 260) :
    action === reroll ? time(240, 90) : time(...cardTimes[before.hand[arg[0]].id]);
  const cues = [], audio = [];
  const cue = (kind, at, end, data) => cues.push({ kind, at, duration: end - at, ...data });
  const sound = (id, at, pan = 0) => audio.push({ id, at, pan });
  const clock = { before, after, arg, fast, duration, cue, sound, time };
  if (action === lock) shuffle(clock);
  if (action === card) cast(clock);
  if (action === take) toast(clock);
  if (action === reroll) {
    cue('trayOut', 0, time(118, 44));
    cue('trayIn', time(95, 35), duration);
    sound('slide', 0);
    sound('deal', time(180, 66));
  }
  const p = after.playerTipsy, max = before.playerMaxTipsy;
  if (p < max && p * 100 >= max * 85 && after.keeperTipsy < 15 &&
      (action === take || (action === card && before.playerTipsy * 100 < max * 85)))
    sound('pulse', action === take ? time(730, 234) : 0);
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

const brewNames = {
  hermes: ['赫尔墨斯', 'Hermes'], hecate: ['赫卡忒', 'Hecate'], dionysus: ['狄俄尼索斯', 'Dionysus'],
  ares: ['阿瑞斯', 'Ares'], heracles: ['赫拉克勒斯', 'Heracles'], zeus: ['宙斯', 'Zeus'], cupid: ['丘比特', 'Cupid'],
};
const trialNames = { fog: ['迷雾', 'Fog'], seal: ['封手', 'Seal'], toll: ['杯税', 'Toll'],
  reverse: ['逆饮', 'Reverse'], ward: ['不倒', 'Ward'] };
const signed = n => n > 0 ? '+' + n : String(n);
const cardStyle = { border: '2px solid #d6a05a', borderRadius: '7px', background: 'linear-gradient(135deg,#652735,#231827)',
  boxShadow: 'inset 0 0 0 3px #34201b,inset 0 0 0 4px #ab7543,0 3px 7px #110b0a' };

function stage(layer, shot, after, plan, animate, signal, paintArt) {
  const { before, rects: r, command: [action, arg] } = shot;
  const { board, keeper, rail, cups, hand, playerMeter, keeperMeter } = r;
  const { cues, duration: end } = plan;
  const item = kind => cues.find(c => c.kind === kind);
  const at = kind => item(kind)?.at ?? end;
  const t = (zh, en) => shot.locale === 'en' ? en : zh;
  const middle = cups[1], table = center(middle, board.w, middle.h);
  const contact = center(middle, 6, 6, 0, -middle.h * .18);
  const close = center(rail, middle.w, middle.h, 0, -middle.h * .42);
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
    const text = [c.value != null ? signed(c.value) : '', mark].filter(Boolean).join(' ');
    if (text) show(label(center(b, b.w, 23, 0, b.h * .38), text), start, stop, frames);
  }

  const bg = piece('table', center(board, board.w + 8, board.h + 8), {
    background: 'radial-gradient(ellipse at 15% 18%,#bb5a27,transparent 23%),linear-gradient(#17232c,#382526 29%,#693b24 31%,#321c16 83%,#15141a)' });
  if (paintArt) paintArt('table-backdrop', bg, signal, true);
  if (item('jolt') || item('settle')) {
    const c = item('jolt') ?? item('settle');
    animate(bg, c.kind === 'jolt' ? [still, move(3), move(-2), still] : [still, move(0, 1), still],
      { delay: c.at, duration: c.duration });
  }
  const fromPose = keeperPose(before.keeperTipsy), toPose = keeperPose(after.keeperTipsy);
  const change = item('ko') ? at('ko') : item('keeperSweep') && fromPose !== toPose
    ? at('keeperSweep') + item('keeperSweep').duration : end;
  show(art('keeper-' + fromPose, keeper), 0, change);
  if (change < end && !item('ko')) show(art('keeper-' + toPose, keeper), change, end);
  for (const [side, b, max] of [['player', playerMeter, before.playerMaxTipsy], ['keeper', keeperMeter, 15]]) {
    const old = before[side + 'Tipsy'], next = after[side + 'Tipsy'];
    const sweep = item(side + 'Sweep') ?? (side === 'player' && item('toll'));
    const bar = center(b, b.w, 7, 0, b.h * .26);
    piece('track', bar, { background: '#181214' });
    const fill = piece('meter', bar, { background: '#ed8648', transformOrigin: 'left' });
    const level = n => ({ transform: 'scaleX(' + Math.min(n / max, 1) + ')' });
    fill.style.transform = level(old).transform;
    const stop = sweep ? sweep.at + sweep.duration : end;
    show(label(b, old + '/' + max), 0, stop);
    if (sweep) {
      animate(fill, [level(old), level(next)], { delay: sweep.at, duration: sweep.duration, fill: 'forwards' });
      show(label(b, next + '/' + max), stop, end);
    }
  }
  const handOff = at('discard'), castAt = at('cast');
  before.hand.forEach((c, i) => {
    const b = hand[i], exit = action === card && i === Number(arg[0]) ? castAt :
      i < (item('discard') ? after.last.discarded.length : 0) ? handOff : end;
    const back = label(center(b, b.w * .9, b.h * .92), '✧', colors[c.id], 'card', cardStyle);
    show(back, 0, exit);
    if (after.phase !== 'play' || c.min <= before.playerTipsy) return;
    const j = i - Number(action === card && i > Number(arg[0]));
    const next = after.hand[j];
    if (exit === end && next && !next.locked && next.min <= after.playerTipsy &&
        after.choices[card]?.some(choice => choice.startsWith(j + '-')))
      show(piece('unlock', b, { boxShadow: 'inset 0 0 10px #ffbf4a' }), Math.max(0, end - 240), end, [hidden, still, hidden]);
  });
  for (const i of slots) {
    const b = cups[i], c = before.cups[i];
    if (action !== lock) piece('shadow', center(b, b.w * .81, 12, 0, b.h * .38),
      { background: 'radial-gradient(ellipse,#170c0b,transparent 72%)' });
    if (action === lock) {
      vessel(i, { id: before.tray[i] }, 0, at('settle'));
      show(label(center(b, b.w, 18, 0, b.h * .42), t(...brewNames[before.tray[i]])), 0, at('settle'));
    } else if (action === card) {
      const effect = cues.find(x => (x.slot === i && ['peek', 'reveal', 'collapse', 'moon', 'double'].includes(x.kind))
        || (x.kind === 'known' && x.slots[0] === i));
      vessel(i, c, 0, effect?.at ?? end);
      if (effect && ['double', 'moon'].includes(effect.kind)) vessel(i, after.cups[i], effect.at, end);
    } else if (action === take) {
      const brew = cues.find(x => x.kind === 'brew' && x.slot === i);
      vessel(i, c, 0, brew?.at ?? (i === after.last.smashed ? at('wreck') : at('keeperSip')));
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
    const near = c.kind === 'sip', mine = after.last.mine;
    const dx = near && mine.length === 2 ? (mine[0] === c.slot ? -1 : 1) * middle.w * .6 : 0;
    const dest = near ? center(close, b.w, b.h, dx) : mouth;
    const scale = near ? 1.22 : .72, tilt = near ? 17 : -22;
    const touch = (at('sparks') - c.at) / c.duration;
    const tiltAt = .54 + (c.value || 0) / c.duration;
    const frames = [!near && item('shove') ? move(0, -22) : still];
    if (item('sparks')) frames.push({ ...toward(b, center(contact, b.w, b.h, dx * .7, (near ? 1 : -1) * b.h * .29),
      .86, near ? 8 : -8), offset: touch });
    frames.push({ ...toward(b, dest, scale), offset: tiltAt - .18 },
      { ...toward(b, dest, scale, tilt), offset: tiltAt }, toward(b, dest, scale, tilt), toward(b, dest, scale));
    const cup = art('brew-' + c.face, b, c.kind);
    show(cup, c.at, stop, frames);
    if (near) {
      const grip = element(cup, 'div', { bottom: '1%', left: '18%', width: '36%', height: '26%' });
      glyph(grip, shapes.fingers, '#c2744c');
    }
    const liquid = element(cup, 'div', { left: '28%', top: '23%', width: '44%', height: '4%',
      background: colors[c.face], borderRadius: '50%' });
    animate(liquid, [0, -tilt, -tilt, 0].map(a => ({ transform: 'rotate(' + a + 'deg)' })),
      { delay: c.at + (tiltAt - .18) * c.duration, duration: (1.18 - tiltAt) * c.duration });
    particles('drops', center(dest, 2, 2, (near ? 1 : -1) * b.w * .3, -b.h * .2), 2,
      c.at + tiltAt * c.duration, stop);
  }

  function trialStamp(c) {
    const ids = c.face.split('+');
    const names = ids.map(id => t(...trialNames[id])).join(' · ');
    const wax = label(center(table, 145, 46), names, '#fff1d4', 'trial',
      { background: '#8c2733', borderRadius: '50%', border: '3px double #ffb878' });
    show(wax, c.at, end, [move(0, -12, 1.4, -10, 0), move(0, 0, .93), still]);
    for (const id of ids) {
      if (id === 'seal' || id === 'fog') after.hand.forEach((h, i) => {
        if (id === 'seal' && h.why !== 'seal') return;
        show(label(hand[i], id === 'seal' ? '⛓' : '≥' + h.min, '#d2e5ff', id,
          { background: '#212639a8' }), c.at, end, [hidden, still]);
      });
      if (id === 'toll' || id === 'ward' || id === 'reverse') {
        const b = id === 'toll' ? playerMeter : keeperMeter;
        show(label(center(b, b.w, 24, 0, b.h * .42), { toll: '+1', ward: '15–18 → 12', reverse: '↓' }[id],
          brass, id, { fontSize: '11px' }), c.at, end, [hidden, still]);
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
          run(label(center(cups[i], 24, 20, 0, -cups[i].h * .42), String(i + 1)), [hidden, still]);
        }
        break;
      case 'cast': case 'discard':
        run(label(hand[slot], '✧', colors[face], kind, cardStyle), [still, move(0, -25, .82, -12, 0)]);
        break;
      case 'hoop': case 'twins': case 'rings':
        for (const dx of kind === 'hoop' ? [0] : [-1, 1]) {
          const x = dx * middle.w * (kind === 'twins' ? .6 : .21);
          run(ring(center(table, middle.w * .8, kind === 'rings' ? 65 : 32, x), kind === 'rings' ? rose : brass),
            [move(dx * 26, 12, .5, 0, 0), move(0, -8), still]);
        }
        break;
      case 'eye':
        run(symbol(kind, center(b, 52, 52, 0, -b.h * .38)), fade);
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
      case 'lightning': case 'crack':
        run(symbol('lightning', b, '#d23520'), fade);
        break;
      case 'ice':
        for (const i of slots) run(piece(kind, center(b, 18, 38, (i - 1) * 22, -b.h * .19),
          { clipPath: 'polygon(50% 0,100% 85%,0 100%)', background: 'linear-gradient(110deg,white,#54bfff)' }),
        [move(0, 28, .3), still]);
        break;
      case 'frost':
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
        run(lid, [still, move(0, 2), move(0, -b.h * .62, .84, -21, 0)]);
        break;
      }
      case 'glint': case 'shove':
        run(ring(center(b, b.w, 26)), kind === 'shove' ? [move(0, 25), move(0, -25), hidden] : fade);
        break;
      case 'brew': {
        const known = before.cups[slot].id;
        const pushed = item('shove')?.slot === slot;
        const frames = pushed ? [known ? still : hidden, { ...still, offset: known ? .72 : .36 }, move(0, -22)] :
          known ? undefined : [hidden, still, still, still];
        vessel(slot, { id: face, value, mark: before.cups[slot].mark }, start, stop, frames);
        break;
      }
      case 'reach': reach(b, start, stop); break;
      case 'hammer': run(symbol(kind, b), [move(0, -90), still]); break;
      case 'wreck': run(art('cup-smashed', b)); break;
      case 'shield':
        run(symbol(kind, center(rail, 88, 60)), stamp);
        run(label(rail, t('免饮', 'No drink')), stamp);
        break;
      case 'coins': case 'drops': case 'shards': case 'sparks':
        particles(kind, kind === 'sparks' ? contact : b, value, start, stop);
        break;
      case 'sip': case 'keeperSip': drink(c, b, stop); break;
      case 'reverse': case 'retract':
        for (const d of [-1, 1]) {
          const hoop = ring(center(b, b.w * .86, 37), kind === 'retract' ? rose : d < 0 ? '#35be88' : '#9852cc');
          run(hoop, kind === 'retract' ? [still, move(0, 35, .1)] : [still, move(0, -18, 1, d * 180), hidden]);
        }
        if (kind === 'reverse') run(label(b, t('↓ 逆饮', '↓ Reverse')), fade);
        break;
      case 'tether': {
        const origin = center(close, 10, 10, 0, -close.h * .24);
        const dx = keeperMeter.x + keeperMeter.w / 2 - origin.x, dy = keeperMeter.y + keeperMeter.h / 2 - origin.y;
        for (const offset of [-3, 3]) run(piece(kind, { ...origin, x: origin.x + offset, w: Math.hypot(dx, dy), h: 2 },
          { borderTop: '2px dotted ' + rose, transformOrigin: 'left', rotate: Math.atan2(dy, dx) + 'rad' }),
        [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }]);
        run(label(center(origin, 42, 24), '● +' + value, rose), [still, move(dx, dy)]);
        break;
      }
      case 'toll': case 'playerDelta': case 'keeperDelta': {
        const meter = kind === 'keeperDelta' ? keeperMeter : playerMeter;
        run(label(center(meter, 42, 24, 0, -meter.h * .29), signed(value), brass, kind,
          { background: '#703718', borderRadius: '50%' }), [move(0, 9, .65), still, move(0, -8)]);
        break;
      }
      case 'receive': case 'recap': {
        const [source, target] = c.slots;
        const dest = kind === 'receive' ? hand[target] :
          center(rail, 40, 48, (after.last.mine.indexOf(source) - (after.last.mine.length - 1) / 2) * 46);
        const src = cups[source];
        const back = label(dest, '✧', colors[face], kind, cardStyle);
        run(back, [toward(dest, center(src, 1, 1, 0, -src.h * .28), .38, -18), move(0, -8), still]);
        show(back, stop, end);
        if (kind === 'receive') {
          const min = after.hand[target].min;
          show(label(dest, '≥' + min, brass, 'threshold', { background: '#251412b8' }), stop, end);
        } else if (source === after.last.mine[0]) {
          show(label(center(rail, board.w, 20, 0, -rail.h * .7), t('本桌所得', 'This table')), start, end);
        }
        break;
      }
      case 'wardSave': case 'wardBreak':
        run(ring(keeperMeter, '#bccbd3'), kind === 'wardSave' ? stamp : [still, move(0, 0, 1.4, -20, 0)]);
        run(label(center(keeperMeter, keeperMeter.w, 20, 0, keeperMeter.h * .38),
          kind === 'wardSave' ? '15–18 → 12' : t('穿盾', 'Broken'), blue, kind, { fontSize: '11px' }), stamp);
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
        run(label(center(table, 195, 62), t('超醉 +', 'Overkill +') + value + t(' · 模拟 +6G', ' · +6G simulated'),
          '#30190c', kind, { background: '#ffd16b', border: '4px double #7b4316', borderRadius: '30px', textShadow: 'none' }), stamp);
        break;
      case 'salute': run(art('brew-' + face, middle), [still, move(0, -32, 1.1, 10)]); break;
      case 'trial': trialStamp(c); break;
    }
  }
}

// With no-store, Chrome can transfer the same WebP again even for cloneNode().
// If the stage already saw repeated transfers, paint the batch off-document:
// B1 then supplies its complete SVGs without attempting connected image clones.
function repeatedArtTransfers(doc) {
  const timing = doc.defaultView?.performance;
  return !!timing?.getEntriesByName && Object.values(PANTHEON_ART).some(({ src }) =>
    timing.getEntriesByName(src, 'resource').filter(e => e.initiatorType === 'img' && e.transferSize > 0).length > 1);
}

export function playPantheon({ shot, after, overlay, pace, reduced, audio, signal, onFinish, paintArt = paintPantheonArt }) {
  const plan = planPantheon(shot, after, pace, reduced);
  const batch = new AbortController(), animations = [], held = new Set();
  let active = true, layer, watchdog, release, waiting = false;
  const flow = {
    get active() { return active; },
    skip: () => finish('skip'),
    cancel: () => finish('cancel'),
  };

  function stop() {
    clearTimeout(watchdog);
    batch.abort();
    for (const animation of animations.splice(0)) animation.cancel();
    try { audio?.stop(); } catch { /* Audio is optional. */ }
  }
  function finish(reason) {
    if (!active) return;
    if (reason === 'done' && (held.size || release != null)) {
      // Stop on time but retain the native hit cover through the compatibility click.
      if (!waiting) stop();
      waiting = true;
      return;
    }
    active = false;
    signal?.removeEventListener('abort', flow.cancel);
    clearTimeout(release);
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
      held.add(e.pointerId);
      skip.setPointerCapture?.(e.pointerId);
    });
    skip.addEventListener('pointercancel', e => {
      held.delete(e.pointerId);
      if (waiting) finish('done');
    });
    skip.addEventListener('pointerup', e => {
      e.stopPropagation();
      if (!held.delete(e.pointerId)) return;
      clearTimeout(release);
      release = setTimeout(() => {
        release = null;
        if (waiting) finish('done');
      }, 350);
    });
    skip.addEventListener('click', e => {
      consume(e);
      clearTimeout(release);
      release = null;
      if (!held.size) finish(waiting ? 'done' : 'skip');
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
      const doc = overlay.ownerDocument;
      const parent = paintArt === paintPantheonArt && repeatedArtTransfers(doc) ? doc.createDocumentFragment() : overlay;
      layer = element(parent, 'div', { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px',
        overflow: 'hidden', isolation: 'isolate', pointerEvents: 'none', zIndex: '20' }, false);
      layer.dataset.pantheonFx = '';
      stage(layer, shot, after, plan, animate, batch.signal, paintArt);
      if (parent !== overlay) overlay.appendChild(layer);
      controls();
      // A common timeline ends even when the final visible cue finishes early.
      const clock = animate(layer, [{ opacity: 1 }, { opacity: 1 }], { duration: plan.duration });
      clock.onfinish = () => finish('done');
      watchdog = setTimeout(() => finish('done'), plan.duration + 120);
      for (const { id, at, pan } of plan.audio) {
        try {
          const options = { delayMs: at, pan, signal: batch.signal };
          if (id === 'bell' && after.overkill === true) options.overkill = true;
          audio?.play(id, options);
        } catch { /* Continue silently. */ }
      }
    } catch {
      finish('done');
    }
  }
  return flow;
}
