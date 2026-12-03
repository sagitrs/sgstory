const NS = 'http://www.w3.org/2000/svg';

export function mountTargetingArrow(host) {
  const svg = host.ownerDocument.createElementNS(NS, 'svg');
  svg.classList.add('targeting-arrow');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs><marker id="arrow-tip" viewBox="0 0 12 12" markerWidth="5" markerHeight="5"
      refX="10" refY="6" orient="auto"><path class="arrow-tip" d="M1 1L11 6L1 11L4 6Z"/></marker></defs>
    <path class="arrow-shadow"/><path class="arrow-curve" marker-end="url(#arrow-tip)"/>
    <circle class="arrow-lock" r="18"/>`;
  host.append(svg);
  const [shadow, curve] = svg.querySelectorAll(':scope > path');
  const lock = svg.querySelector('circle');
  const hide = () => { svg.style.visibility = 'hidden'; };
  hide();
  return {
    hide,
    show(origin, destination, snapped) {
      const bounds = host.getBoundingClientRect();
      const x = origin.x - bounds.left;
      const y = origin.y - bounds.top;
      const tx = destination.x - bounds.left;
      const ty = destination.y - bounds.top;
      const bend = Math.max(20, Math.min(112, Math.abs(y - ty) * .48));
      const path = `M ${x} ${y} C ${x} ${y - bend}, ${tx} ${ty + bend}, ${tx} ${ty}`;
      shadow.setAttribute('d', path);
      curve.setAttribute('d', path);
      lock.setAttribute('cx', tx);
      lock.setAttribute('cy', ty);
      lock.style.visibility = snapped ? 'inherit' : 'hidden';
      svg.style.visibility = 'visible';
    },
  };
}
