const NS = 'http://www.w3.org/2000/svg';
const MARGIN = 12;
const T = .52;
const U = 1 - T;
const cubic = (a, b, c, d) => U ** 3 * a + 3 * U ** 2 * T * b + 3 * U * T ** 2 * c + T ** 3 * d;
export function placeForecast(point, { width, height }, bounds, avoid) {
  const halfW = width / 2, halfH = height / 2;
  const xmin = bounds.left + MARGIN + halfW, xmax = bounds.right - MARGIN - halfW;
  const ymin = bounds.top + MARGIN + halfH, ymax = bounds.bottom - MARGIN - halfH;
  if (xmax < xmin || ymax < ymin) return null;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const obstacles = avoid.map(rect => ({
    left: rect.left - halfW - 4, right: rect.right + halfW + 4,
    top: rect.top - halfH - 4, bottom: rect.bottom + halfH + 4,
  }));
  const xs = [point.x, xmin, xmax, ...obstacles.flatMap(rect => [rect.left, rect.right])].map(x => clamp(x, xmin, xmax));
  const ys = [point.y, ymin, ymax, ...obstacles.flatMap(rect => [rect.top, rect.bottom])].map(y => clamp(y, ymin, ymax));
  let nearest = null, distance = Infinity;
  for (const x of xs) for (const y of ys) {
    const d = (x - point.x) ** 2 + (y - point.y) ** 2;
    if (d >= distance || obstacles.some(rect => x > rect.left && x < rect.right && y > rect.top && y < rect.bottom)) continue;
    nearest = { x, y };
    distance = d;
  }
  return nearest;
}

export function mountTargetingArrow(host) {
  const svg = host.ownerDocument.createElementNS(NS, 'svg');
  svg.classList.add('targeting-arrow');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs><marker id="arrow-tip" viewBox="0 0 12 12" markerWidth="5" markerHeight="5"
      refX="10" refY="6" orient="auto"><path class="arrow-tip" d="M1 1L11 6L1 11L4 6Z"/></marker>
      <mask id="arrow-label-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
        <rect width="100%" height="100%" fill="white"/><path fill="black"/>
      </mask></defs>
    <g mask="url(#arrow-label-mask)">
      <path class="arrow-shadow"/><path class="arrow-curve" marker-end="url(#arrow-tip)"/>
      <circle class="arrow-lock" r="18"/>
    </g>`;
  const pill = host.ownerDocument.createElement('span');
  pill.dataset.linePreview = '';
  pill.setAttribute('aria-hidden', 'true');
  host.append(svg, pill);
  const [shadow, curve] = svg.querySelectorAll('g > path');
  const mask = svg.querySelector('mask > path');
  const lock = svg.querySelector('circle');
  let path, maskPath;
  let measuredWidth;
  let size;
  let offset;
  const hide = () => {
    if (svg.style.visibility !== 'hidden') svg.style.visibility = 'hidden';
    pill.hidden = true;
  };
  hide();
  return {
    hide,
    show(origin, destination, preview, region, avoid, ink) {
      const bounds = host.getBoundingClientRect();
      const x = origin.x - bounds.left;
      const y = origin.y - bounds.top;
      const tx = destination.x - bounds.left;
      const ty = destination.y - bounds.top;
      const bend = Math.max(20, Math.min(112, Math.abs(y - ty) * .48));
      const nextPath = `M ${x} ${y} C ${x} ${y - bend}, ${tx} ${ty + bend}, ${tx} ${ty}`;
      if (path !== nextPath) {
        path = nextPath;
        shadow.setAttribute('d', path);
        curve.setAttribute('d', path);
        lock.setAttribute('cx', tx);
        lock.setAttribute('cy', ty);
      }
      // The curve can cross an actor, but the intent, vitals and badge text stay on top.
      const nextMask = ink.map(({ left, top, right, bottom }) =>
        `M${left - bounds.left - 2} ${top - bounds.top - 2}h${right - left + 4}v${bottom - top + 4}h${left - right - 4}Z`).join('');
      if (maskPath !== nextMask) mask.setAttribute('d', maskPath = nextMask);
      const visibility = preview ? 'inherit' : 'hidden';
      if (lock.style.visibility !== visibility) lock.style.visibility = visibility;
      if (svg.style.visibility !== 'visible') svg.style.visibility = 'visible';
      if (!preview?.lineText) {
        pill.hidden = true;
        return false;
      }
      const needsMeasure = !size || pill.textContent !== preview.lineText || measuredWidth !== region.width;
      if (needsMeasure) {
        pill.hidden = false;
        pill.textContent = preview.lineText;
        pill.style.maxWidth = `${Math.max(0, region.width - MARGIN * 2)}px`;
        size = pill.getBoundingClientRect();
        measuredWidth = region.width;
      }
      if (pill.dataset.tone !== preview.tone) pill.dataset.tone = preview.tone;
      const position = placeForecast({
        x: cubic(x, x, tx, tx) + bounds.left,
        y: cubic(y, y - bend, ty + bend, ty) - 17 + bounds.top,
      }, size, region, avoid);
      pill.hidden = !position;
      if (!position) return false;
      const nextOffset = `translate3d(${position.x - bounds.left - size.width / 2}px, ${position.y - bounds.top - size.height / 2}px, 0)`;
      if (offset !== nextOffset) {
        offset = nextOffset;
        pill.style.transform = offset;
      }
      return true;
    },
  };
}
