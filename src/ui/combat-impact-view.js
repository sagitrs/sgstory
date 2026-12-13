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
const aim = tile => tile.aim ?? tile.rect;

function aimCentroid(targets) {
  const [x, y] = targets.reduce(([x, y], tile) => {
    const [tx, ty] = center(aim(tile));
    return [x + tx, y + ty];
  }, [0, 0]);
  return { left: x / targets.length, top: y / targets.length, width: 0, height: 0 };
}

export const stageStagger = pace => pace === 'fast' ? 0 : 260;

export function stageStrike(from, targets, start, pace = 'standard') {
  const target = aimCentroid(targets);
  const vector = direction(aim(from), target);
  const fast = pace === 'fast';
  const [x, y] = center(aim(from));
  const dist = Math.hypot(x - target.left, y - target.top);
  const dash = fast ? (from.hero ? 7 : 5) : Math.min(from.hero ? 36 : 26, dist * (from.hero ? .34 : .30));
  const at = start + (fast ? 32 : 135);
  const strike = pose(vector, dash, fast ? '0.99 1.01' : '0.96 1.04');
  const attack = fast
    ? [[start, neutral], [at, strike, 'ease-out'], [start + 95, neutral]]
    : [[start, neutral], [start + 60, pose(vector, -6, '1.05 0.95')], [at, strike],
      [at + 60, strike, 'ease-out'], [start + 375, neutral]];
  const recoils = targets.map(tile => {
    const away = direction(aim(from), aim(tile));
    const recoil = pose(away, fast ? 3 : 9, fast ? '0.97 1.02' : '0.93 1.06');
    return fast
      ? [[at - 1, neutral], [at, recoil, 'ease-out'], [at + 68, neutral]]
      : [[at - 1, neutral], [at, recoil], [at + 60, recoil, 'ease-out'], [at + 165, neutral]];
  });
  return { at, attack, recoils, vector, dash };
}

const artProperties = ['--art-ratio', '--focus-x', '--focus-y', '--radius-x', '--radius-y'];

function afterimage(visual, vector, dash, start, overlay, animate) {
  if (!visual) return;
  const { art, rect, feather, persona, properties } = visual;
  // Cloning an img can re-fetch even decoded art served with no-store.
  // The board repaint has retired this image. Move it with its decoded pixels.
  const image = art.localName === 'img';
  if (image && art.isConnected) return;
  const [x, y] = vector;
  const ghost = overlay({ ...rect, left: rect.left + x * dash / 2, top: rect.top + y * dash / 2 },
    'impact-afterimage', 'damage');
  ghost.toggleAttribute('data-feather', feather);
  ghost.toggleAttribute('data-persona', persona);
  for (const [name, value] of properties) ghost.style.setProperty(name, value);
  ghost.append(image ? art : art.cloneNode(true));
  animate(ghost, [{ opacity: .42 }, { opacity: 0 }], 140, start + 85, true);
}

function stageMotion({ impact, actor, old, live, delays, animate, overlay, localRect, vfx, pace }) {
  const fast = pace === 'fast';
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
    const node = overlay(silhouette ? tile.rect : localRect(tile, fast ? 62 : 78),
      silhouette ? 'impact-silhouette' : 'impact-tint', kind);
    animate(node, [{ opacity: 0 }, { opacity: silhouette ? .65 : .72, offset: .05 }, { opacity: 0 }],
      fast ? 60 : 115, at, true);
  }
  impact.lunges.forEach((lunge, index) => {
    const from = actor(lunge.id);
    const targets = lunge.targets.filter(id => actor(id));
    if (!from || !targets.length) return;
    const start = index * stageStagger(pace);
    const { at, attack, recoils, vector, dash } = stageStrike(from, targets.map(actor), start, pace);
    contacts.set(lunge.delay + contact, at);
    move(lunge.id, attack);
    if (!fast) afterimage(old.actors.get(lunge.id)?.visual, vector, dash, start, overlay, animate);
    targets.forEach((id, i) => {
      // Simultaneous enemy hits share one recoil and flash on their target.
      const first = !delays.has(id);
      if (first) delays.set(id, at);
      if (first || !fast) {
        move(id, recoils[i]);
        flash(id, at, 'damage');
      }
      const duration = fast ? 95 : 220;
      const angle = [-32, 28, -18][(fast ? index + i : i) % 3];
      const slash = vfx(actor(id), 'slash', fast ? 46 : 72, angle);
      slash.dataset.actor = from.hero ? 'hero' : 'enemy';
      animate(slash, [{ opacity: 0, strokeDashoffset: 1 }, { opacity: 1, strokeDashoffset: 0, offset: 8 / duration },
        { opacity: .88, strokeDashoffset: 0, offset: .32 }, { opacity: 0, strokeDashoffset: 0 }], duration, at, true);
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
    const duration = fast ? 120 : 290;
    const shield = vfx(tile, 'shield', fast ? 46 : 66);
    animate(shield, [{ opacity: 0, scale: .78 }, { opacity: 1, scale: .97, offset: 25 / duration },
      { opacity: .97, scale: 1, offset: (fast ? 45 : 110) / duration }, { opacity: 0, scale: 1.12 }], duration, at, true);
    if (!movements.has(id)) move(id, [[at, neutral],
      [at + (fast ? 20 : 45), { ...neutral, scale: fast ? '1.02 0.98' : '1.05 0.95' }, 'ease-out'],
      [at + (fast ? 75 : 190), neutral]]);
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

export function mountCombatImpact(root, { getPace = () => 'standard', audio, signal: mountSignal } = {}) {
  let disposed = !!mountSignal?.aborted;
  const api = { capture, clear, play, dispose };
  let active, story;
  if (disposed) return api;
  const doc = document;
  const host = document.createElement('div');
  host.className = 'impact-fx';
  host.setAttribute('aria-hidden', 'true');
  root.append(host);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function clear() {
    story?.dispose();
    if (!active) return;
    const old = active;
    active = null;
    for (const [handle, node] of old) {
      handle.onfinish = handle.oncancel = null;
      handle.cancel();
      node?.remove();
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    mountSignal?.removeEventListener('abort', dispose);
    doc.removeEventListener('visibilitychange', clear);
    motion.removeEventListener('change', clear);
    clear();
    host.remove();
  }
  mountSignal?.addEventListener('abort', dispose, { once: true });
  doc.addEventListener('visibilitychange', clear);
  motion.addEventListener('change', clear);

  function capture(cardInstanceId = null) {
    if (disposed) return null;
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
        const standee = button.querySelector('.standee');
        tile.artNodes = [...standee.querySelectorAll(':scope > :is(img, svg)')];
        const art = tile.artNodes.find(node => node.matches('img:not([hidden])') && node.complete && node.naturalWidth > 0) ??
          tile.artNodes.find(node => node.matches('svg:not([hidden])') && getComputedStyle(node).visibility === 'visible');
        if (art) {
          const style = getComputedStyle(standee);
          tile.visual = { art, rect: relative(standee.getBoundingClientRect()),
            feather: standee.hasAttribute('data-feather'), persona: standee.hasAttribute('data-persona'),
            properties: artProperties.map(name => [name, style.getPropertyValue(name)]) };
        }
        tile.hero = button.matches('.hero');
        const health = button.querySelector('.vitals > span:first-child');
        const shield = button.querySelector('.vitals .shield');
        const bar = button.querySelector('.hp-bar');
        const values = health?.textContent.match(/(\d+)\s*\/\s*(\d+)/);
        const intent = button.querySelector('.intent');
        Object.assign(tile, { button, health, shield, bar,
          shieldRect: shield && relative(shield.getBoundingClientRect()),
          hp: values ? Number(values[1]) : null, maxHp: values ? Number(values[2]) : null,
          block: Number(shield?.textContent.match(/\d+/)?.[0] ?? 0),
          barWidth: bar?.style.getPropertyValue('--hp'), intent: intent?.textContent.trim(),
          intentRect: intent && relative(intent.getBoundingClientRect()) });
      }
      return [button.dataset.targetId, tile];
    }));
    const card = modern && cardInstanceId !== null &&
      [...root.querySelectorAll('.battle-tray [data-card-id]')].find(node => node.dataset.cardId === cardInstanceId);
    const rivet = card && card.querySelector('.rivet-dot');
    const playedCard = card && { rect: relative(card.getBoundingClientRect()), type: card.dataset.cardType,
      rivet: rivet && relative(rivet.getBoundingClientRect()),
      targetMode: card.dataset.cardTarget };
    const discard = modern && root.querySelector('[data-control="discardPile"]');
    const discardPile = discard && relative(discard.getBoundingClientRect());
    return { rect, actors, modern, playedCard, discardPile, discardCenter: discardPile && center(discardPile),
      dense: battlefield.dataset.enemyCount === '3' };
  }

  function play(impact, old, t, targetId, { plan, signal } = {}) {
    if (disposed) return;
    clear();
    if (plan) {
      if (document.hidden || signal?.aborted) return;
      const batch = story = storyBatch({ root, host, audio, signal, plan, old, targetId,
        done: () => { if (story === batch) story = null; } });
      try {
        batch.start(capture(), getPace(), motion.matches);
      } catch {
        batch.dispose();
      }
      return;
    }
    if (!old || document.hidden || !shown(old.rect)) return;
    const reduced = motion.matches;
    const pace = old.modern && getPace() === 'fast' ? 'fast' : 'standard';
    const launch = !reduced && pace === 'standard' && old.playedCard;
    if (!launch && !impact.pills.length && (reduced || (!impact.lunges.length && !impact.pulses.length))) return;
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
      node.setAttribute('viewBox', '0 0 56 56');
      node.setAttribute('focusable', 'false');
      const group = document.createElementNS(svg, 'g');
      group.setAttribute('fill', 'none');
      group.setAttribute('stroke-linecap', 'round');
      if (angle) group.setAttribute('transform', `rotate(${angle} 28 28)`);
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
    if (launch) {
      const actors = [...old.actors.values()];
      const target = old.actors.get(targetId) ?? actors.find(tile => tile.hero);
      const enemies = launch.targetMode === 'all-enemies' ? actors.filter(tile => !tile.hero) : [];
      const [x, y] = center(enemies.length ? aimCentroid(enemies) : aim(target));
      const edge = Math.min(44, bounds.right - bounds.left, bounds.bottom - bounds.top);
      const left = clamp(center(launch.rect)[0] - edge / 2, bounds.left, bounds.right - edge);
      const top = bounds.bottom - edge;
      const toX = clamp(x - edge / 2, bounds.left, bounds.right - edge);
      const toY = clamp(y - edge / 2, bounds.top, bounds.bottom - edge);
      const card = overlay({ left, top, width: edge, height: edge }, 'impact-card-fly', 'launch');
      card.dataset.cardType = launch.type;
      const angle = Math.atan2(toX - left, top - toY);
      card.style.rotate = `${angle}rad`;
      animate(card, [{ opacity: .92, scale: .85, translate: '0px 0px' },
        { opacity: .88, scale: .68, offset: .52 },
        { opacity: 0, scale: .35, translate: `${toX - left}px ${toY - top}px` }], 120, 0, true);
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
        old, live, delays, animate, overlay, localRect, vfx, pace });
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
      const diameter = pace === 'fast' ? 46 : (cue.kind === 'block' ? 66 : 72);
      const clearance = effect && localRect(tile, diameter);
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
      else {
        const duration = old.modern ? (pace === 'fast' ? 240 : 540) : 420;
        const rise = old.modern ? (pace === 'fast' ? 8 : 14) : 10;
        animate(pill, [{ opacity: 1, transform: stop }, { opacity: 1, transform: stop, offset: 160 / 420 },
          { opacity: 0, transform: `translateY(-${rise}px)` }], duration, delay, true);
      }
    });
    if (!batch.size) active = null;
  }
  return api;
}

// Change only visible text nodes. The committed accessible name, shield icon,
// targeting preview and input geometry stay owned by the stage throughout.
function stepVitals(tile, before, restore) {
  const { health, shield, bar, maxHp } = tile;
  if (!health || !shield || !bar || !maxHp) return;
  const hpText = health.lastChild;
  const blockText = shield.lastChild;
  const hpValue = hpText.nodeValue;
  const blockValue = blockText.nodeValue;
  const width = tile.barWidth;
  restore.push(() => {
    hpText.nodeValue = hpValue;
    blockText.nodeValue = blockValue;
    bar.style.setProperty('--hp', width);
    delete bar.dataset.impactOrdinal;
    delete bar.dataset.impactMs;
  });
  function update({ hp, block, ordinal, ms }) {
    if (hp != null) {
      hpText.nodeValue = hpValue.replace(/\d+/, hp);
      bar.style.setProperty('--hp', hp / maxHp * 100 + '%');
    }
    if (block != null) blockText.nodeValue = blockValue.replace(/\d+/, block);
    if (ordinal != null) stamp(bar, { ordinal, ms });
  }
  update(before);
  if (before.barWidth) bar.style.setProperty('--hp', before.barWidth);
  return update;
}

function stamp(node, f) {
  node.dataset.impactMs = String(f.ms);
  if (f.ordinal != null) node.dataset.impactOrdinal = String(f.ordinal);
}

// Build one transform track per face. A second impact interrupts the first
// recoil, and every track ends inside its own action window.
function storyMotion(frames, actor, fast, animate) {
  const tracks = new Map();
  const windowMs = fast ? 95 : 375;
  function add(face, ms, shape) {
    if (!face) return;
    if (!tracks.has(face)) tracks.set(face, new Map());
    tracks.get(face).set(ms, shape);
  }
  for (const f of frames) {
    if (f.kind !== 'windup') continue;
    const from = actor(f.sourceId);
    const hits = frames.filter(h => h.kind === 'attack' && h.sourceId === f.sourceId && actor(h.targetId));
    if (!from || !hits.length) continue;
    const vector = direction(aim(from), aimCentroid(hits.map(h => actor(h.targetId))));
    const finish = f.start + windowMs;
    add(from.face, f.start, neutral);
    if (!fast) add(from.face, f.ms, pose(vector, -6, '1.04 0.96'));
    for (const hit of hits) {
      const tile = actor(hit.targetId);
      add(from.face, hit.ms, pose(vector, fast ? 6 : 23, '0.97 1.03'));
      const recoil = pose(direction(aim(from), aim(tile)), (fast ? 3 : 7) * (hit.heavy ? 1.5 : 1),
        hit.heavy ? '0.91 1.07' : '0.96 1.03');
      add(tile.face, hit.ms - 1, neutral);
      add(tile.face, hit.ms, recoil);
      add(tile.face, Math.min(finish, hit.ms + (fast ? 20 : 85)), neutral);
    }
    add(from.face, finish, neutral);
  }
  for (const [face, track] of tracks) {
    const sorted = [...track].sort(([a], [b]) => a - b);
    const duration = sorted.at(-1)[0];
    animate(face, sorted.map(([ms, p]) => ({ ...p, offset: ms / duration })), duration);
  }
}

function storyBatch({ root, host, audio, signal, plan, old, targetId, done }) {
  let raf, observer, epoch, finished = false;
  const handles = [];
  const restore = [];
  const local = signal ? null : new AbortController();
  const clock = () => document.timeline?.currentTime ?? performance.now();
  function snap() {
    for (const undo of restore.splice(0)) undo();
  }
  function dispose(cancel = true) {
    if (finished) return;
    finished = true;
    done();
    signal?.removeEventListener('abort', dispose);
    observer?.disconnect();
    if (raf != null) window.cancelAnimationFrame(raf);
    snap();
    for (const handle of handles) {
      handle.onfinish = null;
      handle.cancel();
    }
    host.replaceChildren();
    host.style.clipPath = '';
    if (cancel) {
      local?.abort();
      try { audio?.stop?.(); } catch { /* Audio is optional. */ }
    }
  }
  function animate(node, frames, duration, delay = 0) {
    const handle = node.animate(frames, { duration, delay, fill: 'backwards' });
    handles.push(handle);
    handle.startTime = epoch;
  }
  function start(live, pace, reduced) {
    if (finished) return;
    const { sounds, durationMs } = plan;
    const fast = pace === 'fast';
    const zh = document.documentElement?.lang?.startsWith('zh');
    const label = f => zh ? f.zh ?? f.label : f.label;
    const quiet = reduced || sounds.some(s => s.id === 'confirm');
    signal?.addEventListener('abort', dispose, { once: true });
    epoch = clock();
    for (const s of sounds) {
      if (finished || (quiet && s !== sounds[0])) break;
      try {
        audio?.play(quiet ? 'confirm' : s.id, { delayMs: quiet ? 0 : s.ms, pan: s.pan,
          signal: signal ?? local.signal, reduced: quiet, short: s.short, act: s.act })?.catch?.(() => {});
      } catch { /* A denied audio context must not affect visual timing. */ }
    }
    if (finished || !old || !plan.frames.length || !shown(old.rect) || (!quiet && !host.animate)) return dispose(false);
    const game = root.getBoundingClientRect();
    const bounds = live?.rect ?? old.rect;
    if (!shown(bounds)) return dispose(false);
    // Reward controls replace the battlefield. Only the committed rivet
    // can still play here, using captured geometry without actor ghosts.
    const obstructed = !live && [...root.querySelectorAll('button, a, input, [role="button"]')].some(node => {
      const r = node.getBoundingClientRect();
      return shown(intersect(bounds, { left: r.left - game.left, top: r.top - game.top,
        right: r.right - game.left, bottom: r.bottom - game.top }));
    });
    const frames = obstructed ? plan.frames.filter(f => f.kind === 'rivet') : plan.frames;
    if (!frames.length) return dispose(false);
    if (!live && !obstructed) host.style.clipPath = `inset(${bounds.top}px ${game.width - bounds.right}px ${game.height - bounds.bottom}px ${bounds.left}px)`;
    host.toggleAttribute('data-stage-impact', true);
    place(host, 0, 0);
    size(host, game.width, game.height);
    const actors = new Map(live?.actors);
    const updates = new Map();
    const tracks = new Map();
    const bells = new Map();
    const actor = id => actors.get(id);
    const expire = obstructed ? Math.max(...frames.map(f => f.ms + f.durationMs)) :
      Math.max(0, durationMs - (fast ? 95 : 375)) + (fast ? 240 : 460);
    function fx(kind, point, f, className = '') {
      const node = document.createElement('span');
      node.className = className;
      node.dataset.impactKind = kind;
      node.setAttribute('aria-hidden', 'true');
      Object.assign(node.style, { pointerEvents: 'none', opacity: '1', transform: 'translate(-50%, -50%)' });
      place(node, ...point);
      if (f) {
        stamp(node, f);
        if (f.targetId) node.dataset.impactTarget = f.targetId;
        if (f.sourceId) node.dataset.impactSource = f.sourceId;
      }
      host.append(node);
      return node;
    }
    function badge(kind, point, f, text, area = bounds) {
      const node = fx(kind, point, f, 'impact-pill');
      node.textContent = text;
      node.style.fontSize = text.length > 6 ? '14px' : '16px';
      const w = node.offsetWidth / 2;
      place(node, clamp(point[0], area.left + w, area.right - w),
        clamp(point[1], area.top + 15, area.bottom - 15));
      return node;
    }
    for (const [id, tile] of obstructed ? [] : old.actors) {
      if (!frames.some(f => f.targetId === id || f.sourceId === id)) continue;
      if (!actor(id)) {
        const ghost = fx('ghost', center(tile.rect), null, 'impact-silhouette');
        size(ghost, tile.rect.width, tile.rect.height);
        const art = tile.visual?.art;
        if (art && !art.isConnected) {
          Object.assign(art.style, { width: '100%', height: '100%', objectFit: 'contain' });
          ghost.append(art);
        }
        actors.set(id, { ...tile, face: ghost, button: ghost });
        const hp = badge('ghost-hp', [center(tile.rect)[0], tile.rect.bottom - 16], null, '');
        const update = f => {
          hp.textContent = (f.hp ?? tile.hp) + '/' + tile.maxHp;
          if (f.ordinal != null) stamp(hp, f);
        };
        update(quiet ? frames.findLast(f => f.targetId === id && f.hp != null) ?? tile : tile);
        updates.set(id, update);
      } else if (!quiet && frames.some(f => f.targetId === id && !f.static && (f.hp != null || f.block != null))) {
        updates.set(id, stepVitals(actor(id), tile, restore));
      }
    }
    const removed = () => [...actors.values()].some(tile => !tile.button.isConnected);
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => { if (removed()) dispose(); });
      observer.observe(root, { childList: true, subtree: true });
    }
    if (!quiet) storyMotion(frames, actor, fast, animate);

    function fly(f) {
      const tile = actor(targetId ?? f.targetId) ?? [...actors.values()].find(t => t.hero);
      if (!live || !tile || !old.playedCard || !f.fly || quiet) return;
      const [x, y] = center(old.playedCard.rect);
      const [tx, ty] = center(aim(tile));
      const card = fx('play', [x, y], f, 'impact-card-fly');
      card.dataset.cardType = old.playedCard.type;
      size(card, 44, 44);
      card.style.opacity = '0';
      animate(card, [{ opacity: .92, translate: '0px 0px' },
        { opacity: 0, scale: .4, translate: shift([tx - x, ty - y], 1) }], 120);
    }
    let slip;
    function removeSlip() {
      slip?.remove();
      slip = null;
    }
    function inject(f, elapsed) {
      const source = old.actors.get(f.sourceId);
      if (!source || !old.discardCenter || !live) return;
      const [x, y] = center(aim(source));
      const [tx, ty] = old.discardCenter;
      if (f.kind === 'land') {
        removeSlip();
        if (quiet || elapsed >= durationMs) return;
        const ring = fx('land', [tx, ty], f);
        size(ring, old.discardPile.width, old.discardPile.height);
        Object.assign(ring.style, { borderRadius: '9px', boxShadow: '0 0 9px 3px #ffda89', opacity: '0' });
        animate(ring, [{ opacity: 1 }, { opacity: 0 }], fast ? 19 : 100, f.ms);
      } else if (quiet || f.static) {
        badge('route', [x, y], f, label(f));
      } else if (elapsed < f.land) {
        slip = fx('inject', [x, y], f);
        slip.textContent = zh ? '疑虑' : 'Doubt';
        Object.assign(slip.style, { font: 'bold 14px system-ui', background: '#f9e6be', color: '#42263d',
          border: '2px double #874268', padding: '8px 3px', borderRadius: '4px', opacity: '0' });
        const bend = clamp(x + (tx - x) / 2 + 46, 32, game.width - 32) - x;
        // The first rAF may arrive late. Seek to the batch's absolute launch
        // time and hold the destination until either landing callback runs.
        const flight = slip.animate([
          { opacity: 1, translate: '0px 0px', rotate: '-10deg', easing: 'ease-in' },
          { opacity: 1, translate: `${bend}px ${(ty - y) / 2 - 38}px`, rotate: '9deg', easing: 'ease-out' },
          { opacity: 1, translate: `${tx - x}px ${ty - y}px`, rotate: '0deg' },
        ], { duration: f.land - f.ms, delay: 0, fill: 'both' });
        handles.push(flight);
        flight.startTime = epoch + f.ms;
        flight.onfinish = removeSlip;
        badge('route', [x, y - 23], f, label(f));
      }
    }
    function bell(f) {
      const source = old.actors.get(f.sourceId);
      if (!source || quiet) return;
      let node = bells.get(f.sourceId);
      if (!node) {
        const paired = frames.some(h => h.sourceId === f.sourceId && h.bellIndex === 2);
        const text = paired ? source.intent?.match(/5\s*×\s*2/)?.[0] ?? '5×2' : '5';
        node = badge('bell', center(source.intentRect ?? aim(source)), f, text + ' · ');
        node.style.color = '#ffde94';
        for (let i = 1; i <= (paired ? 2 : 1); i++) {
          const dot = document.createElement('span');
          dot.dataset.bellDot = String(i);
          dot.textContent = '○';
          node.append(dot);
        }
        bells.set(f.sourceId, node);
      }
      node.dataset.bellIndex = String(f.bellIndex);
      for (const dot of node.children) {
        if (Number(dot.dataset.bellDot) > f.bellIndex) continue;
        dot.dataset.active = '';
        dot.textContent = '●';
      }
      stamp(node, f);
    }
    function flash(f, point, elapsed) {
      const duration = Math.min(durationMs - f.ms, fast ? 34 : 98);
      if (quiet || f.static || elapsed >= f.ms + duration) return;
      const shield = f.kind === 'block' || f.blocked;
      const kind = shield ? 'shield' : f.kind === 'attack' ? 'slash' : f.kind;
      if (!['shield', 'slash', 'smoke', 'poison', 'thorns'].includes(kind)) return;
      const node = fx(kind, point, f, 'impact-' + kind);
      node.style.opacity = '0';
      const edge = fast ? 50 : 70;
      size(node, edge, edge);
      if (kind === 'smoke') {
        Object.assign(node.style, { width: '105px', background: 'radial-gradient(ellipse,#c4f8ee,transparent 70%)' });
      } else {
        const icon = document.createElementNS(svg, 'svg');
        icon.setAttribute('viewBox', stagePaths[kind] ? '0 0 56 56' : '0 0 16 16');
        icon.setAttribute('fill', 'none');
        icon.setAttribute('stroke', 'currentColor');
        node.style.color = kind === 'poison' ? '#bdff7a' : '#ecc6ff';
        const paths = stagePaths[kind] ?? [{ d: kind === 'thorns' ? 'M14 13V6H3M8 1L3 6l5 5' : icons.poison }];
        for (const attrs of paths) {
          const path = document.createElementNS(svg, 'path');
          for (const [k, v] of Object.entries(attrs)) path.setAttribute(k, v);
          if (f.broken) path.setAttribute('stroke-dasharray', '12 5 5 3');
          icon.append(path);
        }
        if (kind === 'slash') {
          icon.style.transform = f.heavy ? 'scale(-1.2,1.2) rotate(-20deg)' : 'rotate(-15deg)';
          node.dataset.actor = actor(f.sourceId)?.hero ? 'hero' : 'enemy';
        }
        node.append(icon);
      }
      animate(node, [{ opacity: 1 }, { opacity: .95, offset: .45 }, { opacity: 0 }], duration, f.ms);
    }
    function rivet(f) {
      // Only the clipped battlefield replay must stay at the old shield.
      const card = (live || obstructed) && old.playedCard;
      const tile = actor(f.targetId) ?? old.actors.get(f.targetId);
      if (!card && !tile) return;
      const area = card ? { left: 0, top: 0, right: game.width, bottom: game.height } : bounds;
      const dot = card ? card.rivet : tile.shieldRect;
      const point = dot && shown(dot) ? center(dot) : card
        ? [card.rect.right - 10, card.rect.top + 10] : center(tile.rect);
      const x = clamp(point[0], area.left + 12, area.right - 12);
      const y = clamp(point[1], area.top + 12, area.bottom - 12);
      const flash = fx('rivet', [x, y], f);
      flash.dataset.rivetFlash = '';
      size(flash, 18, 18);
      Object.assign(flash.style, { borderRadius: '50%', border: '2px solid #fff3b0',
        background: 'radial-gradient(circle at 35% 30%,white 10%,#ffdc73 35%,#864517 65%,#ffcf58)',
        boxShadow: '0 0 4px 2px white, 0 0 15px 6px #ffae22', zIndex: '1' });
      if (!quiet && !f.static) {
        flash.style.opacity = '0';
        animate(flash, [{ opacity: 1, scale: .75 }, { opacity: 1, scale: 1.25, offset: .5 },
          { opacity: 0, scale: 1 }], f.durationMs, f.ms);
      }
      const pill = badge('rivet', [x, y + (y - area.top >= 50 ? -35 : 35)], f, label(f), area);
      pill.dataset.impactTrack = '2';
      Object.assign(pill.style, { color: '#ffe49b', borderColor: '#edba54', zIndex: '1' });
    }
    function show(f, elapsed) {
      if (f.kind === 'rivet') return rivet(f);
      if (f.kind === 'play') return fly(f);
      if (f.kind === 'windup') return;
      if (f.kind === 'inject' || f.kind === 'land') return inject(f, elapsed);
      const tile = actor(f.targetId);
      if (!tile) return;
      const point = center(aim(tile));
      if (f.bellIndex) bell(f);
      flash(f, point, elapsed);
      if (!label(f)) return;
      if (!tracks.has(tile)) tracks.set(tile, []);
      const floats = tracks.get(tile);
      const lane = floats.length % 2;
      floats.at(-2)?.remove();
      let text = label(f);
      if (f.kind === 'weak' && !text.includes('→')) {
        const before = old.actors.get(f.targetId)?.intent?.match(/\d+/)?.[0];
        const after = tile.intent?.match(/\d+/)?.[0];
        if (before && after && before !== after) text += ' ' + before + ' → ' + after;
      }
      const y = clamp(point[1] - 26, bounds.top + 15, bounds.bottom - 45) + lane * 30;
      const pill = badge(f.kind, [point[0], y], f, text);
      floats.push(pill);
      pill.dataset.impactTrack = String(lane);
      pill.dataset.kind = f.blocked ? 'blocked' : f.kind;
      if (f.broken) pill.dataset.impactBreak = '';
      if (f.secondary) {
        const loss = document.createElement('strong');
        loss.style.color = '#ffaaa1';
        loss.textContent = f.secondary;
        pill.append(loss);
        if (f.broken) pill.firstChild.nodeValue += zh ? ' · 破盾' : ' · Break';
        const w = pill.offsetWidth / 2;
        place(pill, clamp(point[0], bounds.left + w, bounds.right - w), parseFloat(pill.style.top));
      }
    }

    let next = 0;
    function tick() {
      try {
        if (finished) return;
        const elapsed = clock() - epoch;
        if (document.hidden || removed()) return dispose();
        if (elapsed >= expire) return dispose(false);
        const due = [];
        while (next < frames.length && frames[next].ms <= elapsed) {
          const f = frames[next++];
          if (elapsed < durationMs) updates.get(f.targetId)?.(f);
          due.push(f);
        }
        if (elapsed >= durationMs) snap();
        for (const f of combineHits(due, zh)) show(f, elapsed);
        raf = window.requestAnimationFrame(tick);
      } catch {
        dispose();
      }
    }
    tick();
  }
  return { start, dispose };
}

// Same-paint contacts are already applied in evidence order. Only combine
// their decoration, leaving two distinct planned contacts for a double hit.
function combineHits(due, zh) {
  const hits = new Map();
  for (const f of due) {
    if (f.kind !== 'attack') continue;
    if (!hits.has(f.targetId)) hits.set(f.targetId, []);
    hits.get(f.targetId).push(f);
  }
  const result = [];
  for (const f of due) {
    const group = hits.get(f.targetId);
    if (f.kind !== 'attack' || group.length === 1 ||
        (group.length === 2 && group[0].sourceId === group[1].sourceId && !f.dense)) {
      result.push(f);
      continue;
    }
    if (f !== group.at(-1)) continue;
    const blocked = group.reduce((n, h) => n + h.blocked, 0);
    const loss = group.reduce((n, h) => n + h.hpLoss, 0);
    const sources = [...new Set(group.map(h => h.sourceId))];
    const prefix = sources.length > 1 ? sources.map(id => '#' + id.split('-').at(-1)).join('+') + ' ' : '';
    const label = prefix + '×' + group.length + (blocked ? (zh ? ' 挡 ' : ' Block ') + blocked : '');
    result.push({ ...f, label, zh: label, blocked, broken: group.some(h => h.broken),
      secondary: loss ? '−' + loss + ' HP' : '' });
  }
  return result;
}
