import { attackDamage, getEnemyIntent, inspectCardPlay, previewCardPlay, resolveCardDefinition } from '../engine/effects.js';
import { createRunReceipt, getActionCards, getActiveModifiers, getRemovalPrice, getRunCardDefinitions } from '../engine/run.js';
import { getReachableNodeIds } from '../engine/topology.js';
import { getWorldPack } from '../worlds/index.js';
import { WAYFARER } from '../worlds/starter.js';

export const titleCase = value => value.replaceAll('-', ' ').replace(/\b[a-z]/g, char => char.toUpperCase());
const named = (items, id) => items?.find(item => item.id === id);
const pileNames = { drawPile: 'Draw', discardPile: 'Discard', exhaustPile: 'Exhaust', hand: 'Hand' };
const statusNames = { strength: 'STR', dexterity: 'DEX', vulnerable: 'VULN', weak: 'WEAK', frail: 'FRAIL',
  poison: 'PSN', metallicize: 'MET', thorns: 'THN', ritual: 'RIT' };
const signed = amount => amount >= 0 ? `+${amount}` : String(amount);
const hitText = (damage, hits) => hits > 1 ? `${damage}×${hits}` : String(damage);

export function artSlot(fallbackIcon, ...entries) {
  const artPath = entries.find(entry => typeof entry?.art === 'string' && entry.art.trim())?.art ?? null;
  return { artPath, hasArt: artPath !== null, fallbackIcon };
}

const targetsAll = (def, effect) => effect.target === 'all-enemies' || (def.targetMode === 'all-enemies' &&
  (effect.target === 'target' || (!effect.target && effect.type === 'attack')));

export function formatCardRules(def, definitions = []) {
  return def.effects.map(effect => {
    const { amount, type } = effect;
    const suffix = targetsAll(def, effect) ? ' to ALL' : '';
    switch (type) {
      case 'attack': return `Deal ${hitText(amount, effect.hits)} dmg${suffix}`;
      case 'block': return `Gain ${amount} Block`;
      case 'status': {
        const self = !effect.target || effect.target === 'self';
        const verb = amount < 0 ? (self ? 'Lose' : 'Remove') : self ? 'Gain' : 'Apply';
        return `${verb} ${Math.abs(amount)} ${titleCase(effect.status)}${suffix}`;
      }
      case 'draw': return `Draw ${amount} card${amount === 1 ? '' : 's'}`;
      case 'energy': return `Gain ${amount} Energy`;
      case 'heal': return `Heal ${amount} HP`;
      case 'lose-hp': return `Lose ${amount} HP`;
      case 'retain-block': return 'Keep Block between turns';
      case 'add-card': return `Add ${amount ?? 1} ${named(definitions, effect.cardId)?.name ?? titleCase(effect.cardId)} to ${pileNames[effect.pile]}`;
    }
  }).join(' · ') || def.description || 'No effect';
}

const microDebuffs = { vulnerable: 'V', weak: 'W', frail: 'F', poison: 'P' };

// Printed values, not a combat forecast. Keep the badge to one primary value
// and, for damage or block, one compact rider; full effects stay in the detail.
export function formatCardMicro(def) {
  const [effect, rider] = def.effects;
  if (!effect) return def.cost === null ? 'Unplayable' : 'No effect';
  const { amount } = effect;
  const all = targetsAll(def, effect);
  const shortRider = rider?.type === 'status' && rider.target && rider.target !== 'self' &&
    Object.hasOwn(microDebuffs, rider.status) ?
    `${rider.amount}${microDebuffs[rider.status]}` : rider?.type === 'draw' ? `D${rider.amount}` : '';
  const suffix = shortRider ? ` · ${shortRider}` : '';
  switch (effect.type) {
    case 'attack': return `${hitText(amount, effect.hits)} ${all ? 'ALL' : 'DMG'}${suffix}`;
    case 'block': return `${amount} BLK${suffix}`;
    case 'status': {
      const self = !effect.target || effect.target === 'self';
      return `${self ? signed(amount) : amount} ${statusNames[effect.status]}${all ? ' ALL' : ''}`;
    }
    case 'draw': return `Draw ${amount}`;
    case 'energy': return `+${amount} EN`;
    case 'heal': return `+${amount} HP`;
    case 'lose-hp': return `-${amount} HP`;
    case 'retain-block': return 'Keep BLK';
    case 'add-card': return `Add ${amount ?? 1}`;
    default: return 'See rules';
  }
}

export function cardView(resolved, id = resolved.id, definitions) {
  const { name, type, cost, rarity, targetMode, flags = {} } = resolved;
  const tag = ['exhaust', 'innate', 'retain', 'ethereal', 'upgraded'].filter(key => flags[key]).map(titleCase);
  if (type === 'power') tag.unshift('Power');
  return { id, name, type, cost, rarity, targetMode, keywords: tag,
    rules: formatCardRules(resolved, definitions), micro: formatCardMicro(resolved), ...artSlot(type, resolved) };
}

function cardFromInstance(instance, definitions, upgraded = instance.upgraded) {
  return cardView(resolveCardDefinition(named(definitions, instance.cardId), upgraded), instance.id, definitions);
}

export function enemyIntentView(enemy, player, summons = [], definitions = []) {
  const { type, name, effects } = getEnemyIntent(enemy);
  const labels = effects.map(effect => {
    switch (effect.type) {
      case 'attack': return `${hitText(attackDamage(effect.amount, enemy, effect.target === 'self' ? enemy : player), effect.hits)} DMG`;
      case 'block': return `+${effect.amount} BLK`;
      case 'status': return `${signed(effect.amount)} ${titleCase(effect.status)}`;
      case 'summon': return `Summon ${named(summons, effect.enemyId)?.name ?? titleCase(effect.enemyId)}`;
      default: return formatCardRules({ effects: [effect] }, definitions);
    }
  });
  return { icon: type, name, label: labels.join(' · ') || titleCase(type) };
}

const statusPreview = statuses => Object.entries(statuses).filter(([, amount]) => amount !== 0)
  .map(([key, amount]) => `${signed(amount)} ${statusNames[key] ?? titleCase(key)}`);

export function formatPreview(trace) {
  if (!trace.playable) return { summary: trace.reason, targets: {} };
  const targets = {};
  for (const result of trace.targets) {
    const parts = [];
    if (result.hits) {
      const equalHits = result.totalDamage === result.damagePerHit * result.hits;
      parts.push(`${equalHits ? hitText(result.damagePerHit, result.hits) : result.totalDamage} DMG`);
    }
    if (result.lethal) parts.push('LETHAL');
    parts.push(...statusPreview(result.statusesApplied));
    if (parts.length) targets[result.id] = parts.join(' · ');
  }
  const player = [trace.blockGain && `+${trace.blockGain} BLK`, trace.energyGain && `+${trace.energyGain} EN`,
    trace.heal && `+${trace.heal} HP`, trace.draw && `Draw ${trace.draw}`, ...statusPreview(trace.playerStatusesApplied)]
    .filter(Boolean).join(' · ');
  if (player) targets.player = [targets.player, player].filter(Boolean).join(' · ');
  return { summary: player || Object.values(targets).join(' / ') || 'Play card', targets };
}

export function getLivePreview(state, card, targetId) {
  if (!card?.playable) return { summary: card?.disabledReason ?? '', targets: {} };
  if (state.phase !== 'combat') return { summary: card.rules, targets: { [targetId]: card.rules } };
  return formatPreview(previewCardPlay(state, card.id, card.targetMode === 'none' ? null : targetId));
}

const mapLabels = { blessing: 'Altar', combat: 'Battle', elite: 'Elite', event: 'Event',
  shop: 'Shop', treasure: 'Chest', rest: 'Rest', boss: 'Boss', portal: 'Portal' };
function mapView(state, pack) {
  const { graph, currentNodeId, visitedNodeIds } = state;
  const reachable = state.phase === 'map' || state.phase === 'base' ?
    getReachableNodeIds(graph, currentNodeId, visitedNodeIds) : [];
  const nodes = graph.nodes.map(node => ({
    id: node.id, type: node.type, label: mapLabels[node.type], row: node.row,
    x: 180 + (node.column - (graph.rows[node.row].length - 1) / 2) * 105, y: 21 + node.row * 47,
    reachable: reachable.includes(node.id), current: node.id === currentNodeId, visited: visitedNodeIds.includes(node.id),
    ...artSlot(node.type, node, pack.targets?.[node.id]),
  }));
  return { nodes, rows: graph.rows, edges: graph.edges, width: 360, height: 324 };
}

const actionRules = {
  SELECT_NODE: 'Choose a reachable destination.', SKIP_REWARD: 'Continue without taking a card.',
  OPEN_TREASURE: 'Find a relic and 25–40 Gold.',
  CANCEL_SELECTION: 'Go back without changing your deck.', LEAVE_SHOP: 'Return to the map.',
  RETURN_TO_BASE: 'Save this run receipt and return to the Crossroads.',
};
const affordEvent = (effects, state, definitions) => {
  let { gold, hp } = state.player;
  for (const { type, amount } of effects) {
    if (type === 'gold' && (gold += amount) < 0) return 'Not enough gold';
    if (type === 'upgrade' && !state.deck.some(card => !card.upgraded && named(definitions, card.cardId)?.upgrade)) {
      return 'No eligible cards to upgrade';
    }
    if (type === 'remove' && state.deck.length <= 1) return 'Cannot remove the last card';
    if (type === 'lose-hp' && (hp -= amount) <= 0) break;
    if (type === 'heal') hp = Math.min(state.player.maxHp, hp + amount);
  }
  return null;
};

function actionViews(state, pack, definitions, event) {
  return getActionCards(state).map(action => {
    const { id, name, command, legalTargets, price } = action;
    const { type, cardId, cardInstanceId, blessingId, choiceId, relicId } = command;
    const choice = named(event?.choices, choiceId);
    const source = choice ?? named(pack.pools?.blessings, blessingId) ?? named(pack.pools?.relics, relicId);
    const instance = named(state.deck, cardInstanceId);
    const card = cardId ? cardView(resolveCardDefinition(named(definitions, cardId)), id, definitions) : instance ?
      cardFromInstance(instance, definitions, type === 'SMITH' || instance.upgraded) : null;
    const fallbackIcon = state.phase === 'base' ? 'portal' : state.phase === 'map' ? 'advance' :
      relicId ? 'relic' : type === 'REMOVE_CARD' ? 'pedestal' : state.phase;
    let rules = card?.rules ?? action.description ?? source?.description ?? actionRules[type];
    if (id === 'portal') rules = 'Climb to the Cinder Kiln on Floor 21.';
    if (type === 'REST') rules = `Heal ${Math.floor(state.player.maxHp * 0.30)} HP (30% of max HP).`;
    if (type === 'SMITH') rules = card ? `Upgrade to ${card.name}: ${card.rules}` : 'Choose a card to upgrade permanently.';
    if (type === 'REMOVE_CARD') rules = card ? `Permanently remove ${card.name} from the deck.` : 'Choose a card to remove permanently.';
    if (!rules && choice) rules = choice.effects.map(effect => {
      switch (effect.type) {
        case 'gold': return `${effect.amount > 0 ? 'Gain' : 'Pay'} ${Math.abs(effect.amount)} Gold`;
        case 'relic': return 'Gain a relic';
        case 'upgrade': return 'Upgrade a random eligible card';
        case 'remove': return 'Remove a random card';
        case 'card': return `Add ${named(definitions, effect.cardId)?.name ?? titleCase(effect.cardId)} to the deck`;
        default: return formatCardRules({ effects: [effect] });
      }
    }).join(' · ') || 'Leave without taking anything.';
    const disabledReason = price > state.player.gold ? 'Not enough gold' :
      choice ? affordEvent(choice.effects, state, definitions) : null;
    return { id, name, type: 'action', keywords: [], ...artSlot(fallbackIcon, source), ...card,
      rules, price, legalTargets: disabledReason ? [] : legalTargets, playable: !disabledReason && legalTargets.length > 0,
      disabledReason, repeatable: legalTargets.length === 1 };
  });
}

function combatViews(state) {
  const { combat } = state;
  return combat.hand.map(instance => {
    const card = cardFromInstance(instance, combat.cards);
    const first = card.targetMode === 'single-enemy' ? combat.enemies.find(enemy => enemy.hp > 0)?.id : null;
    const { legalTargets, reason } = inspectCardPlay(state, card.id, first);
    return { ...card, playable: reason === null, disabledReason: reason,
      legalTargets: reason ? [] : card.targetMode === 'none' ? ['player'] : legalTargets,
      repeatable: card.targetMode !== 'single-enemy' };
  });
}

const statusesOf = actor => Object.entries(actor.statuses ?? {}).filter(([, amount]) => amount !== 0)
  .map(([id, amount]) => ({ id, amount, label: titleCase(id), short: statusNames[id] ?? titleCase(id) }));

export function buildViewModel(state) {
  const { phase, floor, player, combat, scene } = state;
  const pack = getWorldPack(state.registry, floor);
  const definitions = getRunCardDefinitions(state.registry);
  const node = named(state.graph.nodes, state.currentNodeId);
  const event = phase === 'event' ? named(pack.pools.events, node.contentId) : null;
  const cards = combat ? combatViews(state) : actionViews(state, pack, definitions, event);
  const relics = state.registry.flatMap(entry => entry.pools?.relics ?? []);
  const modifierView = def => ({ ...def, ...artSlot(def.scope ? 'blessing' : 'relic', def) });
  const target = (id, name, icon, entry) => ({
    id, name, ...artSlot(icon, entry, pack.targets?.[entry?.id], pack.targets?.[id]),
  });
  const map = mapView(state, pack);
  const model = {
    phase, floor, seed: state.seed, title: pack.name, subtitle: pack.subtitle,
    theme: { ...pack.theme.palette, ...artSlot(pack.theme.icon, pack.theme, pack) },
    hp: player.hp, maxHp: player.maxHp, gold: player.gold,
    deck: state.deck.map(instance => cardFromInstance(instance, definitions)),
    relics: state.relics.map(id => modifierView(named(relics, id))),
    modifiers: getActiveModifiers(state).map(modifierView), cards, map,
  };
  switch (phase) {
    case 'base':
      model.targets = state.graph.nodes.map(node => target(node.id, node.name, 'portal', node));
      break;
    case 'blessing': model.targets = [target('altar', 'Floor Altar', 'blessing')]; break;
    case 'map': model.targets = map.nodes.filter(node => node.reachable); break;
    case 'combat': {
      model.handDensity = cards.length <= 5 ? 'normal' : 'crowded';
      const { player, enemies, turn, summons } = combat;
      const encounter = named(pack.pools.enemies[node.type === 'combat' ? 'normal' : node.type], node.contentId);
      model.battle = { name: encounter.name, type: node.type, turn, ...artSlot('combat', encounter) };
      model.player = { ...target('player', WAYFARER.name, 'player', WAYFARER), hp: player.hp, maxHp: player.maxHp,
        block: player.block, energy: player.energy, maxEnergy: player.maxEnergy, statuses: statusesOf(player) };
      model.enemies = enemies.filter(enemy => enemy.hp > 0).map(enemy => ({
        ...target(enemy.id, enemy.definition.name, 'enemy', enemy.definition),
        hp: enemy.hp, maxHp: enemy.maxHp, block: enemy.block, statuses: statusesOf(enemy),
        intent: enemyIntentView(enemy, player, summons, combat.cards),
      }));
      model.targets = [...model.enemies, model.player];
      model.piles = ['drawPile', 'discardPile', 'exhaustPile'].map(id => ({ id, name: pileNames[id],
        cards: combat[id].map(instance => cardFromInstance(instance, combat.cards)) }));
      break;
    }
    case 'reward':
      model.targets = [target('reward', 'Reward', 'reward')];
      model.reward = { source: scene.source, gold: scene.gold,
        relic: scene.relicId ? modifierView(named(relics, scene.relicId)) : null };
      break;
    case 'event': model.targets = [target('event', event.name, 'event', event)]; model.vignette = event.description; break;
    case 'rest': model.targets = [target('campfire', 'Campfire', 'rest')]; model.mode = scene.mode; break;
    case 'treasure': model.targets = [target('chest', 'Chest', 'treasure')]; break;
    case 'shop':
      model.targets = [target('merchant', 'Merchant Counter', 'shop'), target('pedestal', 'Card Removal Pedestal', 'pedestal')];
      model.mode = scene.mode;
      model.removalPrice = getRemovalPrice(state);
      model.removalUsed = scene.removed;
      break;
    case 'victory': case 'defeat':
      model.targets = [target('base', 'Return to Floor 20', 'portal')];
      model.receipt = createRunReceipt(state);
      break;
  }
  return model;
}
