import { resolveCardDefinition } from '../engine/effects.js';
import { inspectEraPlay, permanentEraCards, previewEraPlay } from '../engine/world-era-combat.js';
import { currentEraEvent, currentEraNode, eraDestinations, eraDistrictSlots, eraDoorHints, eraQuotes, eraReachable,
  eraRemovable, eraReward, eraStock, eraUpgrade, eraWorldCleared, resolveEraVerb } from '../engine/world-era.js';
import { eraNodeId } from '../engine/world-era-map.js';
import { CURSE_CARDS } from '../worlds/affliction-cards.js';
import { BOX, CLASP, ERA_COUNTDOWN_CURSES, ERA_RELICS, FREQUENCY_JAM } from '../worlds/era-items.js';
import { ERA_EVENTS, ERA_ROWS, ERA_ROW_FIXTURES, eraPeacefulSite, FIRST_KILN_PAY } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { getHeroClass } from '../worlds/heroes.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { battleStage } from './battle-stage-view.js';
import { sourceBadge } from './floor-pack-view.js';
import { label, translateReason, worldCopy } from './i18n.js';
import { artSlot, cardView, enemyIntentView, formatPreview, inspectorCards, inspectorModifier, smithDiff, statusesOf } from './viewmodel.js';
import { eraRating, eraTranslator } from './worlds-era-copy.js';
import { eraEventOnNode, eraOutcome, eraSeat, eraStory, eraText } from './worlds-era-story.js';
import { backdrop, button, decorateCard, heading, inspectorZone, worldsHud } from './worlds-view.js';

const floors = { kiln: 21, marsh: 22, preview: 23 };
const cargo = { 'sealed-forge-core': ['kiln', 'coreDescription'], 'cut-prism': ['marsh', 'prismDescription'],
  'furnace-cipher-log': ['kiln', 'stripDescription'] };
const glyphs = { normal: 'combat', elite: 'elite', shop: 'shop', rest: 'rest', endpoint: 'boss', attack: 'combat',
  deliver: 'treasure', talk: 'talk', observe: 'observe', goods: 'treasure', cards: 'skill', relics: 'relic', back: 'advance' };
const groups = { goods: ['good', 'shopGoods'], cards: ['card', 'shopCards'], relics: ['relic', 'shopRelics'] };
const piles = ['drawPile', 'discardPile', 'exhaustPile'];
export const eraCardCatalog = (state, extraCards = []) => [...permanentEraCards(state.heroId), ...CURSE_CARDS, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card),
  FREQUENCY_JAM, ...Object.values(EXPEDITION_WORLDS).flatMap(world => world.boundSkills.map(skill => skill.card)), ...extraCards];
const rarity = (locale, tier) => label(locale, 'rarity', tier);
const sceneWorld = state => state.scene.world ?? state.visits[state.scene.visit]?.world;
const defOf = (defs, id) => defs?.find(def => def.id === id);
const namedChoice = (state, verb) => currentEraEvent(state)?.choices.find(entry => entry.id === verb);
const reasonText = (result, t) => t(result.reasonKey ?? 'invalidSelection');
const destinationName = (t, world) => world === 'preview' ? t('previewF23') : `F${floors[world]}`;
const fixtureIcons = { 'shop-counter': 'shop', 'rest-bench': 'rest', 'crown-anvil': 'anvil', 'prism-socket': 'pedestal' };

export function itemView(id, locale, defs) {
  const t = eraTranslator(locale);
  const relic = defOf(ERA_RELICS, id);
  if (relic) {
    const view = inspectorModifier({ ...relic, name: relic.name.en }, floors[relic.world], 'relic', defs, locale);
    const special = id === CLASP ? t('claspRule') : id === BOX ? t('boxRule') : null;
    return { ...view, name: eraText(relic.name, locale), displayRarity: relic.rarity,
      scopeLabel: `${t(relic.faction)} · ${rarity(locale, relic.rarity)}`,
      hooks: special ? [{ id: 'custody', label: rarity(locale, 'special'), effects: [special] }] : view.hooks };
  }
  const [world, description] = cargo[id];
  return { ...artSlot(id === 'furnace-cipher-log' ? 'observe' : 'treasure'), name: t(id), category: 'cargo', type: 'cargo',
    definitionId: id, stackKey: `cargo:${id}`, displayRarity: 'none', typeLabel: t('cargo'), description: t(description), hooks: [],
    origin: { kind: 'world', floor: floors[world], short: t(world), full: `${t('floorChip', floors[world])} · ${t(world)}` } };
}
const hookText = view => view.hooks.map(({ label: timing, effects }) => `${timing}: ${effects.join(' · ')}`).join(' · ');

export function cardPrinter(state, locale, defs, ally, { formatCard } = {}) {
  const t = eraTranslator(locale);
  const master = new Map(state.deck.map(instance => [instance.id, instance]));
  const apply = (view, cardId, instanceId, tile) => {
    if (cardId === FREQUENCY_JAM.id) return { ...view, name: locale === 'zh' ? FREQUENCY_JAM['zh-CN'] : FREQUENCY_JAM.name,
      rules: t('jamRule'), micro: t('jamMicro') };
    const curse = defOf(ERA_COUNTDOWN_CURSES, cardId);
    if (!curse) return decorateCard(view, cardId, t, tile, ally, locale);
    const remaining = master.get(instanceId)?.combatsRemaining;
    const countdown = remaining ? t('hungoverCount', remaining) : t('unplayable');
    return { ...view, name: eraText(curse.name, locale), micro: countdown, unplayable: countdown, rules: t('hungoverRule'),
      keywordDetails: [], ...(view.stackKey && { stackKey: `${view.stackKey}:${remaining}` }) };
  };
  const finish = (view, instance) => formatCard ? formatCard(view, defOf(defs, instance.cardId), instance) : view;
  const print = instance => {
    const { id, cardId, upgraded } = instance;
    return finish(apply(cardView(resolveCardDefinition(defOf(defs, cardId), upgraded),
      id, defs, locale, state.heroId), cardId, id, false), instance);
  };
  const zone = (id, instances) => inspectorZone(id, inspectorCards(instances, defs, locale, state.heroId)
    .map((view, i) => finish(apply(view, view.definitionId, instances[i].id, true), instances[i])), label(locale, 'inspectorZone', id));
  return { print, zone };
}

export function choiceSteps(state, verb, selection, findChoice = namedChoice) {
  if (verb === 'rest') return selection ? [] : [{ key: 'upgrade', index: 0, scalar: true }];
  const choice = findChoice(state, verb);
  const effects = [...(choice?.cost ?? []), ...(choice?.effects ?? [])];
  const steps = [];
  for (const effect of effects) {
    const { type } = effect;
    if (['give', 'exchange', 'salvage'].includes(type) && !selection?.give) steps.push({ key: 'give', effect });
    if (type === 'card-offer' && effect.choose && !selection?.pick) steps.push({ key: 'pick', effect });
    if ((type === 'upgrade' && !effect.random) || type === 'remove') {
      const count = (type === 'remove' ? effect.max : effect.count) ?? 1;
      const index = selection?.[type]?.length ?? 0;
      if (index < count) steps.push({ key: type, effect, index });
    }
  }
  return steps;
}

// Only offer picks with at least one legal completion. This is a search over
// the tiny authored selection shape; final deck/custody validation is the resolver's.
export function eraPickerOptions(state, locale, verb, entityId, selection = null,
  { resolve = resolveEraVerb, findChoice = namedChoice, extraCards = [], formatCard, upgradeText = smithDiff,
    relicOf = id => defOf(ERA_RELICS, id), getItem = itemView, removable = eraRemovable, upgrade = eraUpgrade } = {}) {
  const t = eraTranslator(locale);
  const defs = eraCardCatalog(state, extraCards);
  const { print } = cardPrinter(state, locale, defs, undefined, { formatCard });
  function choices(partial) {
    const resolved = resolve(state, verb, entityId, partial);
    const [step] = choiceSteps(state, verb, partial, findChoice);
    if (!step) return { resolved, options: [] };
    const { key, effect, index, scalar } = step;
    const next = id => scalar ? id : { ...partial, [key]: ['give', 'pick'].includes(key) ? id : [...(partial?.[key] ?? []), id] };
    const absent = id => !partial?.remove?.includes(id) && !partial?.upgrade?.includes(id);
    let options;
    switch (key) {
      case 'give': options = state.items.filter(id => {
        const relic = relicOf(id);
        return relic && (!effect.faction || effect.faction === relic.faction) && (!effect.tiers || effect.tiers.includes(relic.rarity));
      }).map(id => {
        const item = getItem(id, locale, defs);
        return { id, name: item.name, detail: [item.scopeLabel, item.description, hookText(item)].filter(Boolean).join(' · ') };
      }); break;
      case 'remove': options = removable(state, effect.filter, extraCards).filter(card => absent(card.id)).map(card => ({ id: card.id,
        name: print(card).name, detail: `${print(card).rules} · #${card.id.split('-').at(-1)}` })); break;
      case 'upgrade': options = state.deck.filter(card => absent(card.id) && upgrade(state, card.id, extraCards)).map(card => ({ id: card.id,
        name: print(card).name, detail: upgradeText(defOf(defs, card.cardId), defs, locale, upgrade(state, card.id, extraCards)) })); break;
      case 'pick': options = (resolved.offers ?? []).map(def => {
        const card = print({ id: def.id, cardId: def.id, upgraded: effect.upgraded });
        return { id: def.id, name: card.name, detail: `${t('energyAmount', card.cost)} · ${card.rules}` };
      }); break;
    }
    return { resolved, step, options: options.map(option => ({ ...option, selection: next(option.id) })) };
  }
  function viable(partial) {
    const result = resolve(state, verb, entityId, partial);
    return result.allowed || choices(partial).options.some(option => viable(option.selection));
  }
  const { resolved, step, options } = choices(selection);
  const canConfirm = resolved.allowed && Boolean(step?.key === 'remove' && !choiceSteps(state, verb, selection, findChoice).slice(1).length);
  const title = step && ({ give: () => t('chooseSacrifice'), pick: () => t('chooseOffered'),
    remove: () => t('chooseRemove', step.index + 1), upgrade: () => t('chooseTune', step.index + 1) })[step.key]();
  return { title, canConfirm, options: options.filter(option => viable(option.selection)), reason: reasonText(resolved, t) };
}

export function effectsText(state, locale, effects, choice, custom = false,
  { extraCards = [], formatCard, upgradeText = smithDiff, getItem = itemView, formatEffect } = {}) {
  const t = eraTranslator(locale);
  const gold = n => custom && locale !== 'zh' ? `${n}G` : t('goldShort', n);
  const defs = eraCardCatalog(state, extraCards);
  const { print } = cardPrinter(state, locale, defs, undefined, { formatCard });
  const item = id => getItem(id, locale, defs);
  const card = (id, upgraded) => print({ id, cardId: id, upgraded }).name;
  const give = id => [t('giveExact', item(id).name), hookText(item(id))].filter(Boolean).join(' · ');
  return effects.flatMap(effect => {
    const custom = formatEffect?.(effect, { print, item });
    if (custom != null) return custom;
    const { amount, type } = effect;
    switch (type) {
      case 'gold': return `${amount < 0 ? '−' : '+'}${gold(Math.abs(amount))}`;
      case 'lose-hp': return t('aidHp', amount).replace(/ · $/, '');
      case 'heal': case 'full-heal': return t('healed', amount);
      case 'max-hp': return t('maxHPGain', amount, effect.maxHP);
      case 'heal-roll': return effect.outcomes.map(({ heal, probability, cardId }) =>
        [t('tinOdds', probability * 100, heal), cardId && t('receive', card(cardId))].filter(Boolean).join(' · '));
      case 'remove': return effect.cards.map(instance => t('removeExact', `${print(instance).name} · #${instance.id.split('-').at(-1)}`));
      case 'upgrade': return effect.cards.map(entry => upgradeText(defOf(defs, entry.before.id), defs, locale, entry));
      case 'card': case 'card-offer': return t('receive', card(effect.cardId, choice?.effects.some(op => op.type === 'card-offer' && op.upgraded)));
      case 'curse': return `${card(effect.cardId)} · ${t('hungoverCount', effect.combatsRemaining)}`;
      case 'relic': {
        const spec = choice?.effects.find(op => op.type === 'relic');
        return !effect.itemId ? t('noUnownedRelic') : spec ?
          t('tradeReward', spec.sameFaction ? t(spec.faction) : t('relic'), rarity(locale, spec.tier), 1) : t('victoryPrize', item(effect.itemId).name);
      }
      case 'give': case 'salvage': case 'exchange': {
        const output = effect.outputs[0] && defOf(ERA_RELICS, effect.outputs[0]);
        return [give(effect.give), ...(output ? [t('tradeReward', t(output.faction), rarity(locale, output.rarity), effect.outputs.length)] : []),
          ...(effect.gold ? [`+${gold(effect.gold)}`] : [])];
      }
      case 'linked': return [effect.take && give(effect.take), effect.removed && t('removeExact', card(FREQUENCY_JAM.id)),
        effect.removed ? t('reservedLabReward') : effect.outputs.map(id => t('receive', item(id).name)).join(' · '),
        effect.removed && (custom ? t('decodedTapes') : `${t('decodedTapes')} · ${t('permanentSeat')}`),
        effect.card && t('receive', print(effect.card).name) + (effect.card.combatsRemaining ? ` · ${t('hungoverCount', effect.card.combatsRemaining)}` : ''),
        effect.outputs.includes(CLASP) && t('claspRule')].filter(Boolean);
      case 'aid': return effect.cardId ? [`${t('floorBound')} · ${t(effect.cardId)}`,
        t('duelQuote', effect.after.duel.hp), t('deliverQuote', t(effect.after.deliver.itemId), t('goldShort', effect.after.deliver.gold))] : [t('noExtraSkill')];
      default: return [];
    }
  });
}

function deliveryLine(t, quote) {
  const tribute = t('goldShort', quote.gold);
  return quote.freight ? t('freightTotal', t(quote.itemId), t('goldShort', quote.freight), tribute, t('goldShort', quote.total)) :
    t('deliverQuote', t(quote.itemId), tribute);
}

export function eraForecast(state, locale, verb, result) {
  const t = eraTranslator(locale);
  if (!result.allowed) return [result.params?.quote && deliveryLine(t, result.params.quote), reasonText(result, t)].filter(Boolean);
  if (result.readOnly) return [t(verb === 'talk' ? 'talkForecast' : 'observeForecast')];
  const { attack, quote, freight, offer, event, warning, service, upgrade, heal, arrival } = result.params;
  const defs = eraCardCatalog(state);
  const world = sceneWorld(state);
  if (attack) {
    const { enemies } = attack.encounter;
    const cast = currentEraEvent(state)?.cast ?? [];
    const roster = enemies.map(def => `${eraText(defOf(cast, def.id)?.name, locale) ?? worldCopy(locale, def)} ${def.maxHp}`).join(' + ');
    const total = enemies.reduce((n, enemy) => n + enemy.maxHp, 0);
    const effect = attack.assistDef?.effects[0];
    const ally = effect ? t('allyPreview', eraText(attack.ally.assistName, locale), cardView(resolveCardDefinition(attack.assistDef),
      attack.assistDef.id, [...defs, attack.assistDef], locale, state.heroId).rules) : t('noAlly');
    return [`${t('encounterSize', enemies.length)} · ${t('rosterHp', enemies.length > 1 ? `${roster} = ${total}` : roster)}`,
      ally, ...(attack.quote ? endpointResult(state, locale, -1, attack.transit) : attack.forecast.length ?
        [...(attack.forecast.some(effect => effect.type === 'aid' && effect.cardId) ? [t('victoryAid')] : []),
          ...effectsText(state, locale, attack.forecast)] : [t('noLoot')]), t('carryCap', state.hp)];
  }
  if (freight) return [t('buyExact', t(freight), t('goldShort', quote.freight)), t('transit')];
  if (quote) return [deliveryLine(t, quote), ...endpointResult(state, locale, 1, eraQuotes(state).transit)];
  if (offer) {
    const view = offer.kind === 'card' ? cardPrinter(state, locale, defs).print({ id: offer.id, cardId: offer.id }) : itemView(offer.id, locale, defs);
    return [t('buyExact', view.name, t('goldShort', offer.price)), offer.kind === 'card' ?
      [t('energyAmount', view.cost), view.rules, ...view.keywords].join(' · ') : hookText(view) || view.description];
  }
  if (event) return [warning && t('closesAddress', itemView(warning.closesAddressWith, locale, defs).name),
    ...effectsText(state, locale, event.forecast, namedChoice(state, verb))].filter(Boolean);
  if (upgrade) return [smithDiff(defOf(defs, upgrade.before.id), defs, locale)];
  if (service) return [`−${t('goldShort', service.cost)} · ${t('healed', service.heal)}`];
  if (heal != null) return [t('healed', heal)];
  if (verb === 'skip-travel') return [t('skipTravelConfirm', destinationName(t, arrival.world ?? state.visits[arrival.visit]?.world ?? (arrival.kind === 'previewBoundary' ? 'preview' : world)))];
  return [t('farewell')];
}

function endpointResult(state, locale, direction, transit) {
  const t = eraTranslator(locale);
  const world = sceneWorld(state), star = state.stars[world];
  return [t('outcome', eraRating(locale, world, star), eraRating(locale, world, star + direction)),
    transit ? t('transit') : !eraWorldCleared(state, world) &&
      (world === 'kiln' ? t('firstUnlock', t('goldShort', FIRST_KILN_PAY)) : t('firstMarshClear'))].filter(Boolean);
}

function combatReason(locale, reason) {
  const key = { 'No unstunned Furnace-kin target': 'noJamTarget', 'Illegal Frequency Jam target': 'illegalJamTarget' }[reason];
  return key ? eraTranslator(locale)(key) : translateReason(locale, reason);
}

export function eraCombatPreview(state, card, targetId, locale,
  preview = (state, id, target) => previewEraPlay(state.scene, id, target, state.items)) {
  const t = eraTranslator(locale);
  const { scene } = state;
  const trace = preview(state, card.id, ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId);
  if (!trace.playable) return { lineText: combatReason(locale, trace.reason), tone: 'neutral', targetDeltas: {} };
  const parts = [];
  const formatted = formatPreview({ ...trace, blockGain: trace.blockGain - trace.claspBlock }, locale);
  const delta = (actor, badgeText, tone) => ({ ...actor, badgeText, tone });
  const targetDeltas = Object.fromEntries(trace.targets.map(foe => [foe.id, delta(foe,
    [foe.hits && `${foe.hpBefore}→${foe.hpAfter}`, !foe.hits && formatted.targets[foe.id]].filter(Boolean).join(' · '),
    foe.lethal ? 'lethal' : 'normal')]));
  const { player, stun } = trace;
  if (stun) {
    const enemy = scene.combat.enemies.find(actor => actor.id === stun.targetId);
    const original = enemyIntentView(enemy, scene.combat.player, scene.combat.summons, scene.combat.cards, locale);
    const text = eraText(stun, locale);
    targetDeltas[enemy.id] = delta({ hpBefore: enemy.hp, hpAfter: enemy.hp }, text, 'positive');
    return { lineText: [text, t('noDamage'), t('originalIntent', `${original.name} · ${original.label}`)].join(' · '),
      compactText: text, tone: 'positive', targetDeltas };
  }
  const clasp = trace.claspBlock && t('claspBlock', trace.claspBlock);
  if (clasp) parts.push(clasp);
  for (const foe of trace.targets) {
    if (foe.hits) parts.push(`${t('damage', foe.totalDamage)} · ${t('previewHp', `${foe.hpBefore}→${foe.hpAfter}`)}`);
    if (!foe.hits && formatted.targets[foe.id]) parts.push(formatted.targets[foe.id]);
    if (foe.lethal) parts.push(t('lethal'));
  }
  if (formatted.targets.player) parts.push(formatted.targets.player);
  if (player.hpLoss) parts.push(t(trace.recoil.hpLoss ? 'previewThorns' : 'previewHp', `${player.hpBefore}→${player.hpAfter}`));
  if (trace.recoil.blocked) parts.push(t('previewThornsBlock', trace.recoil.blocked));
  targetDeltas.player = delta(player, clasp || formatted.targets.player, player.hpLoss ? 'danger' : 'positive');
  return { lineText: parts.join(' · ') || formatted.summary, compactText: clasp || undefined,
    tone: player.hpLoss ? 'danger' : trace.targets.some(foe => foe.lethal) ? 'lethal' : 'normal', targetDeltas };
}

export function paintDelta(node, delta) {
  const badge = node.querySelector('[data-preview]');
  const ghost = node.querySelector('[data-hp-ghost]');
  badge.hidden = !delta?.badgeText;
  node.toggleAttribute('data-forecast', !badge.hidden);
  if (!badge.hidden) {
    const parts = delta.badgeText.split(' · ');
    badge.textContent = node.dataset.targetId === 'player' && delta.lethal ? parts.slice(0, 2).join(' ') : parts[0];
    badge.title = delta.badgeText;
    badge.dataset.tone = delta.tone;
  }
  ghost.hidden = !delta || delta.hpAfter >= delta.hpBefore;
  if (!ghost.hidden) {
    const maxHp = Number(ghost.dataset.maxHp);
    ghost.style.setProperty('--hp-after', `${delta.hpAfter / maxHp * 100}%`);
    ghost.style.setProperty('--hp-loss', `${(delta.hpBefore - delta.hpAfter) / maxHp * 100}%`);
    ghost.dataset.tone = delta.tone;
  }
}

function handFor(state, vm, subhand) {
  const { locale, event, entities, node, service } = vm;
  const t = eraTranslator(locale);
  const fixed = (id, name, extra) => ({ id, name, direct: true, type: 'command', keywords: [], rules: '', playable: true,
    ...artSlot(glyphs[id] ?? 'blessing'), ...extra });
  const describe = (id, name, verb, entityId, extra, picker = false) => {
    const result = picker ? eraPickerOptions(state, locale, verb, entityId) : resolveEraVerb(state, verb, entityId);
    const allowed = picker ? result.options.length > 0 : result.allowed;
    return fixed(id, name, { playable: allowed, disabledReason: !allowed && (picker ? result.reason : reasonText(result, t)),
      ...(picker ? { picker: { verb, entityId } } : { command: { verb, entityId },
        forecast: allowed && eraForecast(state, locale, verb, result) }), ...extra });
  };
  const targeted = (verb, kind, name = t(verb), micro) => {
    const targets = entities.filter(entity => entity.entityKind === kind);
    const rs = targets.map(({ id }) => resolveEraVerb(state, verb, id));
    const targetIds = targets.map(({ id }) => id);
    const legalTargets = targetIds.filter((_, i) => rs[i].allowed);
    return { id: verb, name, verb, targetIds, legalTargets, playable: legalTargets.length > 0, explicitTarget: true,
      disabledReason: !legalTargets.length && reasonText(rs[0] ?? {}, t), micro, rules: micro ?? '', keywords: [], type: 'command', ...artSlot(glyphs[verb]) };
  };
  const discovery = [targeted('talk', 'character'), targeted('observe', 'object')].filter(card => card.targetIds.length);
  const back = fixed('back', t('back'), { group: null });
  if (event) {
    if (vm.spent) return discovery;
    const attack = state.scene.kind === 'node' ? [targeted('attack', 'character')] : [];
    const choices = event.choices.map(choice => {
      const { id, target, cost } = choice;
      const hp = cost.find(effect => effect.type === 'lose-hp');
      const price = cost.find(effect => effect.type === 'gold');
      const result = resolveEraVerb(state, id, target);
      const micro = hp ? hp.perRemoval ? t('perCardHP', hp.amount) : t('aidHp', hp.amount).replace(/ · $/, '') :
        result.params?.event?.forecast.find(effect => effect.type === 'gold' && effect.amount > 0)?.amount;
      return describe(id, eraText(choice.label, locale), id, target, { price: price && -price.amount,
        micro: typeof micro === 'number' ? `+${t('goldShort', micro)}` : micro }, choiceSteps(state, id).length > 0);
    });
    // The registry has at most four choices. Discovery stays in the main hand.
    if (choices.length + discovery.length + attack.length > 5) return subhand === 'choices' ? [back, ...choices] :
      [fixed('event-choices', t('eventDecision'), { group: 'choices' }), ...discovery, ...attack];
    return [...choices, ...discovery, ...attack];
  }
  if (node?.type === 'endpoint') {
    const { duel, deliver, transit } = eraQuotes(state);
    return [targeted('attack', 'character', t('duelQuote', duel.hp), transit ? t('noLoot') : ''),
      targeted('deliver', 'object', t('deliver'), t('goldShort', deliver.total)), ...discovery,
      ...eraStock(state).map(({ id, price }) => describe('freight', t('freight'), 'freight', id, { price, ...artSlot('treasure') }))];
  }
  if (service) return [describe('heal', t('heal'), 'heal', entities.find(e => e.entityKind === 'character')?.id,
    { price: service.service.cost, ...artSlot('rest') }), ...discovery];
  if (node?.type === 'shop') {
    if (!groups[subhand]) return [...Object.entries(groups).map(([id, [, key]]) => fixed(id, t(key), { group: id })), ...discovery];
    return [back, ...eraStock(state).filter(entry => entry.kind === groups[subhand][0]).map(entry => {
      const view = !entry.id ? null : entry.kind === 'card' ? vm.print({ id: entry.slot, cardId: entry.id }) : itemView(entry.id, locale, eraCardCatalog(state));
      const reason = entry.sold ? t('soldStockSlot') : !entry.id ? t('emptyStockSlot') : null;
      return describe(`buy-${entry.slot}`, reason?.split(' · ')[0] ?? view.name, 'buy', entry.slot,
        { ...view, id: `buy-${entry.slot}`, name: reason?.split(' · ')[0] ?? view.name, price: entry.price,
          micro: view?.scopeLabel ?? view?.micro, ...(reason && { playable: false, disabledReason: reason }) });
    })];
  }
  if (node?.type === 'rest') return [describe('heal', t('heal'), 'rest', null, { ...artSlot('rest'),
    micro: t('healed', resolveEraVerb(state, 'rest').params.heal) }), describe('upgrade', t('upgrade'), 'rest', null, { ...artSlot('anvil') }, true), ...discovery];
  return [];
}

export function eraBattleModel(state, vm, { battleEvent, defs, pileZones, inspect = inspectEraPlay,
  intent = enemyIntentView, liveCard = card => card, battleName, enemyName }) {
  const { locale, world, print } = vm;
  const { scene } = state;
  const { combat } = scene;
  const t = eraTranslator(locale);
  const hero = getHeroClass(state.heroId);
  const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale) });
  const cards = combat.hand.map(instance => {
    const card = print(instance);
    const first = inspect(scene, card.id, null, state.items);
    const targetMode = first.targetMode ?? card.targetMode;
    const checked = targetMode === 'single-enemy' && first.legalTargets.length ?
      inspect(scene, card.id, first.legalTargets[0], state.items) : first;
    const reason = instance.cardId === FREQUENCY_JAM.id && !first.legalTargets.length ?
      t('noJamTarget') : combatReason(locale, checked.reason);
    return liveCard({ ...card, targetMode, playable: checked.reason === null, disabledReason: card.unplayable ?? reason,
      legalTargets: checked.reason ? [] : targetMode === 'none' ? ['player'] : checked.legalTargets,
      // Jam must never arm by merely lifting it toward an illegal creature.
      explicitTarget: instance.cardId === FREQUENCY_JAM.id, repeatable: targetMode !== 'single-enemy' }, instance, checked);
  });
  return { ...vm, cards, enemyRoster: combat.enemies, handDensity: 'normal', battle: { type: 'combat', name: battleName ?? eraText(battleEvent?.title, locale) ?? t(world),
    turn: combat.turn, ...backdrop(world) }, player: actor(combat.player, worldCopy(locale, hero), artSlot('player', hero)),
    enemies: combat.enemies.filter(e => e.hp > 0).map(e => {
      const def = e.definition, person = defOf(battleEvent?.cast, def.id);
      const original = intent(e, combat.player, combat.summons, defs, locale);
      const name = enemyName?.(person, def) ?? eraText(person?.name, locale) ?? worldCopy(locale, def);
      return { ...actor(e, name, artSlot(person?.icon ?? 'combat', person, def)),
        intent: scene.sidecar.stunTarget === e.id ? { icon: 'wait', name: t('stunned'), compact: t('stunned'), original } : original };
    }), piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
}

export function eraModel(state, locale, { subhand, dismissed } = {}) {
  const t = eraTranslator(locale);
  const { scene } = state;
  const { kind, combat, address } = scene;
  const world = sceneWorld(state), stars = state.visits[scene.visit]?.star ?? state.stars[world];
  const node = currentEraNode(state);
  const battleEvent = combat && eraEventOnNode(node);
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const defs = [...new Map([...eraCardCatalog(state), ...(combat?.cards ?? [])].map(def => [def.id, def])).values()];
  const { print, zone } = cardPrinter(state, locale, defs, ally);
  const pileZones = combat ? piles.map(id => zone(id, combat[id])) : [];
  const outcome = dismissed === state.revision ? null : eraOutcome(state);
  const event = currentEraEvent(state);
  const service = kind === 'junction' && eraPeacefulSite(world, stars);
  const phase = combat ? 'combat' : outcome && kind === 'map' ? 'outcome' : kind;
  const room = phase === 'outcome' || kind === 'node' || service || !!address || (kind === 'junction' && !!node);
  const band = combat ? 'combat' : room ? 'climb-node' : `climb-${phase}`;
  const vm = { locale, phase, band, world, stars, node, service, event, outcome, palette: world ?? kind,
    floor: floors[world] ?? (kind === 'previewBoundary' ? 23 : 20), maxHp: state.maxHP, print, cards: [], entities: [],
    inspectorZones: [zone('run', state.deck), inspectorZone('items', state.items.map(id => itemView(id, locale, defs)), t('items')), ...pileZones] };
  if (combat) return eraBattleModel(state, vm, { battleEvent, defs, pileZones });
  const site = service || (node?.type === 'endpoint' ? EXPEDITION_WORLDS[world].endpoint : null);
  const fixture = ERA_ROW_FIXTURES[node?.type];
  const targets = !room ? [] : event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))] : site?.targets ?? (fixture ? [fixture] : []);
  const bossArt = { colossus: 'piston-colossus', sovereign: 'sovereign-of-shards' };
  vm.entities = targets.map(target => {
    const fallback = target.entityKind === 'character' ? 'player' : fixtureIcons[target.id] ?? 'observe';
    const name = eraText(target.name, locale) ?? t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[target.id] ?? target.id);
    const portrait = bossArt[target.id] && { art: `./assets/art/enemies/${bossArt[target.id]}.webp` };
    return { ...target, name, ...artSlot(target.icon ?? fallback, target, portrait) };
  });
  vm.spent = kind === 'district' && eraDistrictSlots(state).some(slot => slot.address === address && slot.used);
  vm.title = eraText((event ?? outcome?.event)?.title, locale) ?? t(({ base: 'base', junction: service ?
    world === 'kiln' ? 'newOrder' : stars === 0 ? 'marshOrder' : 'marshChaos' : node ? world === 'kiln' ? 'foundry' : 'shoal' : 'chooseRoute',
    district: 'reconstruction', previewBoundary: 'threshold', map: 'climbMap', reward: 'draftTitle',
    node: node?.type === 'endpoint' ? world === 'kiln' ? 'foundry' : 'shoal' : node?.type })[kind]);
  vm.paragraphs = eraStory(state, vm);
  vm.quotes = node?.type === 'endpoint' || node?.r === 10 && kind === 'node' ? (() => {
    const { duel, deliver, transit } = eraQuotes(state);
    return [t('duelQuote', duel.hp), deliveryLine(t, deliver),
      transit ? t('transit') : !state.items.includes(deliver.itemId) && t('missingGood', t(deliver.itemId)),
      deliver.total > state.gold && t('goldShortfall', t('goldShort', deliver.total - state.gold))].filter(Boolean);
  })() : [];
  if (vm.entities.length) vm.cards = handFor(state, vm, subhand);
  if (phase === 'reward') vm.cards = eraReward(state).map(id => ({ ...print({ id, cardId: id }), direct: true, playable: true,
    command: { verb: 'draft', entityId: null, selection: id }, lod: 'draft' }));
  return vm;
}

function routeMarkup(state, vm, t) {
  const reachable = new Set(eraReachable(state).map(node => node.id));
  const hints = new Map(eraDoorHints(state).map(({ id, hint }) => [id, t(hint)]));
  const history = state.visits[state.scene.visit]?.rows ?? [];
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${ERA_ROWS.map((types, i) => {
    const row = i + 1;
    return `<li data-row="${row}"><span aria-label="${esc(t('climbRow', row))}">${row}</span>${types.map((type, col) => {
      const id = eraNodeId(vm.world, vm.stars, row, col), available = reachable.has(id);
      const status = available ? 'reachable' : history[i] ? history[i].col === col ? 'cleared' : 'closed' : 'locked';
      const name = t(type === 'event' ? 'mystery' : type), hint = hints.get(id);
      const face = type === 'event' ? `<span>?</span>${hint ? `<small>${esc(hint)}</small>` : ''}` : `${icon(glyphs[type])} <span>${esc(name)}</span>`;
      return button(`select-node-${id}`, face, `data-node-id="${id}" data-node-type="${type}" data-node-status="${status}"
        aria-label="${esc([t('climbRow', row), name, hint, t(`${status}Node`)].filter(Boolean).join(' · '))}" ${available ? '' : 'disabled'}`);
    }).join('')}</li>`;
  }).join('')}</ol>`;
}

export function eraMarkup(state, vm, { page, narrative }) {
  const t = eraTranslator(vm.locale);
  const hud = worldsHud(state, vm, t);
  const bg = art(backdrop(vm.palette), 'backdrop');
  const nav = (...links) => `<nav class="worlds-fixed era-nav">${links.join('')}</nav>`;
  const p = text => `<p>${esc(text)}</p>`;
  const rating = (compact = false) => vm.world ? `<span class="worlds-rating" data-chaos="${vm.stars}">${
    esc(eraRating(vm.locale, vm.world, vm.stars, compact))}</span>` : '';
  const stars = rating();
  const fixed = (id, text, verb = id, entity = null, display = esc(text)) => {
    const result = resolveEraVerb(state, verb, entity);
    return button(id, display, `data-world-fixed="${verb}"${entity === null ? '' : ` data-era-entity="${esc(entity)}"`}
      ${result.allowed ? '' : `disabled title="${esc(reasonText(result, t))}"`}`);
  };
  const extract = () => fixed('extract', t('extract'));
  const travel = compact => eraDestinations(state).map(world => {
    const name = destinationName(t, world);
    const era = world === 'preview' ? '' : eraRating(vm.locale, world, state.stars[world], compact);
    const text = world === 'preview' ? name : `${name} · ${t(world)}`;
    const label = compact && world !== 'preview' ? name : text;
    const id = { kiln: 'enter', marsh: 'next-floor', preview: 'preview-floor' }[world];
    return fixed(id, label, 'travel', world, `<strong>${esc(label)}</strong>${era ? `<small>${esc(era)}</small>` : ''}`);
  });
  const onward = () => fixed('next-floor', t('nextF22'), 'next-floor');
  const title = heading(vm.title);
  const pack = vm.node || state.scene.address ? sourceBadge(`f${vm.floor}-${vm.stars}`) : '';
  const paragraphs = (vm.paragraphs ?? []).map(p).join('');
  const scene = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${bg}${body}</main>`;
  if (vm.phase === 'combat') return battleStage(vm, { hud, job: state.heroId, page, narrative, meta: `${stars} ${pack}` });
  if (vm.phase === 'map') return `${hud}${scene(`<div class="climb-map-heading">${title}${stars}</div>${routeMarkup(state, vm, t)}`)}${nav(extract())}`;
  if (vm.phase === 'base' || vm.phase === 'previewBoundary') return `${hud}${scene(`<div class="stage-content era-overview">${title}${paragraphs}
    ${vm.phase === 'base' ? `<div class="worlds-route era-routes" data-testid="campaign-summary">${travel(false).join('')}</div>` : icon('portal')}</div>`)}
    ${vm.phase === 'previewBoundary' ? nav(extract()) : ''}`;
  if (vm.band === 'climb-junction') return `${hud}${scene(`<div class="climb-map-heading">${title}${stars}</div>${routeMarkup(state, vm, t)}`)}
    ${nav(...travel(true), extract())}`;
  const seat = vm.world === 'kiln' && vm.stars === 0 ? eraSeat(state, t) : [];
  if (vm.band === 'climb-district') return `${hud}${scene(`<div class="stage-content era-overview">${title}${stars}${paragraphs}
    <div class="era-addresses">${eraDistrictSlots(state).map(({ address, used }) => {
      const place = defOf(ERA_EVENTS.kiln[0], address);
      return fixed(`address-${address}`, eraText(place.title, vm.locale), 'address', address,
        `<strong>${esc(eraText(place.title, vm.locale))}</strong><small data-address-used="${used}">${esc(t(used ? 'spentAddress' : 'availableService'))}</small>`);
    }).join('')}</div>${seat.length ? `<aside class="era-seat">${seat.map(p).join('')}</aside>` : ''}</div>`)}${nav(onward(), extract())}`;
  const hand = `<div class="hand worlds-hand" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${Math.max(1, vm.cards.length)}">
    <div class="card-row">${vm.cards.map(card => {
      const tile = cardTile(card, { locale: vm.locale, lod: card.lod, microOnly: !card.lod });
      return card.direct ? tile.replace('data-card-id=', 'data-control=').replace(' aria-pressed="false"', '') : tile;
    }).join('')}</div></div>`;
  if (vm.phase === 'reward') return `${hud}${scene(`<div class="stage-content">${title}${stars}${p(t('draftHint'))}</div>`)}
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}">${hand}${nav(button('skip-draft', esc(t('skipDraft'))),
      ...(state.scene.r === 11 ? eraDestinations(state).filter(world => world !== vm.world).map(world =>
        fixed(`skip-travel-${world}`, t('skipTo', destinationName(t, world)), 'skip-travel', world)) : []), extract())}</section>`;
  const arrival = [vm.outcome && t('committedOutcome'), t(vm.world), state.scene.r && t('climbRow', state.scene.r), vm.spent && t('spentAddress')].filter(Boolean).join(' · ');
  const navigation = state.scene.kind === 'district' ? [fixed('all-addresses', t('districtBack'), 'address'), onward(), extract()] :
    vm.phase === 'outcome' ? [button('continue-outcome', esc(t('continueRoute'))), extract()] : state.scene.kind === 'junction' ?
      [...travel(true), extract()] : [vm.node?.r !== 11 && fixed('pass', t('leaveNode')), extract()].filter(Boolean);
  return `${hud}<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${esc(arrival)} ${pack}</span>${rating(true)}</div>
    ${scene(`<div class="climb-story-heading">${title}${button('read-story', icon('observe'),
      `aria-haspopup="dialog" aria-label="${esc(t(vm.outcome ? 'readOutcome' : 'readStory'))}"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t(vm.outcome ? 'committedOutcome' : 'storyRegion'))}">${paragraphs}
        ${vm.quotes.length ? `<p class="climb-quotes">${vm.quotes.map(line => `<span>${esc(line)}</span>`).join('')}</p>` : ''}
        ${seat.length ? `<aside class="era-seat">${seat.map(p).join('')}</aside>` : ''}</div>
      <div class="worlds-targets" style="--targets:${Math.max(1, vm.entities.length)}">${vm.entities.map(entity =>
        `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
          ${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span></button>`).join('')}</div>`, 'climb-story-stage')}
    <div class="worlds-forecast" data-testid="worlds-forecast"><div data-forecast-lane="narrative" data-testid="forecast-narrative">${esc(narrative)}</div>
      <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${esc(vm.entities.length ? t('gesture') : t('travelForecast'))}</div></div>
    ${hand}${nav(...navigation)}`;
}
