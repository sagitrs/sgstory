import { resolveCardDefinition } from '../engine/effects.js';
import { climbQuotes, climbReachable, climbReward, climbStock, climbUpgrade, currentClimbEvent, resolveClimbVerb } from '../engine/world-climb.js';
import { permanentClimbCards } from '../engine/world-climb-combat.js';
import { climbNodeId } from '../engine/world-climb-map.js';
import { HUNGOVER } from '../worlds/climb-afflictions.js';
import { climbRelic } from '../worlds/climb-relics.js';
import { CLIMB_ROWS, CLIMB_SERVICE_FIXTURES, RESEARCH_TRADES } from '../worlds/climb-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { getHeroClass } from '../worlds/heroes.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { label, worldCopy } from './i18n.js';
import { artSlot, cardView, combatViews, enemyIntentView, inspectorCards, inspectorModifier, smithDiff, statusesOf } from './viewmodel.js';
import { climbOutcome, climbStory, eventOnRow, outcomeParagraphs } from './worlds-climb-story.js';
import { worldsTranslator } from './worlds-copy.js';
import { endpointConfirm, storyText } from './worlds-story.js';
import { backdrop, button, combatContext, decorateCard, heading, inspectorZone, rating, storyLocale, worldsHud } from './worlds-view.js';

const floors = { kiln: 21, marsh: 22 };
const cargo = { 'sealed-forge-core': ['kiln', 'treasure', 'coreDescription'], 'cut-prism': ['marsh', 'treasure', 'prismDescription'],
  'furnace-cipher-log': ['kiln', 'observe', 'stripDescription'] };
const glyphs = { normal: 'combat', elite: 'elite', shop: 'shop', rest: 'rest', endpoint: 'boss',
  attack: 'combat', deliver: 'treasure', talk: 'talk', observe: 'observe', heal: 'rest', upgrade: 'anvil',
  'share-a-drink': 'rest', goods: 'treasure', cards: 'skill', relics: 'relic', parts: 'relic', choices: 'blessing', back: 'advance' };
const stockKinds = { goods: 'good', cards: 'card', relics: 'relic' };
const stockNames = { goods: 'shopGoods', cards: 'shopCards', relics: 'shopRelics' };
const piles = ['drawPile', 'discardPile', 'exhaustPile'];
const localeName = (value, locale) => value?.[storyLocale(locale)];
const tierName = (tier, locale) => label(locale, 'rarity', tier);
const heroDefs = state => permanentClimbCards(state.heroId);
const siteFor = ({ scene: { world, kind, r }, chaosByWorld }) => kind === 'stop' ?
  EXPEDITION_WORLDS[world].settled[chaosByWorld[world] === 0 ? 'order' : 'chaos'] :
  kind === 'node' && r === 11 ? EXPEDITION_WORLDS[world].endpoint : null;
const reasonText = (result, t, locale) => localeName(result.refusal, locale) || t(result.reasonKey);
const hookText = view => view.hooks.map(({ label: timing, effects }) => `${timing}: ${effects.join(' · ')}`).join(' · ');

function itemView(id, locale, defs) {
  const t = worldsTranslator(locale);
  const relic = climbRelic(id);
  if (relic) {
    const def = { ...relic, name: relic.name.en };
    const view = inspectorModifier(def, floors[relic.world], 'relic', defs, locale);
    return { ...view, name: localeName(relic.name, locale), displayRarity: relic.rarity,
      scopeLabel: `${t(relic.faction)} · ${tierName(relic.rarity, locale)}` };
  }
  const [world, glyph, description] = cargo[id];
  const floor = floors[world];
  return { ...artSlot(glyph), name: t(id), category: 'cargo', type: 'cargo', definitionId: id, stackKey: `cargo:${id}`,
    displayRarity: 'none', typeLabel: t('cargo'), description: t(description), hooks: [], pickup: null, costLabel: null,
    origin: { kind: 'world', floor, short: t(world), full: `${t('floorChip', floor)} · ${t(world)}` } };
}

function cardPrinter(state, locale, defs, ally) {
  const t = worldsTranslator(locale);
  const master = new Map(state.deck.map(instance => [instance.id, instance]));
  const apply = (view, cardId, instanceId, tile) => {
    if (cardId !== HUNGOVER.id) return decorateCard(view, cardId, t, tile, ally, locale);
    const remaining = master.get(instanceId)?.combatsRemaining;
    const countdown = remaining ? t('hungoverCount', remaining) : t('unplayable');
    return { ...view, name: localeName(HUNGOVER.name, locale), micro: countdown, unplayable: countdown, rules: t('hungoverRule'),
      // Do not stack curse copies with different countdowns in Inspector.
      ...(view.stackKey && { stackKey: `${view.stackKey}:${remaining}` }) };
  };
  return {
    print: ({ id, cardId, upgraded }) => apply(cardView(resolveCardDefinition(defs.find(def => def.id === cardId), upgraded),
      id, defs, locale, state.heroId), cardId, id, false),
    zone: (id, instances) => inspectorZone(id, inspectorCards(instances, defs, locale, state.heroId)
      .map((view, i) => apply(view, view.definitionId, instances[i].id, true)), label(locale, 'inspectorZone', id)),
  };
}

function figure(target, locale) {
  const t = worldsTranslator(locale);
  const images = { colossus: 'piston-colossus', sovereign: 'sovereign-of-shards' };
  const fallback = { 'shop-counter': 'shop', 'rest-bench': 'rest', runesmith: 'anvil', hearth: 'rest',
    'crown-anvil': 'anvil', 'prism-socket': 'pedestal' };
  return { id: target.id, entityKind: target.entityKind, name: localeName(target.name, locale) ||
    t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[target.id] ?? target.id),
    ...artSlot(target.icon ?? fallback[target.id] ?? (target.entityKind === 'character' ? 'player' : 'observe'),
      target, images[target.id] && { art: `./assets/art/enemies/${images[target.id]}.webp` }) };
}

export function pickerOptions(state, locale, verb, entityId) {
  const t = worldsTranslator(locale);
  const choice = currentClimbEvent(state)?.choices.find(entry => entry.id === verb);
  const trade = choice?.effects.find(effect => effect.type === 'exchange');
  const defs = heroDefs(state);
  const options = trade ? state.items.filter(id => {
    const relic = climbRelic(id);
    return relic?.faction === 'furnace-kin' && relic.rarity === trade.inputTier;
  }).map(id => {
    const view = itemView(id, locale, defs);
    return { id, name: view.name, detail: `${view.scopeLabel} · ${hookText(view)}` };
  }) : state.deck.filter(instance => climbUpgrade(state, instance.id)).map(instance => {
    const def = defs.find(def => def.id === instance.cardId);
    const diff = smithDiff(def, defs, locale);
    return { id: instance.id, name: worldCopy(locale, def), detail: diff };
  });
  const tried = options.map(option => ({ ...option, result: resolveClimbVerb(state, verb, entityId, option.id) }));
  return { kind: trade ? 'relic' : 'upgrade', options: tried.filter(option => option.result.allowed),
    reason: tried[0]?.result.allowed ? null : tried.length ? reasonText(tried[0].result, t, locale) :
      trade ? t('needsPart', tierName(trade.inputTier, locale)) : t('invalidUpgrade') };
}

function endpointLines(state, locale) {
  const t = worldsTranslator(locale);
  const { duel, deliver } = climbQuotes(state, state.scene.world);
  return [t('duelQuote', duel.hp), t('deliverQuote', t(deliver.itemId), t('goldShort', deliver.gold)),
    !state.items.includes(deliver.itemId) && t('missingGood', t(deliver.itemId)),
    state.gold < deliver.gold && t('goldShortfall', t('goldShort', deliver.gold - state.gold))].filter(Boolean);
}

function upgradeDetails(state, locale, instanceId) {
  const defs = heroDefs(state);
  const card = state.deck.find(instance => instance.id === instanceId);
  const def = defs.find(def => def.id === card.cardId);
  return smithDiff(def, defs, locale);
}

function effectsText(state, locale, effects = []) {
  const t = worldsTranslator(locale);
  const defs = heroDefs(state);
  const name = id => worldCopy(locale, defs.find(def => def.id === id));
  return effects.flatMap(effect => {
    switch (effect.type) {
      case 'gold': return `${effect.amount > 0 ? '+' : '−'}${t('goldShort', Math.abs(effect.amount))}`;
      case 'lose-hp': return t('aidHp', effect.amount).replace(/ · $/, '');
      case 'heal': return t('healed', effect.amount);
      case 'heal-roll': return effect.outcomes.map(({ heal, probability }) => t('tinOdds', probability * 100, heal)).join(' / ');
      case 'upgrade': return upgradeDetails(state, locale, effect.instanceId);
      case 'curse': return `${localeName(HUNGOVER.name, locale)} · ${t('hungoverCount', effect.combatsRemaining)}`;
      case 'card': return t('victoryPrize', name(effect.cardId));
      case 'good': case 'relic': return effect.itemId ? t('victoryPrize', itemView(effect.itemId, locale, defs).name) : t(effect.reasonKey);
      case 'aid': return effect.cardId ? [`${t('floorBound')} · ${t(effect.cardId)}`,
        t('duelQuote', effect.after.duel.hp), t('deliverQuote', t(effect.after.deliver.itemId), t('goldShort', effect.after.deliver.gold))] : t('noExtraSkill');
      case 'exchange': {
        const view = itemView(effect.sacrifice.id, locale, defs);
        return [`${t('sacrifice', view.name)} ${hookText(view)}`, t('randomResearch', tierName(effect.outputTier, locale), effect.count)];
      }
      default: return [];
    }
  });
}

export function climbForecast(state, locale, verb, result) {
  const t = worldsTranslator(locale);
  if (!result.allowed) return [reasonText(result, t, locale)];
  if (result.readOnly) return [t(verb === 'talk' ? 'talkForecast' : 'observeForecast')];
  const { attack, quote, event, upgrade, heal, cost, offer } = result.params;
  const { world } = state.scene;
  if (attack) {
    const eventDef = currentClimbEvent(state);
    const { enemies } = attack.encounter;
    const roster = enemies.map(def => `${localeName(eventDef?.cast.find(person => person.id === def.id)?.name, locale) || worldCopy(locale, def)} ${def.maxHp}`).join(' + ');
    const hp = enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0);
    const lines = [`${t('encounterSize', enemies.length)} · ${t('rosterHp', enemies.length > 1 ? `${roster} = ${hp}` : roster)}`];
    if (attack.quote) lines.push(storyText(endpointConfirm(world, 'order'), storyLocale(locale)));
    const effect = attack.assistDef?.effects[0];
    lines.push(effect ? t('allyPreview', localeName(attack.ally.assistName, locale),
      t(effect.type === 'block' ? 'allyBlock' : 'allyDamage', effect.amount)) : t('noAlly'));
    const prizes = effectsText(state, locale, attack.forecast);
    if (effect && attack.forecast?.some(entry => entry.type === 'aid' && entry.cardId)) prizes.unshift(t('victoryAid'));
    lines.push(...(prizes.length ? prizes : attack.quote ? [] : [t('noLoot')]), t('carryCap', state.hp));
    return lines;
  }
  if (quote) return [t('deliverQuote', t(quote.itemId), t('goldShort', quote.gold)), storyText(endpointConfirm(world, 'chaos'), storyLocale(locale))];
  if (offer) {
    const defs = heroDefs(state);
    const view = offer.kind === 'card' ? cardView(resolveCardDefinition(defs.find(def => def.id === offer.id)), offer.id, defs, locale, state.heroId) : itemView(offer.id, locale, defs);
    return [t('buyExact', view.name, t('goldShort', offer.price)), offer.kind === 'card' ?
      [t('energyAmount', view.cost), view.rules, ...view.keywords].join(' · ') :
      hookText(view) ? `${view.scopeLabel} · ${hookText(view)}` : view.description];
  }
  if (event) return effectsText(state, locale, event.forecast);
  if (upgrade) return [cost != null && t('goldShort', cost), upgradeDetails(state, locale, upgrade.instanceId)].filter(Boolean);
  if (heal != null) return [cost != null && t('goldShort', cost), t('healed', heal)].filter(Boolean);
  return [];
}

function roomHand(state, vm, locale, subhand) {
  const t = worldsTranslator(locale);
  const { kind, r } = state.scene;
  const fixed = (id, name, { micro = '', price, reason, command, picker, group, image, glyph, view } = {}) => ({
    ...artSlot(glyph ?? glyphs[id] ?? 'skill'), ...view, id, name, direct: true, type: view?.type ?? 'command',
    keywords: view?.keywords ?? [], price, micro, rules: view?.rules ?? micro, disabledReason: reason, playable: !reason,
    command, picker, group, ...image,
  });
  const targeted = (verb, targetIds, name = t(verb), micro) => {
    const resolved = targetIds.map(id => resolveClimbVerb(state, verb, id));
    const legalTargets = targetIds.filter((_, i) => resolved[i].allowed);
    return { id: verb, verb, name, type: 'command', keywords: [], ...artSlot(glyphs[verb]), micro, rules: micro ?? '',
      explicitTarget: true, targetIds, playable: !!legalTargets.length, legalTargets,
      disabledReason: legalTargets.length ? null : resolved.length ? reasonText(resolved[0], t, locale) : t('wrongTarget') };
  };
  const quoted = (id, name, verb, entityId, selection, extras = {}) => {
    const result = resolveClimbVerb(state, verb, entityId, selection);
    return fixed(id, name, { command: { verb, entityId, selection }, reason: !result.allowed ? reasonText(result, t, locale) : null, ...extras });
  };
  const picker = (id, name, verb, entityId, extras = {}) => {
    const choices = pickerOptions(state, locale, verb, entityId);
    return fixed(id, name, { picker: { verb, entityId }, reason: choices.options.length ? null : choices.reason, ...extras });
  };
  const characters = vm.entities.filter(e => e.entityKind === 'character').map(e => e.id);
  const fixtures = vm.entities.filter(e => e.entityKind === 'object').map(e => e.id);
  const talk = targeted('talk', characters);
  const observe = targeted('observe', fixtures);
  const attack = targeted('attack', characters);
  const back = fixed('back', t('back'), { group: null });
  if (vm.event) {
    const research = vm.event.id === 'researcher';
    const choices = vm.event.choices.map(choice => {
      const name = localeName(choice.label, locale);
      if (choice.selection === 'relic') {
        const input = choice.effects.find(effect => effect.type === 'exchange').inputTier;
        const { outputTier, count } = RESEARCH_TRADES[input];
        const short = locale === 'zh' ? { common: '普', uncommon: '罕', rare: '稀' } : { common: 'C', uncommon: 'U', rare: 'R' };
        return picker(choice.id, name, choice.id, choice.target, { glyph: 'relic', micro: `${short[input]}→${short[outputTier]} ×${count}` });
      }
      if (research) return targeted(choice.id, [choice.target], t('drink'), `+${t('goldShort', 150)}`);
      const price = choice.cost.find(cost => cost.type === 'gold');
      const hp = choice.cost.find(cost => cost.type === 'lose-hp');
      const details = { price: price && -price.amount, micro: hp ? t('aidHp', hp.amount).replace(/ · $/, '') : '',
        glyph: choice.selection ? 'anvil' : 'blessing' };
      return choice.selection ? picker(choice.id, name, choice.id, choice.target, details) : quoted(choice.id, name, choice.id, choice.target, null, details);
    });
    const discovery = [...(characters.length ? [talk] : []), observe, ...(characters.length ? [attack] : [])];
    if (research) return subhand === 'parts' ? [back, ...choices.filter(card => card.picker)] :
      [fixed('offer-parts', t('offerParts'), { group: 'parts', glyph: 'relic' }), choices.at(-1), ...discovery];
    return choices.length + discovery.length > 5 ? (subhand === 'choices' ? [back, ...choices] :
      [fixed('event-choices', t('eventDecision'), { group: 'choices', glyph: 'blessing' }), ...discovery]) : [...choices, ...discovery];
  }
  if (kind === 'stop') {
    const { service } = siteFor(state);
    const name = t(service.kind);
    const extras = { price: service.cost, micro: service.kind === 'heal' ? t('healed', Math.min(service.amount, vm.maxHp - state.hp)) : '' };
    return [service.kind === 'upgrade' ? picker('upgrade', name, 'upgrade', characters[0], extras) :
      quoted('heal', name, 'heal', characters[0], null, extras), talk, observe];
  }
  if (r === 11) return [attack, targeted('deliver', fixtures), talk, observe];
  if (r === 4) {
    if (!stockKinds[subhand]) return [...Object.keys(stockKinds).map(group => fixed(group, t(stockNames[group]), { group })), observe];
    return [back, ...climbStock(state).filter(entry => entry.kind === stockKinds[subhand]).map(entry => {
      const view = !entry.id ? null : entry.kind === 'card' ? vm.print({ cardId: entry.id, id: entry.slot }) : itemView(entry.id, locale, heroDefs(state));
      const name = entry.sold ? t('soldStockSlot') : view?.name ?? t('emptyStockSlot').split(' · ')[0];
      const reason = entry.sold ? t('soldStockSlot') : !entry.id ? t('emptyStockSlot') : undefined;
      const micro = !view ? tierName(entry.tier, locale) : view.category === 'relic' ? view.scopeLabel : view.micro;
      const extra = { view, price: entry.price, micro, glyph: glyphs[subhand], ...(reason && { reason }) };
      return quoted(`buy-${entry.slot}`, name, 'buy', entry.slot, null, extra);
    })];
  }
  if ([8, 10].includes(r)) {
    const heal = resolveClimbVerb(state, 'rest', null, null).params.heal;
    return [quoted('heal', t('heal'), 'rest', null, null, { micro: t('healed', heal) }),
      picker('upgrade', t('upgrade'), 'rest', null), observe];
  }
  return [];
}

export function climbModel(state, locale, { subhand, dismissed } = {}) {
  const t = worldsTranslator(locale);
  const { scene: { kind, world, r, combat }, heroId } = state;
  const hero = getHeroClass(heroId);
  // The battle catalog is a projection of the hand, not of future shop/draft stock.
  const defs = combat?.cards ?? [...heroDefs(state), HUNGOVER.card,
    ...Object.values(EXPEDITION_WORLDS).flatMap(world => world.boundSkills.map(skill => skill.card))];
  const battleEvent = combat && eventOnRow(state, world, r);
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const { print, zone } = cardPrinter(state, locale, defs, ally);
  const pileZones = combat ? piles.map(id => zone(id, combat[id])) : [];
  const event = currentClimbEvent(state);
  const outcome = dismissed === state.revision ? null : climbOutcome(state);
  const phase = combat ? 'combat' : outcome ? 'outcome' : kind;
  const vm = { locale, phase, band: combat ? 'combat' : `climb-${phase}`, palette: world ?? kind,
    world, floor: floors[world] ?? (kind === 'previewBoundary' ? 23 : 20), stars: state.chaosByWorld[world],
    maxHp: hero.maxHp, print, cards: [], entities: [], event, outcome,
    inspectorZones: [zone('run', state.deck), inspectorZone('items', state.items.map(id => itemView(id, locale, defs)), t('items')), ...pileZones] };
  if (combat) {
    const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale) });
    return { ...vm, cards: combatViews(combatContext(state), locale, print), handDensity: 'normal',
      battle: { type: 'combat', name: localeName(battleEvent?.title, locale) || t(r === 11 ? world === 'kiln' ? 'foundry' : 'shoal' : world),
        turn: combat.turn, ...backdrop(world) },
      player: actor(combat.player, worldCopy(locale, hero), artSlot('player', hero)),
      enemies: combat.enemies.filter(enemy => enemy.hp > 0).map(enemy => {
        const def = enemy.definition;
        const person = battleEvent?.cast.find(entry => entry.id === def.id);
        return { ...actor(enemy, localeName(person?.name, locale) || worldCopy(locale, def), artSlot(person?.icon ?? 'combat', person, def)),
          intent: enemyIntentView(enemy, combat.player, combat.summons, defs, locale) };
      }), piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
  }
  const site = siteFor(state);
  const targets = event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(fixture => ({ ...fixture, entityKind: 'object' }))] : site?.targets ??
    (kind === 'node' ? [CLIMB_SERVICE_FIXTURES[r === 4 ? 'shop' : 'rest']] : []);
  vm.entities = targets.map(target => figure(target, locale));
  vm.title = localeName((event ?? outcome?.event)?.title, locale) ?? t(({ base: 'base', previewBoundary: 'threshold', map: 'climbMap',
    reward: 'draftTitle', stop: 'stop', node: r === 4 ? 'shop' : r === 11 ? world === 'kiln' ? 'foundry' : 'shoal' : 'rest' })[kind]);
  vm.paragraphs = outcome ? outcomeParagraphs(state, outcome, t, locale) : climbStory(state, locale);
  vm.quotes = kind === 'node' && [10, 11].includes(r) ? endpointLines(state, locale) : [];
  if (vm.entities.length) vm.cards = roomHand(state, vm, locale, subhand);
  if (phase === 'reward') vm.cards = climbReward(state).map(id => ({ ...print({ id, cardId: id }), direct: true, playable: true,
    command: { verb: 'draft', entityId: null, selection: id }, lod: 'draft' }));
  return vm;
}

function mapMarkup(state, vm, t) {
  const reachable = new Set(climbReachable(state).map(node => node.id));
  const history = state.floors[vm.world].rows;
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${CLIMB_ROWS.map((types, i) => {
    const row = i + 1;
    return `<li data-row="${row}"><span aria-label="${esc(t('climbRow', row))}">${row}</span>${types.map((type, col) => {
      const id = climbNodeId(vm.world, row, col);
      const available = reachable.has(id);
      const status = available ? 'reachable' : history[i] ? history[i].col === col ? 'cleared' : 'closed' : 'locked';
      const name = t(type === 'event' ? 'mystery' : type);
      const face = type === 'event' ? '<span>?</span>' : `${icon(glyphs[type])} <span>${esc(name)}</span>`;
      return button(`select-node-${id}`, face,
        `data-node-id="${id}" data-node-type="${type}" data-node-status="${status}" aria-label="${esc(`${t('climbRow', row)} · ${name} · ${t(`${status}Node`)}`)}" ${available ? '' : 'disabled'}`);
    }).join('')}</li>`;
  }).join('')}</ol>`;
}

export function climbMarkup(state, vm, { page, narrative }) {
  const t = worldsTranslator(vm.locale);
  const hud = worldsHud(state, vm, t);
  const bg = art(backdrop(vm.palette), 'backdrop');
  const nav = (...content) => `<nav class="worlds-fixed">${content.join('')}</nav>`;
  const fixed = (verb, key) => button(verb, esc(t(key)), `data-world-fixed="${verb}"`);
  const extract = fixed('extract', 'extract');
  const title = heading(vm.title);
  const stars = vm.phase === 'stop' ? `<span class="worlds-rating" data-chaos="${vm.stars}">${esc(t('climbEnding', vm.stars))}</span>` :
    vm.world ? rating(t, vm.stars) : '';
  if (vm.phase === 'combat') return `${hud}<main class="stage" data-testid="stage"><div class="stage-content">
    <div class="worlds-duel-rating">${stars}</div>${stage(vm)}</div></main>
    <section class="tray worlds-tray" data-testid="tray" aria-label="${esc(t('cardTray'))}">${tray(vm, page)}</section>`;
  const scene = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${bg}${body}</main>`;
  const paragraphs = (lines = vm.paragraphs) => lines.map(text => `<p>${esc(text)}</p>`).join('');
  if (vm.phase === 'map') return `${hud}${scene(`<div class="climb-map-heading">${title}${stars}</div>${mapMarkup(state, vm, t)}`)}${nav(extract)}`;
  if (['base', 'previewBoundary'].includes(vm.phase)) return `${hud}${scene(`<div class="stage-content">${title}${paragraphs()}
    ${vm.phase === 'base' ? `<div class="worlds-route" data-testid="campaign-summary">${Object.entries(floors).map(([world, floor]) =>
      `<div><strong>${esc(t('floorChip', floor))} · ${esc(t(world))}</strong>${rating(t, state.chaosByWorld[world])}</div>`).join('')}</div>` : icon('portal')}</div>`)}
    <section class="tray worlds-tray">${nav(vm.phase === 'base' ? fixed('enter', 'enter') : extract)}</section>`;
  const hand = `<div class="hand worlds-hand" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${Math.max(1, vm.cards.length)}">
    <div class="card-row">${vm.cards.map(card => {
      let tile = cardTile(card, { locale: vm.locale, lod: card.lod, microOnly: !card.lod });
      if (card.lod === 'draft') tile = tile.replace('<span class="rarity-type">',
        `<span class="climb-card-origin">${esc(card.origin.short)}</span><span class="rarity-type">`);
      return card.direct ? tile.replace('data-card-id=', 'data-control=').replace(' aria-pressed="false"', '') : tile;
    }).join('')}</div></div>`;
  if (vm.phase === 'reward') return `${hud}${scene(`<div class="stage-content">${title}${stars}<p>${esc(t('draftHint'))}</p></div>`)}
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}">${hand}${nav(button('skip-draft', esc(t('skipDraft'))), extract)}</section>`;
  const arrival = `${vm.outcome ? `${t('committedOutcome')} · ` : ''}${t(vm.world)}${state.scene.r ? ` · ${t('climbRow', state.scene.r)}` : ''}`;
  const going = vm.outcome ? button('continue-outcome', esc(t('continueRoute'))) : vm.phase === 'stop' ? fixed('next-floor', 'advance') :
    state.scene.r !== 11 ? fixed('pass', 'leaveNode') : '';
  return `${hud}<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${esc(arrival)}</span>${stars}</div>
    ${scene(`<div class="climb-story-heading">${title}${button('read-story', icon('observe'),
      `aria-haspopup="dialog" aria-label="${esc(t(vm.outcome ? 'readOutcome' : 'readStory'))}"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t(vm.outcome ? 'committedOutcome' : 'storyRegion'))}">${paragraphs()}
        ${vm.quotes.length ? `<p class="climb-quotes">${vm.quotes.map(quote => `<span>${esc(quote)}</span>`).join('')}</p>` : ''}</div>
      <div class="worlds-targets" style="--targets:${Math.max(1, vm.entities.length)}">${vm.entities.map(entity =>
    `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
      ${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span></button>`).join('')}</div>`, 'climb-story-stage')}
    <div class="worlds-forecast" data-testid="worlds-forecast"><div data-forecast-lane="narrative" data-testid="forecast-narrative">${esc(narrative)}</div>
      <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${esc(vm.entities.length ? t('gesture') : t('travelForecast'))}</div></div>
    ${hand}${nav(going, vm.outcome ? '' : extract)}`;
}
