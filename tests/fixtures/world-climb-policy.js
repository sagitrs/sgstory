import { attackDamage, cardBlock, getCardDefinition, getEnemyIntent, statusAmount } from '../../src/engine/effects.js';
import { climbReachable, climbReward, climbStock, climbUpgrade, currentClimbEvent, resolveClimbVerb } from '../../src/engine/world-climb.js';
import { permanentClimbCards } from '../../src/engine/world-climb-combat.js';
import { deepFreeze } from '../../src/engine/types.js';
import { SCENE_EVENT_POOLS } from '../../src/worlds/expedition-event-pools.js';
import { CLIMB_RELICS } from '../../src/worlds/climb-relics.js';

const copy = en => ({ en, 'zh-CN': en });
const operation = (type, args = {}) => ({ type, ...args });
const gold = amount => operation('gold', { amount });
const hp = amount => operation('lose-hp', { amount });
const card = cardId => operation('card', { cardId });
const relic = (faction, tier, sameFaction = false) => operation('relic', { faction, tier, sameFaction });
const choice = (id, target, effects, { cost = [], selection = null, requires = [] } = {}) =>
  ({ id, target, effects, cost, selection, requires, outcomeKey: id });

function event(world, id, profile, choices, victoryEffects, { rename = {}, fixture = 'fixture' } = {}) {
  const source = SCENE_EVENT_POOLS[world].events.find(event => event.id === profile);
  const cast = source?.targets.filter(target => target.entityKind === 'character').map(person => {
    const { id, name } = rename[person.id] ?? person;
    return { ...person, id, name, lore: source.lore[person.id] ?? copy(name.en),
      combatProfile: { ...person.combatProfile, id, name: name.en }, victoryOutcomeKey: 'victory' };
  }) ?? [];
  const fixtures = [{ id: fixture, name: copy(fixture), lore: copy(`Inspect ${fixture}.`) }];
  return { id, title: copy(id), paragraphs: [copy('You arrive at the crossing.'), copy('The next move is yours.')],
    cast, fixtures, hostileEdges: source?.hostileEdges ?? [], choices,
    outcomes: { victory: { text: copy('The room falls quiet.'), effects: victoryEffects ?? [] },
      ...Object.fromEntries(choices.map(choice => [choice.outcomeKey, { text: copy(`Resolved: ${choice.id}.`) }])) } };
}

function rivals(world, id, profile, a, b, extra) {
  return event(world, id, profile, [a, b].map(target => choice(`aid-${target}`, target, [operation('aid')], { cost: [hp(4)] }))
    .concat(extra ? [extra] : []));
}

export const EVENTS = deepFreeze({
  kiln: [
    event('kiln', 'researcher', 'cipher-desk', [
      ...['common', 'uncommon', 'rare'].map(inputTier => choice(`trade-${inputTier}`, 'torg',
        [operation('exchange', { inputTier })], { selection: 'relic' })),
      choice('share-a-drink', 'torg', [gold(150), operation('curse', { cardId: 'hungover' })]),
      choice('challenge-torg', 'torg', [operation('startSceneCombat')]),
    ], [], { rename: { researcher: { id: 'torg', name: copy('Torg') } }, fixture: 'radio' }),
    rivals('kiln', 'two-hands', 'pressure-gate', 'shelter-guard', 'keeper',
      choice('brace-bypass', 'fixture', [operation('upgrade')], { cost: [hp(6)], selection: 'upgrade' })),
    rivals('kiln', 'last-cart', 'guard-post', 'runner', 'rebel-scout',
      choice('bind-brake', 'fixture', [card('brass-buckler')], { cost: [gold(-25)] })),
    event('kiln', 'two-aprons', 'echo-school', [
      choice('buy-lesson', 'guard-tutor', [card('slag-bomb')], { cost: [gold(-45)] }),
      choice('hold-shield', 'apprentice', [operation('upgrade')], { cost: [hp(5)], selection: 'upgrade' }),
    ], [card('slag-bomb')]),
    event('kiln', 'parts-drawer', 'elder-workshop', [
      choice('rebuild-joint', 'repair-bot', [relic('furnace-kin', 'common', true)], { cost: [hp(7)] }),
      choice('buy-joint', 'repair-bot', [relic('dwarven', 'uncommon', true)], { cost: [gold(-55)] }),
      choice('return-stick', 'fixture', [card('brass-brace')]),
    ], [relic('furnace-kin', 'common', true)]),
    event('kiln', 'ladle', 'ration-vault', [
      choice('eat', 'cook', [operation('heal', { amount: 8 })]),
      choice('buy-tin', 'fixture', [operation('heal-roll', { amounts: [12, 22] })], { cost: [gold(-25)] }),
      choice('carry-ration', 'cook', [card('forge-tonic')]),
    ]),
    event('kiln', 'hammer', null, [
      choice('hot-blank', 'fixture', [operation('upgrade')], { cost: [hp(6)], selection: 'upgrade' }),
      choice('fit-pin', 'fixture', [relic('furnace-kin', 'uncommon', true)], { cost: [gold(-35)] }),
      choice('learn-rhythm', 'fixture', [card('kiln-tap')]),
      choice('leave-hammer', 'fixture', [operation('pass')]),
    ]),
  ],
  marsh: [
    rivals('marsh', 'second-passenger', 'reed-beds', 'reedkeeper', 'shard-scout',
      choice('buy-shell', 'fixture', [card('opal-shell')], { cost: [gold(-25)] })),
    rivals('marsh', 'two-timetables', 'tinkers-toll', 'ferryman', 'court-pilot',
      choice('splice-signal', 'fixture', [operation('upgrade')], { cost: [hp(5)], selection: 'upgrade' })),
    event('marsh', 'mirror-practice', 'reed-school', [
      choice('buy-practice', 'reed-tutor', [card('mirror-veil')], { cost: [gold(-45)] }),
      choice('substitute', 'pupil', [operation('upgrade')], { cost: [hp(5)], selection: 'upgrade' }),
    ], [card('mirror-veil')]),
    event('marsh', 'sunken-case', null, [
      choice('recover-knot', 'fixture', [relic('reedkeeper', 'common')], { cost: [hp(7)] }),
      choice('buy-glass', 'fixture', [relic('shard-court', 'uncommon')], { cost: [gold(-55)] }),
      choice('take-dew', 'fixture', [card('dew-draught')]),
    ]),
  ],
});

const simple = type => ({ type });
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }), confirmed: true });

// Fixed greedy pilot. Estimate the current turn from the visible intents, not
// from saved RNG or trial plays. No seed, retries, or enemy ID in the scorer.
export function fightAction({ scene: { combat }, heroId }) {
  const { player } = combat;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const incoming = (enemy, extraWeak = 0) => getEnemyIntent(enemy).effects.reduce((sum, effect) => sum +
    (effect.type === 'attack' ? attackDamage(effect.amount, extraWeak ?
      { statuses: { ...enemy.statuses, weak: extraWeak } } : enemy, player) * (effect.hits ?? 1) : 0), 0);
  const endBlock = statusAmount(player, 'metallicize') + combat.modifiers.reduce((sum, modifier) => sum +
    (modifier.hooks.onTurnEnd ?? []).reduce((gain, effect) => gain + (effect.type === 'block' ? effect.amount : 0), 0), 0);
  const threat = Math.max(0, foes.reduce((sum, foe) => sum + (statusAmount(foe, 'poison') >= foe.hp ? 0 : incoming(foe)), 0) -
    player.block - endBlock);
  const defense = threat >= player.hp ? 5 : player.hp < 26 ? 1.75 : 1.3;
  const turns = Math.min(6, 1 + foes.reduce((sum, foe) => sum + foe.hp, 0) / 22);
  let best = simple('END_TURN');
  let high = 0;
  for (const instance of combat.hand) {
    const def = getCardDefinition(combat, instance);
    if (def.cost === null || def.cost > player.energy) continue;
    for (const target of def.targetMode === 'single-enemy' ? foes : [null]) {
      const impacts = foes.map(foe => ({ foe, damage: 0, poison: 0, weak: 0, vuln: 0 }));
      let value = -def.cost * 2.1;
      let block = 0;
      for (const effect of def.effects) {
        const { type, amount, status } = effect;
        if (type === 'attack' || (type === 'status' && ['weak', 'vulnerable', 'poison'].includes(status))) {
          for (const impact of impacts.filter(({ foe }) => effect.target === 'all-enemies' ||
            (effect.target !== 'self' && (target === foe || def.targetMode === 'all-enemies')))) {
            if (type === 'attack') impact.damage += attackDamage(amount, player, impact.foe) * (effect.hits ?? 1);
            else if (status === 'weak') impact.weak += amount;
            else if (status === 'poison') impact.poison += amount;
            else impact.vuln += amount;
          }
        } else if (type === 'block') block += cardBlock(amount, player);
        else if (type === 'heal') value += Math.min(player.maxHp - player.hp, amount) * 0.9;
        else if (type === 'energy') value += amount * 8;
        else if (type === 'draw') value += amount * (player.energy > def.cost ? 2.8 : 1.1);
        else if (type === 'retain-block' && !player.retainBlock) value += turns * 2;
        else if (type === 'status') value += amount * turns * ({ strength: 2.4, dexterity: heroId === 'rogue' ? 2 : 1.35,
          ritual: 2.2, metallicize: 1.4, thorns: 1.1, frail: -0.5 }[status] ?? 0);
      }
      let prevented = 0;
      let kills = 0;
      for (const { foe, damage, poison, weak, vuln } of impacts) {
        const dealt = Math.max(0, damage - foe.block);
        const oldPoison = statusAmount(foe, 'poison');
        const remaining = Math.max(0, foe.hp - dealt - oldPoison);
        value += Math.min(foe.hp, dealt) + Math.min(damage, foe.block) * 0.25;
        if (dealt >= foe.hp || (remaining <= poison && oldPoison < foe.hp)) {
          prevented += incoming(foe);
          kills++;
        } else if (remaining) {
          value += Math.min(remaining, poison * Math.min(3.4, turns)) + vuln * 2.4 + Math.max(0, weak - 1) * 2;
          if (weak && !statusAmount(foe, 'weak')) prevented += incoming(foe) - incoming(foe, weak);
        }
      }
      value += (kills === foes.length ? 500 : kills * 5) + Math.min(threat, block + prevented) * defense +
        (player.retainBlock ? Math.max(0, block - threat) * 0.8 : 0);
      if (value > high) {
        high = value;
        best = { type: 'PLAY_CARD', cardInstanceId: instance.id, targetId: target?.id ?? null };
      }
    }
  }
  return best;
}

const rating = {
  grit: 7, 'twin-cut': 8, cleave: 8, 'war-drum': 9, 'blade-flurry': 9,
  opening: 7, 'marked-cut': 8, riposte: 8, 'heavy-hand': 9, 'sundering-arc': 8, focus: 5, 'second-wind': 8,
  brace: 6, 'hold-fast': 7, 'shield-bash': 8, 'iron-skin': 8, 'barbed-mail': 8, 'shield-wall': 7,
  'venom-blade': 9, 'deadly-flask': 8, 'bouncing-venom': 8, 'viper-strike': 8, 'noxious-cloud': 9, 'plague-catalyst': 9,
  'quick-shiv': 7, 'fan-of-knives': 8, 'blade-dance': 9, 'dagger-flurry': 9, acrobatics: 5, backstab: 8,
  footwork: 9, 'blur-step': 7, 'leg-sweep': 8, caltrops: 8, 'shadow-cloak': 7, 'evasive-roll': 7,
  'steam-vent': 6, 'brass-buckler': 6, 'kiln-tap': 8, 'slag-bomb': 8, 'forge-tonic': 6, 'brass-brace': 7,
  'flash-boiler': 10, 'bellows-stance': 10, 'glass-darts': 8, 'opal-shell': 8, 'dew-draught': 6, 'mirror-veil': 8,
  'clear-reflux': 7, 'prism-lattice': 8, 'venom-flask': 10, 'quick-strain': 8,
  strike: 3, defend: 4, 'breaching-blow': 7, neutralize: 9, 'smoke-step': 8,
};

function draftScore(state, id) {
  const definitions = permanentClimbCards(state.heroId);
  const def = definitions.find(card => card.id === id);
  const deck = state.deck.map(card => definitions.find(def => def.id === card.cardId)).filter(Boolean);
  const has = (card, status) => card.effects.some(effect => effect.status === status);
  const poison = deck.filter(card => has(card, 'poison')).length;
  const guard = deck.filter(card => card.effects.some(effect => effect.type === 'block')).length;
  return (rating[id] ?? 0) - deck.filter(card => card.id === id).length * 1.9 +
    (has(def, 'poison') ? Math.min(2, poison * 0.55) : 0) +
    (has(def, 'dexterity') ? guard * 0.10 : 0) + (id === 'plague-catalyst' && poison < 2 ? -4 : 0);
}

const bestBy = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const tradeOrder = ['rare', 'uncommon', 'common'];

// Fixed routes: conservative normal nodes and two Duels; the separate
// two-elite route prefers trades and may be configured to Deliver instead.
export function climbAction(state, { elite = false, deliver = false, tradeTiers = elite ? tradeOrder : [], events = EVENTS } = {}) {
  const { kind, world, r } = state.scene;
  const ready = (id, target, pick) => resolveClimbVerb(state, id, target, pick, events).command;
  if (kind === 'base') return verb('enter');
  if (kind === 'fight') return fightAction(state);
  if (kind === 'stop') return verb('next-floor');
  if (kind === 'map') {
    const nodes = climbReachable(state, events);
    return verb('select-node', ((elite && nodes.find(node => node.type === 'elite')) || nodes[0]).id);
  }
  if (kind === 'reward') {
    const offer = bestBy(climbReward(state, events), id => draftScore(state, id));
    return verb('draft', null, draftScore(state, offer) >= (state.deck.length < 15 ? 6.5 : 8.25) ? offer : null);
  }
  if (r === 4) {
    const stock = climbStock(state);
    if (deliver && ready('buy', 'good')) return verb('buy', 'good');
    const budget = state.gold - (deliver ? (world === 'kiln' ? 60 : 40) : 0);
    const candidates = stock.filter(offer => offer.id && !offer.sold && offer.kind !== 'good' && offer.price <= budget && ready('buy', offer.slot));
    const value = offer => offer.kind === 'relic' ? (offer.tier === 'common' ? 6.5 : offer.tier === 'uncommon' ? 9.8 : 13) :
      draftScore(state, offer.id);
    const offer = bestBy(candidates, value);
    return offer && value(offer) >= 8 ? verb('buy', offer.slot) : verb('pass');
  }
  if (r === 8 || r === 10) {
    const heal = resolveClimbVerb(state, 'rest', null, null, events).params.heal;
    const upgrade = bestBy(state.deck.filter(card => climbUpgrade(state, card.id)), card => rating[card.cardId] ?? 0);
    return verb('rest', null, heal >= 13 || !upgrade ? null : upgrade.id);
  }
  if (r === 11) {
    const socket = world === 'kiln' ? 'crown-anvil' : 'prism-socket';
    return deliver && ready('deliver', socket) ? verb('deliver', socket) : verb('attack', world === 'kiln' ? 'colossus' : 'sovereign');
  }
  const event = currentClimbEvent(state, events);
  const lock = state.floors[world].rows.at(-1).ops.find(op => op[0] === 'attack');
  if (lock) return verb('pass');
  if (event.id === 'researcher') {
    for (const tier of tradeTiers) {
      const input = CLIMB_RELICS.find(relic => relic.faction === 'furnace-kin' && relic.rarity === tier && state.items.includes(relic.id));
      if (input && ready(`trade-${tier}`, 'torg', input.id)) return verb(`trade-${tier}`, 'torg', input.id);
    }
    return verb('share-a-drink', 'torg');
  }
  if (state.hp > 40 && elite && !deliver) {
    const enemy = event.cast.find(person => person.aidSide === 'chaos') ?? event.cast[0];
    if (enemy && ready('attack', enemy.id)) return verb('attack', enemy.id);
  }
  if (state.hp >= 15) {
    const order = event.cast.find(person => person.aidSide === 'order');
    if (order && ready(`aid-${order.id}`, order.id)) return verb(`aid-${order.id}`, order.id);
  }
  const free = event.choices.find(choice => choice.cost.length === 0 && choice.effects.some(effect => effect.type === 'card') &&
    draftScore(state, choice.effects.find(effect => effect.type === 'card').cardId) >= 7.5 && ready(choice.id, choice.target));
  if (free) return verb(free.id, free.target);
  if (state.hp <= 55 && ready('eat', 'cook')) return verb('eat', 'cook');
  return verb('pass');
}
