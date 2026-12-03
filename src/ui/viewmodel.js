import { attackDamage, getEnemyIntent, inspectCardPlay, previewCardPlay, resolveCardDefinition } from '../engine/effects.js';
import { createRunReceipt, getActionCards, getActiveModifiers, getRemovalPrice, getRunCardDefinitions } from '../engine/run.js';
import { getReachableNodeIds } from '../engine/topology.js';
import { getWorldPack } from '../worlds/index.js';
import { WAYFARER } from '../worlds/starter.js';
import { intentName, label, translateReason, translator, worldCopy } from './i18n.js';

const named = (items, id) => items?.find(item => item.id === id);
const nameOf = (locale, def) => worldCopy(locale, def) ?? translator(locale)('unknownName');
const signed = amount => amount >= 0 ? `+${amount}` : String(amount);
const hitText = (damage, hits) => hits > 1 ? `${damage}×${hits}` : String(damage);

export function artSlot(fallbackIcon, ...entries) {
  const artPath = entries.find(entry => typeof entry?.art === 'string' && entry.art.trim())?.art ?? null;
  return { artPath, hasArt: artPath !== null, fallbackIcon };
}

const targetsAll = (def, effect) => effect.target === 'all-enemies' || (def.targetMode === 'all-enemies' &&
  (effect.target === 'target' || (!effect.target && effect.type === 'attack')));
const targetsSelf = effect => !effect.target || effect.target === 'self';

export function formatCardRules(def, definitions = [], locale = 'en') {
  const t = translator(locale);
  return def.effects.map(effect => {
    const { amount, type } = effect;
    const all = targetsAll(def, effect);
    switch (type) {
      case 'attack': return t('deal', hitText(amount, effect.hits), all);
      case 'block': return t('gainBlock', amount);
      case 'status': return t('statusRule', label(locale, 'status', effect.status), amount, targetsSelf(effect), all);
      case 'draw': return t('drawCards', amount);
      case 'energy': return t('gainEnergy', amount);
      case 'heal': return t('heal', amount);
      case 'lose-hp': return t('loseHp', amount);
      case 'retain-block': return t('retainBlock');
      case 'add-card': return t('addToPile', amount ?? 1, nameOf(locale, named(definitions, effect.cardId)), label(locale, 'pile', effect.pile));
    }
  }).join(' · ') || worldCopy(locale, def, 'description') || t('noEffect');
}

// Printed values, not a combat forecast. Keep the badge to one primary value
// and, for damage or block, one compact rider; full effects stay in the detail.
export function formatCardMicro(def, locale = 'en') {
  const t = translator(locale);
  const [effect, rider] = def.effects;
  if (!effect) return t(def.cost === null ? 'unplayable' : 'noEffect');
  const { amount } = effect;
  const all = targetsAll(def, effect);
  const debuff = rider?.type === 'status' && !targetsSelf(rider) && label(locale, 'microDebuff', rider.status);
  const shortRider = debuff ? `${rider.amount}${debuff}` : rider?.type === 'draw' ? t('microDrawRider', rider.amount) : '';
  const withRider = base => shortRider ? t('microJoin', base, shortRider) : base;
  switch (effect.type) {
    case 'attack': return withRider(t('microAttack', hitText(amount, effect.hits), all));
    case 'block': return withRider(t('microBlock', amount));
    case 'status': return t('microStatus', targetsSelf(effect) ? signed(amount) : amount,
      label(locale, 'shortStatus', effect.status), all);
    case 'draw': return t('drawBadge', amount);
    case 'energy': return t('microEnergy', amount);
    case 'heal': return t('hpDelta', signed(amount));
    case 'lose-hp': return t('hpDelta', -amount);
    case 'retain-block': return t('microRetainBlock');
    case 'add-card': return t('microAdd', amount ?? 1);
    default: return t('seeRules');
  }
}

export function cardView(resolved, id = resolved.id, definitions, locale = 'en') {
  const { type, cost, rarity, targetMode, flags = {} } = resolved;
  const keywords = ['exhaust', 'innate', 'retain', 'ethereal', 'upgraded'].filter(key => flags[key]);
  if (type === 'power') keywords.unshift('power');
  return { id, name: nameOf(locale, resolved), type, cost, rarity, targetMode,
    keywords: keywords.map(key => label(locale, 'keyword', key)),
    rules: formatCardRules(resolved, definitions, locale), micro: formatCardMicro(resolved, locale), ...artSlot(type, resolved) };
}

function cardFromInstance(instance, definitions, locale, upgraded = instance.upgraded) {
  return cardView(resolveCardDefinition(named(definitions, instance.cardId), upgraded), instance.id, definitions, locale);
}

export function enemyIntentView(enemy, player, summons = [], definitions = [], locale = 'en') {
  const t = translator(locale);
  const intent = getEnemyIntent(enemy);
  const { type, effects } = intent;
  const badges = effects.map(effect => {
    switch (effect.type) {
      case 'attack': return t('damage', hitText(attackDamage(effect.amount, enemy, effect.target === 'self' ? enemy : player), effect.hits));
      case 'block': return t('blockBadge', effect.amount);
      case 'status': return `${signed(effect.amount)} ${label(locale, 'status', effect.status)}`;
      case 'summon': return t('summon', nameOf(locale, named(summons, effect.enemyId)));
      default: return formatCardRules({ effects: [effect] }, definitions, locale);
    }
  });
  const typeName = label(locale, 'intent', type);
  return { icon: type, name: intentName(locale, intent) ?? typeName, label: t('badgeJoin', badges) || typeName };
}

const statusPreview = (statuses, locale) => Object.entries(statuses).filter(([, amount]) => amount !== 0)
  .map(([key, amount]) => `${signed(amount)} ${label(locale, locale === 'zh' ? 'status' : 'shortStatus', key)}`);

export function formatPreview(trace, locale = 'en') {
  const t = translator(locale);
  if (!trace.playable) return { summary: translateReason(locale, trace.reason), targets: {} };
  const targets = {};
  for (const result of trace.targets) {
    const parts = [];
    if (result.hits) {
      const equalHits = result.totalDamage === result.damagePerHit * result.hits;
      parts.push(t('damage', equalHits ? hitText(result.damagePerHit, result.hits) : result.totalDamage));
    }
    if (result.lethal) parts.push(t('lethal'));
    parts.push(...statusPreview(result.statusesApplied, locale));
    if (parts.length) targets[result.id] = t('badgeJoin', parts);
  }
  const player = t('badgeJoin', [trace.blockGain && t('blockBadge', trace.blockGain),
    trace.energyGain && t('energyBadge', trace.energyGain),
    trace.heal && t('hpDelta', signed(trace.heal)), trace.draw && t('drawBadge', trace.draw),
    ...statusPreview(trace.playerStatusesApplied, locale)].filter(Boolean));
  if (player) targets.player = t('badgeJoin', [targets.player, player].filter(Boolean));
  return { summary: player || Object.values(targets).join(' / ') || t('playCard'), targets };
}

export function getLivePreview(state, card, targetId, locale = 'en') {
  if (!card?.playable) return { summary: card?.disabledReason ?? '', targets: {} };
  if (state.phase !== 'combat') return { summary: card.rules, targets: { [targetId]: card.rules } };
  const engineTarget = ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId;
  return formatPreview(previewCardPlay(state, card.id, engineTarget), locale);
}

function mapView(state, pack, locale) {
  const { graph, currentNodeId, visitedNodeIds } = state;
  const reachable = state.phase === 'map' || state.phase === 'base' ?
    getReachableNodeIds(graph, currentNodeId, visitedNodeIds) : [];
  const nodes = graph.nodes.map(node => ({
    id: node.id, type: node.type, label: label(locale, 'node', node.type), row: node.row,
    x: 180 + (node.column - (graph.rows[node.row].length - 1) / 2) * 105, y: 21 + node.row * 47,
    reachable: reachable.includes(node.id), current: node.id === currentNodeId, visited: visitedNodeIds.includes(node.id),
    ...artSlot(node.type, node, pack.targets?.[node.id]),
  }));
  return { nodes, rows: graph.rows, edges: graph.edges, width: 360, height: 324 };
}

const actionRules = {
  SELECT_NODE: 'chooseDestination', SKIP_REWARD: 'skipReward', OPEN_TREASURE: 'openTreasure',
  CANCEL_SELECTION: 'cancelSelection', LEAVE_SHOP: 'leaveShop', RETURN_TO_BASE: 'returnReceipt',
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

function actionViews(state, pack, definitions, event, locale) {
  const t = translator(locale);
  return getActionCards(state).map(action => {
    const { id, command, legalTargets, price } = action;
    const { type, cardId, cardInstanceId, blessingId, choiceId, relicId } = command;
    const choice = named(event?.choices, choiceId);
    const source = choice ?? named(pack.pools?.blessings, blessingId) ?? named(pack.pools?.relics, relicId);
    const instance = named(state.deck, cardInstanceId);
    const card = cardId ? cardView(resolveCardDefinition(named(definitions, cardId)), id, definitions, locale) : instance ?
      cardFromInstance(instance, definitions, locale, type === 'SMITH' || instance.upgraded) : null;
    const treasureContinue = type === 'SKIP_REWARD' && state.scene.source === 'treasure';
    const name = treasureContinue ? t('continueTreasure') :
      card?.name ?? (source ? nameOf(locale, source) : label(locale, 'action', id) ?? t('unknownName'));
    const fallbackIcon = state.phase === 'base' ? 'portal' : state.phase === 'map' || treasureContinue ? 'advance' :
      relicId ? 'relic' : type === 'REMOVE_CARD' ? 'pedestal' : state.phase;
    let rules = card?.rules ?? worldCopy(locale, source, 'description');
    if (treasureContinue) rules = t('continueTreasureRules');
    else if (!rules && actionRules[type]) rules = t(actionRules[type]);
    if (id === 'portal') rules = t('enterPortal');
    if (type === 'REST') rules = t('restHeal', Math.floor(state.player.maxHp * 0.30));
    if (type === 'SMITH') rules = card ? t('upgradeCard', card.name, card.rules) : t('chooseUpgrade');
    if (type === 'REMOVE_CARD') rules = card ? t('removeCard', card.name) : t('chooseRemoval');
    if (!rules && choice) rules = choice.effects.map(effect => {
      switch (effect.type) {
        case 'gold': return t('eventGold', effect.amount);
        case 'relic': return t('eventRelic');
        case 'upgrade': return t('eventUpgrade');
        case 'remove': return t('eventRemove');
        case 'card': return t('eventCard', nameOf(locale, named(definitions, effect.cardId)));
        default: return formatCardRules({ effects: [effect] }, definitions, locale);
      }
    }).join(' · ') || t('eventLeave');
    const reason = price > state.player.gold ? 'Not enough gold' : choice ? affordEvent(choice.effects, state, definitions) : null;
    return { id, type: 'action', keywords: [], ...artSlot(fallbackIcon, source), ...card, name,
      rules: rules ?? t('unknownDescription'), price, legalTargets: reason ? [] : legalTargets,
      playable: !reason && legalTargets.length > 0, disabledReason: translateReason(locale, reason), repeatable: legalTargets.length === 1 };
  });
}

function combatViews(state, locale) {
  const { combat } = state;
  return combat.hand.map(instance => {
    const card = cardFromInstance(instance, combat.cards, locale);
    const first = card.targetMode === 'single-enemy' ? combat.enemies.find(enemy => enemy.hp > 0)?.id : null;
    const { legalTargets, reason } = inspectCardPlay(state, card.id, first);
    return { ...card, playable: reason === null, disabledReason: translateReason(locale, reason),
      legalTargets: reason ? [] : card.targetMode === 'none' ? ['player'] : legalTargets,
      repeatable: card.targetMode !== 'single-enemy' };
  });
}

const statusesOf = (actor, locale) => Object.entries(actor.statuses ?? {}).filter(([, amount]) => amount !== 0)
  .map(([id, amount]) => ({ id, amount, label: label(locale, 'status', id), short: label(locale, 'shortStatus', id) }));

export function buildViewModel(state, locale = 'en') {
  const t = translator(locale);
  const { phase, floor, player, combat, scene } = state;
  const pack = getWorldPack(state.registry, floor);
  const definitions = getRunCardDefinitions(state.registry);
  const node = named(state.graph.nodes, state.currentNodeId);
  const event = phase === 'event' ? named(pack.pools.events, node.contentId) : null;
  const cards = combat ? combatViews(state, locale) : actionViews(state, pack, definitions, event, locale);
  const relics = state.registry.flatMap(entry => entry.pools?.relics ?? []);
  const modifierView = def => ({ id: def.id, scope: def.scope, name: nameOf(locale, def),
    description: worldCopy(locale, def, 'description') ?? t('unknownDescription'), ...artSlot(def.scope ? 'blessing' : 'relic', def) });
  const target = (id, name, icon, entry) => ({
    id, name, ...artSlot(icon, entry, pack.targets?.[entry?.id], pack.targets?.[id]),
  });
  const map = mapView(state, pack, locale);
  const model = {
    phase, floor, locale, seed: state.seed, title: nameOf(locale, pack),
    subtitle: worldCopy(locale, pack, 'subtitle') ?? t('unknownDescription'),
    theme: { ...pack.theme.palette, ...artSlot(pack.theme.icon, pack.theme, pack) },
    hp: player.hp, maxHp: player.maxHp, gold: player.gold,
    deck: state.deck.map(instance => cardFromInstance(instance, definitions, locale)),
    relics: state.relics.map(id => modifierView(named(relics, id))),
    modifiers: getActiveModifiers(state).map(modifierView), cards, map,
  };
  switch (phase) {
    case 'base':
      model.targets = state.graph.nodes.map(node => target(node.id, nameOf(locale, node), 'portal', node));
      break;
    case 'blessing': model.targets = [target('altar', t('altar'), 'blessing')]; break;
    case 'map': model.targets = map.nodes.filter(node => node.reachable); break;
    case 'combat': {
      model.handDensity = cards.length <= 5 ? 'normal' : 'crowded';
      const { player, enemies, turn, summons } = combat;
      const encounter = named(pack.pools.enemies[node.type === 'combat' ? 'normal' : node.type], node.contentId);
      model.battle = { name: nameOf(locale, encounter), type: node.type, turn, ...artSlot('combat', encounter) };
      model.player = { ...target('player', nameOf(locale, WAYFARER), 'player', WAYFARER), hp: player.hp, maxHp: player.maxHp,
        block: player.block, energy: player.energy, maxEnergy: player.maxEnergy, statuses: statusesOf(player, locale) };
      model.enemies = enemies.filter(enemy => enemy.hp > 0).map(enemy => ({
        ...target(enemy.id, nameOf(locale, enemy.definition), 'enemy', enemy.definition),
        hp: enemy.hp, maxHp: enemy.maxHp, block: enemy.block, statuses: statusesOf(enemy, locale),
        intent: enemyIntentView(enemy, player, summons, combat.cards, locale),
      }));
      model.targets = [...model.enemies, model.player];
      model.piles = ['drawPile', 'discardPile', 'exhaustPile'].map(id => ({ id, name: label(locale, 'pile', id),
        cards: combat[id].map(instance => cardFromInstance(instance, combat.cards, locale)) }));
      break;
    }
    case 'reward':
      model.targets = [scene.source === 'treasure' ? target('reward', t('treasureSpoils'), 'treasure') :
        target('reward', t('reward'), 'reward')];
      model.reward = { source: scene.source, gold: scene.gold,
        relic: scene.relicId ? modifierView(named(relics, scene.relicId)) : null };
      break;
    case 'event':
      model.targets = [target('event', nameOf(locale, event), 'event', event)];
      model.vignette = worldCopy(locale, event, 'description') ?? t('unknownDescription');
      break;
    case 'rest': model.targets = [target('campfire', t('campfire'), 'rest')]; model.mode = scene.mode; break;
    case 'treasure': model.targets = [target('chest', t('chest'), 'treasure')]; break;
    case 'shop':
      model.targets = [target('merchant', t('merchantCounter'), 'shop'), target('pedestal', t('pedestal'), 'pedestal')];
      model.mode = scene.mode;
      model.removalPrice = getRemovalPrice(state);
      model.removalUsed = scene.removed;
      break;
    case 'victory': case 'defeat':
      model.targets = [target('base', t('returnToBase'), 'portal')];
      model.receipt = createRunReceipt(state);
      break;
  }
  return model;
}
