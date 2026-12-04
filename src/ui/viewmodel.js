import { attackDamage, getCardDefinition, getEnemyIntent, inspectCardPlay, previewCardPlay, resolveCardDefinition } from '../engine/effects.js';
import { createRunReceipt, dispatch, getActionCards, getRemovalPrice, getRunCardDefinitions } from '../engine/run.js';
import { isAffliction } from '../engine/types.js';
import { getReachableNodeIds } from '../engine/topology.js';
import { DEFAULT_HERO_ID, getHeroClass, getWorldPack } from '../worlds/index.js';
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
  const rule = effect => {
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
  };
  const inHand = (def.endTurnInHand ?? []).map(rule).filter(Boolean);
  return [...def.effects.map(rule), ...(inHand.length ? [t('endTurnInHand', inHand.join(' · '))] : [])]
    .filter(Boolean).join(' · ') || worldCopy(locale, def, 'description') || t('noEffect');
}

// Printed values, not a combat forecast. Keep the badge to one primary value
// and, for damage or block, one compact rider; full effects stay in the detail.
export function formatCardMicro(def, locale = 'en') {
  const t = translator(locale);
  const [effect, rider] = def.effects;
  if (!effect) {
    const loss = def.endTurnInHand?.find(effect => effect.type === 'lose-hp');
    if (loss) return t('hpDelta', -loss.amount);
    if (isAffliction(def)) return ['ethereal', 'exhaust'].map(key => def.flags?.[key] && label(locale, 'keyword', key))
      .find(Boolean) ?? t('unplayable');
    return t(def.cost === null ? 'unplayable' : 'noEffect');
  }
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

function originOf({ pool, heroId, floor }, locale, activeHeroId) {
  const t = translator(locale);
  if (pool === 'world') {
    const short = label(locale, 'worldOrigin', floor) ?? t('floorChip', floor);
    return { kind: 'world', floor, short, full: t('cardOrigin', t('originWorld'), short) };
  }
  if (pool === 'starter' || pool === 'class') {
    const short = t('originClass');
    const name = nameOf(locale, getHeroClass(heroId ?? activeHeroId));
    return { kind: 'class', short, full: t('cardOrigin', short, name) };
  }
  return null;
}

const cardKeywords = ({ type, flags }) => [type === 'power' && 'power',
  ...['exhaust', 'innate', 'retain', 'ethereal'].filter(key => flags?.[key])].filter(Boolean);

export function cardView(resolved, id = resolved.id, definitions, locale = 'en', heroId = DEFAULT_HERO_ID) {
  const { type, cost, rarity, targetMode, flags = {} } = resolved;
  const keywords = cardKeywords(resolved);
  if (flags.upgraded) keywords.push('upgraded');
  const affliction = isAffliction(resolved);
  const displayRarity = affliction ? 'none' : rarity;
  const rarityLabel = affliction ? null : label(locale, 'rarity', rarity);
  const typeLabel = label(locale, 'cardType', type);
  const unplayable = cost === null ? translator(locale)('unplayable') : null;
  return { id, name: nameOf(locale, resolved), type, cost, rarity, displayRarity, rarityLabel, typeLabel,
    upgraded: !!flags.upgraded, unplayable, targetMode,
    keywordDetails: [...keywords, ...(unplayable ? ['unplayable'] : [])].flatMap(id => {
      const text = label(locale, 'keywordHelp', id);
      return text ? [{ name: id === 'unplayable' ? unplayable : label(locale, 'keyword', id), text }] : [];
    }),
    origin: originOf(resolved, locale, heroId), keywords: keywords.map(key => label(locale, 'keyword', key)),
    rarityType: rarityLabel ? `${rarityLabel} · ${typeLabel}` : typeLabel,
    rules: formatCardRules(resolved, definitions, locale), micro: formatCardMicro(resolved, locale), ...artSlot(type, resolved) };
}

function cardFromInstance(instance, definitions, locale, heroId, upgraded = instance.upgraded) {
  return cardView(resolveCardDefinition(named(definitions, instance.cardId), upgraded), instance.id, definitions, locale, heroId);
}

export function enemyIntentView(enemy, player, summons = [], definitions = [], locale = 'en') {
  const t = translator(locale);
  const intent = getEnemyIntent(enemy);
  const { type, effects } = intent;
  const badges = compact => effects.map(effect => {
    switch (effect.type) {
      case 'attack': return t('damage', hitText(attackDamage(effect.amount, enemy, effect.target === 'self' ? enemy : player), effect.hits));
      case 'block': return t('blockBadge', effect.amount);
      case 'status': return `${signed(effect.amount)} ${label(locale, compact ? 'shortStatus' : 'status', effect.status)}`;
      case 'summon': return t('summon', nameOf(locale, named(summons, effect.enemyId)));
      default: return formatCardRules({ effects: [effect] }, definitions, locale);
    }
  });
  const typeName = label(locale, 'intent', type);
  return { icon: type, name: intentName(locale, intent) ?? typeName,
    label: t('badgeJoin', badges(false)) || typeName, compact: t('badgeJoin', badges(true)) || typeName };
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
  if (state.phase !== 'combat') {
    const summary = describeConnectionPreview(state, card.id, targetId, locale).lineText;
    return { summary, targets: { [targetId]: summary } };
  }
  const engineTarget = ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId;
  return formatPreview(previewCardPlay(state, card.id, engineTarget), locale);
}

const range = (before, after) => `${before}→${after}`;
const change = (before, after) => `${range(before, after)}${after === before ? '' : ` (${signed(after - before)})`}`;
const joinPreview = parts => parts.filter(Boolean).join(' · ');
const preview = (parts, tone = 'normal', targetDeltas = {}) => ({ lineText: joinPreview(parts), tone, targetDeltas });
const previewStatus = (locale, id) => label(locale, 'previewStatus', id) ?? label(locale, 'status', id);
const statusChanges = (statuses, locale) => Object.entries(statuses).filter(([, n]) => n)
  .map(([id, n]) => `${signed(n)} ${previewStatus(locale, id)}`);
const spanOf = values => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? max : `${min}–${max}`;
};

function actorDelta(result, tone, badgeText) {
  const { hpBefore, hpAfter, hpLoss, blockBefore, blockAfter, lethal } = result;
  return { hpBefore, hpAfter, hpLoss, blockBefore, blockAfter, blockDelta: blockAfter - blockBefore, lethal, tone, badgeText };
}

function describeCombatConnection(state, cardId, targetId, locale, t) {
  const { combat } = state;
  const instance = named(combat.hand, cardId);
  const card = instance && getCardDefinition(combat, instance);
  const target = card?.targetMode === 'none' && targetId === 'player' ? null : targetId;
  const trace = previewCardPlay(state, cardId, target);
  if (!trace.playable) return preview([translateReason(locale, trace.reason)]);
  const { player, recoil } = trace;
  const foes = trace.targets.filter(foe => foe.id !== 'player');
  const kills = foes.filter(foe => foe.lethal).length;
  const area = trace.targetMode === 'all-enemies' || foes.length > 1;
  const parts = [];
  if (area && foes.length) {
    const hit = foes.some(foe => foe.hits);
    if (hit) parts.push(t('previewAllDamage', spanOf(foes.map(foe => foe.totalDamage))));
    const blocks = foes.map(foe => foe.blocked);
    if (blocks.some(Boolean)) parts.push(t('previewBreak', spanOf(blocks)));
    if (kills) parts.push(kills === foes.length ? t('previewAllLethal') : t('previewKills', kills, foes.length));
    const statuses = new Set(foes.flatMap(foe => Object.keys(foe.statusesApplied)));
    for (const id of statuses) {
      const amounts = foes.map(foe => foe.statusesApplied[id]).filter(Boolean);
      if (!amounts.length) continue;
      const min = Math.min(...amounts);
      const max = Math.max(...amounts);
      const amount = min === max ? signed(min) : `${signed(min)}–${signed(max)}`;
      const text = `${amount} ${previewStatus(locale, id)}`;
      parts.push(foes.length > 1 && amounts.length === foes.length ? t('previewAllStatus', text) : text);
    }
  } else if (foes.length) {
    const foe = foes[0];
    const hp = t('previewHp', range(foe.hpBefore, foe.hpAfter));
    if (foe.lethal) parts.push(t('previewLethal', hp));
    else if (foe.hits) {
      parts.push(foe.blocked ? t(foe.hpLoss ? 'previewBreak' : 'previewBlocked', foe.blocked) : t('damage', foe.totalDamage));
      if (foe.hpLoss || !foe.blocked) parts.push(hp);
    }
    if (foe.blockBefore !== foe.blockAfter) parts.push(t('previewBlock', range(foe.blockBefore, foe.blockAfter)));
    parts.push(...statusChanges(foe.statusesApplied, locale));
  }

  const playerBadge = [];
  let urgent = '';
  if (player.hpLoss || player.heal) {
    const thornsOnly = recoil.hpLoss && recoil.hpLoss === player.hpLoss && !player.heal;
    const hp = t('previewHp', thornsOnly ? range(player.hpBefore, player.hpAfter) : change(player.hpBefore, player.hpAfter));
    parts.push(thornsOnly ? t('previewThorns', hp) : hp);
    if (recoil.hpLoss && !thornsOnly) parts.push(t('previewThorns', t('hpDelta', -recoil.hpLoss)));
    playerBadge.push(range(player.hpBefore, player.hpAfter));
  }
  if (player.lethal) {
    parts.unshift(t('previewDefeat'));
    playerBadge.unshift(t('previewDefeat'));
    const hp = range(player.hpBefore, player.hpAfter);
    urgent = joinPreview([t('previewDefeat'), recoil.hpLoss ? t('previewThorns', hp) : t('previewHp', hp)]);
  }
  if (player.blockGain || player.blockBefore !== player.blockAfter) {
    const block = t('previewBlock', change(player.blockBefore, player.blockAfter));
    parts.push(block);
    playerBadge.push(block);
  }
  if (recoil.blocked && (player.blockGain || !recoil.hpLoss)) parts.push(t('previewThornsBlock', recoil.blocked));
  const playerStatuses = statusChanges(trace.playerStatusesApplied, locale);
  parts.push(...playerStatuses);
  if (!playerBadge.length) playerBadge.push(...playerStatuses);
  if (trace.retainsBlock) parts.push(t('microRetainBlock'));
  if (trace.draw) parts.push(t('previewDraw', trace.draw));
  if (trace.energyGain || !parts.length && player.energyBefore !== player.energyAfter) {
    parts.push(t('previewEnergy', range(player.energyBefore, player.energyAfter)));
  }
  for (const { cardId: addedId, amount, pile } of trace.cardsAdded ?? []) {
    parts.push(t('addToPile', amount, nameOf(locale, named(combat.cards, addedId)), label(locale, 'pile', pile)));
  }
  if (trace.exhausts) parts.push(label(locale, 'keyword', 'exhaust'));
  if (trace.isPower) parts.push(label(locale, 'keyword', 'power'));

  const deltas = foes.map(foe => {
    const hp = range(foe.hpBefore, foe.hpAfter);
    const badge = joinPreview([foe.lethal ? t('previewLethal', hp) : foe.hits ? hp : '',
      foe.blockBefore !== foe.blockAfter && t('previewBlock', range(foe.blockBefore, foe.blockAfter)),
      ...statusChanges(foe.statusesApplied, locale)]);
    return [foe.id, actorDelta(foe, foe.lethal ? 'lethal' : 'normal', badge)];
  });
  const playerTone = player.hpLoss || player.lethal ? 'danger' : 'positive';
  deltas.push(['player', actorDelta(player, playerTone, joinPreview(playerBadge))]);
  const tone = player.lethal ? 'danger' : kills ? 'lethal' : player.hpLoss ? 'danger' : foes.length ? 'normal' : 'positive';
  const compactText = urgent || (kills === foes.length && kills ? t('previewAllLethal') :
    kills ? t('previewKills', kills, foes.length) : parts[0]);
  return { ...preview(parts.length ? parts : [t('previewNoChange')], tone, Object.fromEntries(deltas)), compactText };
}

export function smithDiff(def, definitions, locale, { title = 'previewUpgrade' } = {}) {
  const t = translator(locale);
  const before = resolveCardDefinition(def);
  const after = resolveCardDefinition(def, true);
  const parts = [];
  if (before.cost !== after.cost) parts.push(t('previewUpgradeCost', range(before.cost, after.cost)));
  for (const key of ['exhaust', 'innate', 'retain', 'ethereal']) {
    if (!!before.flags[key] !== !!after.flags[key]) parts.push(`${after.flags[key] ? '+' : '−'}${label(locale, 'keyword', key)}`);
  }
  const effectKey = effect => [effect.type, effect.target ?? (effect.type === 'attack' ? 'target' : 'self'),
    effect.status, effect.cardId, effect.pile].join(':');
  const remaining = [...after.effects];
  const rule = effect => formatCardRules({ ...after, effects: [effect] }, definitions, locale);
  for (const effect of before.effects) {
    const index = remaining.findIndex(next => effectKey(next) === effectKey(effect));
    if (index < 0) {
      parts.push(`−${rule(effect)}`);
      continue;
    }
    const [next] = remaining.splice(index, 1);
    if (rule(effect) === rule(next)) continue;
    const amounts = range(effect.amount, next.amount);
    const key = { block: 'previewUpgradeBlock', draw: 'previewUpgradeDraw', energy: 'previewEnergy',
      heal: 'previewUpgradeHeal', 'lose-hp': 'previewUpgradeHpLoss' }[effect.type];
    if (effect.type === 'attack') {
      parts.push(t('previewUpgradeDamage', hitText(effect.amount, effect.hits), hitText(next.amount, next.hits)));
    } else if (effect.type === 'status') parts.push(`${label(locale, 'status', effect.status)} ${amounts}`);
    else parts.push(key ? t(key, amounts) : range(rule(effect), rule(next)));
  }
  parts.push(...remaining.map(effect => `+${rule(effect)}`));
  return t(title, `${nameOf(locale, before)} → ${nameOf(locale, after)}`, joinPreview(parts));
}

function describeSceneConnection(state, action, targetId, locale, t) {
  const { command, price } = action;
  const { type, cardInstanceId, relicId, blessingId, choiceId } = command;
  const pack = getWorldPack(state.registry, state.floor);
  const enter = floor => t('previewPortal', floor, nameOf(locale, getWorldPack(state.registry, floor)));
  const definitions = () => getRunCardDefinitions(state.registry, state.heroId);
  const cardName = instance => nameOf(locale, resolveCardDefinition(named(definitions(), instance.cardId), instance.upgraded));
  const instance = named(state.deck, cardInstanceId);
  if (price > state.player.gold) return preview([translateReason(locale, 'Not enough gold')], 'cost');
  switch (type) {
    case 'EMBARK': {
      const hero = getHeroClass(command.heroId);
      const floor = named(state.graph.nodes, targetId).toFloor;
      return preview([t('previewEmbark', nameOf(locale, hero), floor, nameOf(locale, getWorldPack(state.registry, floor)), hero.maxHp)]);
    }
    case 'SELECT_NODE': {
      const node = named(state.graph.nodes, targetId);
      return preview([node.type === 'portal' ? enter(node.toFloor) :
        t('previewEnter', label(locale, 'previewNode', node.type) ?? label(locale, 'node', node.type))]);
    }
    case 'OPEN_TREASURE': return preview([t('previewChest')], 'positive');
    case 'LEAVE_SHOP': return preview([t('previewLeaveShop')]);
    case 'RETURN_TO_BASE': return preview([t('previewReturn')]);
    case 'CANCEL_SELECTION': return preview([t('previewCancel')]);
    case 'SMITH': {
      if (!instance) return preview([t('previewSmith')], 'positive');
      const cards = definitions();
      return preview([smithDiff(named(cards, instance.cardId), cards, locale)], 'positive');
    }
    case 'REMOVE_CARD':
      if (!instance) return preview([t('previewPickRemoval', price)], 'cost');
      break;
  }

  // Run the same transition as a drop; cloned state and RNG preserve both the
  // exact clamping and early exits without exposing random rewards in advance.
  let after;
  try { after = dispatch(state, { type: 'PLAY_CARD', cardInstanceId: action.id, targetId }); }
  catch (error) { return preview([translateReason(locale, error.message)]); }
  const before = state.player;
  const player = after.player;
  const deckRange = range(state.deck.length, after.deck.length);
  const gold = before.gold !== player.gold && t('previewGold', range(before.gold, player.gold));
  const hp = before.hp !== player.hp && t('previewHp', change(before.hp, player.hp));
  const maxHp = before.maxHp !== player.maxHp && t('previewMaxHp', change(before.maxHp, player.maxHp));
  switch (type) {
    case 'BUY_CARD': return preview([gold, t('previewBuyCard', deckRange)], 'cost');
    case 'BUY_RELIC': return preview([gold, t('previewBuyRelic', nameOf(locale, named(pack.pools.relics, relicId)))], 'cost');
    case 'REMOVE_CARD': return preview([gold, t('previewRemove', cardName(instance), deckRange)], 'cost');
    case 'REST': return preview([hp || t('previewFullHp', player.hp)], 'positive');
    case 'TAKE_REWARD': case 'SKIP_REWARD': {
      if (state.scene.source === 'treasure') return preview([t('previewCollect')], 'positive');
      const take = type === 'TAKE_REWARD';
      const boss = state.scene.source === 'boss';
      const destination = boss ? (after.phase === 'victory' ? t('previewWin') : enter(after.floor)) : '';
      return preview([t(take ? 'previewAddDeck' : boss ? 'previewSkipCard' : 'previewSkip', deckRange), destination, hp],
        take || hp ? 'positive' : 'normal');
    }
    case 'CHOOSE_BLESSING': {
      const blessing = named(pack.pools.blessings, blessingId);
      const hooks = Object.entries(blessing.hooks ?? {}).flatMap(([hook, effects]) => {
        const key = { onCombatStart: 'previewStart', onTurnStart: 'previewTurnStart', onTurnEnd: 'previewTurnEnd' }[hook];
        const bonuses = [];
        const timing = [];
        for (const effect of effects) {
          const { type, amount } = effect;
          if (hook === 'onCombatStart' && type === 'draw') bonuses.push(t('previewDrawBonus', amount));
          else if (type === 'status') {
            const status = `${signed(amount)} ${previewStatus(locale, effect.status)}`;
            timing.push(effect.target === 'all-enemies' ? t('previewAllStatus', status) : status);
          } else if (type === 'block') timing.push(t('blockBadge', amount));
          else if (type === 'energy') timing.push(t('gainEnergy', amount));
          else timing.push(formatCardRules({ effects: [effect] }, definitions(), locale));
        }
        return [timing.length && t(key, joinPreview(timing)), ...bonuses];
      });
      const granted = after.deck.filter(card => !named(state.deck, card.id));
      return preview([...granted.map(card => t('previewAddNamed', cardName(card))),
        gold, maxHp, hp || (blessing.effects?.some(effect => effect.type === 'heal') && t('previewFullHp', player.hp)),
        ...hooks, blessing.scope === 'floor' && hooks.length > 0 && t('previewFloorScope')], 'positive');
    }
    case 'CHOOSE_EVENT': {
      const event = named(pack.pools.events, named(state.graph.nodes, state.currentNodeId)?.contentId);
      const choice = named(event?.choices, choiceId);
      const relics = after.relics.length - state.relics.length;
      const added = after.deck.filter(card => !named(state.deck, card.id));
      const removed = state.deck.filter(card => !named(after.deck, card.id)).length;
      const cursed = added.some(card => named(definitions(), card.cardId).type === 'curse');
      const upgrades = after.deck.filter(card => card.upgraded && named(state.deck, card.id)?.upgraded === false).length;
      const parts = [gold, maxHp, hp, relics && t('previewRelics', relics), upgrades && t('previewRandomUpgrade', upgrades),
        removed && t('previewRandomRemove', removed), ...added.map(card => t('previewAddNamed', cardName(card))),
        state.deck.length !== after.deck.length && t('previewDeck', deckRange)];
      if (!hp && choice.effects.some(effect => effect.type === 'heal')) parts.push(t('previewFullHp', player.hp));
      if (after.phase === 'defeat') parts.unshift(t('previewDefeat'));
      return preview(parts.some(Boolean) ? parts : [t('previewLeaveEvent')],
        cursed || after.phase === 'defeat' || player.hp < before.hp ? 'danger' : player.gold < before.gold || removed ? 'cost' :
        player.hp > before.hp || gold || relics || added.length || upgrades || maxHp ? 'positive' : 'normal');
    }
    default: return preview([t('actionUnavailable')]);
  }
}

export function describeConnectionPreview(state, cardId, targetId, locale = 'en') {
  const t = translator(locale);
  if (state.phase === 'combat') return describeCombatConnection(state, cardId, targetId, locale, t);
  const action = named(getActionCards(state), cardId);
  return action?.legalTargets.includes(targetId) ? describeSceneConnection(state, action, targetId, locale, t) :
    preview([translateReason(locale, action ? 'Illegal target' : 'No such action card')]);
}

function mapView(state, pack, locale) {
  const { graph, currentNodeId, visitedNodeIds } = state;
  const reachable = state.phase === 'map' || state.phase === 'base' ?
    getReachableNodeIds(graph, currentNodeId, visitedNodeIds) : [];
  const nodes = graph.nodes.map(node => ({
    id: node.id, type: node.type, label: label(locale, 'node', node.type), row: node.row,
    x: 180 + (node.column - (graph.rows[node.row].length - 1) / 2) * 105, y: 22 + node.row * 50,
    reachable: reachable.includes(node.id), current: node.id === currentNodeId, visited: visitedNodeIds.includes(node.id),
    ...artSlot(node.type, node, pack.targets?.[node.id]),
  }));
  return { nodes, rows: graph.rows, edges: graph.edges, width: 360, height: 344 };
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
    if (type === 'EMBARK') {
      const hero = getHeroClass(command.heroId);
      const hp = t('hpDelta', hero.maxHp);
      const archetype = label(locale, 'archetype', hero.id);
      const counts = new Map();
      for (const { cardId } of hero.starterDeck) counts.set(cardId, (counts.get(cardId) ?? 0) + 1);
      const starter = [...counts].map(([id, n]) => t('starterCount', nameOf(locale, named(hero.starterCards, id)), n)).join(' · ');
      return { id, type: 'action', name: t('embark', nameOf(locale, hero)), keywords: [], ...artSlot('portal', hero),
        embark: { hp, archetype }, rules: t('starterSummary', hp, archetype, hero.starterDeck.length, starter),
        legalTargets, playable: legalTargets.length > 0, repeatable: legalTargets.length === 1 };
    }
    const choice = named(event?.choices, choiceId);
    const source = choice ?? named(pack.pools?.blessings, blessingId) ?? named(pack.pools?.relics, relicId);
    const instance = named(state.deck, cardInstanceId);
    const print = (cardId, viewId = id) => cardView(resolveCardDefinition(named(definitions, cardId)), viewId, definitions, locale, state.heroId);
    const grants = blessingId ? (source.effects ?? []).flatMap(effect => effect.type === 'card' ? [print(effect.cardId, effect.cardId)] : []) : [];
    const card = cardId ? print(cardId) : instance ?
      cardFromInstance(instance, definitions, locale, state.heroId, type === 'SMITH' || instance.upgraded) : grants[0];
    const treasureContinue = type === 'SKIP_REWARD' && state.scene.source === 'treasure';
    const name = treasureContinue ? t('continueTreasure') :
      (grants.length ? nameOf(locale, source) : card?.name) ?? (source ? nameOf(locale, source) : label(locale, 'action', id) ?? t('unknownName'));
    const fallbackIcon = state.phase === 'map' || treasureContinue ? 'advance' :
      relicId ? 'relic' : type === 'REMOVE_CARD' ? 'pedestal' : state.phase;
    let rules = grants.length ? [worldCopy(locale, source, 'description'),
      ...grants.map(grant => grant.rules)].filter(Boolean).join(' · ') :
      card?.rules ?? worldCopy(locale, source, 'description');
    if (treasureContinue) rules = t('continueTreasureRules');
    else if (!rules && actionRules[type]) rules = t(actionRules[type]);
    if (type === 'REST') rules = t('restHeal', Math.floor(state.player.maxHp * 0.30));
    if (type === 'SMITH') rules = card ? t('upgradeCard', card.name, card.rules) : t('chooseUpgrade');
    if (type === 'REMOVE_CARD') rules = card ? `${t('removeCard', card.name)} · ${card.rules}` : t('chooseRemoval');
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
    // Scene actions target a pedestal, altar, etc., not the printed combat target.
    return { type: 'action', keywords: [], ...artSlot(fallbackIcon, source), ...card, id, name, targetMode: undefined,
      ...(grants.length ? { grantedCards: grants } : {}),
      rules: rules ?? t('unknownDescription'), price, legalTargets: reason ? [] : legalTargets,
      playable: !reason && legalTargets.length > 0, disabledReason: translateReason(locale, reason), repeatable: legalTargets.length === 1 };
  });
}

export function combatViews(state, locale, print = instance => cardFromInstance(instance, state.combat.cards, locale, state.heroId)) {
  const { combat } = state;
  return combat.hand.map(instance => {
    const card = print(instance);
    const first = card.targetMode === 'single-enemy' ? combat.enemies.find(enemy => enemy.hp > 0)?.id : null;
    const { legalTargets, reason } = inspectCardPlay(state, card.id, first);
    return { ...card, playable: reason === null, disabledReason: card.unplayable ?? translateReason(locale, reason),
      legalTargets: reason ? [] : card.targetMode === 'none' ? ['player'] : legalTargets,
      repeatable: card.targetMode !== 'single-enemy' };
  });
}

export const statusesOf = (actor, locale) => Object.entries(actor.statuses ?? {}).filter(([, amount]) => amount !== 0)
  .map(([id, amount]) => ({ id, amount, label: label(locale, 'status', id), short: label(locale, 'shortStatus', id) }));

const priorityStatuses = ['weak', 'vulnerable', 'strength', 'frail', 'poison', 'thorns'];

export function statusChips(statuses, limit, overflow = limit - 1) {
  if (statuses.length <= limit) return { shown: statuses, hidden: 0 };
  const priority = id => priorityStatuses.includes(id) ? priorityStatuses.indexOf(id) : priorityStatuses.length;
  const shown = [...statuses].sort((a, b) => priority(a.id) - priority(b.id)).slice(0, overflow);
  return { shown, hidden: statuses.length - shown.length };
}

export function bandFor({ phase, mode, reward }) {
  switch (phase) {
    case 'shop': return mode === 'remove' ? 'shop-remove' : 'shop-browse';
    case 'rest': return mode === 'smith' ? 'rest-smith' : 'rest-choice';
    case 'reward': return reward.source === 'treasure' ? 'reward-treasure' : 'reward-draft';
    case 'victory': case 'defeat': return 'receipt';
    default: return phase;
  }
}

const pileIds = ['drawPile', 'discardPile', 'exhaustPile'];
const cardTypes = ['attack', 'skill', 'power', 'status', 'curse'];
const rarities = ['starter', 'common', 'uncommon', 'rare', 'special'];
const originIds = ['class', '21', '22', '23'];
const modifierCategories = { relics: 'relic', blessings: 'blessing' };
const compareKey = (a, b) => a.stackKey < b.stackKey ? -1 : a.stackKey > b.stackKey ? 1 : 0;
const copyCount = stacks => stacks.reduce((total, { count }) => total + count, 0);

function aggregate(views) {
  const stacks = new Map();
  for (const view of views) {
    const stack = stacks.get(view.stackKey);
    if (stack) stack.count++;
    else stacks.set(view.stackKey, { ...view, count: 1 });
  }
  // No stable-sort fallback to insertion order, even before a query is applied.
  return [...stacks.values()].sort(compareKey);
}

export function inspectorCards(instances, definitions, locale, heroId) {
  const effectKeys = effects => effects?.map(({ type, amount, target, hits, status, cardId, pile }) =>
    [type, amount, target, hits, status, cardId, pile]);
  return instances.map(({ cardId, upgraded }) => {
    const def = resolveCardDefinition(named(definitions, cardId), upgraded);
    const { id: definitionId, ...card } = cardView(def, cardId, definitions, locale, heroId);
    const keywords = cardKeywords(def);
    if (card.unplayable) keywords.push('unplayable');
    // Use only printed variant inputs, never instance IDs or pile positions.
    // The key is independent of language so an open detail survives translation.
    const stackKey = JSON.stringify(['card', definitionId, card.upgraded, card.cost, def.targetMode,
      keywords, effectKeys(def.effects), effectKeys(def.endTurnInHand)]);
    return { ...card, category: 'card', definitionId, stackKey, keywordDetails: keywords.map(id => ({ id,
      name: id === 'unplayable' ? card.unplayable : label(locale, 'keyword', id), text: label(locale, 'keywordHelp', id) })) };
  });
}

export function inspectorModifier(def, floor, category, definitions, locale) {
  const t = translator(locale);
  const effectText = effect => {
    switch (effect.type) {
      case 'gold': return t('pickupGold', effect.amount);
      case 'card': return t('pickupCard', nameOf(locale, named(definitions, effect.cardId)));
      case 'relic': return t('eventRelic');
      case 'upgrade': return t('eventUpgrade');
      case 'remove': return t('eventRemove');
      default: return formatCardRules({ effects: [effect] }, definitions, locale);
    }
  };
  const section = (id, effects) => ({ id, label: label(locale, 'timing', id), effects: effects.map(effectText) });
  const pickup = category === 'blessing' && def.effects?.length ? section('pickup', def.effects) : null;
  const hooks = Object.entries(def.hooks ?? {}).filter(([id, effects]) => effects.length && label(locale, 'timing', id))
    .map(([id, effects]) => section(id, effects));
  const auto = category === 'relic' || hooks.length > 0;
  return { category, type: category, definitionId: def.id, stackKey: JSON.stringify([category, def.id, floor]),
    name: nameOf(locale, def), typeLabel: t(category), displayRarity: 'none', upgraded: false,
    origin: originOf({ pool: 'world', floor }, locale), costLabel: auto ? t('auto') : null,
    scope: def.scope ?? null, scopeLabel: label(locale, 'scope', def.scope) ?? null,
    pickup, hooks, ...artSlot(category === 'relic' ? 'pendant' : 'altar-card', def) };
}

function buildInspectorZones(state, definitions, locale) {
  const relicDefs = new Map(state.registry.flatMap(pack => (pack.pools?.relics ?? []).map(def => [def.id, { def, floor: pack.floor }])));
  const relics = state.relics.map(id => {
    const { def, floor } = relicDefs.get(id);
    return inspectorModifier(def, floor, 'relic', definitions, locale);
  });
  const blessings = state.blessings.flatMap(({ id, floor }) => {
    const def = named(getWorldPack(state.registry, floor).pools.blessings, id);
    return def.scope === 'run' || floor === state.floor ? [inspectorModifier(def, floor, 'blessing', definitions, locale)] : [];
  });
  const zone = (id, views) => ({ id, name: label(locale, 'inspectorZone', id), count: views.length, stacks: aggregate(views) });
  return [zone('run', [...inspectorCards(state.deck, definitions, locale, state.heroId), ...relics, ...blessings]),
    ...(state.phase === 'combat' ? pileIds.map(id => zone(id, inspectorCards(state.combat[id], state.combat.cards, locale, state.heroId))) : [])];
}

export function inspectorEntry(zones, control) {
  if (control === 'items' && named(zones, 'items')) return { zone: 'items', primary: 'items' };
  if (control === 'deck' || control === 'relics') return { zone: 'run', primary: control };
  if (pileIds.includes(control) && named(zones, control)) return { zone: control, primary: 'all' };
  return null;
}

export function queryInspector(zones, query = {}, locale = 'en') {
  const t = translator(locale);
  const zone = named(zones, query.zone) ?? zones[0];
  const run = zone.id === 'run';
  const items = zone.id === 'items';
  // A separate Items zone opts out of Classic's mixed run zone.
  const runGroups = named(zones, 'items') ? ['deck'] : ['deck', 'relics', 'blessings'];
  const groups = items ? ['items', 'cargo', 'relics'] : [...(run ? runGroups : ['all']), ...cardTypes];
  const primary = groups.includes(query.primary) ? query.primary : groups[0];
  const deckCards = !items && !Object.hasOwn(modifierCategories, primary);
  const group = id => zone.stacks.filter(stack => id === 'all' ||
    (id === 'items' ? ['relic', 'cargo'].includes(stack.category) : id === 'deck' ? stack.category === 'card' :
      (modifierCategories[id] ?? id) === stack.type));
  const chips = groups.map(id => ({ id, name: cardTypes.includes(id) ? label(locale, 'cardType', id) : t(id === 'all' ? 'allCards' : id),
    count: copyCount(group(id)) }));
  const origin = originIds.includes(query.origin) ? query.origin : 'any';
  const rarity = deckCards && rarities.includes(query.rarity) ? query.rarity : 'any';
  const upgraded = deckCards && query.upgraded === true;
  const sortIds = deckCards ? ['name', 'copies', 'energy'] : ['name', 'copies'];
  const sort = sortIds.includes(query.sort) ? query.sort : 'name';
  const options = {
    origin: [{ id: 'any', name: t('any') }, { id: 'class', name: t('originClass') },
      ...originIds.slice(1).map(id => ({ id, name: label(locale, 'worldOrigin', id) }))],
    rarity: deckCards ? [{ id: 'any', name: t('any') }, ...rarities.map(id => ({ id, name: label(locale, 'rarity', id) }))] : [],
    sort: sortIds.map(id => ({ id, name: label(locale, 'inspectorSort', id) })),
  };
  const filters = [origin !== 'any' && named(options.origin, origin).name,
    rarity !== 'any' && named(options.rarity, rarity).name, upgraded && t('upgradedOnly')].filter(Boolean);
  const selected = group(primary);
  const stacks = selected.filter(stack => (origin === 'any' || origin === stack.origin?.kind || origin === String(stack.origin?.floor)) &&
    (rarity === 'any' || stack.displayRarity === rarity) && (!upgraded || stack.upgraded));
  const collator = new Intl.Collator(locale === 'zh' ? 'zh-CN' : 'en');
  const cost = card => card.cost ?? Infinity;
  stacks.sort((a, b) => (sort === 'copies' ? b.count - a.count : sort === 'energy' ? cost(a) - cost(b) : 0) ||
    collator.compare(a.name, b.name) || compareKey(a, b));
  const emptyKey = !zone.count && !run && !items ?
    { drawPile: 'emptyDrawPile', discardPile: 'emptyDiscardPile', exhaustPile: 'emptyExhaustPile' }[zone.id] :
    ({ deck: 'emptyDeck', relics: 'noRelics', blessings: 'noBlessings', items: 'noItems', cargo: 'noCargo' }[primary] ?? 'noCardsOfType');
  return { query: { zone: zone.id, primary, origin, rarity, upgraded, sort }, zones: zones.map(({ id, name }) => ({ id, name })),
    deckCards, chips, options, filters, stacks, count: copyCount(stacks), total: copyCount(selected), orderHidden: zone.id === 'drawPile',
    empty: !selected.length ? { text: t(emptyKey), filtered: false } : !stacks.length ? { text: t('noMatches'), filtered: true } : null };
}

export function buildInspectorModel(state, query, locale = 'en') {
  return queryInspector(buildInspectorZones(state, getRunCardDefinitions(state.registry, state.heroId), locale), query, locale);
}

export function buildViewModel(state, locale = 'en') {
  const t = translator(locale);
  const { phase, floor, player, combat, scene } = state;
  const pack = getWorldPack(state.registry, floor);
  const definitions = getRunCardDefinitions(state.registry, state.heroId);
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
  const inspectorZones = buildInspectorZones(state, definitions, locale);
  const model = {
    phase, floor, locale, seed: state.seed, title: nameOf(locale, pack),
    subtitle: worldCopy(locale, pack, 'subtitle') ?? t('unknownDescription'),
    theme: { ...pack.theme.palette, ...artSlot(pack.theme.icon, pack.theme, pack) },
    hp: player.hp, maxHp: player.maxHp, gold: player.gold,
    deck: state.deck.map(instance => cardFromInstance(instance, definitions, locale, state.heroId)),
    relics: state.relics.map(id => modifierView(named(relics, id))),
    inspectorZones, cards, map,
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
      const hero = getHeroClass(state.heroId ?? DEFAULT_HERO_ID);
      model.player = { ...target('player', nameOf(locale, hero), 'player', hero), hp: player.hp, maxHp: player.maxHp,
        block: player.block, energy: player.energy, maxEnergy: player.maxEnergy, statuses: statusesOf(player, locale) };
      model.enemies = enemies.filter(enemy => enemy.hp > 0).map(enemy => ({
        ...target(enemy.id, nameOf(locale, enemy.definition), 'enemy', enemy.definition),
        hp: enemy.hp, maxHp: enemy.maxHp, block: enemy.block, statuses: statusesOf(enemy, locale),
        intent: enemyIntentView(enemy, player, summons, combat.cards, locale),
      }));
      model.targets = [...model.enemies, model.player];
      model.piles = inspectorZones.slice(1).map(pile => ({ ...pile, name: label(locale, 'pile', pile.id) }));
      break;
    }
    case 'reward':
      model.targets = [scene.source === 'treasure' ? target('reward', t('treasureSpoils'), 'treasure') :
        target('reward', t('reward'), 'reward')];
      model.reward = { source: scene.source, gold: scene.gold,
        relic: scene.relicId ? modifierView(named(relics, scene.relicId)) : null,
        relicTablet: inspectorZones[0].stacks.find(stack => stack.category === 'relic' && stack.definitionId === scene.relicId) };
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
      if (scene.mode === 'browse') {
        const shelf = (offers, prefix) => offers.map(({ id, purchased }) => ({
          id: `${prefix}-${id}`, sold: purchased,
        }));
        model.shelf = { cards: shelf(scene.cards, 'buy'), relics: shelf(scene.relics, 'relic') };
      }
      break;
    case 'victory': case 'defeat':
      model.targets = [target('base', t('returnToBase'), 'portal')];
      model.receipt = createRunReceipt(state);
      break;
  }
  return { ...model, band: bandFor(model) };
}
