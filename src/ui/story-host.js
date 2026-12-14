import { consumeBootIntent } from './story-cup.js';

export const HOST_MODE = 'worlds';
export const HOST_STYLES = [
  './src/ui/styles/main.css', './src/ui/styles/worlds.css', './src/ui/styles/battle-stage.css',
  './src/ui/styles/minigame.css', './src/ui/styles/arc-panels.css', './src/ui/styles/arc-stage.css',
  './src/ui/styles/arc-art.css', './src/ui/styles/lifecycle.css', './src/ui/styles/context.css',
];

export function createHostTemplate() {
  return `<p class="hamlet-bridge" data-testid="legacy-bridge" hidden></p><div class="bands"></div>
  <p class="notice" hidden></p>
  <p class="sr-only" data-testid="story-live" role="status" aria-live="polite" aria-atomic="true"></p>
  <dialog class="drawer worlds-sheet" aria-labelledby="worlds-sheet-title"></dialog>
  <dialog class="inspector" aria-labelledby="inspector-title"></dialog>
  <dialog class="drawer save-conflict" aria-labelledby="save-conflict-title"></dialog>
  <svg class="targeting-arrow climb-aim" aria-hidden="true" hidden>
    <defs><marker id="climb-aim-tip" viewBox="0 0 8 8" markerWidth="4" markerHeight="4" refX="7" refY="4" orient="auto">
      <path class="arrow-tip" d="M0 0 L8 4 L0 8 L2 4 Z"/></marker></defs>
    <path class="arrow-curve" marker-end="url(#climb-aim-tip)"/>
  </svg>`;
}

// Call after host admission, immediately before starting an empty slot.
// Keep isCurrent live for the writer's subsequent cancellation checks.
export function consumeStoryBoot(intent, route, generations) {
  return !!intent && intent.routeToken === (route?.routeToken ?? route?.routeKey) &&
    intent.generations?.v1 === generations?.v1 && intent.generations?.v2 === generations?.v2 &&
    consumeBootIntent(intent);
}

// One owner per live root, including while admission or lazy imports are pending.
const mounted = new WeakSet();
export async function mountStoryHost(options, mountController) {
  const { root, scope } = options;
  scope.signal.throwIfAborted();
  if (mounted.has(root)) throw new Error('Story host already mounted');
  mounted.add(root);
  scope.own(() => mounted.delete(root));
  try {
    if (!root.querySelector('.bands')) root.innerHTML = createHostTemplate();
    const host = await mountController(options);
    scope.signal.throwIfAborted();
    return host;
  } catch (error) {
    scope.abort();
    throw error;
  }
}

export function snapshotStoryUI(root, route) {
  const active = root.ownerDocument.activeElement;
  const focused = active && root.contains(active) ? active.dataset : null;
  return {
    routeKey: route?.routeKey, focusKey: focused?.focusKey ?? focused?.control ?? null,
    expandedKeys: [...root.querySelectorAll('details[data-expand-key]')].filter(n => n.open).map(n => n.dataset.expandKey),
    scrollByPanel: Object.fromEntries([...root.querySelectorAll('[data-panel-key]')].map(n => [n.dataset.panelKey, n.scrollTop])),
  };
}

export function mountCovers({ scope, life, contextRails, modal, conflict, inspector }) {
  const dialogs = { sheet: modal, conflict, inspector };
  const covered = new Set();
  function cover(reason, open) {
    if (covered.has(reason) === open) return;
    if (open) covered.add(reason);
    else covered.delete(reason);
    life.setCovered(reason, open);
    contextRails?.setModal(covered.size > 0);
  }
  let current;
  function sync(dialog = current) {
    for (const [reason, element] of Object.entries(dialogs)) cover(reason, element.open);
    if (dialog !== current) {
      if (dialog) cover(dialog, true);
      if (current) cover(current, false);
      current = dialog;
    }
  }
  for (const element of Object.values(dialogs)) {
    for (const type of ['close', 'toggle']) scope.listen(element, type, () => sync());
  }
  scope.own(() => { for (const reason of covered) cover(reason, false); });
  return sync;
}

// Capture display copy at render time only for choices in this public revision.
export function inspectableChoices(bands, screen, view) {
  const items = new WeakMap();
  if (!view || !screen || view.scene === 'minigame') return items;
  for (const node of bands.querySelectorAll('[data-arc-choice-key]')) {
    const key = node.dataset.arcChoiceKey;
    const choice = view.choices.find(c => c.key === key);
    if (!choice) continue;
    const door = node.closest('[data-arc-door]');
    const cost = choice.cost ?? {};
    const payment = [cost.gold && cost.gold + 'G', cost.hp && cost.hp + ' HP', cost.energy && cost.energy + ' ⚡'];
    items.set(node, { public: true, key, kind: door ? 'route' : 'choice',
      name: (door?.querySelector('h3') ?? node).textContent.trim(),
      detail: [door?.querySelector('.arc-stage-door-facts')?.textContent, ...payment, screen.flow?.stakes?.[key]]
        .filter(Boolean).join(' · ') });
  }
  return items;
}
