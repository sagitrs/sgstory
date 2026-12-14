import { DWARVEN_VEIN_DIG_V2 } from './dwarven-vein-dig.js';
import { G2c, resolveCupVersion } from './cup-version.js';
import { resolveCardDefinition } from './effects.js';
import { canAcquire, canEmbark, canOffer, classifyCard, classifyCardInstance, storyCardDefinition } from './job-policy.js';
import { towerMap, towerMinigameEntry, towerReachable } from './tower-run.js';
import { check, shape } from './types.js';
import { towerRelicDefinition } from '../worlds/tower-catalog.js';

const need = (ok, reason) => check(ok, 'arc story', reason);
const receipt = (kind, data) => ({ source: 'story', kind, data });
const delta = (patch = {}, receipts = []) => ({ patch, effects: [], receipts });
const main = leg => leg?.routeKind === 'chronicle' && !leg.peaceful && !leg.transit && /^tower:2[1-9]$/.test(leg.depthId);
const first = leg => main(leg) && leg.depthId === 'tower:21' && leg.routeId === 'kiln:year0';
const belly = leg => main(leg) && leg.depthId === 'tower:22' && ['kiln:year10', 'kiln:rebel1'].includes(leg.routeId);
const cleared = reason => ['duel-win', 'deliver'].includes(reason);
const ending = {
  'tower:23': [1, 'bardin', 'kiln-order', 'kiln-supply'],
  'tower:26': [2, 'ilen', 'tide-gate', 'tide-ferry'],
  'tower:29': [3, 'lim', 'bell-watch', 'bell-answer'],
};

function floor({ activeLeg }, deal) {
  if (!first(activeLeg)) return deal;
  const target = deal.rows[2][0];
  const source = deal.rows.flat().find(node => node.event?.id === 'patchwork-repairman');
  need(source && target.type === 'event', 'missing repairman door');
  if (source === target) return deal;
  const swap = node => {
    const other = node === target ? source : node === source ? target : null;
    return other ? { ...node, event: other.event, card: other.card } : node;
  };
  return { ...deal, rows: deal.rows.map(row => row.map(swap)) };
}

function profile(deck) {
  const cards = deck.flatMap(card => {
    const def = storyCardDefinition(card.cardId);
    return def ? [resolveCardDefinition(def, card.upgraded)] : [];
  });
  const effects = cards.flatMap(card => card.effects ?? []);
  const hammers = cards.filter(card => card.temper).length;
  return {
    has: type => effects.some(e => e.type === type || e.status === type),
    multi: effects.some(e => e.type === 'attack' && e.hits > 1),
    temper: hammers > 0,
    temperTarget: deck.some(card => {
      const def = storyCardDefinition(card.cardId);
      return def?.masterwork || (!card.temporary && !card.upgraded && def?.upgrade && (!def.temper || hammers > 1));
    }),
    costly: cards.some(card => card.cost >= 2),
    cheap: cards.some(card => card.cost <= 1),
  };
}

function draft({ activeLeg: leg, heroId }, node, ids) {
  if (!main(leg) || node.r !== 1) return ids;
  const deck = profile(leg.deck);
  const id = heroId === 'warrior' ? (first(leg) || deck.multi ? 'grit' : 'twin-cut') :
    (!first(leg) && deck.has('poison') && !deck.has('weak') ? 'leg-sweep' : 'venom-blade');
  const source = { kind: 'draft', worldId: node.world };
  const def = storyCardDefinition(id);
  need(canOffer(heroId, source, def) && canAcquire(heroId, source, def), 'invalidJobGrant');
  // All four replacements are light class cards. Keep both local/defensive slots intact.
  return ids.includes(id) ? ids : [id, ...ids.slice(1)];
}

function originals(meta, leg) {
  return meta.pairs.map(pair => pair.id).filter(id => {
    const card = leg.deck.find(item => item.id === id);
    return meta.held.some(item => item.id === id && item.cardId === card?.cardId) &&
      classifyCardInstance(card)?.role === 'ordinary' && canEmbark(leg.jobId, card);
  });
}

export function storyPorts({ meta, actor, schema, rules }) {
  const active = actor?.activeLeg;
  const ports = { floor, draft, opening({ activeLeg: leg }) {
    const pick = belly(leg) ? meta.deployment?.pick : null;
    const id = meta.flags.refitId;
    return { block: pick === 'block' ? 6 : 0, energy: pick === 'energy' ? 1 : 0,
      refitId: belly(leg) && id && originals(meta, leg).includes(id) ? id : null };
  } };
  if (rules === 'arc/2' && main(active) && active.depthId === 'tower:21') {
    const { cupGameId, toleranceXP: xpStart } = meta;
    need(first(active) && active.world === 'kiln' && Number.isInteger(xpStart) && xpStart >= 0 && xpStart <= 100,
      'cupVersionConflict');
    const pair = resolveCupVersion({ host: 'story', rules: { schema, rules, cupGameId }, opening: null, sourceId: active.routeId });
    ports.rules = rules;
    ports.cup = Object.freeze({ ...pair, xpStart });
  }
  return ports;
}

const ore = entry => entry?.gameId === DWARVEN_VEIN_DIG_V2 && ['gold-vein', 'minor-ore'].includes(entry.outcome);
const digKey = (leg, nodeId) => [leg.routeKey, nodeId, DWARVEN_VEIN_DIG_V2].join('/');

// The completed row retains the public settlement. Only the fresh audit entry
// arms the notice, so recalling before a choice cannot revive it on re-entry.
function deploymentKey(meta, tower) {
  const leg = tower.activeLeg;
  if (!belly(leg) || meta.notice !== 'deploy' || meta.deployment) return null;
  const row = tower.chronicleLedger.routes[leg.routeKey].rows.at(-1);
  if (row?.r !== 6 || !row.done || row.receipt?.[0] !== 'minigame' || !ore(row.receipt[1])) return null;
  const key = digKey(leg, towerMap(tower)[5][row.col].id);
  return meta.spent.includes(key) ? null : key;
}

function recognize(meta, leg) {
  return belly(leg) && leg.scene.kind === 'junction' && meta.flags.helpedBardin && !meta.flags.refitDone;
}

export function storyPending({ meta }, tower, lastClose) {
  const letter = meta.letters.at(-1);
  if (!tower.activeLeg && letter && meta.notice === letter.changeId &&
      (!lastClose || ending[lastClose.from]?.[0] === letter.act && lastClose.reason === letter.outcome)) {
    return { kind: 'letter', act: letter.act };
  }
  const key = deploymentKey(meta, tower);
  if (key) return { kind: 'deploy', key };
  if (recognize(meta, tower.activeLeg)) {
    const ids = originals(meta, tower.activeLeg);
    if (ids.length) return { kind: 'refit', ids };
  }
  return null;
}

export function storyBefore({ state: { meta }, tower, intent }) {
  need(['VERB', 'PLAY_CARD', 'END_TURN', 'RETURN', 'SWITCH_JOB', 'ARC'].includes(intent.type), 'unknown command');
  if (intent.verbId === 'mg-start' && intent.entityId === DWARVEN_VEIN_DIG_V2) {
    need(towerMinigameEntry(tower) === DWARVEN_VEIN_DIG_V2, 'wrongScene');
  }
  if (intent.type !== 'ARC' || ['contract', 'guard', 'smith', 'work', 'legacy'].includes(intent.op)) return delta();
  const { pending } = meta;
  const field = { refit: 'id', deploy: 'pick', letter: 'act' }[intent.op];
  need(typeof field === 'string' && pending?.kind === intent.op, 'pendingChoice');
  shape(intent, ['type', 'op', field], [], 'story choice');
  const current = storyPending({ meta }, tower, null);
  need(current?.kind === intent.op, 'alreadyUsed');
  if (intent.op === 'refit') {
    const { id } = intent;
    need(id === null || pending.ids.includes(id) && current.ids.includes(id), 'invalidLegacy');
    return delta({ flags: { ...meta.flags, refitDone: true, refitId: id }, notice: id ? 'refit' : null },
      [receipt('refit', { id })]);
  }
  if (intent.op === 'deploy') {
    const { pick } = intent;
    need(current.key === pending.key && ['block', 'energy'].includes(pick), 'invalid deployment');
    const deployment = { key: current.key, pick };
    return delta({ deployment, spent: [...meta.spent, current.key], notice: 'deploy-' + pick },
      [receipt('deploy', deployment)]);
  }
  need(intent.act === pending.act && current.act === intent.act, 'wrongScene');
  return delta({ notice: null });
}

function paidHelp(leg, next, intent, entries) {
  const ids = intent.selection?.upgrade;
  return first(leg) && leg.scene.kind === 'event' && leg.scene.r === 3 && leg.scene.col === 0 &&
    intent.verbId === 'lend-a-hand' && intent.entityId === 'bardin' && Array.isArray(ids) && ids.length === 1 &&
    next?.hp === leg.hp - 7 && entries.some(entry => {
      const change = entry.kind === 'loot' ? entry.spoil : entry;
      return ['upgrade', 'upgradeDelta', 'forge'].includes(change.kind) && change.instanceId === ids[0] &&
        change.sourceKind === 'event';
    });
}

function signature(plays, job) {
  const legal = Object.keys(plays).filter(id => {
    const info = classifyCard({ id });
    const source = info?.role === 'starter' ? { kind: 'starter' } : { kind: 'draft', worldId: info?.worldId };
    return plays[id] > 0 && canAcquire(job, source, info?.def);
  });
  return legal.sort((a, b) => plays[b] - plays[a] || (a < b ? -1 : 1))[0] ??
    (job === 'warrior' ? 'breaching-blow' : 'neutralize');
}

function foldCupXP({ state, tower, node }, entries, patch) {
  const leg = tower.activeLeg;
  if (state.rules !== 'arc/2' || !first(leg) || leg.scene.kind !== 'minigame' || leg.scene.gameId !== G2c) return;
  const audits = entries.filter(e => e.kind === 'minigame');
  if (!audits.length) return;
  const [audit] = audits;
  const { xpStart, xpGain, xpEnd, playerTipsy, outcome } = audit;
  need(audits.length === 1 && audit.revision === state.revision + 1 && audit.legId === leg.legId &&
    audit.gameId === G2c && state.meta.cupGameId === G2c && node && audit.sourceNodeId === node.id &&
    audit.r === 6 && leg.scene.r === 6 && audit.col === leg.scene.col &&
    ['win', 'draw', 'passout', 'points-loss', 'forfeit'].includes(outcome) &&
    xpStart === state.meta.toleranceXP && xpStart === leg.scene.view.xpStart &&
    Number.isInteger(xpStart) && xpStart >= 0 && xpStart <= 100 && Number.isSafeInteger(playerTipsy) && playerTipsy >= 0 &&
    xpGain === (outcome === 'forfeit' ? 0 : Math.min(100 - xpStart, playerTipsy)) && xpEnd === xpStart + xpGain,
    'invalid cup settlement');
  patch.toleranceXP = xpEnd;
}

export function storyAfter({ before, actor, entries }) {
  const { state: { meta }, tower, intent, node } = before;
  const leg = tower.activeLeg, next = actor.activeLeg;
  const patch = {}, receipts = [];
  foldCupXP(before, entries, patch);
  const gains = entries.flatMap(({ kind, spoil }) => kind === 'loot' && ['relic', 'keepsake'].includes(spoil.kind) &&
    towerRelicDefinition(spoil.relicId) ? [spoil.relicId] : []);
  const inline = (meta.notice || meta.gains.length) && intent.verbId === 'select-node' && main(leg) && towerReachable(tower).length === 1;
  if (gains.length) patch.gains = [...new Set(gains)];
  else if (meta.gains.length && !inline) patch.gains = [];
  if (meta.notice && intent.type !== 'ARC' && !inline) patch.notice = null;
  if (!leg && recognize(meta, next) && !originals(meta, next).length) {
    patch.flags = { ...meta.flags, refitDone: true };
    patch.notice = 'recognition';
  }
  if (!main(leg)) return delta(patch);
  const close = !next && entries.find(e => e.kind === 'return' && e.legId === leg.legId);
  const clear = close && cleared(close.reason);
  if (!meta.flags.helpedBardin && paidHelp(leg, next, intent, entries)) {
    patch.flags = { ...meta.flags, helpedBardin: true };
    patch.notice = 'help';
    receipts.push(receipt('help', { personId: 'bardin' }));
  }
  if (belly(leg)) {
    const { refitId } = meta.flags;
    if (refitId && (clear || next && !next.deck.some(card => card.id === refitId) || close?.consumedIds?.includes(refitId))) {
      patch.flags = { ...meta.flags, refitId: null };
    }
    const dig = entries.find(e => e.kind === 'minigame' && ore(e));
    if (next && dig && leg.scene.kind === 'minigame' && leg.scene.gameId === dig.gameId &&
        dig.sourceNodeId === node?.id && !meta.spent.includes(digKey(leg, node.id))) patch.notice = 'deploy';
    if (meta.deployment && leg.scene.kind !== 'fight' && next?.scene.kind === 'fight' && next.scene.origin.opening) {
      patch.deployment = null;
      receipts.push(receipt('deployed', { key: meta.deployment.key, nodeId: next.scene.origin.nodeId }));
    } else if (!next && meta.deployment) patch.deployment = null;
  }
  if (next?.scene.kind === 'reward' && next.scene.r === 1 && entries.some(e => e.kind === 'win')) {
    patch.notice = 'synergy-' + leg.jobId;
  }
  if (intent.type === 'PLAY_CARD') {
    const card = leg.deck.find(item => item.id === intent.cardInstanceId);
    if (card && ['ordinary', 'starter'].includes(classifyCardInstance(card)?.role) && canEmbark(leg.jobId, card, { core: true })) {
      patch.plays = { ...meta.plays, [card.cardId]: (meta.plays[card.cardId] ?? 0) + 1 };
    }
  }
  if (clear && ending[leg.depthId]) {
    const [act, personId, duel, supply] = ending[leg.depthId];
    need(!meta.letters.some(l => l.act === act), 'alreadyUsed');
    const changeId = close.reason === 'duel-win' ? duel : supply;
    const letter = { act, personId, cardId: signature(patch.plays ?? meta.plays, leg.jobId), changeId, outcome: close.reason };
    Object.assign(patch, { letters: [...meta.letters, letter], plays: {}, notice: changeId });
    receipts.push(receipt('letter', letter));
  }
  return delta(patch, receipts);
}

function guidance(def, deck) {
  const effects = Object.values(def.hooks).flat();
  const has = type => effects.some(e => e.type === type || e.status === type);
  if (def.id === 'fathers-cipher-box') return 'jam';
  if (def.id === 'thin-anvil-plate') {
    if (!deck.temper) return 'need-temper';
    return deck.temperTarget ? 'temper' : 'need-target';
  }
  if (def.id === 'twin-chamber-pod') return deck.has('energized') && deck.has('overload') ? 'offset' : 'need-offset';
  if (has('strength') || has('ritual') || has('morning-rite')) return deck.multi ? 'multi' : 'need-multi';
  if (has('dexterity')) return deck.has('block') ? 'block' : 'need-block';
  if (has('energy') || has('energized')) return deck.costly ? 'costly' : 'need-costly';
  if (has('draw')) return deck.cheap ? 'cheap' : 'need-cheap';
  if (has('vulnerable') || has('attack') || def.id === 'steam-clasp') return deck.has('attack') ? 'attack' : 'need-attack';
  if (has('poison') || has('thorns')) return deck.has('block') ? 'wait' : 'need-block';
  return deck.has('poison') ? 'poison' : deck.has('attack') ? 'attack' : 'need-attack';
}

export function storyRelics({ meta, actor }) {
  if (!meta.gains.length) return [];
  const leg = actor.activeLeg;
  const deck = profile(leg?.deck ?? actor.base.core);
  return meta.gains.map(id => {
    const def = towerRelicDefinition(id);
    const active = leg?.combatItems.includes(id);
    return { id, triggerKey: 'trigger-' + id, effectKey: 'effect-' + id,
      synergyKey: (active ? 'active-' : 'stored-') + guidance(def, deck) };
  });
}
