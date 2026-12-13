export const WORLDS_HREF = './worlds.html';
export const TAVERN_HREF = './tavern.html';
export const CUSTOM_HREF = './custom.html';
export const SANDBOX_HREF = `${CUSTOM_HREF}#sandbox`;
export const CAMP_HREF = `${WORLDS_HREF}#camp`;
export const PORTAL_HREFS = Object.freeze({
  chronicle: `${WORLDS_HREF}#portal/chronicle`,
  echo: `${WORLDS_HREF}#portal/echo`,
});

const isReturnRef = (runId, revision) => typeof runId === 'string' && /^[A-Za-z0-9_-]+$/.test(runId) &&
  Number.isSafeInteger(revision) && revision >= 0;

export function campReturnHref(runId, revision) {
  return isReturnRef(runId, revision) ? `${CAMP_HREF}/return/${runId}/${revision}` : null;
}

// Parse only canonical view selectors, without decoding or interpreting arbitrary suffixes.
export function parsePortalHash(hash) {
  if (hash === '#camp') return { kind: 'camp' };
  if (hash === '#sandbox' || hash === '#portal/custom') return { kind: 'sandbox' };
  if (typeof hash === 'string') {
    const portal = /^#portal\/(chronicle|echo)$/.exec(hash);
    if (portal) return { kind: 'portal', section: portal[1] };
    const receipt = /^#camp\/return\/([A-Za-z0-9_-]+)\/(0|[1-9][0-9]*)$/.exec(hash);
    if (receipt) {
      const runId = receipt[1], revision = Number(receipt[2]);
      if (isReturnRef(runId, revision)) return { kind: 'camp', requestedReturn: { runId, revision } };
    }
  }
  return { kind: 'default' };
}

// Callers supply read-only slot facts; legacyBridge means an unpromoted (unsafe) bridge.
export function campIdentity({ hasStory, storyAway, storyRecovery, legacyBridge } = {}) {
  if (storyRecovery) return 'recovery';
  if (storyAway || legacyBridge) return 'away';
  return hasStory ? 'ready' : 'no-traveler';
}

export function resolveWorldsEntry({ hash, ...storyFacts } = {}) {
  const route = parsePortalHash(hash), identity = campIdentity(storyFacts);
  if (route.kind === 'camp' || route.kind === 'portal') return { ...route, identity };
  return identity === 'away' ? { kind: 'resume-story' } : { kind: 'camp', identity };
}

// Terminal identity is supplied by the decoded slot, never by a fragment.
export function resolveCustomEntry({ hash, customStatus = 'empty', runId, revision } = {}) {
  const explicit = parsePortalHash(hash).kind === 'sandbox';
  let panel = customStatus === 'empty' ? 'setup' : 'recovery';
  if (customStatus === 'playtest-receipt' && !explicit) return { kind: 'resume-custom' };
  if (customStatus === 'playtest-receipt') panel = 'setup';
  if (customStatus === 'active') {
    if (!explicit) return { kind: 'resume-custom' };
    panel = 'resume';
  } else if (customStatus === 'terminal') {
    if (explicit) panel = 'setup';
    else {
      const href = campReturnHref(runId, revision);
      if (href) return { kind: 'redirect', href };
    }
  }
  return { kind: 'sandbox', panel };
}

export const START_HREF = './worlds.html#start';

export function resolveArcEntry({ hash, identity, pending }) {
  if (hash === '' || hash === '#start') {
    if (identity === 'no-traveler') return { kind: 'start' };
    if (identity === 'ready' && pending) return { kind: 'resume-story' };
  }
  return resolveWorldsEntry({ hash, hasStory: identity === 'ready',
    storyAway: identity === 'away', storyRecovery: identity === 'recovery' });
}

// Resolve only declared documents at the captured deployment root. Slot-dependent
// defaults (including invalid Story selectors vs an empty hash) stay with the host.
export function resolveHostRoute(href, base, current = base) {
  const root = new URL('./', base);
  let url;
  try { url = new URL(href, current); } catch { return null; }
  if (url.origin !== root.origin || url.username || url.password ||
      !url.pathname.startsWith(root.pathname)) return null;
  const file = url.pathname.slice(root.pathname.length);
  const index = file === '' || file === 'index.html';
  if (!index && !/^(worlds|tavern|custom|classic|kiln)\.html$/.test(file)) return null;
  const mode = index ? 'worlds' : file.slice(0, -5);
  if (index) {
    url.pathname = root.pathname + 'worlds.html';
    if (!url.hash) url.hash = '#start';
  }
  return { mode, href: url.href, hash: url.hash };
}

export function isHostLink({ mode, hash }) {
  if (!hash || mode === 'kiln' || mode === 'classic') return true;
  if (mode === 'tavern') return hash === '#table' || hash === '#receipt';
  const { kind } = parsePortalHash(hash);
  if (mode === 'custom') return kind === 'sandbox';
  return mode === 'worlds' && (hash === '#start' || kind === 'camp' || kind === 'portal');
}
