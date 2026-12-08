const contact = 60;
const rest = 150;
const stop = 'translate(0px, 0px)';
const shift = ([x, y], distance) => `translate(${x * distance}px, ${y * distance}px)`;
const direction = (a, b) => {
  const x = b.left + b.width / 2 - a.left - a.width / 2;
  const y = b.top + b.height / 2 - a.top - a.height / 2;
  const length = Math.hypot(x, y);
  return length ? [x / length, y / length] : [0, -1];
};
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const intersect = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
const shown = rect => rect.right > rect.left && rect.bottom > rect.top;
const place = (element, left, top) => Object.assign(element.style, { left: `${left}px`, top: `${top}px` });
const size = (element, width, height) => Object.assign(element.style, { width: `${width}px`, height: `${height}px` });
const svg = 'http://www.w3.org/2000/svg';
const center = ({ left, top, width, height }) => [left + width / 2, top + height / 2];
const neutral = { translate: '0px 0px', scale: '1 1' };
const pose = ([x, y], distance, scale) => ({ translate: `${x * distance}px ${y * distance}px`, scale });
const stageContact = 65;

export function stageStrike(from, targets, start) {
  const aim = tile => tile.aim ?? tile.rect;
  const [x, y] = targets.reduce(([x, y], tile) => {
    const [tx, ty] = center(aim(tile));
    return [x + tx, y + ty];
  }, [0, 0]);
  const centroid = { left: x / targets.length, top: y / targets.length, width: 0, height: 0 };
  const vector = direction(aim(from), centroid);
  const at = start + stageContact;
  const strike = pose(vector, from.hero ? 12 : 9, '0.98 1.02');
  return {
    at,
    attack: [[start, neutral], [start + 30, pose(vector, -3, '1.03 0.97')], [at, strike],
      [at + 30, strike, 'ease-out'], [start + 215, neutral]],
    recoils: targets.map(tile => {
      const recoil = pose(direction(aim(from), aim(tile)), 5, '0.96 1.03');
      return [[at - 1, neutral], [at, recoil], [at + 30, recoil, 'ease-out'], [at + 100, neutral]];
    }),
  };
}

function stageMotion({ impact, actor, live, delays, animate, overlay, localRect, vfx }) {
  const movements = new Map();
  const contacts = new Map();
  const fallen = new Set(impact.fallen);
  const flashed = new Set();
  function move(id, frames) {
    if (!movements.has(id)) movements.set(id, []);
    movements.get(id).push(...frames);
  }
  function flash(id, at, kind) {
    const tile = actor(id);
    if (!tile || (fallen.has(id) && flashed.has(id))) return;
    flashed.add(id);
    const silhouette = fallen.has(id);
    const node = overlay(silhouette ? tile.rect : localRect(tile, 68), silhouette ? 'impact-silhouette' : 'impact-tint', kind);
    animate(node, [{ opacity: 0 }, { opacity: silhouette ? .65 : .57, offset: .05 }, { opacity: 0 }],
      silhouette ? 150 : 90, at, true);
  }
  impact.lunges.forEach((lunge, index) => {
    const from = actor(lunge.id);
    const targets = lunge.targets.filter(id => actor(id));
    if (!from || !targets.length) return;
    const { at, attack, recoils } = stageStrike(from, targets.map(actor), index * 110);
    contacts.set(lunge.delay + contact, at);
    move(lunge.id, attack);
    targets.forEach((id, i) => {
      if (!delays.has(id)) delays.set(id, at);
      move(id, recoils[i]);
      flash(id, at, 'damage');
      const slash = vfx(actor(id), 'slash', 58, [-32, 28, -18][i % 3]);
      slash.dataset.actor = from.hero ? 'hero' : 'enemy';
      animate(slash, [{ opacity: 0, strokeDashoffset: 1 }, { opacity: 1, strokeDashoffset: 0, offset: 8 / 160 },
        { opacity: .88, strokeDashoffset: 0, offset: .32 }, { opacity: 0, strokeDashoffset: 0 }], 160, at, true);
    });
  });
  for (const { id, kind, delay } of impact.pulses) {
    const at = contacts.get(delay) ?? delay;
    if (!delays.has(id)) delays.set(id, at);
    flash(id, at, kind);
  }
  for (const id of fallen) if (!flashed.has(id)) flash(id, 0, 'damage');
  for (const { id, kind } of impact.pills) {
    if (kind !== 'block' && kind !== 'blocked') continue;
    const tile = actor(id);
    if (!tile) continue;
    const at = kind === 'blocked' ? delays.get(id) ?? 0 : 0;
    const shield = vfx(tile, 'shield', 56);
    animate(shield, [{ opacity: 0, scale: .78 }, { opacity: 1, scale: .93, offset: 25 / 220 },
      { opacity: .9, scale: 1, offset: 90 / 220 }, { opacity: 0, scale: 1.12 }], 220, at, true);
    if (!movements.has(id)) move(id, [[at, neutral], [at + 35, { ...neutral, scale: '1.03 0.97' }, 'ease-out'],
      [at + 120, neutral]]);
  }
  for (const [id, poses] of movements) {
    const art = live?.actors.get(id)?.artNodes;
    if (!art?.length) continue;
    poses.sort(([a], [b]) => a - b);
    const delay = poses[0][0];
    const duration = poses.at(-1)[0] - delay;
    const frames = poses.map(([time, shape, easing = 'linear']) => ({ ...shape, offset: (time - delay) / duration, easing }));
    for (const node of art) animate(node, frames, duration, delay);
  }
}

const stagePaths = {
  slash: [
    { d: 'M6 39Q24 16 51 16Q30 20 20 31Q13 37 6 39Z', fill: 'var(--edge)' },
    { d: 'M8 38Q27 18 50 16', stroke: 'var(--core)', 'stroke-width': 1.8, pathLength: 1, 'stroke-dasharray': 1 },
  ],
  shield: [
    { d: 'M28 5a23 23 0 1 0 0 46 23 23 0 0 0 0-46Z', stroke: 'var(--edge)', 'stroke-width': 2.4 },
    { d: 'M8 24A20 20 0 0 1 33 8M48 30A20 20 0 0 1 24 48', stroke: 'var(--core)', 'stroke-width': 2 },
    { d: 'M28 11q6 4 13 5v10q0 9-13 17-13-8-13-17V16q7-1 13-5Z', stroke: 'var(--edge)', 'stroke-width': 1.2 },
  ],
};
const icons = {
  damage: 'M8 1l1.5 4.7L14 4l-2.6 4L15 11l-4.8-.1L8 15l-2.2-4.1L1 11l3.6-3L2 4l4.5 1.7Z',
  block: 'M8 1.5 14 4v3.2c0 3.5-2.6 5.8-6 7.4-3.4-1.6-6-3.9-6-7.4V4Z',
  heal: 'M6 2.5h4V6h3.5v4H10v3.5H6V10H2.5V6H6Z',
  poison: 'M8 1.5C6 5 3.2 7.4 3.2 10a4.8 4.8 0 0 0 9.6 0C12.8 7.4 10 5 8 1.5Z',
  burn: 'M8.5 1.4c.8 3.4 4.6 4.7 4.6 8a5.1 5.1 0 1 1-10.2 0c0-1.6.7-3 2-4.1.2 1.1.8 1.8 1.5 2.1C7.9 5.9 8.7 3.9 8.5 1.4Z',
  thorns: 'M2 14 5 8l1 2L8.5 2 10 8l3.5-2-2.8 8Z',
};

function pillNode({ kind, amount }, t) {
  const pill = document.createElement('span');
  pill.className = 'impact-pill';
  pill.dataset.kind = kind;
  const icon = document.createElementNS(svg, 'svg');
  const path = document.createElementNS(svg, 'path');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('focusable', 'false');
  path.setAttribute('d', icons[kind === 'blocked' ? 'block' : kind]);
  icon.append(path);
  pill.append(icon, kind === 'blocked' ? t('impactBlocked') : `${amount < 0 ? '−' : '+'}${Math.abs(amount)}`);
  return pill;
}

export function mountCombatImpact(root) {
  const host = document.createElement('div');
  host.className = 'impact-fx';
  host.setAttribute('aria-hidden', 'true');
  root.append(host);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active;

  function clear() {
    if (!active) return;
    const old = active;
    active = null;
    for (const [handle, node] of old) {
      handle.onfinish = handle.oncancel = null;
      handle.cancel();
      node?.remove();
    }
  }
  document.addEventListener('visibilitychange', clear);
  motion.addEventListener('change', clear);

  function capture() {
    const battlefield = root.querySelector('.battlefield');
    if (!battlefield) return null;
    const game = root.getBoundingClientRect();
    const relative = ({ left, top, width, height }) => ({
      left: left - game.left, top: top - game.top, right: left - game.left + width,
      bottom: top - game.top + height, width, height,
    });
    const stage = battlefield.closest('.stage-content');
    const clip = stage.getBoundingClientRect();
    const stageRect = relative({ left: clip.left + stage.clientLeft, top: clip.top + stage.clientTop,
      width: stage.clientWidth, height: stage.clientHeight });
    const rect = intersect(relative(battlefield.getBoundingClientRect()), intersect(stageRect, relative(game)));
    const modern = Boolean(battlefield.closest('.battle-stage'));
    const actors = new Map([...battlefield.querySelectorAll('.actor')].map(button => {
      const tile = { rect: relative(button.getBoundingClientRect()), face: button.querySelector('.actor-face') };
      if (modern) {
        const aim = button.querySelector('[data-stage-aim]');
        tile.aim = aim && relative(aim.getBoundingClientRect());
        tile.artNodes = [...button.querySelectorAll('.standee > :is(img, svg)')];
        tile.hero = button.matches('.hero');
      }
      return [button.dataset.targetId, tile];
    }));
    return { rect, actors, modern, dense: battlefield.dataset.enemyCount === '3' };
  }

  function play(impact, old, t) {
    clear();
    if (!old || document.hidden || !shown(old.rect)) return;
    const reduced = motion.matches;
    if (!impact.pills.length && (reduced || (!impact.lunges.length && !impact.pulses.length))) return;
    const live = capture();
    const bounds = live?.rect ?? old.rect;
    if (!shown(bounds)) return;
    const batch = active = new Map();
    const actor = id => live?.actors.get(id) ?? old.actors.get(id);
    const fallen = new Set(impact.fallen);
    host.toggleAttribute('data-stage-impact', old.modern);
    place(host, bounds.left, bounds.top);
    size(host, bounds.right - bounds.left, bounds.bottom - bounds.top);

    function animate(element, frames, duration, delay = 0, ephemeral = false) {
      const handle = element.animate(frames, { duration, delay });
      const cleanup = () => {
        handle.onfinish = handle.oncancel = null;
        batch.delete(handle);
        if (ephemeral) element.remove();
        if (!batch.size && active === batch) active = null;
      };
      batch.set(handle, ephemeral ? element : null);
      handle.onfinish = handle.oncancel = cleanup;
    }
    function overlay(rect, className, kind) {
      const node = document.createElement('span');
      node.className = className;
      node.dataset.kind = kind;
      place(node, rect.left - bounds.left, rect.top - bounds.top);
      size(node, rect.width, rect.height);
      host.append(node);
      return node;
    }
    function localRect(tile, diameter) {
      const [x, y] = center(tile.aim ?? tile.rect);
      const width = Math.min(diameter, bounds.right - bounds.left);
      const height = Math.min(diameter, bounds.bottom - bounds.top);
      return { left: clamp(x - width / 2, bounds.left, bounds.right - width),
        top: clamp(y - height / 2, bounds.top, bounds.bottom - height), width, height };
    }
    function vfx(tile, kind, diameter, angle = 0) {
      const { left, top, width, height } = localRect(tile, diameter);
      const node = document.createElementNS(svg, 'svg');
      node.classList.add(`impact-${kind}`);
      node.setAttribute('viewBox', `0 0 ${diameter} ${diameter}`);
      node.setAttribute('focusable', 'false');
      const group = document.createElementNS(svg, 'g');
      group.setAttribute('fill', 'none');
      group.setAttribute('stroke-linecap', 'round');
      if (angle) group.setAttribute('transform', `rotate(${angle} ${diameter / 2} ${diameter / 2})`);
      for (const attrs of stagePaths[kind]) {
        const path = document.createElementNS(svg, 'path');
        for (const [key, value] of Object.entries(attrs)) path.setAttribute(key, value);
        group.append(path);
      }
      node.append(group);
      place(node, left - bounds.left, top - bounds.top);
      size(node, width, height);
      host.append(node);
      return node;
    }
    const delays = new Map();
    const tints = new Map();
    // Combine all contacts on the hero into one transform animation without
    // competing delayed fill states. The hit buttons themselves never move.
    const movements = new Map();
    const sources = new Set();
    function move(id, start, vector, distance, at, home) {
      if (!movements.has(id)) movements.set(id, []);
      movements.get(id).push({ start, vector, distance, at, home });
    }
    if (!reduced && old.modern) {
      stageMotion({ impact, actor: id => fallen.has(id) ? old.actors.get(id) : actor(id),
        live, delays, animate, overlay, localRect, vfx });
    } else if (!reduced) {
      for (const lunge of impact.lunges) {
        const from = actor(lunge.id);
        if (!from) continue;
        const targets = lunge.targets.filter(id => actor(id));
        if (!targets.length) continue;
        const at = lunge.delay + contact;
        const vector = lunge.direction === 'up' ? [0, -1] : direction(from.rect, actor(targets[0]).rect);
        sources.add(lunge.id);
        move(lunge.id, lunge.delay, vector, lunge.distance, at, lunge.delay + rest);
        for (const id of targets) {
          if (!delays.has(id)) delays.set(id, at);
          const away = direction(from.rect, actor(id).rect);
          move(id, at - 1, away, 3, at, at + 89);
          if (!tints.has(id)) tints.set(id, { at, kind: 'damage' });
        }
      }
      for (const { id, kind, delay } of impact.pulses) {
        if (!delays.has(id)) delays.set(id, delay);
        tints.set(id, { at: delay, kind });
      }
      for (const id of fallen) {
        if (!tints.has(id)) tints.set(id, { at: 0, kind: 'damage' });
      }
      for (const [id, { at, kind }] of tints) {
        const tile = actor(id);
        if (!tile) continue;
        const silhouette = fallen.has(id);
        if (silhouette && sources.has(id)) continue; // This silhouette moves instead of creating a second tile.
        if (!silhouette && !live?.actors.has(id)) continue;
        const node = overlay(tile.rect, silhouette ? 'impact-silhouette' : 'impact-tint', kind);
        animate(node, [{ opacity: 0, offset: 0 }, { opacity: silhouette ? .54 : .45, offset: .05 },
          { opacity: 0, offset: 1 }], silhouette ? rest - at : 90, at, true);
      }
      for (const [id, segments] of movements) {
        if (fallen.has(id) && !sources.has(id)) continue; // Keep a victim's silhouette anchored to its old tile.
        const face = live?.actors.get(id)?.face;
        if (!face && !fallen.has(id)) continue;
        const node = face ?? overlay(actor(id).rect, 'impact-silhouette', tints.get(id)?.kind ?? 'damage');
        const duration = Math.max(...segments.map(segment => segment.home));
        const frames = [];
        for (const { start, vector, distance, at, home } of segments) {
          frames.push({ transform: stop, offset: start / duration, easing: 'ease-out' },
            { transform: shift(vector, distance), offset: at / duration, easing: 'ease-out' },
            { transform: stop, offset: home / duration });
        }
        // A card's Thorns pulse doesn't add movement; enemy contacts are 100ms apart.
        frames.sort((a, b) => a.offset - b.offset);
        if (!face) {
          frames[0].opacity = 0;
          frames[1].opacity = .5;
          frames.at(-1).opacity = 0;
        }
        animate(node, frames, duration, 0, !face);
      }
    }

    const positioned = [];
    for (const cue of impact.pills) {
      const tile = actor(cue.id);
      if (!tile) continue;
      const column = intersect(tile.rect, bounds);
      if (!shown(column)) continue;
      const pill = pillNode(cue, t);
      if ((live?.actors.has(cue.id) ? live : old).dense) pill.classList.add('impact-small');
      host.append(pill);
      const atContact = ['damage', 'blocked', 'thorns'].includes(cue.kind);
      const delay = atContact ? delays.get(cue.id) ?? 0 : 0;
      const effect = old.modern && !reduced && (cue.kind === 'block' || cue.kind === 'blocked' || (atContact && delays.has(cue.id)));
      const clearance = effect && localRect(tile, 58);
      positioned.push({ pill, column, rect: tile.rect, delay, clearance });
    }
    // Batch popup size reads before positioning any of them.
    const measurements = positioned.map(({ pill }) => pill.getBoundingClientRect());
    positioned.forEach(({ pill, column, rect, delay, clearance }, index) => {
      const { width, height } = measurements[index];
      if (width > column.right - column.left || height > column.bottom - column.top) {
        pill.remove(); // A scrolled-off tile mustn't place a pill on its neighbor.
        return;
      }
      const x = clamp(rect.left + (rect.width - width) / 2, column.left, column.right - width);
      const maxY = column.bottom - height;
      let y = clamp(rect.top + rect.height / 3 - height / 2,
        Math.min(maxY, Math.max(column.top, bounds.top + (reduced ? 0 : 10))), maxY);
      if (clearance) {
        const below = clearance.top + clearance.height + 2;
        if (y + height > clearance.top && y < below && below + height <= column.bottom - 30) y = below;
      }
      place(pill, x - bounds.left, y - bounds.top);
      if (reduced) animate(pill, [{ opacity: 0 }, { opacity: 1, offset: 40 / 300 },
        { opacity: 1, offset: 220 / 300 }, { opacity: 0 }], 300, 0, true);
      else animate(pill, [{ opacity: 1, transform: stop }, { opacity: 1, transform: stop, offset: 160 / 420 },
        { opacity: 0, transform: 'translateY(-10px)' }], 420, delay, true);
    });
    if (!batch.size) active = null;
  }
  return { capture, clear, play };
}
