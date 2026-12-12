import { resolveCardDefinition } from './effects.js';
import { canEmbark, classifyCardInstance, storyCardDefinition } from './job-policy.js';
import { array, check, shape } from './types.js';
import { HAMLET_TRACKS } from '../worlds/hamlet-rules.js';
import { isMasterworkCard, TOWER_DEPTHS } from '../worlds/tower-catalog.js';

const need = (ok, reason = 'invalidLegacy') => check(ok, 'arc custody', reason);
const delta = (patch = {}, receipts = []) => ({ patch, effects: [], receipts });
const receipt = (kind, data) => ({ source: 'custody', kind, data });
const unique = ids => new Set(ids).size === ids.length;
const ids = cards => cards.map(card => card.id);
const nextFloor = from => TOWER_DEPTHS[`tower:${TOWER_DEPTHS[from]?.floor + 1}`]?.depthId ?? null;
const clear = reason => reason === 'deliver' || reason === 'duel-win';
const ordinary = (job, card) => classifyCardInstance(card)?.role === 'ordinary' && canEmbark(job, card);
const starter = card => card.cardId === 'strike' || card.cardId === 'defend';
const copyPairs = pairs => pairs.map(({ id, slotId }) => ({ id, slotId }));

function verifyOriginals(base, cards) {
  need(unique([...ids(base.core), ...ids(cards)]));
  need(unique(cards.filter(card => isMasterworkCard(card.cardId)).map(card => card.cardId)));
}

// Join once from persisted state. Pass the joined result of the transaction
// to custodyAfter, then split using the merged before/after meta patches.
// In particular a release leaves the originals exactly where Tower settled them.
export function joinHeld({ actor, meta }) {
  const vaultCards = [...actor.base.vaultCards, ...meta.held];
  verifyOriginals(actor.base, vaultCards);
  return { ...actor, base: { ...actor.base, vaultCards } };
}

export function splitHeld({ meta }, actor) {
  const { base } = actor;
  verifyOriginals(base, base.vaultCards);
  const locked = new Set(ids(meta.held));
  need(locked.size === meta.held.length);
  const held = base.vaultCards.filter(card => locked.has(card.id));
  const vaultCards = base.vaultCards.filter(card => !locked.has(card.id));
  const pairs = meta.pairs.filter(pair => held.some(card => card.id === pair.id));
  return { actor: { ...actor, base: { ...base, vaultCards } }, held, pairs };
}

function checkDestination({ meta, actor }, routeKind, depthId) {
  need(meta.pending?.kind !== 'legacy', 'pendingChoice');
  if (meta.act !== null) {
    need(actor.equippedJobId === meta.job && routeKind === 'chronicle' && depthId === meta.nextDepth &&
      TOWER_DEPTHS[depthId]?.act === meta.act, 'wrongScene');
  } else if (routeKind === 'chronicle' && TOWER_DEPTHS[depthId]?.act && depthId !== meta.nextDepth) {
    // Completed floors remain available for peaceful visits between acts.
    need(actor.milestones.some(seal => seal.depthId === depthId), 'wrongScene');
  }
}

function validatePairs(pairs, job, cards, slots) {
  array(pairs, 'invalidLegacy', 0, 2);
  need(Object.getPrototypeOf(pairs) === Array.prototype && Reflect.ownKeys(pairs).length === pairs.length + 1);
  for (const pair of pairs) {
    shape(pair, ['id', 'slotId'], [], 'invalidLegacy');
    need(Object.getPrototypeOf(pair) === Object.prototype);
    need(ordinary(job, cards.find(card => card.id === pair.id)));
    need(slots.some(card => card.id === pair.slotId && starter(card)));
  }
  need(unique(ids(pairs)) && unique(pairs.map(pair => pair.slotId)));
}

// Match checkoutLoadoutLoans' positive enemy damage test on the replaced faces.
function damages(card) {
  const def = resolveCardDefinition(storyCardDefinition(card.cardId), card.upgraded);
  return def.effects.some(effect => effect.amount > 0 &&
    (effect.target === 'all-enemies' || (effect.target !== 'self' && ['single-enemy', 'all-enemies'].includes(def.targetMode) &&
      (effect.target === 'target' || effect.type === 'attack'))) &&
    (effect.type === 'attack' || effect.type === 'status' && effect.status === 'poison'));
}

function keepsDamage(core, cards, pairs) {
  return !pairs.length || pairs.some(pair => damages(cards.find(card => card.id === pair.id))) ||
    core.some(card => !pairs.some(pair => pair.slotId === card.id) && damages(card)) || !core.some(damages);
}

function replaceLoans(s, tower, plan) {
  const { meta } = s;
  const { loans, depthId, routeKind } = plan;
  checkDestination(s, routeKind, depthId);
  if (routeKind !== 'chronicle' || depthId !== meta.nextDepth) return plan;
  const { upgradedStarterIds, vaultCardIds } = loans.lockedLoadout;
  const { tracks, core } = loans.base;
  need(tower.heroId === s.actor.equippedJobId && unique(loans.combatItems));
  need(!meta.held.some(card => vaultCardIds.includes(card.id)));
  need(meta.pairs.length + upgradedStarterIds.length + vaultCardIds.length <=
    HAMLET_TRACKS['card-case'].levels[tracks['card-case']], 'cardCaseCapacity');
  const slots = core.filter(card => !upgradedStarterIds.includes(card.id));
  validatePairs(meta.pairs, tower.heroId, meta.held, slots);
  const swaps = new Map(meta.pairs.map(({ id, slotId }) => [slotId, meta.held.find(card => card.id === id)]));
  let base = loans.base;
  if (depthId === 'tower:21' && tower.heroId === 'warrior') {
    need(!swaps.size);
    let kit = meta.held.find(card => card.id === meta.kitId);
    if (meta.act === null && meta.kitId === null) {
      kit = { id: `card-${base.nextId}`, cardId: 'twin-cut', upgraded: false };
      need(Number.isSafeInteger(base.nextId + 1));
      base = { ...base, nextId: base.nextId + 1, vaultCards: [...base.vaultCards, kit] };
    }
    if (kit) {
      const slot = slots.find(card => card.cardId === 'strike');
      need(slot && kit.cardId === 'twin-cut');
      swaps.set(slot.id, kit);
    }
  }
  if (!swaps.size) return plan;
  verifyOriginals(base, base.vaultCards);
  const deck = loans.deck.map(card => swaps.has(card.id) ? { ...swaps.get(card.id) } : card);
  const cardIds = loans.ownedLoans.cardIds.map(id => swaps.get(id)?.id ?? id);
  need(unique(ids(deck)) && unique(cardIds) && [...swaps.values()].every(card => cardIds.includes(card.id)));
  const playable = deck.filter(card => cardIds.includes(card.id) || classifyCardInstance(card)?.role === 'training');
  need(playable.length >= 5 && playable.some(damages));
  const ownedLoans = { ...loans.ownedLoans, cardIds };
  return { ...plan, loans: { ...loans, base, deck, ownedLoans, entry: { ...loans.entry, ownedLoans } } };
}

export const custodyPorts = s => ({ loans: (tower, plan) => replaceLoans(s, tower, plan) });

function choices(s) {
  const { pending, job } = s.meta;
  const { core, vaultCards } = joinHeld(s).base;
  const cards = pending.ids.map(id => vaultCards.find(card => card.id === id)).filter(card => ordinary(job, card));
  const slots = core.filter(card => starter(card) && pending.slots.includes(card.id));
  return { cards, slots };
}

export function custodyBefore({ state: s, intent }) {
  const { actor, meta } = s;
  const { pending, act, job } = meta;
  if (act !== null) need(job === actor.equippedJobId && intent.type !== 'SWITCH_JOB', 'wrongScene');
  if (intent.type === 'ARC' && intent.op === 'legacy') {
    need(pending?.kind === 'legacy' && !actor.activeLeg && act !== null && pending.to === meta.nextDepth &&
      nextFloor(pending.from) === pending.to && TOWER_DEPTHS[pending.from]?.act === act && TOWER_DEPTHS[pending.to]?.act === act);
    const { cards, slots } = choices(s);
    validatePairs(intent.pairs, job, cards, slots);
    need(keepsDamage(actor.base.core, cards, intent.pairs));
    const pairs = copyPairs(intent.pairs);
    const held = [...meta.held, ...actor.base.vaultCards.filter(card => pairs.some(pair => pair.id === card.id))];
    return delta({ held, pairs }, [receipt('hold', { act, pairs: copyPairs(pairs) })]);
  }
  need(pending?.kind !== 'legacy', 'pendingChoice');
  if (intent.type === 'VERB') {
    const { verbId, entityId, selection } = intent;
    if (verbId === 'embark') {
      checkDestination(s, selection?.routeKind ?? 'chronicle', entityId);
      need(!meta.held.some(card => selection?.loadout?.vaultCardIds?.includes(card.id)));
    }
    if (verbId === 'salvage-card') need(!meta.held.some(card => card.id === entityId));
    if (act !== null) need(verbId !== 'next-floor' && verbId !== 'switch-job', 'wrongScene');
  }
  return delta();
}

export function custodyAfter({ before, actor, entries }) {
  const { state: s } = before;
  const { meta } = s;
  const leg = s.actor.activeLeg;
  const opened = actor.activeLeg;
  if (!leg && opened?.routeKind === 'chronicle' && !opened.peaceful && !opened.transit && TOWER_DEPTHS[opened.depthId]?.act) {
    checkDestination(s, opened.routeKind, opened.depthId);
    need(opened.depthId === meta.nextDepth);
    const job = actor.equippedJobId;
    const patch = { act: TOWER_DEPTHS[opened.depthId].act, job, nextDepth: opened.depthId };
    if (opened.depthId === 'tower:21' && job === 'warrior' && meta.act === null && meta.kitId === null) {
      const id = `card-${s.actor.base.nextId}`;
      const kit = actor.base.vaultCards.find(card => card.id === id);
      const slot = actor.base.core[opened.ownedLoans.cardIds.indexOf(id)];
      need(kit?.cardId === 'twin-cut' && slot?.cardId === 'strike');
      return delta({ ...patch, kitId: id, held: [...meta.held, kit] }, [receipt('kit', { id, slotId: slot.id })]);
    }
    return delta(patch);
  }
  const returns = entries.filter(entry => entry.kind === 'return');
  need(returns.length <= 1 && (!returns.length || leg && !opened && returns[0].legId === leg.legId));
  if (!leg || meta.act === null) return delta();
  need(leg.routeKind === 'chronicle' && leg.depthId === meta.nextDepth && leg.jobId === meta.job);
  if (opened && !entries.some(entry => entry.kind === 'consume')) return delta();
  const { held, pairs } = splitHeld(s, actor);
  const consumed = meta.held.filter(card => !held.some(other => other.id === card.id));
  need(consumed.every(card => entries.some(entry => entry.kind === 'consume' &&
    entry.consumed.some(item => item.kind === 'card' && item.id === card.id))));
  const receipts = consumed.map(({ id }) => receipt('consume', { id }));
  const patch = consumed.length ? { held, pairs } : {};
  if (opened) return delta(patch, receipts);
  const [closed] = returns;
  need(closed && actor.lastReturn?.legId === leg.legId && actor.lastReturn.reason === closed.reason);
  if (!clear(closed.reason)) return delta(patch, receipts);
  const nextDepth = nextFloor(leg.depthId);
  if (TOWER_DEPTHS[nextDepth]?.act === meta.act) return delta({ ...patch, nextDepth, pairs: [] }, receipts);
  receipts.push(receipt('release', { act: meta.act, ids: ids(held) }));
  return delta({ act: null, job: null, nextDepth, held: [], pairs: [], kitId: null }, receipts);
}

// lastClose is a single-step witness from K, never a milestone or a command.
export function custodyPending(s, tower, lastClose) {
  const { act, job, nextDepth } = s.meta;
  if (!lastClose || !act || tower.activeLeg || !clear(lastClose.reason)) return null;
  const { from, to, reason, deckIds, finalId } = lastClose;
  if (TOWER_DEPTHS[from]?.act !== act || TOWER_DEPTHS[to]?.act !== act || nextFloor(from) !== to ||
      nextDepth !== to || tower.lastReturn?.reason !== reason) return null;
  const { vaultCards, core } = joinHeld(s).base;
  const candidates = new Set(deckIds);
  // Tower settles a claimed terminal draft last, after every earlier spoil.
  const { keptIds, legId } = tower.lastReturn;
  if (reason === 'duel-win' && finalId !== null && keptIds.at(-1)?.startsWith(`${legId}:draft:`) &&
      s.actor.base.vaultCards.at(-1)?.id === finalId) candidates.add(finalId);
  const cards = vaultCards.filter(card => candidates.has(card.id) && ordinary(job, card));
  return { kind: 'legacy', from, to, ids: ids(cards), slots: ids(core.filter(starter)) };
}

const face = ({ id, cardId, upgraded, forgeRank = 0 }) => ({ id, cardId, upgraded, forgeRank });

export function legacyView(s) {
  if (s.meta.pending?.kind === 'legacy') {
    const { cards, slots } = choices(s);
    const pairs = [];
    for (const { id } of cards) {
      const slot = slots.find(slot => !pairs.some(pair => pair.slotId === slot.id) &&
        keepsDamage(s.actor.base.core, cards, [...pairs, { id, slotId: slot.id }]));
      if (slot) pairs.push({ id, slotId: slot.id });
      if (pairs.length === 2) break;
    }
    return { cards: cards.map(face), slots: slots.map(face), pairs };
  }
  return { cards: s.meta.held.map(face), slots: s.actor.base.core.filter(starter).map(face), pairs: copyPairs(s.meta.pairs) };
}
