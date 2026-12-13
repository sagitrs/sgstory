import { resolveCardDefinition } from '../engine/effects.js';
import { activeExpedition, currentRoom, dealRoom, floorSkill, legacyDealIds, permanentCardDefs,
  resolveWorldVerb, roomOffers, roomTargets, seededOffer } from '../engine/world-v3.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { SCENE_EVENT_POOLS } from '../worlds/expedition-event-pools.js';
import { getHeroClass, listHeroClasses } from '../worlds/heroes.js';
import { button, art, cardTile, esc, icon } from './components/primitives.js';
import { battleStage } from './battle-stage-view.js';
import { standee } from './battle-standees.js';
import { label, modeNames, worldCopy } from './i18n.js';
import { artSlot, cardView, combatViews, enemyIntentView, inspectorCards, statusesOf } from './viewmodel.js';
import { formatRelicRules, modernRelicView } from './relic-format.js';
import { poolRoomCopy, worldsTranslator } from './worlds-copy.js';
import { arrival, storyText } from './worlds-story.js';

const backdrops = {
  base: 'f20-base', kiln: 'f21-kiln', marsh: 'f22-marsh', previewBoundary: 'f23-spire',
};
const places = {
  kiln: { floor: 21, rooms: ['refuge', 'exchange', 'gate'], endpoint: 'foundry', champion: 'colossusQuote', tribute: 'coreQuote',
    factions: { order: 'dwarfGuard', chaos: 'furnaceRebels' } },
  marsh: { floor: 22, rooms: ['reeds', 'mirrorPool', 'toll'], endpoint: 'shoal', champion: 'sovereignQuote', tribute: 'prismQuote',
    factions: { order: 'reedkeepers', chaos: 'court' } },
};
const figures = {
  runner: ['combat', 'slag-runner'], keeper: ['combat', 'valve-keeper'], colossus: ['combat', 'piston-colossus'],
  sovereign: ['combat', 'sovereign-of-shards'], stele: ['pedestal'], merchant: ['shop'], hearth: ['rest'], researcher: ['observe'],
  gauge: ['settings'], 'crown-anvil': ['anvil'], runesmith: ['anvil'], reedkeeper: ['glass-reeds'],
  'reed-marker': ['pedestal'], tinker: ['shop'], pool: ['observe'], ferryman: ['player'], sluice: ['settings'],
  'prism-socket': ['pedestal'], lapidary: ['anvil'], relay: ['power'],
  'repair-bot': ['enemy'], worktable: ['anvil'], cook: ['rest'], 'ration-tin': ['treasure'],
  'guard-tutor': ['block'], 'cracked-horn': ['talk'], 'sunken-case': ['treasure'],
  'reed-tutor': ['player'], 'practice-mirror': ['relic'],
};
const relicFloors = new Map(Object.entries(SCENE_EVENT_POOLS).flatMap(([world, pool]) =>
  pool.relic.map(({ def }) => [def.id, { def, floor: places[world].floor }])));
const goods = {
  'sealed-forge-core': ['kiln', 'treasure', 'coreDescription'], 'cut-prism': ['marsh', 'relic', 'prismDescription'],
  'furnace-cipher-log': ['kiln', 'observe', 'stripDescription'],
};
const sides = ['order', 'chaos'];
const piles = ['drawPile', 'discardPile', 'exhaustPile'];
const verbIcon = { talk: 'talk', observe: 'observe', decrypt: 'observe', buy: 'shop', attack: 'combat', aid: 'blessing', deliver: 'treasure',
  heal: 'rest', upgrade: 'anvil', train: 'skill', 'buy-relic': 'relic', 'sealed-tin': 'treasure' };
const starsOf = (state, world) => state?.chaosByWorld[world] ?? 3;
const winningSide = stars => stars === 0 ? 'order' : 'chaos';
const faction = (t, world, side) => t(places[world].factions[side]);
const alignment = (t, world, side) => `${t(side)} · ${faction(t, world, side)}`;
export const backdrop = key => artSlot('portal', { art: `./assets/art/worlds/${backdrops[key]}.webp` });
const enemyArt = (glyph, file) => artSlot(glyph, file && { art: `./assets/art/enemies/${file}.webp` });

export { button };
export const isCombat = kind => ['duel', 'sceneCombat', 'fight'].includes(kind);
export const combatContext = ({ scene, heroId }) => ({ phase: 'combat', combat: scene.combat, heroId });
export const boundCount = state => state?.deck.filter(card => floorSkill(card.cardId)).length ?? 0;

function origin(t, world, name = t(world)) {
  const { floor } = places[world];
  return { kind: 'world', floor, short: name, full: t('cardOrigin', t('floorChip', floor), name) };
}

export function decorateCard(view, cardId, t, tile, ally, locale) {
  if (ally && ally.assistDef.id === cardId) {
    const badge = t('allyBattle');
    return { ...view, ...artSlot(ally.icon, ally.assistDef), name: ally.assistName[storyLocale(locale)],
      origin: { kind: 'ally', short: badge, full: badge }, rarityLabel: badge,
      micro: [badge, ...view.keywords].join(' · ') };
  }
  const skill = floorSkill(cardId);
  if (!skill) return view;
  const { ownerWorld, aid } = skill;
  const side = alignment(t, ownerWorld, aid);
  const badge = t('floorBound');
  const rule = t('destruction');
  const exhaust = view.keywords[0];
  return { ...view, ...artSlot(aid === 'order' ? 'block' : 'attack'), name: t(cardId), rarityLabel: badge,
    rarityType: `${badge} · ${side}`, origin: origin(t, ownerWorld, side), keywords: [...view.keywords, badge],
    micro: tile ? `${view.rules} · ${exhaust} · ${rule}` : `${badge} · ${view.micro}`,
    keywordDetails: [...view.keywordDetails, { id: 'floor-bound', name: badge, text: rule }] };
}

function inventoryItem(id, t, defs, locale) {
  const relic = relicFloors.get(id);
  if (relic) return modernRelicView(relic.def, locale, { floor: relic.floor, definitions: defs });
  const [world, glyph, description] = goods[id];
  return { ...artSlot(glyph), category: 'cargo', type: 'cargo', definitionId: id, stackKey: `cargo:${id}`,
    name: t(id), typeLabel: t('cargo'), displayRarity: 'none', costLabel: null, origin: origin(t, world),
    description: t(description), hooks: [], pickup: null };
}

export function inspectorZone(id, views, name) {
  const stacks = new Map();
  for (const card of views) {
    const stack = stacks.get(card.stackKey);
    if (stack) stack.count++;
    else stacks.set(card.stackKey, { ...card, count: 1 });
  }
  return { id, name, count: views.length, stacks: [...stacks.values()] };
}

const characterName = (person, locale) => person.name[storyLocale(locale)];
export function targetName(state, id, t, locale) {
  const person = currentRoom(state)?.targets.find(target => target.id === id && target.name);
  return person ? characterName(person, locale) : t(id === 'hearth' && state.scene.kind === 'room' ? 'ancestorHearth' : id);
}

function figureView(target, state, t, locale) {
  const { id, entityKind } = target;
  return { id, entityKind, name: targetName(state, id, t, locale),
    ...(target.icon ? artSlot(target.icon, target) : enemyArt(...figures[id])) };
}

function roomCards(state, entities, { t, locale, room }) {
  const { kind, world: worldId } = state.scene;
  const world = EXPEDITION_WORLDS[worldId];
  const idsOf = kind => entities.filter(entity => entity.entityKind === kind).map(entity => entity.id);
  const characters = idsOf('character'), fixtures = idsOf('object');
  const [character] = characters, [fixture] = fixtures;
  const make = (verb, targetIds, { name = t(verb), price, micro, glyph = verbIcon[verb] } = {}) => {
    const results = new Map(targetIds.map(id => [id, resolveWorldVerb(state, verb, id)]));
    const legalTargets = targetIds.filter(id => results.get(id).allowed);
    return { id: verb, verb, name, type: 'command', cost: undefined, price, micro, rules: micro, keywords: [], ...artSlot(glyph),
      targetIds, explicitTarget: true, repeatable: false, playable: legalTargets.length > 0, legalTargets,
      disabledReason: !legalTargets.length ? actionError(verb, results.values().next().value?.reasonKey ?? 'wrongTarget', t) : null };
  };
  const discovery = [make('talk', characters), make('observe', fixtures)];
  const attack = () => make('attack', characters);
  if (room?.choices) {
    const { specialty, relic } = roomOffers(state);
    const local = Object.entries(room.choices).map(([verb, choice]) => {
      if (verb === 'aid') return make(verb, room.targets.filter(person => person.aidSide).map(person => person.id));
      const offer = verb === 'train' ? specialty : verb === 'buy-relic' ? relic : choice;
      return make(verb, [choice.targetId], { price: offer.cost, micro: offer.def && worldCopy(locale, offer.def) });
    });
    return [...local, ...discovery, attack()];
  }
  if (room) {
    const local = room.kind === 'market' ? [make('buy', [room.sellerId], { price: room.cost }),
      ...(room.research ? [make('decrypt', [room.research.targetId])] : [])] : [make('aid', [character, fixture])];
    return [...local, ...discovery];
  }
  if (kind === 'endpoint') return [attack(), make('deliver', [fixture]), ...discovery];
  const service = world.settled[winningSide(starsOf(state, worldId))].service;
  return [make(service.kind, [character], { name: t('service'), price: service.cost }), ...discovery];
}

export function worldsModel(state, locale, legacyProjection) {
  const t = worldsTranslator(locale);
  const vm = { locale, phase: 'brief', band: 'worlds-brief', palette: 'base', floor: 20, cards: [], entities: [] };
  if (!state) return vm;
  const { scene: { kind, world, index, combat }, heroId } = state;
  // Preserve the pure presenter API for old, unmigrated v1 callers only.
  // The live app always presents a unified hand, including migrated rooms.
  const unmigrated = state.deal === undefined;
  if (unmigrated && kind !== 'sceneCombat' && activeExpedition(state.scene)) {
    state = { ...state, deal: { world, layout: 'legacy1', ids: legacyDealIds(world) } };
  }
  const phase = isCombat(kind) ? 'combat' : kind;
  const hero = getHeroClass(heroId);
  const defs = combat?.cards ?? [...permanentCardDefs(state), ...Object.values(EXPEDITION_WORLDS).flatMap(w => w.boundSkills.map(skill => skill.card))];
  const battleRoom = kind === 'sceneCombat' ? dealRoom(state.deal, index) : null;
  const ally = battleRoom?.targets.find(person => person.assistDef && defs.some(def => def.id === person.assistDef.id));
  const print = ({ id, cardId, upgraded }) => decorateCard(cardView(
    resolveCardDefinition(defs.find(def => def.id === cardId), upgraded), id, defs, locale, heroId), cardId, t, false, ally, locale);
  const cardZone = (id, instances) => inspectorZone(id, inspectorCards(instances, defs, locale, heroId)
    .map(view => decorateCard(view, view.definitionId, t, true, ally, locale)), label(locale, 'inspectorZone', id));
  const items = state.items.map(id => inventoryItem(id, t, defs, locale));
  const pileZones = combat ? piles.map(id => cardZone(id, combat[id])) : [];
  const inspectorZones = [cardZone('run', state.deck), inspectorZone('items', items, t('items')), ...pileZones];
  const stars = world && starsOf(state, world);
  Object.assign(vm, { phase, band: isCombat(kind) ? phase : `worlds-${kind}`, palette: world ?? kind,
    world, floor: places[world]?.floor ?? (kind === 'previewBoundary' ? 23 : 20), stars, maxHp: hero.maxHp, inspectorZones, print });
  if (isCombat(kind)) {
    const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale) });
    return { ...vm, cards: combatViews(combatContext(state), locale, print), enemyRoster: combat.enemies, handDensity: 'normal',
      battle: { type: 'combat', name: t(battleRoom ? poolRoomCopy[world][battleRoom.id].title : places[world].endpoint),
        turn: combat.turn, ...backdrop(world) },
      player: actor(combat.player, worldCopy(locale, hero), artSlot('player', hero)),
      enemies: combat.enemies.filter(e => e.hp > 0).map(e => {
        const person = battleRoom?.targets.find(target => target.id === e.definition.id);
        const name = person ? characterName(person, locale) : e.definition.id === 'piston-colossus' ? t('colossus') :
          e.definition.id === 'sovereign-of-shards' ? t('sovereign') : worldCopy(locale, e.definition);
        return { ...actor(e, name, person ? artSlot(person.icon, person) : enemyArt('combat', e.definition.id)),
          intent: enemyIntentView(e, combat.player, combat.summons, defs, locale) };
      }), piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
  }
  const entities = roomTargets(state).map(target => figureView(target, state, t, locale));
  const place = places[world];
  const room = currentRoom(state);
  const poolCopy = state.deal?.layout === 'pool' && room ? poolRoomCopy[world][room.id] : null;
  const titleKey = kind === 'room' ? poolCopy?.title ?? place.rooms[index] : kind === 'endpoint' ? place.endpoint : kind === 'stop' ? 'stop' :
    kind === 'previewBoundary' ? 'threshold' : 'base';
  let cards = entities.length ? roomCards(state, entities, { t, locale, room }) : [];
  if (unmigrated && ['discovery', 'actions'].includes(legacyProjection)) {
    cards = cards.filter(card => (['talk', 'observe'].includes(card.verb)) === (legacyProjection === 'discovery'));
  }
  return { ...vm, entities, cards, title: t(titleKey), fragment: kind === 'room' ? t('fragment', index + 1, state.deal.ids.length) : null,
    supply: room?.supply || room?.kind === 'market' };
}

export function attackDetails(state, plan, t, locale) {
  if (!plan || plan.kind !== 'sceneCombat') return null;
  const roster = plan.enemies.map(({ id, maxHp }) => `${targetName(state, id, t, locale)} ${maxHp}`).join(' + ');
  const total = plan.enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0);
  const { ally, reward } = plan;
  const assistEffect = ally?.assistDef.effects[0];
  const assistance = assistEffect ? t('allyPreview', ally.assistName[storyLocale(locale)],
    t(assistEffect.type === 'block' ? 'allyBlock' : 'allyDamage', assistEffect.amount)) : t('noAlly');
  let prize;
  if (!reward) prize = t(ally ? 'noExtraSkill' : 'noLoot');
  else if (reward.kind === 'aid') prize = t('victoryAid');
  else {
    const name = reward.kind === 'good' ? t(reward.itemId) : worldCopy(locale, seededOffer(state, plan.world, reward.kind).def);
    prize = t('victoryPrize', name);
  }
  return { roster: t('rosterHp', plan.enemies.length > 1 ? `${roster} = ${total}` : roster),
    mechanics: [assistance, prize, t('carryCap', plan.entryHP)] };
}

const actionError = (verb, reason, t) => t(verb === 'heal' && reason === 'missingItem' ? 'needsStrip' :
  verb === 'train' && reason === 'alreadyOwned' ? 'specialtyOwned' : reason);

export function forecast(state, verb, entityId, result, t, locale) {
  if (!result.allowed) return actionError(verb, result.reasonKey, t);
  const { world } = state.scene;
  const { impact, itemId, cost, amount, quote, chaos, hpCost, travelPay, def, clue, outcomes, side } = result.params;
  if (verb === 'aid') {
    const { champion, tribute } = places[world];
    const lines = sides.map(id => {
      const before = impact.before[id], after = impact.after[id];
      return before.kind === 'duel' ? t('aidDuel', t(champion), before.hp, after.hp) : t('aidTribute', t(tribute), before.gold, after.gold);
    });
    return `${t(side)} · ${hpCost ? t('aidHp', hpCost) : ''}${lines.join(' · ')}`;
  }
  if (quote) {
    const outcome = t('outcome', t('rating', starsOf(state, world)), t('rating', chaos));
    const deal = quote.kind === 'duel' ? t('duelForecast', t(entityId), quote.hp, outcome) :
      t('deliverForecast', t(entityId), t(quote.itemId), t('goldCost', quote.gold), outcome);
    return deal + (travelPay ? t('travelPay', travelPay) : '');
  }
  if (verb === 'buy') return t('buyForecast', t(itemId), t('goldCost', cost));
  if (verb === 'train') {
    const view = cardView(def, def.id, permanentCardDefs(state), locale, state.heroId);
    const rules = [t('energyAmount', view.cost), view.rules, ...view.keywords].join(' · ');
    return t('prizeForecast', view.name, t('goldCost', cost), rules);
  }
  if (verb === 'buy-relic') {
    const view = inventoryItem(def.id, t, permanentCardDefs(state), locale);
    const rules = formatRelicRules(view, locale);
    return `${t('prizeForecast', view.name, t('goldCost', cost), rules)}. ${clue[storyLocale(locale)]}`;
  }
  if (verb === 'sealed-tin') {
    const odds = outcomes.map(({ amount, probability }) => t('tinOdds', probability * 100, amount)).join(' / ');
    return t('tinForecast', t('goldCost', cost), odds, getHeroClass(state.heroId).maxHp - state.hp);
  }
  if (verb === 'heal') {
    const max = currentRoom(state)?.choices?.heal?.amount;
    return max && max !== amount ? t('cappedHeal', max, amount, t('goldCost', cost)) : t('healForecast', amount, t('goldCost', cost));
  }
  if (verb === 'upgrade') return t('upgradeForecast', t('goldCost', cost));
  return t(result.forecastKey);
}

export const heading = title => `<div class="scene-heading"><h1>${esc(title)}</h1></div>`;
const caption = text => `<p class="worlds-arrival" data-testid="worlds-arrival">${esc(text)}</p>`;
export const rating = (t, stars) => `<span class="worlds-rating" data-chaos="${stars}">${esc(t('rating', stars))}</span>`;
export const idleForecast = (vm, t) => t(vm.entities.length ? 'gesture' : 'travelForecast');

function forecastDock(vm, t, narrative) {
  return `<div class="worlds-forecast" data-testid="worlds-forecast">
    <div data-forecast-lane="narrative" data-testid="forecast-narrative">${esc(narrative)}</div>
    <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${esc(idleForecast(vm, t))}</div>
  </div>`;
}

export const storyLocale = locale => locale === 'zh' ? 'zh-CN' : 'en';

function sceneMarkup(state, vm, t) {
  if (!state) return `<p class="worlds-kicker">${esc(t('floorChip', 20))} — ${esc(t('base'))}</p>${heading(modeNames.story[vm.locale === 'zh' ? 1 : 0])}${caption(t('brief'))}`;
  const arrivalCaption = caption(storyText(arrival(state), storyLocale(vm.locale)));
  if (vm.phase === 'base') return `${heading(vm.title)}${arrivalCaption}<div class="worlds-route" data-testid="campaign-summary">${Object.keys(places).map(world =>
    `<div><strong>${esc(t('floorChip', places[world].floor))} · ${esc(t(world))}</strong>${rating(t, starsOf(state, world))}</div>`).join('')}</div>`;
  if (vm.phase === 'previewBoundary') return `${icon('portal')}${heading(vm.title)}${arrivalCaption}`;
  return `<p class="worlds-kicker">${esc([t(vm.world), vm.fragment].filter(Boolean).join(' · '))}</p>${heading(vm.title)}${rating(t, vm.stars)}
    <div class="worlds-targets" style="--targets:${vm.entities.length}">${vm.entities.map(entity =>
      `<button type="button" class="actor worlds-target" data-target-id="${entity.id}" data-testid="target-${entity.id}">
        ${art(entity)}<strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></button>`).join('')}</div>`;
}

export function travelerChoices(t, locale, { seed = '', replacing = false, registering = false, persona = 'male' } = {}) {
  const input = replacing ? 'replacement-seed' : 'worlds-seed';
  return `<div class="seed-form"><label for="${input}">${esc(t(registering ? 'seed' : 'runSeed'))}</label>
    <input id="${input}" maxlength="128" value="${esc(seed)}" autocomplete="off" aria-describedby="${input}-hint">
    <span id="${input}-hint">${esc(t('randomSeed'))}</span></div>
    <div class="worlds-heroes">${listHeroClasses().map(hero => {
      const name = worldCopy(locale, hero);
      return button(`${replacing ? 'replace' : 'start'}-${hero.id}`,
        `<span class="traveler-portrait">${standee({}, hero.id, persona)}</span><strong>${esc(name)}</strong><small>♥ ${hero.maxHp}</small>
        ${replacing || registering ? `<span class="worlds-confirm-traveler">${esc(t(registering ? 'registerTraveler' : 'confirm'))}</span>` : ''}`,
        `aria-label="${esc(`${t(replacing ? 'newCampaign' : registering ? 'registerTraveler' : 'start')} · ${name}`)}"`);
    }).join('')}</div>`;
}

function actionMarkup(state, vm, t, { seed, recovery, narrative, persona }) {
  if (!state) return `<h2>${esc(t('chooseHero'))}</h2>${recovery ? button('new-campaign', esc(t('newCampaign'))) :
    travelerChoices(t, vm.locale, { seed, persona })}`;
  const fixed = (id, key = id) => button(id, esc(t(key)), `data-world-fixed="${id}"`);
  const extract = fixed('extract', vm.phase === 'previewBoundary' ? 'returnBoundary' : 'extract');
  const dock = forecastDock(vm, t, narrative);
  if (vm.phase === 'base') return `${dock}<div class="worlds-fixed">${fixed('enter')}</div>`;
  if (vm.phase === 'previewBoundary') return `${dock}<div class="worlds-fixed">${extract}</div>`;
  const forward = vm.phase === 'stop' ? fixed('advance') : vm.phase === 'room' ?
    fixed('pass', vm.supply ? 'passMarket' : 'pass') : '';
  return `${caption(storyText(arrival(state), storyLocale(vm.locale)))}${dock}
    <div class="hand worlds-hand" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${vm.cards.length}">
      <div class="card-row">${vm.cards.map(card => cardTile(card, { locale: vm.locale, microOnly: true })).join('')}</div>
    </div>
    <div class="worlds-fixed">${forward}${extract}</div>`;
}

export function worldsHud(state, vm, t, identity = '') {
  const relics = vm.story && `${vm.locale === 'zh' ? '遗物' : 'Relics'} ${vm.relicCount}`;
  return `<header class="hud" data-testid="hud"${relics ? ' data-story-hud' : ''}>
    <div class="hud-stats"${identity ? ' data-traveler-hud' : ''}><strong class="floor-chip">${esc(t('floorChip', vm.floor))}</strong>
      ${identity ? `<span class="traveler-identity" data-testid="traveler-identity">${esc(identity)}</span>` : ''}
      ${state ? `<span class="health" aria-label="${esc(t('healthLabel', vm.player?.hp ?? state.hp, vm.player?.maxHp ?? vm.maxHp))}">♥ ${vm.player?.hp ?? state.hp}/${vm.player?.maxHp ?? vm.maxHp}</span>
        <span class="gold">${esc(t('goldShort', state.gold))}</span>` : esc(t('campaign'))}</div>
    <nav aria-label="${esc(t('inspectRun'))}">${state ? (relics ?
      button('items', `◈ ${esc(relics)}`, `aria-haspopup="dialog" aria-label="${esc(relics)}"`) :
      button('items', `◈ ${state.items.length}`,
      `aria-haspopup="dialog" aria-label="${esc(t('inspectItems', state.items.length))}"`)) +
      button('deck', esc(t('deck')), 'aria-haspopup="dialog"') : ''}
      ${button('settings', icon('settings'), `aria-haspopup="dialog" aria-label="${esc(t('settings'))}"`)}</nav>
    </header>`;
}

export function worldsMarkup(state, vm, options) {
  const t = worldsTranslator(vm.locale);
  const hud = worldsHud(state, vm, t);
  if (vm.phase === 'combat') return battleStage(vm, { hud, job: state.heroId, ...options, meta: rating(t, vm.stars) });
  return `${hud}
    <main class="stage" data-testid="stage">${art(backdrop(vm.palette), 'backdrop')}
      <div class="stage-content">${sceneMarkup(state, vm, t)}</div></main>
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${actionMarkup(state, vm, t, options)}</section>`;
}
