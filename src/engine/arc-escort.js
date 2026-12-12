import { ARC_ECONOMY as economy } from '../worlds/arc-economy.js';
import { DELIVERY_GOODS, MAX_ERA_INPUTS } from '../worlds/era-rules.js';
import { isTowerCardUpgradable, towerFloorPack } from '../worlds/tower-catalog.js';
import { canEmbark, classifyCardInstance } from './job-policy.js';
import { currentTowerNode } from './tower-run.js';
import { COMBAT_PHASES, shape } from './types.js';

const empty = () => ({ patch: {}, effects: [], receipts: [] });
const reject = reason => { throw new Error(reason); };
const contractFor = (s, leg) => s.meta.contracts[leg.routeKey] ?? {
  acceptedAt: null, offered: [], stamps: [], guardFight: null, builtWith: null,
  chosenUpgrades: [], smithUsed: false, workUsed: false, fulfilled: false,
};
function update(s, { routeKey }, contract, kind, data) {
  return { patch: { contracts: { ...s.meta.contracts, [routeKey]: contract } }, effects: [],
    receipts: kind ? [{ source: 'escort', kind, data: { routeKey, ...data } }] : [] };
}

const active = leg => leg?.packId && !leg.peaceful && !leg.transit && towerFloorPack(leg.packId)?.layout === 'climb11';
const main = leg => leg.routeKind === 'chronicle' && /^tower:2[1-9]$/.test(leg.depthId);
const signed = c => c.acceptedAt === 3 || c.acceptedAt === 6;
const fightKey = (leg, node) => leg.legId + '/' + node.id;
const duty = node => economy.rows.includes(node?.r) && ['normal', 'elite'].includes(node.type);
function material(leg) {
  const pack = towerFloorPack(leg.packId);
  const good = pack.freight ?? DELIVERY_GOODS[pack.world];
  if (!main(leg)) return { id: good.id, price: good.price };
  const act = Math.floor((Number(leg.depthId.split(':')[1]) - 21) / 3);
  return { id: good.id, price: economy.freight[act] };
}

// Eligibility follows the live instance in deck order. A consumed witness
// remains evidence only after the second win has been recorded.
function witness(s, tower, c) {
  const { deck, newCargo, lockedLoadout, jobId } = tower.activeLeg;
  const { upgradedStarterIds, vaultCardIds } = lockedLoadout;
  const drafts = new Set(newCargo.filter(x => x.kind === 'card' && x.sourceKind === 'draft').map(x => x.card.id));
  const pairs = s.meta.pairs.filter(pair => !upgradedStarterIds.includes(pair.slotId) &&
    tower.base.core.some(slot => slot.id === pair.slotId && ['strike', 'defend'].includes(slot.cardId)) &&
    !deck.some(card => card.id === pair.slotId));
  return deck.find(card => {
    const { id } = card;
    const role = classifyCardInstance(card)?.role;
    if (!['ordinary', 'starter'].includes(role) || !canEmbark(jobId, card, { core: true })) return false;
    if (c.chosenUpgrades.includes(id) && (card.upgraded || card.forgeRank > 0)) return true;
    if (role === 'starter') return card.upgraded && upgradedStarterIds.includes(id);
    return pairs.some(pair => pair.id === id) ||
      (id !== s.meta.kitId && (drafts.has(id) || vaultCardIds.includes(id)));
  })?.id ?? null;
}

// Replay establishes provenance. Bound the persisted ID by the allocation
// counter, without requiring the original card to survive a later trade.
const validWitness = (tower, c) => typeof c.builtWith === 'string' && /^card-[1-9]\d*$/.test(c.builtWith) &&
  Number(c.builtWith.slice(5)) < tower.base.nextId;

function deliveryReason(s, tower) {
  const leg = tower.activeLeg;
  if (!active(leg) || leg.scene.kind !== 'endpoint' || leg.scene.r !== 11) return 'wrongScene';
  const c = contractFor(s, leg);
  if (c.fulfilled) return 'alreadyUsed';
  if (!signed(c) || c.stamps.length < economy.required || new Set(c.stamps).size !== c.stamps.length ||
      !c.stamps.every(row => economy.rows.includes(row) && row > c.acceptedAt)) return 'contractRequired';
  if (main(leg) && !validWitness(tower, c)) return 'buildRequired';
  return leg.routeFreight === material(leg).id ? null : 'missingMaterial';
}

function effectReason(s, tower, effect) {
  const leg = tower.activeLeg;
  if (!active(leg)) return 'wrongScene';
  if (s.meta.pending) return 'pendingChoice';
  const c = contractFor(s, leg);
  const { scene } = leg;
  const node = currentTowerNode(tower);
  if (c.fulfilled) return 'alreadyUsed';
  switch (effect.kind) {
    case 'smith': {
      if (scene.kind !== 'shop' || scene.r !== 4 || node?.type !== 'shop' || effect.cost !== economy.smith) return 'wrongScene';
      const route = leg.routeKind === 'commission' ? tower.openCommission : tower.chronicleLedger.routes[leg.routeKey];
      if (c.smithUsed || route.rows.at(-1).sold.includes('arc-smith')) return 'alreadyUsed';
      if (leg.principalLeft + leg.earnedLeft < economy.smith) return 'notEnoughGold';
      return isTowerCardUpgradable(leg.deck.find(card => card.id === effect.id), tower.heroId) ? null : 'invalidUpgrade';
    }
    case 'work':
      if (scene.kind !== 'rest' || scene.r !== 10 || node?.type !== 'rest' || effect.itemId !== material(leg).id) return 'wrongScene';
      if (!signed(c)) return 'contractRequired';
      return c.workUsed || leg.routeFreight ? 'alreadyUsed' : null;
    case 'guard':
      if (scene.kind !== 'fight' || !duty(node) || scene.origin.nodeId !== node.id ||
          scene.combat.phase !== COMBAT_PHASES.PLAYER || effect.energy !== economy.energy ||
          effect.block !== economy.block) return 'wrongScene';
      if (!signed(c)) return 'contractRequired';
      if (c.guardFight || c.stamps.includes(node.r) || scene.inputs.some(([op]) => op === 'arc-guard') ||
          scene.inputs.length >= MAX_ERA_INPUTS - 1) return 'alreadyUsed';
      if (scene.combat.player.energy < economy.energy) return 'insufficientEnergy';
      return main(leg) && c.stamps.length === economy.required - 1 && !witness(s, tower, c) ? 'buildRequired' : null;
    default: return 'wrongScene';
  }
}

export function escortPorts(s) {
  return {
    payout({ activeLeg: leg }, node, gold) {
      if (!main(leg) || node.type !== 'normal' || ![1, 2, ...economy.rows].includes(node.r)) return gold;
      const [low, high] = economy.normal;
      return low + Math.floor((gold - 18) * (high - low + 1) / 7);
    },
    quotes({ activeLeg: leg }, quotes) {
      if (!active(leg)) return quotes;
      const freight = leg.routeFreight === quotes.deliver.itemId ? 0 : material(leg).price;
      return { ...quotes, deliver: { ...quotes.deliver, gold: 0, freight, total: freight } };
    },
    stock({ activeLeg: leg }, node, offers) {
      if (!active(leg) || node.r !== 4) return offers;
      const good = material(leg);
      // Null item keeps Tower's generic buy path closed. The picker uses ARC smith.
      return [{ slot: 'arc-smith', kind: 'smith', id: null, price: economy.smith },
        { slot: 'good', kind: 'good', ...good }, ...offers.filter(o => !['good', 'arc-smith'].includes(o.slot))];
    },
    deliver: tower => deliveryReason(s, tower),
    effect: (tower, effect) => effectReason(s, tower, effect),
  };
}

export function escortPending(s, { activeLeg: leg }) {
  if (!active(leg) || leg.scene.kind !== 'event') return null;
  const row = leg.scene.r;
  const c = contractFor(s, leg);
  if (c.fulfilled || c.offered.includes(row)) return null;
  return (row === 3 && !signed(c)) || (row === 6 && (!signed(c) || !c.stamps.includes(5))) ?
    { kind: 'contract', row } : null;
}

export function escortBefore({ state: s, tower, intent }) {
  if (intent.type !== 'ARC' || ['legacy', 'refit', 'deploy', 'letter'].includes(intent.op)) return empty();
  const leg = tower.activeLeg;
  if (!active(leg)) reject('wrongScene');
  const c = contractFor(s, leg);
  const row = leg.scene.r;
  let effect;
  switch (intent.op) {
    case 'contract': {
      shape(intent, ['type', 'op', 'accept'], [], 'contract');
      if (typeof intent.accept !== 'boolean' || escortPending(s, tower)?.row !== row ||
          s.meta.pending?.kind !== 'contract' || s.meta.pending.row !== row) reject('wrongScene');
      return update(s, leg, { ...c, offered: [...c.offered, row], acceptedAt: c.acceptedAt ?? (intent.accept ? row : null) },
        'contract', { row, accept: intent.accept });
    }
    case 'guard':
      shape(intent, ['type', 'op'], [], 'guard');
      effect = { kind: 'guard', energy: economy.energy, block: economy.block };
      break;
    case 'smith':
      shape(intent, ['type', 'op', 'id', 'confirmed'], [], 'smith');
      if (intent.confirmed !== true) reject('confirmationRequired');
      effect = { kind: 'smith', id: intent.id, cost: economy.smith };
      break;
    case 'work':
      shape(intent, ['type', 'op', 'confirmed'], [], 'work');
      if (intent.confirmed !== true) reject('confirmationRequired');
      effect = { kind: 'work', itemId: material(leg).id };
      break;
    default: reject('wrongScene');
  }
  const reason = effectReason(s, tower, effect);
  if (reason) reject(reason);
  if (effect.kind !== 'guard') return { ...empty(), effects: [effect] };
  return { ...update(s, leg, { ...c, guardFight: fightKey(leg, currentTowerNode(tower)) },
    'guard', { row, legId: leg.legId }), effects: [effect] };
}

// Loan upgrades produce a loot receipt. Upgrading cargo or an already
// owned face produces an upgrade/forge receipt instead.
function chosenUpgrades(intent, node, entries) {
  let ids, source;
  if (intent.type === 'ARC' && intent.op === 'smith') {
    ids = [intent.id];
    source = 'smith';
  } else if (intent.type === 'VERB') {
    if (node.type === 'rest' && ['rest', 'smith'].includes(intent.verbId)) {
      ids = [intent.selection];
      source = 'smith';
    } else {
      ids = intent.verbId === 'mg-claim' ? [intent.entityId] : intent.selection?.upgrade;
      source = 'event';
    }
  }
  if (!Array.isArray(ids)) return [];
  return ids.filter(id => typeof id === 'string' && entries.some(entry => {
    const change = entry.kind === 'loot' && entry.spoil?.kind === 'upgradeDelta' ? entry.spoil :
      ['upgrade', 'forge'].includes(entry.kind) ? entry : null;
    return change?.instanceId === id && change.sourceNodeId === node.id && change.sourceKind === source;
  }));
}

export function escortAfter({ before, actor, entries }) {
  const { state: s, tower, intent, node } = before;
  const leg = tower.activeLeg;
  if (!active(leg)) return empty();
  const c = contractFor(s, leg);
  const closed = actor.activeLeg?.legId !== leg.legId;
  const receipts = entries.filter(entry => entry.legId === leg.legId);
  if (intent.type === 'VERB' && intent.verbId === 'deliver' && !deliveryReason(s, tower) &&
      receipts.some(e => e.kind === 'freight' && e.itemId === null && e.sourceNodeId === node.id)) {
    return update(s, leg, { ...c, fulfilled: true, guardFight: null, chosenUpgrades: closed ? [] : c.chosenUpgrades },
      'fulfilled', { itemId: leg.routeFreight, stamps: [...c.stamps] });
  }
  if (closed) {
    // A confirmed recall during the prompt abandons that offer once.
    const pending = s.meta.pending;
    if (pending?.kind === 'contract' && escortPending(s, tower)?.row === pending.row &&
        receipts.some(e => e.kind === 'return')) {
      return update(s, leg, { ...c, offered: [...c.offered, pending.row], guardFight: null, chosenUpgrades: [] },
        'contract', { row: pending.row, accept: false });
    }
    if (!c.guardFight && !c.chosenUpgrades.length) return empty();
    return update(s, leg, { ...c, guardFight: null, chosenUpgrades: [] });
  }
  if (!node) return empty();
  if (c.guardFight === fightKey(leg, node) && leg.scene.kind === 'fight' && actor.activeLeg.scene.kind !== 'fight') {
    const won = signed(c) && duty(node) && leg.scene.origin.nodeId === node.id &&
      leg.scene.inputs.some(([op]) => op === 'arc-guard') && receipts.some(e => e.kind === 'win' && e.nodeId === node.id &&
      e.nodeKind === node.type && e.routeKind === leg.routeKind && e.packId === leg.packId);
    if (!won || c.stamps.includes(node.r)) return update(s, leg, { ...c, guardFight: null });
    const stamps = [...c.stamps, node.r];
    const builtWith = main(leg) && stamps.length === economy.required ? witness(s, tower, c) : c.builtWith;
    if (main(leg) && stamps.length === economy.required && !builtWith) reject('buildRequired');
    return update(s, leg, { ...c, stamps, guardFight: null, builtWith }, 'stamp', { row: node.r, builtWith });
  }
  if (intent.type === 'ARC' && intent.op === 'work') {
    const itemId = material(leg).id;
    if (!receipts.some(e => e.kind === 'freight' && e.itemId === itemId && e.sourceNodeId === node.id)) reject('missingMaterial');
    return update(s, leg, { ...c, workUsed: true }, 'work', { itemId });
  }
  const ids = chosenUpgrades(intent, node, receipts);
  const smith = intent.type === 'ARC' && intent.op === 'smith';
  if (smith && (!ids.length || !receipts.some(e => e.kind === 'gold' && e.sourceKind === 'smith' &&
      e.sourceNodeId === node.id && e.amount === -economy.smith))) reject('invalidUpgrade');
  if (!ids.length) return empty();
  const chosen = [...new Set([...c.chosenUpgrades, ...ids])];
  return update(s, leg, { ...c, chosenUpgrades: chosen, smithUsed: smith || c.smithUsed },
    smith ? 'smith' : null, { id: intent.id, cost: economy.smith });
}

export function escortView(s, tower) {
  const leg = tower.activeLeg;
  if (!active(leg)) return null;
  const c = contractFor(s, leg);
  const itemId = material(leg).id;
  return { accepted: signed(c), stamps: [...c.stamps], required: economy.required,
    buildReady: !main(leg) || validWitness(tower, c) || Boolean(witness(s, tower, c)),
    itemId, material: leg.routeFreight === itemId, canDeliver: !deliveryReason(s, tower) };
}
