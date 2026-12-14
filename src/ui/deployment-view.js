// Pure F22 deployment presentation: the two engine picks, the armed badge and
// the one real combat trigger. No storage, DOM, time, randomness or combat
// state is read or changed here. The engine owns eligibility and every number;
// this module only projects caller-supplied public facts into escaped HTML.

import { deepFreeze } from '../engine/types.js';

export const DEPLOY_GAME = 'dwarven-vein-dig/2';
export const DEPLOY_CUE = 'dig.deploy';
export const DEPLOY_PICKS = Object.freeze(['block', 'energy']);

const HOSTS = Object.freeze(['story', 'tavern', 'sandbox']);
const LOCALES = Object.freeze(['zh-CN', 'zh', 'en']);
const ORE = Object.freeze(['gold-vein', 'minor-ore']);
const BELLY_ROUTES = Object.freeze(['kiln:year10', 'kiln:rebel1']);
const KEY = /^[A-Za-z0-9:._-]+\/[A-Za-z0-9:._-]+\/dwarven-vein-dig\/2$/;
const COUNT = value => Number.isInteger(value) && value >= 0;

// Pinned E5 display samples. They are never fed back into combat: a caller
// that already knows the next fight's numbers passes `openings` instead.
const OPENINGS = Object.freeze({
  block: Object.freeze({ block: 6, energy: 3 }),
  energy: Object.freeze({ block: 0, energy: 4 }),
});
const BONUS = Object.freeze({
  block: Object.freeze({ block: 6, energy: 0 }),
  energy: Object.freeze({ block: 0, energy: 1 }),
});
const COPY = Object.freeze({
  lead: ['选择下一场战斗的开场加成。', 'Pick one opening bonus for the next fight.'],
  blockTitle: ['支架', 'Brace'],
  energyTitle: ['先手', 'Initiative'],
  blockBody: ['下一场战斗开场获得 6 点格挡。', 'Start the next fight with 6 extra Block.'],
  energyBody: ['下一场战斗首回合获得 1 点能量。', 'Gain 1 extra Energy on turn one of the next fight.'],
  badge: ['已部署', 'Armed'],
  badgeNote: ['下一场战斗开场生效', 'Applies at the next fight'],
  trigger: ['部署生效', 'Deployment triggered'],
});

const isZh = locale => locale === 'zh-CN' || locale === 'zh';
const t = (locale, pair) => isZh(locale) ? pair[0] : pair[1];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function localeOf(locale) {
  if (!LOCALES.includes(locale)) throw new TypeError('Invalid deployment locale');
  return locale;
}

function hostOf(host) {
  if (!HOSTS.includes(host)) throw new TypeError('Invalid deployment host');
  return host;
}

const pickTitle = (pick, locale) => t(locale, pick === 'block' ? COPY.blockTitle : COPY.energyTitle);

// Keys are the engine's `routeKey/nodeId/dwarven-vein-dig/2`; v1 and every
// non-mining table are rejected by construction, not by a later lookup.
function keyNode(key) {
  if (typeof key !== 'string' || !KEY.test(key)) return null;
  const [routeKey, nodeId] = key.split('/');
  return { routeKey, nodeId };
}

function openingOf(openings, pick) {
  if (openings == null) return { ...OPENINGS[pick] };
  const given = openings[pick];
  if (!given || typeof given !== 'object' || !COUNT(given.block) || !COUNT(given.energy)) {
    throw new TypeError('Invalid deployment opening');
  }
  return { block: given.block, energy: given.energy };
}

// Accepts either a normalized audit or the ledger row whose receipt is
// ['minigame', { gameId, outcome }]. Missing sourceNodeId is trusted only
// because the engine pending already matched it; a supplied value must agree.
function auditEligible(audit, nodeId) {
  if (!audit || typeof audit !== 'object' || Array.isArray(audit)) return false;
  const receipt = audit.receipt;
  const entry = Array.isArray(receipt) ? receipt[1]
    : receipt && typeof receipt === 'object' ? receipt : audit;
  const gameId = audit.gameId ?? entry?.gameId;
  const outcome = audit.outcome ?? entry?.outcome;
  const sourceNodeId = audit.sourceNodeId ?? entry?.sourceNodeId;
  if (gameId != null && gameId !== DEPLOY_GAME) return false;
  if (!ORE.includes(outcome)) return false;
  if (audit.r != null && audit.r !== 6) return false;
  if (audit.done === false) return false;
  return sourceNodeId == null || sourceNodeId === nodeId;
}

function legEligible(leg) {
  if (leg == null) return true;
  if (typeof leg !== 'object' || Array.isArray(leg)) return false;
  if (leg.depthId !== 'tower:22') return false;
  if (leg.routeId != null && !BELLY_ROUTES.includes(leg.routeId)) return false;
  return leg.peaceful !== true && leg.transit !== true;
}

// The only payload a click may submit: no key, node or numeric value rides along.
const actionOf = pick => deepFreeze({ type: 'ARC', op: 'deploy', pick });

export function projectDeploymentChoice({
  host = 'story', locale = 'en', pending = null, deployment = null,
  spent = [], audit = null, leg = null, notice = undefined, openings = null,
} = {}) {
  localeOf(locale); hostOf(host);
  if (!Array.isArray(spent)) throw new TypeError('Invalid deployment spend list');
  if (host !== 'story') return null;
  // A persisted deployment is already armed, so the choice has been made.
  if (deployment != null) return null;
  if (!pending || typeof pending !== 'object' || Array.isArray(pending) || pending.kind !== 'deploy') return null;
  const node = keyNode(pending.key);
  if (!node) return null;
  if (spent.includes(pending.key)) return null;
  if (notice !== undefined && notice !== 'deploy') return null;
  if (!legEligible(leg) || (audit != null && !auditEligible(audit, node.nodeId))) return null;
  const options = DEPLOY_PICKS.map(pick => {
    const stats = openingOf(openings, pick);
    return deepFreeze({
      pick, title: pickTitle(pick, locale),
      body: t(locale, pick === 'block' ? COPY.blockBody : COPY.energyBody),
      bonus: { ...BONUS[pick] }, stats,
      statsLabel: isZh(locale) ? `格挡 ${stats.block} · 能量 ${stats.energy}`
        : `Block ${stats.block} · Energy ${stats.energy}`,
      bonusLabel: pick === 'block' ? t(locale, ['+6 格挡', '+6 Block'])
        : t(locale, ['+1 首回合能量', '+1 turn-1 Energy']),
      action: actionOf(pick),
    });
  });
  return deepFreeze({
    kind: 'deploy', locale, key: pending.key, nodeId: node.nodeId,
    lead: t(locale, COPY.lead), options,
  });
}

export function renderDeploymentChoice(choice) {
  if (!choice) return '';
  const projected = choice.kind === 'deploy' && Array.isArray(choice.options)
    ? choice : projectDeploymentChoice(choice);
  if (!projected) return '';
  const options = projected.options.map(option =>
    '<li class="deployment-option-row">' +
    `<button type="button" class="deployment-option" data-deployment-pick="${esc(option.pick)}"` +
    ` data-deployment-block="${option.stats.block}" data-deployment-energy="${option.stats.energy}">` +
    `<span class="deployment-option-title">${esc(option.title)}</span>` +
    `<span class="deployment-option-stats">${esc(option.statsLabel)}</span>` +
    `<span class="deployment-option-bonus">${esc(option.bonusLabel)}</span>` +
    `<span class="deployment-option-body">${esc(option.body)}</span>` +
    '</button></li>').join('');
  return `<section class="deployment-choice" data-deployment-choice="true"` +
    ` data-deployment-key="${esc(projected.key)}">` +
    `<p class="deployment-lead">${esc(projected.lead)}</p>` +
    `<ul class="deployment-options">${options}</ul></section>`;
}

const isDeployReceipt = entry => Boolean(entry && typeof entry === 'object' &&
  entry.source === 'story' && entry.kind === 'deploy' && entry.data &&
  typeof entry.data.key === 'string' && DEPLOY_PICKS.includes(entry.data.pick));
const isDeployedReceipt = entry => Boolean(entry && typeof entry === 'object' &&
  entry.source === 'story' && entry.kind === 'deployed' && entry.data &&
  typeof entry.data.key === 'string' && typeof entry.data.nodeId === 'string');

function fightFacts(fight) {
  if (!fight || typeof fight !== 'object' || Array.isArray(fight)) return null;
  const scene = fight.scene && typeof fight.scene === 'object' && !Array.isArray(fight.scene)
    ? fight.scene : fight;
  const origin = scene.origin ?? fight.origin;
  const opening = origin?.opening;
  if (!opening || typeof opening !== 'object' || !COUNT(opening.block) || !COUNT(opening.energy)) return null;
  const combat = scene.combat ?? fight.combat;
  const player = combat?.player;
  return {
    kind: scene.kind ?? fight.kind ?? null,
    nodeId: typeof origin.nodeId === 'string' ? origin.nodeId : null,
    opening: { block: opening.block, energy: opening.energy },
    turn: Number.isInteger(combat?.turn) ? combat.turn : null,
    stats: player && COUNT(player.block) && COUNT(player.energy)
      ? { block: player.block, energy: player.energy } : null,
  };
}

// Null unless this exact arming fired on a fresh combat start: matching key,
// matching fight node, turn 1, and a non-zero pick-specific opening delta.
export function detectDeploymentTrigger({
  deployment = null, receipts = [], receipt = null, fight = null,
  host = 'story', replay = false, triggered = false, presented = false, locale = 'en',
} = {}) {
  localeOf(locale); hostOf(host);
  if (!Array.isArray(receipts)) throw new TypeError('Invalid deployment receipts');
  if (host !== 'story' || replay || triggered || presented) return null;
  if (!deployment || typeof deployment !== 'object' || Array.isArray(deployment)) return null;
  const node = keyNode(deployment.key);
  if (!node || !DEPLOY_PICKS.includes(deployment.pick)) return null;
  const facts = fightFacts(fight);
  if (!facts || (facts.kind != null && facts.kind !== 'fight')) return null;
  // Turn 2, a rebuilt settled fight and every later fight are never fresh.
  if (facts.turn != null && facts.turn !== 1) return null;
  const fired = (receipt ? [receipt, ...receipts] : receipts)
    .filter(entry => isDeployedReceipt(entry) && entry.data.key === deployment.key);
  if (!fired.length) return null;
  const nodes = new Set(fired.map(entry => entry.data.nodeId));
  if (nodes.size !== 1) return null;
  const nodeId = fired[0].data.nodeId;
  if (facts.nodeId != null && facts.nodeId !== nodeId) return null;
  const { opening } = facts;
  // A zero pick-specific delta proves the opening was not consumed here.
  if (deployment.pick === 'block' ? opening.block <= 0 : opening.energy <= 0) return null;
  const stats = facts.stats ? { ...facts.stats } : null;
  const title = pickTitle(deployment.pick, locale);
  const line = stats
    ? t(locale, [`${title} · 格挡 ${stats.block} · 能量 ${stats.energy}`,
      `${title} · Block ${stats.block} · Energy ${stats.energy}`])
    : t(locale, [`${title} · 开场 +${opening.block} 格挡 / +${opening.energy} 能量`,
      `${title} · Opening +${opening.block} Block / +${opening.energy} Energy`]);
  const cue = deepFreeze({ id: DEPLOY_CUE, delayMs: 0, once: true });
  return deepFreeze({
    kind: 'deployment-trigger', triggered: true, locale,
    key: deployment.key, pick: deployment.pick, nodeId,
    opening: { block: opening.block, energy: opening.energy }, stats,
    title, label: t(locale, COPY.trigger), line, cue, cues: [cue],
  });
}

export function renderDeploymentTrigger(trigger) {
  if (!trigger) return '';
  const projected = trigger.triggered === true && trigger.kind === 'deployment-trigger'
    ? trigger : detectDeploymentTrigger(trigger);
  if (!projected) return '';
  const stats = projected.stats
    ? ` data-deployment-block="${projected.stats.block}" data-deployment-energy="${projected.stats.energy}"` : '';
  return `<section class="deployment-trigger" role="status" data-deployment-triggered="true"` +
    ` data-deployment-pick="${esc(projected.pick)}" data-deployment-key="${esc(projected.key)}"` +
    ` data-deployment-node="${esc(projected.nodeId)}"` +
    ` data-deployment-opening-block="${projected.opening.block}"` +
    ` data-deployment-opening-energy="${projected.opening.energy}"${stats}` +
    ` data-deployment-cue="${DEPLOY_CUE}" data-deployment-cue-once="true">` +
    `<span class="deployment-trigger-label">${esc(projected.label)}</span>` +
    `<span class="deployment-trigger-line">${esc(projected.line)}</span></section>`;
}

// An explicit null deployment means the engine consumed it: never revive a
// badge. A receipt is only consulted when the persisted field is absent.
export function renderDeploymentBadge({
  deployment, meta = null, receipt = null, receipts = [], triggered = false, locale = 'en',
} = {}) {
  localeOf(locale);
  if (triggered) return '';
  let armed = deployment;
  if (armed === undefined && meta && typeof meta === 'object' && Object.hasOwn(meta, 'deployment')) {
    armed = meta.deployment;
  }
  if (armed === null) return '';
  if (armed === undefined) {
    const list = Array.isArray(receipts) ? receipts : [];
    const found = (receipt ? [receipt, ...list] : list).find(isDeployReceipt);
    armed = found ? found.data : null;
  }
  if (!armed || typeof armed !== 'object' || Array.isArray(armed) ||
      !keyNode(armed.key) || !DEPLOY_PICKS.includes(armed.pick)) return '';
  return `<span class="deployment-badge" data-deployment-badge="true" data-deployment-state="armed"` +
    ` data-deployment-pick="${esc(armed.pick)}" data-deployment-key="${esc(armed.key)}">` +
    `<span class="deployment-badge-label">${esc(t(locale, COPY.badge))}</span>` +
    `<span class="deployment-badge-pick">${esc(pickTitle(armed.pick, locale))}</span>` +
    `<span class="deployment-badge-note">${esc(t(locale, COPY.badgeNote))}</span></span>`;
}
