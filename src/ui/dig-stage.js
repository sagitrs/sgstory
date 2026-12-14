import { SABOTEUR_MINE_ENTRANCE as entrance } from '../engine/dwarven-saboteur-duel.js';
import {
  SABOTEUR_MINE_GOALS as goals, SABOTEUR_MINE_HUB as hub,
  SABOTEUR_MINE_WIDTH as width, tunnelOrientations,
} from '../engine/dwarven-vein-dig.js';

const ports = [1, 2, 4, 8];
const offsets = [-width, 1, width, -1];
const coordinate = i => 'ABCDEF'[i % width] + (1 + Math.floor(i / width));
const maskOf = (cell, i) => i === entrance ? 2 : i === hub ? 15 : goals.includes(i) ? 8 : cell.mask ?? 0;
const lit = (cells, i) => i === entrance || i === hub || cells[i].connected === true;

// Visit a whole distance layer together so fork order is independent of port order.
function connected(board) {
  const seen = new Set([entrance]);
  let layer = [entrance];
  while (layer.length) {
    const next = new Set();
    for (const i of layer) {
      if (goals.includes(i)) continue;
      for (const [d, port] of ports.entries()) {
        if (!(board[i] & port)) continue;
        const j = i + offsets[d];
        if (j < 0 || j >= board.length || Math.abs(j % width - i % width) > 1 || seen.has(j)) continue;
        if (ports.includes(board[j]) && !goals.includes(j)) continue;
        if (board[j] & ports[(d + 2) % 4]) next.add(j);
      }
    }
    layer = [...next].sort((a, b) => a - b);
    for (const i of layer) seen.add(i);
  }
  return [...seen];
}

// Accepted v2 command tuple and public views only. A receipt has no final board.
export function digDelta(before, action, afterOrReceipt) {
  const [verb, slot, cell, rot] = action;
  const board = before.cells.map(maskOf);
  const blast = verb === 'mg-blast';
  if (verb === 'mg-place') board[cell] = tunnelOrientations(before.hand[slot])[rot];
  if (blast) board[cell] = 0;
  const intermediate = connected(board);
  const joined = intermediate.filter(i => !lit(before.cells, i));
  const after = afterOrReceipt.cells ? afterOrReceipt : null;
  const recap = after?.saboteur?.recap;
  const reacted = (verb === 'mg-place' || verb === 'mg-discard') && after?.last?.reacted &&
    recap?.length === before.saboteur.recap.length + 1;
  const enemy = reacted ? { ...recap.at(-1) } : null;
  const hit = enemy && !enemy.reason && Number.isInteger(enemy.cell);
  const broken = blast ? [cell] : hit ? [enemy.cell] : [];
  // A blast breaks the route during the player step, before any reaction.
  const previous = blast ? before.cells.flatMap((_, i) => lit(before.cells, i) ? [i] : []) : intermediate;
  const unlit = blast || hit ? previous.filter(i => after ? !lit(after.cells, i) : !intermediate.includes(i)) : [];
  const target = intermediate.find(i => goals.includes(i));
  const { outcome } = afterOrReceipt;
  const goal = !after && target !== undefined && ['gold-vein', 'minor-ore', 'cave-in'].includes(outcome)
    ? { cell: target, outcome } : null;
  return { joined, enemy, broken, unlit, goal };
}

export function planDigTransition(delta, { pace, reduced = false } = {}) {
  const { joined, enemy, broken, unlit } = delta;
  const scale = pace === 'fast' ? 0.4 : 1;
  const steps = [], cues = [];
  const step = (kind, cell, start, duration) => {
    if (!reduced) steps.push({ kind, cell, delayMs: start * scale, durationMs: duration * scale });
  };
  const cue = (id, start) => cues.push({ id, delayMs: reduced ? 0 : start * scale });
  if (joined.length) {
    cue('dig.join', 0);
    joined.forEach((cell, i) => step('join', cell, i * 240 / joined.length, 240 / joined.length));
  }
  if (enemy) step('reveal', enemy.cell ?? null, 240, 220);
  if (broken.length) {
    const kind = enemy?.card === 'dead-end' ? 'plug' : 'collapse';
    cue('dig.' + kind, 460);
    for (const cell of broken) step(kind, cell, 460, 180);
    for (const cell of unlit) step('dim', cell, 460, 180);
  }
  return { steps, cues: reduced ? cues.slice(-1) : cues, reduced,
    durationMs: Math.max(0, ...steps.map(s => s.delayMs + s.durationMs)) };
}

export function digDirections(mask, locale = 'en') {
  const zh = locale === 'zh';
  return (zh ? [...'上右下左'] : ['Up', 'Right', 'Down', 'Left'])
    .filter((_, d) => mask & ports[d]).join(zh ? '' : '·');
}

const path = mask => ['M32 32V0', 'M32 32H64', 'M32 32V64', 'M32 32H0']
  .filter((_, d) => mask & ports[d]).join(' ');
const svg = (name, content) =>
  `<svg class="dig-stage-${name}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${content}</svg>`;

export function digPreview(mask) {
  return mask ? svg('preview', `<path d="${path(mask)}"/><circle cx="32" cy="32" r="6"/>`) : '';
}

const rock = `<g class="dig-stage-impact"><path fill="#8c5750" d="M12 35 20 17 39 12 54 29 46 49 26 52Z"/>
  <path fill="#d99872" d="M12 35 20 17 39 12 32 25Z"/><path d="M39 12 32 25 40 33 26 52M40 33 54 29"/></g>`;
const fallingRock = `<g class="dig-stage-impact"><path d="M12 8 20 19M30 5 35 17M46 9 49 16"/>
  <path fill="#935b4f" d="M12 40 25 24 44 26 53 43 40 55 20 52Z"/></g>`;
const fracture = `<g class="dig-stage-impact"><path fill="#341e22" d="M32 10 54 32 32 54 10 32Z"/>
  <path stroke-width="6" d="M22 22 42 42M22 42 42 22"/></g>`;

// Inside a positioned [data-cell]. Keep the host's entrance, bedrock and vein
// illustrations. Supply before and delta together to retain the removed tile.
export function digTile(cell, index, { before, delta } = {}) {
  const struck = delta?.broken.includes(index);
  const plug = cell.kind === 'dead-end';
  if (!struck && !plug && !['tunnel', 'hub'].includes(cell.kind)) return '';
  const old = before?.cells[index];
  const mask = struck && !plug ? old?.mask : cell.mask;
  const dark = delta?.unlit.includes(index) || cell.connected === false;
  const rails = mask ? `<path class="dig-stage-rim" d="${path(mask)}"/><path class="dig-stage-track" d="${path(mask)}"/>` : '';
  const lamp = `<g class="dig-stage-lamp"><circle cx="32" cy="32" r="8" fill="#261d22" stroke="currentColor" stroke-width="2"/>
    <path d="M28 36 36 28" stroke="currentColor" stroke-width="2"/>
    <g class="dig-stage-light"><circle cx="32" cy="32" r="11" fill="#ffbc43" opacity=".35"/>
    <circle cx="32" cy="32" r="6" fill="#fff3ae"/></g></g>`;
  const frame = cell.kind === 'hub' ? '<rect x="18" y="18" width="28" height="28" rx="4" fill="#563525" stroke="currentColor" stroke-width="3"/>' : '';
  const card = struck && delta.enemy ? svg('card', plug ? rock : fallingRock) : '';
  return card + svg('tile', `<g data-dark="${!!dark}" data-removed="${!!struck && !plug}">${rails}${frame}
    ${plug || (struck && !dark) ? '' : lamp}${plug ? rock : struck ? fracture : ''}</g>`);
}

const captions = {
  'dead-end': ['Rock plug', '岩塞'], rockfall: ['Rockfall', '落石'], stumble: ['Stumble', '失手'],
  'no-target': ['No legal target', '无合法目标'], blast: ['Blast', '爆破'],
  dark: ['Lights out', '熄灯'], joined: ['Linked', '接通'],
  'gold-vein': ['Gold vein', '金脉'], 'minor-ore': ['Minor ore', '小矿'], 'cave-in': ['Cave-in', '塌方'],
};

export function digRecap({ joined, enemy, broken, unlit, goal }, locale = 'en') {
  const t = key => captions[key][locale === 'zh' ? 1 : 0];
  const list = cells => cells.map(coordinate).join(' · ');
  const lines = [];
  if (joined.length) lines.push(t('joined') + ' ' + list(joined));
  if (enemy || broken.length) {
    const reason = enemy?.reason === 'no-target' ? t('no-target') : '';
    lines.push([t(enemy?.card ?? 'blast'), reason, list(broken)].filter(Boolean).join(' '));
  }
  if (unlit.length) lines.push(t('dark') + ' ' + list(unlit));
  if (goal) lines.push(t(goal.outcome) + ' ' + coordinate(goal.cell));
  return lines.length ? `<p class="dig-stage-recap">${lines.join(' / ')}</p>` : '';
}

function animateStep(root, { kind, cell, delayMs, durationMs }) {
  const tile = cell === null ? null : root.querySelector(`[data-cell="${cell}"]`);
  const options = { delay: delayMs, duration: durationMs, easing: 'ease-out', fill: 'backwards' };
  if (kind === 'reveal') {
    const card = tile?.querySelector('.dig-stage-card');
    const slot = root.querySelector('[data-dig-forecast]') ?? root.querySelector('.dig-intent svg');
    if (!slot || !card) return root.querySelector('.dig-stage-recap')?.animate?.(
      [{ opacity: 0, transform: 'scaleY(.1)' }, { opacity: 1, transform: 'scaleY(1)' }], options);
    const a = slot.getBoundingClientRect(), b = card.getBoundingClientRect();
    const x = a.left - b.left + (a.width - b.width) / 2;
    const y = a.top - b.top + (a.height - b.height) / 2;
    return card.animate?.([
      { transform: `translate(${x}px,${y}px) rotate(-12deg)`, opacity: 0 },
      { opacity: 1, offset: .18 }, { opacity: 1, transform: 'none' },
    ], options);
  }
  if (kind === 'join') return tile?.querySelector('.dig-stage-lamp')?.animate?.(
    [{ opacity: 0, transform: 'scale(.45)' }, { opacity: 1, transform: 'scale(1.4)', offset: .7 },
      { opacity: 1, transform: 'none' }], options);
  if (kind === 'dim') return tile?.querySelector('.dig-stage-light')?.animate?.(
    [{ opacity: 1 }, { opacity: 0 }], options);
  const start = kind === 'plug' ? 'translateY(-35%)' : 'rotate(28deg) scale(1.5)';
  return tile?.querySelector('.dig-stage-tile .dig-stage-impact')?.animate?.(
    [{ opacity: 0, transform: start }, { opacity: 1, transform: 'none' }], options);
}

// The committed markup is the resting frame. Abort restores it immediately.
// C2 owns scheduled sounds under the same caller-provided signal.
export async function playDigTimeline({ root, plan, audio, signal }) {
  if (signal?.aborted) return;
  const animations = [];
  const cancel = () => { for (const animation of animations) animation.cancel(); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const window = root?.ownerDocument?.defaultView;
    const reduced = plan.reduced || window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (root && !reduced) {
      for (const step of plan.steps) {
        const animation = animateStep(root, step);
        if (animation) animations.push(animation);
      }
    }
    for (const { id, delayMs } of reduced ? plan.cues.slice(-1) : plan.cues) {
      if (!signal?.aborted) audio?.play(id, { delayMs: reduced ? 0 : delayMs, signal, reduced: !!reduced });
    }
    await Promise.allSettled(animations.map(animation => animation.finished));
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!signal?.aborted) cancel();
  }
}
