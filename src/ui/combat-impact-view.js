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
    const actors = new Map([...battlefield.querySelectorAll('.actor')].map(button => [button.dataset.targetId,
      { rect: relative(button.getBoundingClientRect()), face: button.querySelector('.actor-face') }]));
    return { rect, actors, dense: battlefield.dataset.enemyCount === '3' };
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
    if (!reduced) {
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
      positioned.push({ pill, column, rect: tile.rect, delay: atContact ? delays.get(cue.id) ?? 0 : 0 });
    }
    // Batch popup size reads before positioning any of them.
    const measurements = positioned.map(({ pill }) => pill.getBoundingClientRect());
    positioned.forEach(({ pill, column, rect, delay }, index) => {
      const { width, height } = measurements[index];
      if (width > column.right - column.left || height > column.bottom - column.top) {
        pill.remove(); // A scrolled-off tile mustn't place a pill on its neighbor.
        return;
      }
      const x = clamp(rect.left + (rect.width - width) / 2, column.left, column.right - width);
      const maxY = column.bottom - height;
      const y = clamp(rect.top + rect.height / 3 - height / 2,
        Math.min(maxY, Math.max(column.top, bounds.top + (reduced ? 0 : 10))), maxY);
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
