import assert from 'node:assert/strict';
import { createTower, currentTowerEvent, dispatchWorldsV7, towerQuotes, towerReachable, towerStock,
  quoteReturn, resolveTowerVerb } from '../../src/engine/tower-run.js';
import { instructionAllows } from '../../src/worlds/hamlet-rules.js';
import { isTowerCardUpgradable, classifyTowerRelic, isMasterworkCard, towerCardDefinition } from '../../src/worlds/tower-catalog.js';
import { inspectTowerPlay, resolveTowerCardDef } from '../../src/engine/tower-combat.js';
import { attackDamage, cardBlock, getEnemyIntent, statusAmount } from '../../src/engine/effects.js';
import { BOX, CLASP, ordinaryEraRelic, RING } from '../../src/worlds/era-items.js';

export const heroes = ['warrior', 'rogue'];
export const start = (seed = 0, heroId = 'warrior') => createTower({ seed, heroId });
export const sceneOf = state => state.activeLeg?.scene ?? { kind: 'base' };
export const stamp = (state, command) => ({ ...command, campaignId: state.campaignId, revision: state.revision });
export const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId, confirmed: true,
  ...(selection !== undefined && { selection }) });
export const step = (state, command) => dispatchWorldsV7(state, stamp(state, command));
export const act = (state, ...args) => step(state, verb(...args));
export const embark = (state, destination = 'tower:21', loadout = {}, routeKind = 'chronicle') =>
  act(state, 'embark', destination, { routeKind, loadout });
export const recall = (state, options = {}) => {
  const { legId, reason } = quoteReturn(state);
  return step(state, { type: 'RETURN', legId, reason, confirmed: true, ...options });
};
export const at = (state, kind, row) => sceneOf(state).kind === kind && (row === undefined ||
  (kind === 'map' ? towerReachable(state)[0]?.r : sceneOf(state).r) === row);
export const eventVerb = (state, id, selection = null) => {
  const choice = currentTowerEvent(state)?.choices.find(choice => choice.id === id);
  return choice ? verb(id, choice.target ?? null, selection) : null;
};
export const choose = (state, id, selection) => {
  const command = eventVerb(state, id, selection);
  assert.ok(command, `missing ${id}`);
  return step(state, command);
};
export const select = (state, col = 0) => act(state, 'select-node', towerReachable(state).find(node => node.col === col).id);

const ratings = {
   'scale-fold': 8.5, 'proofing-hammer': 8, 'thousand-forge-chisel': 8.5,
  'flash-boiler': 12, 'bellows-stance': 11, 'venom-flask': 10, 'war-drum': 10, 'blade-flurry': 10, 'heavy-hand': 9,
  'sundering-arc': 9, 'marked-cut': 8.5, 'twin-cut': 8, cleave: 8, grit: 7, 'iron-skin': 8, 'second-wind': 8,
  'shield-bash': 8, 'barbed-mail': 8, 'blade-dance': 10, 'dagger-flurry': 10, 'viper-strike': 9, 'venom-blade': 9,
  'bouncing-venom': 8, 'deadly-flask': 8, 'noxious-cloud': 9, 'fan-of-knives': 8, footwork: 9, backstab: 8,
  'leg-sweep': 8, 'slag-bomb': 8.5, 'kiln-tap': 8, 'glass-darts': 8, 'opal-shell': 8, 'mirror-veil': 8,
  'clear-reflux': 7.5, 'brass-brace': 7, 'prism-lattice': 8, 'quick-strain': 9,
  'breaching-blow': 8, neutralize: 8, 'smoke-step': 8, strike: 4, defend: 5,
};
const value = id => ratings[id] ?? 5;
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const rated = (leg, id) => value(id) - 1.9 * leg.deck.filter(card => card.cardId === id).length;
export const bestUpgrade = state => best(state.activeLeg.deck.filter(card => isTowerCardUpgradable(card)), card => value(card.cardId))?.id;
const tierScore = { common: 6, uncommon: 9.5, rare: 13 };
export function loadoutFor(state, { masterwork = false, principal = Math.min(state.base.treasury, 100), activeKeepsake } = {}) {
  const { base } = state;
  const extras = [...base.vaultCards, ...base.core.filter(card => card.upgraded)].filter(card =>
    (masterwork || !isMasterworkCard(card.cardId)) && instructionAllows(base.tracks.instruction, { rarity: towerCardDefinition(card.cardId).rarity === 'starter' ? 'common' :
      towerCardDefinition(card.cardId).rarity, upgraded: card.upgraded }));
  const chosen = extras.sort((a, b) => value(b.cardId) - value(a.cardId)).slice(0, 2);
  const relic = best(base.vaultRelics.filter(id => classifyTowerRelic(id).rarity === 'common'), id =>
    ordinaryEraRelic(id)?.faction === 'dwarven' ? 1 : 0);
  return { principal, vaultCardIds: chosen.filter(card => base.vaultCards.includes(card)).map(card => card.id),
    upgradedStarterIds: chosen.filter(card => base.core.includes(card)).map(card => card.id), relicIds: relic ? [relic] : [],
    activeKeepsake: activeKeepsake === undefined ? [CLASP, RING].find(id => base.keepsakes.includes(id)) ?? null : activeKeepsake };
}

function tryChoice(state, id, selection) {
  const command = eventVerb(state, id, selection);
  if (command && resolveTowerVerb(state, id, command.entityId, selection).allowed) return command;
}
export function policy(state, { elite = false, deliver = false, custody, shop = true } = {}) {
  const leg = state.activeLeg;
  const { kind, draft } = leg.scene;
  const { world, deck, combatItems, hp } = leg;
  const gold = leg.principalLeft + leg.earnedLeft;
  if (kind === 'fight') return fightAction({ scene: leg.scene, heroId: state.heroId, items: combatItems });
  if (kind === 'clear' || kind === 'reward') {
    const id = best(draft, id => rated(leg, id));
    const pick = id && rated(leg, id) >= (deck.length < 15 ? 6.5 : 8.5) ? id : null;
    if (kind === 'reward') return verb('draft', null, pick);
    return { type: 'RETURN', confirmed: true, legId: leg.legId, reason: leg.scene.outcome, finalDraftCardId: pick,
      commissionRelicId: leg.scene.commissionRelics[0] ?? null };
  }
  const reachable = towerReachable(state);
  if (reachable.length) {
    const desired = custody === 'box' ? 'travel-pack' : custody === 'ring' ? 'copper-ring' : null;
    const node = (desired && reachable.find(node => node.hint === desired)) ||
      (elite && reachable.find(node => node.type === 'elite')) || reachable[0];
    return verb('select-node', node.id);
  }
  if (kind === 'shop') {
    const stock = towerStock(state);
    const good = stock.find(offer => offer.kind === 'good');
    if (deliver && !good.sold && !good.unavailable && gold >= good.price) return verb('buy', good.slot);
    const budget = gold - (deliver ? towerQuotes(state).deliver.total : 0);
    const score = offer => offer.kind === 'card' ? rated(leg, offer.id) : tierScore[offer.tier];
    const offer = shop && best(stock.filter(offer => !offer.sold && !offer.unavailable && offer.kind !== 'good' && offer.price <= budget), score);
    return offer && score(offer) >= 8 ? verb('buy', offer.slot) : verb('pass');
  }
  if (kind === 'rest') return verb('rest', null, state.base.maxHP - hp < 13 ? bestUpgrade(state) ?? null : null);
  if (kind === 'revisit') return verb('return');
  if (kind === 'endpoint' || leg.transit) {
    const { duel, deliver: quote } = towerQuotes(state);
    return deliver && gold >= quote.total ? verb('deliver', world === 'kiln' ? 'crown-anvil' : 'prism-socket') : verb('duel', duel.championId);
  }
  const event = currentTowerEvent(state);
  const pick = (id, sel) => tryChoice(state, id, sel);
  const up = bestUpgrade(state);
  const upgrade = up && { upgrade: [up] };
  let choice;
  switch (event?.id) {
    case 'researcher': choice = pick('drink'); break;
    case 'patchwork-repairman': choice = hp >= 30 && upgrade && pick('lend-a-hand', upgrade); break;
    case 'scavenger-in-the-rubble': choice = hp >= 30 && pick('lift'); break;
    case 'watering-down-the-pot': choice = hp < state.base.maxHP - 15 && pick('ration'); break;
    case 'trader': choice = pick('charity'); break;
    case 'chief-tech': choice = custody === 'clasp' && pick('take-clasp') || pick('chief-heal'); break;
    case 'ration-ticket': choice = pick('ticket-soup'); break;
    case 'two-wanderers': {
      const give = combatItems.find(id => ordinaryEraRelic(id)?.faction === 'dwarven');
      choice = give && pick('take-box', { give });
      break;
    }
    case 'monument-of-patches': choice = pick('take-ring'); break;
    case 'last-manual': choice = pick('clasp-blueprint'); break;
    case 'hammer': choice = pick('learn-rhythm'); break;
    case 'sunken-case': choice = pick('take-dew'); break;
    case 'splint-bench': choice = pick('splint'); break;
    case 'hold-drill': choice = pick('drill'); break;
    case 'breach-drill': choice = pick(deliver ? 'drill' : 'leave'); break;
    case 'field-anvil': choice = upgrade && pick('repair', upgrade); break;
    default: choice = event?.choices.filter(c => c.id.startsWith('aid-')).map(c => pick(c.id)).find(Boolean);
  }
  if (kind === 'event') return choice || verb('pass');
  assert.fail(`unhandled ${kind}`);
}
export function until(state, stop, options, override) {
  for (let i = 0; i < 4000; i++) {
    if (stop(state)) return state;
    assert.ok(state.activeLeg, `${state.heroId} seed ${state.seed}: ${state.lastReturn?.reason} before checkpoint`);
    state = step(state, override?.(state) ?? policy(state, options));
  }
  assert.fail('checkpoint did not terminate');
}
export const toCamp = (state, options, override) => until(state, s => !s.activeLeg, options, override);
export const districtHandback = (state, item) => {
  assert.ok(state.base.keepsakes.includes(item) && state.stars.kiln === 0);
  state = embark(state, state.epilogueRouteId);
  state = act(state, 'address', item === BOX ? 'central-lab' : 'junk-shop');
  return choose(state, item === BOX ? 'decode' : 'return-ring');
};

export const MASTERWORK = 'thousand-forge-chisel';
export const chisel = deck => deck.find(card => card.cardId === MASTERWORK);
export function forgeStarter(heroId, seed = 2) {
  return toCamp(embark(start(seed, heroId), 'tower:21', { principal: 99 }), { deliver: true }, state => {
    const { deck, scene, principalLeft, earnedLeft } = state.activeLeg;
    if (scene.kind === 'reward' && scene.draft.includes(MASTERWORK)) return verb('draft', null, MASTERWORK);
    const stock = towerStock(state).find(offer => offer.id === MASTERWORK && !offer.unavailable && !offer.sold);
    if (stock && stock.price <= principalLeft + earnedLeft) return verb('buy', stock.slot);
    if (scene.kind === 'rest' && chisel(deck)) return verb('rest', null, chisel(deck).id);
  });
}

// Score using visible intents and the current card faces, never draw order or RNG.
export function fightAction({ scene, heroId, items, act2 = false, act3 = false, noSelfHarm = false }) {
  const { combat } = scene;
  const { player } = combat;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const incoming = (enemy, extraWeak = 0) => {
    const rite = act3 ? statusAmount(enemy, 'morning-rite') : 0;
    const actor = extraWeak || rite ? { statuses: { ...enemy.statuses,
      ...(extraWeak && { weak: extraWeak }), ...(rite && { strength: statusAmount(enemy, 'strength') + rite }) } } : enemy;
    return getEnemyIntent(enemy).effects.reduce((sum, effect) => sum +
      (enemy.id !== scene.sidecar.stunTarget && effect.type === 'attack' ? attackDamage(effect.amount, actor, player) * (effect.hits ?? 1) : 0), 0);
  };
  const endBlock = statusAmount(player, 'temper-plate') + statusAmount(player, 'metallicize') + combat.modifiers.reduce((sum, modifier) => sum +
    (modifier.hooks.onTurnEnd ?? []).reduce((gain, effect) => gain + (effect.type === 'block' ? effect.amount : 0), 0), 0);
  const threat = Math.max(0, foes.reduce((sum, foe) => sum + (statusAmount(foe, 'poison') >= foe.hp ? 0 : incoming(foe)), 0) -
    player.block - endBlock);
  const defense = threat >= player.hp ? 5 : player.hp < 26 ? 1.75 : 1.3;
  const turns = Math.min(6, 1 + foes.reduce((sum, foe) => sum + foe.hp, 0) / 22);
  let best = { type: 'END_TURN' };
  let high = 0;
  for (const instance of combat.hand) {
    const def = resolveTowerCardDef(scene, instance);
    if (def.cost === null || (!act2 && def.cost > player.energy) || (noSelfHarm && def.selfHpCost)) continue;
    const stance = act2 && def.heavy && inspectTowerPlay(scene, instance.id, null, items).mode === 'stance';
    for (const target of !stance && def.targetMode === 'single-enemy' ? foes : [null]) {
      const plan = inspectTowerPlay(scene, instance.id, target?.id ?? null, items);
      if (plan.reason) continue;
      const impacts = foes.map(foe => ({ foe, damage: 0, poison: 0, weak: 0, vuln: 0 }));
      let value = -plan.cost * 2.1 + plan.temperTargets.length * Math.min(5, turns) * 1.3;
      if (act2) value -= plan.hpCostBreakdown.bloodHp * (player.hp < 29 ? 2.1 : 1.25);
      if (act3) value -= (plan.hpCostBreakdown.selfHp + plan.hpCostBreakdown.painHp) * (player.hp < 26 ? 2.5 : 1.15);
      let block = plan.claspBlock;
      if (plan.eraOp && target) value += incoming(target) * 0.7 + 2;
      for (const effect of stance ? [{ type: 'block', amount: 6 }] : def.effects) {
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
        else if (status === 'temper-plate') { block += amount; value += Math.min(turns, amount) * 1.1; }
        else if (act2 && status === 'energized') value += Math.min(amount, 3 - statusAmount(player, status)) * 4;
        else if (act2 && status === 'overload') value -= amount * 4;
        else if (act2 && status === 'blood-cost') {
          // Only cast into a visible card worth the payment; do not inspect draw order.
          const heavy = combat.hand.some(other => {
            const face = resolveTowerCardDef(scene, other);
            return face.heavy && face.cost > player.energy && player.hp > face.cost * 3 + threat + 6;
          });
          value += heavy ? 19 : -1;
        } else if (act3 && status === 'morning-rite') value += amount * Math.max(0, turns - 2) * 4.3;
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
