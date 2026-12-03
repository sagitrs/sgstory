const NS = 'http://www.w3.org/2000/svg';
const MARGIN = 12;
const T = .52;
const U = 1 - T;
const cubic = (a, b, c, d) => U ** 3 * a + 3 * U ** 2 * T * b + 3 * U * T ** 2 * c + T ** 3 * d;
const clampCenter = (value, size, extent) => {
  const inset = MARGIN + size / 2;
  return Math.max(inset, Math.min(value, extent - inset));
};

function clearY(x, y, { width, height }, bounds, avoid) {
  const half = height / 2;
  const bands = avoid.filter(rect => x + width / 2 > rect.left && x - width / 2 < rect.right)
    .map(rect => [rect.top - half - 4, rect.bottom + half + 4]);
  if (!bands.length) return y;
  const candidates = [y, ...bands.flat()].filter(center => center >= bounds.top + MARGIN + half &&
    center <= bounds.bottom - MARGIN - half && !bands.some(([top, bottom]) => center > top && center < bottom));
  return candidates.reduce((best, center) => Math.abs(center - y) < Math.abs(best - y) ? center : best,
    candidates[0] ?? y);
}

export function mountTargetingArrow(host) {
  const svg = host.ownerDocument.createElementNS(NS, 'svg');
  svg.classList.add('targeting-arrow');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs><marker id="arrow-tip" viewBox="0 0 12 12" markerWidth="5" markerHeight="5"
      refX="10" refY="6" orient="auto"><path class="arrow-tip" d="M1 1L11 6L1 11L4 6Z"/></marker></defs>
    <path class="arrow-shadow"/><path class="arrow-curve" marker-end="url(#arrow-tip)"/>
    <circle class="arrow-lock" r="18"/>`;
  const pill = host.ownerDocument.createElement('span');
  pill.dataset.linePreview = '';
  // The detail bar announces the same text; avoid duplicate announcements.
  pill.setAttribute('aria-hidden', 'true');
  host.append(svg, pill);
  const [shadow, curve] = svg.querySelectorAll(':scope > path');
  const lock = svg.querySelector('circle');
  let path;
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
    show(origin, destination, preview, avoid = []) {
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
      const visibility = preview ? 'inherit' : 'hidden';
      if (lock.style.visibility !== visibility) lock.style.visibility = visibility;
      if (svg.style.visibility !== 'visible') svg.style.visibility = 'visible';
      if (!preview?.lineText) {
        pill.hidden = true;
        return;
      }
      const needsMeasure = pill.hidden || pill.textContent !== preview.lineText || measuredWidth !== bounds.width;
      if (needsMeasure) {
        pill.hidden = false;
        pill.textContent = preview.lineText;
        size = pill.getBoundingClientRect();
        measuredWidth = bounds.width;
      }
      if (pill.dataset.tone !== preview.tone) pill.dataset.tone = preview.tone;
      const px = clampCenter(cubic(x, x, tx, tx), size.width, bounds.width);
      const yOnCurve = clampCenter(cubic(y, y - bend, ty + bend, ty) - 17, size.height, bounds.height);
      const py = clearY(px + bounds.left, yOnCurve + bounds.top, size, bounds, avoid) - bounds.top;
      const nextOffset = `translate3d(${px - size.width / 2}px, ${py - size.height / 2}px, 0)`;
      if (offset !== nextOffset) {
        offset = nextOffset;
        pill.style.transform = offset;
      }
    },
  };
}
