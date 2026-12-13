import { canEmbark, classifyCardInstance } from '../engine/job-policy.js';

const empty = Object.freeze([]);
const memories = new WeakMap();
const main = leg => leg?.routeKind === 'chronicle' && !leg.peaceful && !leg.transit && /^tower:2[1-9]$/.test(leg.depthId);
const endings = {
  'tower:23': [1, 'bardin', 'kiln-order', 'kiln-supply'],
  'tower:26': [2, 'ilen', 'tide-gate', 'tide-ferry'],
  'tower:29': [3, 'lim', 'bell-watch', 'bell-answer'],
};

// The journal returns the original state only after checking the replay. Never
// look up by stamp: a rejected replay or a competing writer can have the same one.
export function readKeepsakes(state) {
  return memories.get(state)?.keepsakes ?? empty;
}

function witnessPlay(plays, before, cmd, after, sealing) {
  const leg = before.actor.activeLeg;
  if (cmd.type !== 'PLAY_CARD' || !main(leg) || leg.scene.kind !== 'fight') return;
  const { scene, jobId: job } = leg;
  const hand = scene.combat.hand.find(card => card.id === cmd.cardInstanceId);
  const card = hand && leg.deck.find(item => item.id === hand.id && item.cardId === hand.cardId);
  const info = classifyCardInstance(card);
  if (!['starter', 'ordinary'].includes(info?.role) || !canEmbark(job, card, { core: true })) return;

  const { id, cardId, upgraded, forgeRank } = card;
  const count = (plays.get(cardId)?.count ?? 0) + 1;
  if ((before.meta.plays[cardId] ?? 0) !== count - 1 || (!sealing && after.meta.plays[cardId] !== count) ||
      typeof upgraded !== 'boolean' || hand.upgraded !== upgraded || hand.forgeRank !== forgeRank) return;

  // Keep the last actual print, never promote a temporary temper to a permanent +.
  const { player } = scene.combat;
  const kindOnly = !!(scene.tower.temperUpgrades.includes(id) || player.statuses['blood-cost'] ||
    (info.def.heavy && player.energy < info.def.cost) || info.def.masterwork ||
    (info.def.hpLossScale && scene.tower.hpLossCount));
  plays.set(cardId, Object.freeze({ id, cardId, upgraded, forgeRank, job, revision: before.revision, kindOnly, count }));
}

function sameSite(attempt, leg) {
  if (!attempt || !leg || attempt.legId !== leg.legId || attempt.depthId !== leg.depthId) return false;
  const { scene } = leg;
  if (scene.r !== attempt.r || scene.col !== attempt.col) return false;
  if (scene.kind === 'fight') return attempt.choice === 'duel-win' && scene.origin.nodeId === attempt.nodeId;
  return scene.kind === 'clear' && scene.outcome === attempt.choice && scene.nodeId === attempt.nodeId;
}

function endpoint(previous, leg, cmd, next) {
  if (!main(leg) || !endings[leg.depthId]) return null;
  if (leg.scene.kind !== 'endpoint') {
    return sameSite(previous, leg) && (!next || sameSite(previous, next)) ? previous : null;
  }
  if (cmd.type !== 'VERB') return null;
  const { legId, depthId, scene: { r, col } } = leg;
  if (cmd.verbId === 'deliver') {
    const delivery = { legId, depthId, r, col, choice: 'deliver', nodeId: next?.scene.nodeId };
    return !next || sameSite(delivery, next) ? delivery : null;
  }
  if (!['duel', 'attack'].includes(cmd.verbId) || next?.scene.kind !== 'fight') return null;
  const { nodeId, targetId } = next.scene.origin;
  const duel = { legId, depthId, r, col, choice: 'duel-win', nodeId };
  return nodeId && targetId === cmd.entityId && sameSite(duel, next) ? duel : null;
}

function seal(leg, state, receipts, attempt, plays) {
  if (!main(leg) || !endings[leg.depthId]) return null;
  const [act, personId, duel, delivery] = endings[leg.depthId];
  const letter = state.meta.letters.at(-1);
  const { cardId, changeId, outcome } = letter;
  const letters = receipts.filter(r => r.source === 'story' && r.kind === 'letter');
  const close = receipts.find(r => r.source === 'tower' && r.kind === 'return')?.data;
  if (state.actor.activeLeg || close?.legId !== leg.legId || close.reason !== outcome ||
      !['duel-win', 'deliver'].includes(outcome) || changeId !== (outcome === 'deliver' ? delivery : duel) ||
      letter.act !== act || state.meta.letters.length !== act || letter.personId !== personId || typeof cardId !== 'string' || !cardId ||
      letters.length !== 1 || !['act', 'personId', 'cardId', 'changeId', 'outcome'].every(
        key => letters[0].data[key] === letter[key])) return null;
  const choice = attempt?.choice === outcome ? outcome : null;
  return Object.freeze({ letter: Object.freeze({ act, personId, cardId, changeId, outcome }),
    choice, played: plays.get(cardId) ?? null, changeId });
}

function witness(before, cmd, { state, receipts }) {
  const prior = memories.get(before);
  if (!prior || !Object.isFrozen(cmd) || !Object.isFrozen(state) || cmd.revision !== before.revision ||
      cmd.campaignId !== before.campaignId || state.revision !== before.revision + 1 ||
      state.campaignId !== before.campaignId) return;
  const plays = new Map(prior.plays);
  const added = state.meta.letters.length - before.meta.letters.length;
  witnessPlay(plays, before, cmd, state, added === 1);
  const leg = before.actor.activeLeg;
  const attempt = endpoint(prior.attempt, leg, cmd, state.actor.activeLeg);
  let { keepsakes } = prior;
  if (added) {
    if (added !== 1 || state.meta.letters.length > 3 || Object.keys(state.meta.plays).length) return;
    const record = seal(leg, state, receipts, attempt, plays);
    if (record) keepsakes = Object.freeze([...keepsakes, record]);
    plays.clear();
  }
  memories.set(state, { plays, keepsakes, attempt: added || !state.actor.activeLeg ? null : attempt });
}

export function withArcMemory(api) {
  return Object.freeze({
    ...api,
    createArc(...args) {
      const state = api.createArc(...args);
      // begin/restore supply a frozen canonical init. Ignore ad hoc mutable inputs.
      try {
        if (Object.isFrozen(args[0]) && Object.isFrozen(state) && state.revision === 0) {
          memories.set(state, { plays: new Map(), keepsakes: empty, attempt: null });
        }
      } catch { /* No usable witness for this branch. */ }
      return state;
    },
    stepArc(...args) {
      const result = api.stepArc(...args);
      try { witness(args[0], args[1], result); }
      catch { /* Optional farewell evidence must never interrupt a valid command. */ }
      return result;
    },
  });
}
