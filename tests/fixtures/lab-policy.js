import assert from 'node:assert/strict';
import { attackDamage, cardBlock, getEnemyIntent, statusAmount } from '../../src/engine/effects.js';
import { createCustomRun, currentCustomEvent, customCache, customDraft, customQuotes, customReachable, customStock,
  dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { inspectLabPlay, resolveLabCardDef } from '../../src/engine/lab-combat.js';
import { labExtraCards } from '../../src/engine/lab-run-policy.js';
import { eraUpgrade } from '../../src/engine/pack-event-plan.js';
import { ordinaryEraRelic } from '../../src/worlds/era-items.js';
import { LAB_MECHANIC_IDS, labCard } from '../../src/worlds/lab-catalog.js';
import { customPolicy } from './custom-policy.js';

export const subsets = Array.from({ length: 7 }, (_, i) => LAB_MECHANIC_IDS.filter((_, j) => (i + 1) & (1 << j)));
export const chassis = [['f21-3'], ['f21-1', 'f21-0'], ['f21-3', 'f22-3']];
export const heroes = ['warrior', 'rogue'];
const best = (list, score) => list.reduce((a, b) => a === undefined || score(b) > score(a) ? b : a, undefined);
const baseRatings = {
  'lc-last-beat': 8, 'lc-step-dial': 13, 'lc-fold-guard': 11, 'lc-pickup': 13, 'lc-flywheel': 9,
  'lv-writ': 11, 'lv-caliper': 12, 'lv-stay': 13, 'lv-offcut': 13, 'lv-black-dial': 15,
  'lm-edge': 14, 'lm-soft-fold': 10, 'lm-spool': 15, 'lm-ink': 10, 'lm-twin-margin': 15,
  'breaching-blow': 10, neutralize: 10, 'smoke-step': 9, 'war-drum': 19, 'barbed-mail': 16,
  'iron-skin': 16, 'shield-wall': 16, footwork: 17, 'deadly-flask': 15, 'venom-blade': 15, 'sundering-arc': 16,
};
const base = id => baseRatings[id] ?? 4;
const value = (state, id, focus) => base(id) + (id === focus ? 20 : 0) -
  3.3 * state.deck.filter(instance => instance.cardId === id).length;

// One fixed greedy policy: estimates public damage, mitigation and scaling;
// never consults the deal, concealed piles, or applies trial transitions.
function fightAction({ scene, items, heroId }, focus) {
  const { combat, sidecar, lab } = scene;
  const { player } = combat;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const incoming = (foe, weaken = false) => {
    if (foe.id === sidecar.stunTarget) return 0;
    const actor = { statuses: { ...foe.statuses, ...(weaken && { weak: 1 }) } };
    let total = 0;
    for (const effect of getEnemyIntent(foe).effects) {
      if (effect.type === 'attack') total += (effect.hits ?? 1) * attackDamage(effect.amount, actor, player);
      if (effect.type === 'status' && effect.status === 'strength' && effect.target !== 'target') {
        actor.statuses.strength = statusAmount(actor, 'strength') + effect.amount;
      }
    }
    return total;
  };
  const threatFor = foes.map(foe => statusAmount(foe, 'poison') >= foe.hp ? 0 : incoming(foe));
  const endBlock = statusAmount(player, 'metallicize') + combat.modifiers.reduce((sum, modifier) => sum +
    (modifier.hooks?.onTurnEnd ?? []).reduce((gain, effect) => gain + (effect.type === 'block' ? effect.amount : 0), 0), 0);
  const threat = Math.max(0, threatFor.reduce((sum, n) => sum + n, 0) - player.block - endBlock);
  const defense = threat >= player.hp ? 9 : scene.r === 11 ? (player.hp < 30 ? 1.9 : 1.18) : 1.65;
  const turns = Math.min(6, 1 + foes.reduce((sum, foe) => sum + foe.hp, 0) / 18);
  const curse = combat.hand.find(card => card.cardId === lab.stressCardId)?.cardId;
  let op = ['end'], high = 0;
  for (const instance of combat.hand) {
    const face = resolveLabCardDef(scene, instance);
    if (face.cost === null || face.unplayable || (face.cost > player.energy && !statusAmount(player, 'blood-cost'))) continue;
    const targets = face.targetMode === 'single-enemy' ? foes : [null];
    const commonPlan = face.id === 'frequency-jam' ? null : inspectLabPlay(scene, instance.id, targets[0]?.id ?? null, items);
    for (const target of targets) {
      const plan = commonPlan ?? inspectLabPlay(scene, instance.id, target?.id ?? null, items);
      if (plan.reason) continue;
      let score = -plan.cost * 2.25 - (plan.hpCostBreakdown.hpBefore - plan.hpCostBreakdown.hpAfter) * 1.5;
      let block = plan.claspBlock, prevented = 0, kills = 0, recoil = 0, pendingDeaths = 0, doomApplied = false;
      for (const effect of face.effects) {
        const { type, amount, status } = effect;
        if (type === 'block') block += cardBlock(amount, player);
        if (type === 'draw') score += amount * (player.energy > plan.cost ? 3.45 : 1.1);
        if (type === 'energy') score += amount * 8;
        if (type === 'retain-block' && !player.retainBlock) score += turns * 2;
        if (type === 'status' && (effect.target ?? 'self') === 'self') score += amount * turns *
          ({ strength: 2.6, dexterity: heroId === 'rogue' ? 2.1 : 1.5, ritual: 2.3, metallicize: 1.7, thorns: 1.35 }[status] ?? 0);
        if (type === 'heal') score += Math.min(player.maxHp - player.hp, amount);
      }
      for (const [index, foe] of foes.entries()) {
        let raw = 0, doom = statusAmount(foe, 'doom'), poison = statusAmount(foe, 'poison'), weak = 0;
        const oldDoom = doom, oldPoison = poison;
        for (const { type, status, amount, hits = 1, target: effectTarget } of face.effects) {
          if (effectTarget === 'self' || !(effectTarget === 'all-enemies' || target === foe || face.targetMode === 'all-enemies')) continue;
          if (type === 'attack') {
            const damage = attackDamage(amount, player, foe);
            const resolvedHits = damage ? Math.min(hits, Math.ceil((foe.hp + foe.block) / damage)) : hits;
            raw += damage * resolvedHits;
            recoil += statusAmount(foe, 'thorns') * resolvedHits;
          }
          if (type === 'status') {
            if (status === 'doom') doom = Math.min(30, doom + amount);
            if (status === 'poison') poison += amount;
            if (status === 'weak') weak += amount;
            if (status === 'vulnerable') score += Math.min(2, amount) * 1.5;
          }
        }
        doomApplied ||= doom > oldDoom;
        const damage = Math.max(0, raw - foe.block);
        const left = foe.hp - damage;
        const alreadyDoomed = oldPoison + oldDoom >= foe.hp;
        score += Math.min(foe.hp, damage) * (alreadyDoomed && left > 0 ? 0.13 : 1) + 0.50 * Math.min(raw, foe.block);
        if (left <= 0) {
          kills++;
          prevented += threatFor[index];
          if (face.trigger === 'exact' && left === 0) block += cardBlock(face.bonus, player);
          if (face.trigger === 'spill' && left < 0 && foes.length > 1) score += Math.min(face.bonus, -left) * 0.9;
        } else {
          if (left <= poison) { prevented += threatFor[index]; pendingDeaths++; }
          else if (weak && !statusAmount(foe, 'weak')) prevented += threatFor[index] - incoming(foe, true);
          if (left > poison && left <= poison + doom && !alreadyDoomed) { score += Math.min(16, left) + 3; pendingDeaths++; }
          score += Math.min(left, (doom - oldDoom) * 0.6 + (poison - oldPoison) * Math.min(3.3, turns));
        }
      }
      if (plan.eraOp && target) prevented += incoming(target) || 3;
      score += kills === foes.length ? 500 : kills * 6 + pendingDeaths * 3;
      score += Math.min(threat, block + prevented) * defense + (player.retainBlock ? Math.max(0, block - threat) * 0.8 : 0);
      const recoilHp = Math.max(0, recoil - player.block - plan.claspBlock);
      score -= recoilHp >= player.hp ? 1000 : recoilHp * 1.5;
      if (curse === 'lc-missed-beat') score += plan.cost > 0 ? (plan.cost === player.energy ? 4.5 : 1.1) : 0;
      if (curse === 'lv-unsigned' && !lab.doomIncreasedThisTurn && !lab.enemyKilledThisTurn && (doomApplied || kills)) score += 5;
      if (curse === 'lm-crease' && !lab.playedFromEdgeThisTurn && plan.quote.edge) score += 4;
      if (instance.cardId === focus && instance.upgraded) score += 9;
      if (face.trigger === 'pickup' && lab.playsThisTurn < 2 && player.energy >= 2) score -= 7;
      if (face.trigger === 'needle' && face.usesRemaining === 2) score += 2;
      if (score > high) { high = score; op = ['play', instance.id, target?.id ?? null]; }
    }
  }
  return op;
}

export function labPolicy(state, { economy = false, focus, snapshotCards = labExtraCards(state.lab.mechanicIds) } = {}) {
  const { kind } = state.scene;
  switch (kind) {
    case 'fight': return fightAction(state, focus);
    case 'map': {
      const nodes = customReachable(state);
      const seekElite = economy ? state.scene.r === 7 : state.scene.r === 2 || state.scene.r === 7 && state.hp >= state.maxHP * 0.63;
      const { r, col } = (seekElite && nodes.find(node => node.type === 'elite')) || nodes[0];
      return ['node', r, col];
    }
    case 'shop': {
      const stock = customStock(state);
      if (economy) return stock[0].sold ? ['pass'] : ['buy', 'good'];
      const score = offer => offer.kind === 'card' ? value(state, offer.id, focus) :
        ({ 'spark-file': 19, 'pressure-tooth': 19, 'mirror-bead': 17, 'opal-spindle': 16, 'warning-coil': 15,
          'cap-lamp': 12, 'emberspoon': 12, 'slag-apron': 8, 'safety-valve': 8, 'lodged-rivet': 8 })[offer.id] ??
        ({ common: 8, uncommon: 10, rare: 21 })[offer.tier];
      const offer = best(stock.filter(offer => offer.kind !== 'good' && offer.id && !offer.sold && state.gold >= offer.price), score);
      return offer && score(offer) >= 9 ? ['buy', offer.slot] : ['pass'];
    }
    case 'reward': {
      const cache = customCache(state);
      if (cache.length) return ['cache', best(cache, id => ({ 'spark-file': 10, 'mirror-bead': 9, 'pilot-fuse': 8,
        'chalk-line': 6 })[id] ?? 4)];
      const id = best(customDraft(state), id => value(state, id, focus));
      return ['draft', value(state, id, focus) >= 8 ? id : null];
    }
    case 'rest': {
      const up = best(state.deck.filter(card => eraUpgrade(state, card.id, snapshotCards)), card => base(card.cardId) +
        (card.cardId === focus ? 20 : 0) + (card.cardId === 'defend' ? 2 : 0));
      return ['rest', state.maxHP - state.hp >= (focus ? 18 : 12) ? null : up?.id ?? null];
    }
    case 'event': {
      if (economy) return ['pass'];
      // Preserve the old bargain policy, but pass on paid bargains and pick a
      // free floor assist where offered. An event's explicit rewards never use Lab loot.
      const event = currentCustomEvent(state);
      const up = focus && state.deck.find(card => card.cardId === focus && eraUpgrade(state, card.id, snapshotCards));
      if (up) for (const option of event.choices.filter(c => c.effects?.some(effect => effect.type === 'upgrade' && !effect.random))) {
        const op = ['choice', option.id, option.target ?? null, { upgrade: [up.id] }];
        if (state.hp * 2 > state.maxHP && resolveCustomOp(state, op).allowed) return op;
      }
      const attempt = (id, selection = null) => {
        const option = event.choices.find(c => c.id === id);
        if (!option) return null;
        const op = ['choice', id, option.target ?? null, selection];
        return resolveCustomOp(state, op).allowed ? op : null;
      };
      const held = (faction, tier) => state.items.find(id => ordinaryEraRelic(id)?.faction === faction && ordinaryEraRelic(id)?.rarity === tier);
      const warriorFiller = state.deck.find(card => card.cardId === 'strike' && !card.upgraded);
      const smith = best(state.deck.filter(card => eraUpgrade(state, card.id, snapshotCards)), card => base(card.cardId));
      if (event.id === 'researcher') {
        const rareTrade = held('furnace-kin', 'uncommon');
        if (rareTrade) { const op = attempt('trade-uncommon', { give: rareTrade }); if (op) return op; }
      }
      if (event.id === 'chief-tech') {
        const joint = held('dwarven', 'common');
        if (joint && joint !== 'spark-file') { const op = attempt('joint-trade', { give: joint }); if (op) return op; }
        const tune = smith && attempt('chief-upgrade', { upgrade: [smith.id] });
        if (tune && state.maxHP - state.hp < 9) return tune;
        return attempt('chief-heal') ?? ['pass'];
      }
      const selectRare = id => {
        const option = event.choices.find(c => c.id === id);
        if (!option) return null;
        const forecast = resolveCustomOp(state, ['choice', option.id, option.target ?? null, null]);
        const card = best(forecast.offers ?? [], def => base(def.id));
        return card ? attempt(id, { pick: card.id }) : null;
      };
      if (event.id === 'last-manual' && warriorFiller) {
        const op = attempt('manual-trade', { remove: [warriorFiller.id] }); if (op) return op;
      }
      if (event.choices.some(c => c.id === 'anvil-rare')) {
        const op = selectRare('anvil-rare') ?? (smith && attempt('mend', { upgrade: [smith.id] }));
        if (op) return op;
      }
      if (event.id === 'orphan-hearth' && state.hp > state.maxHP * 0.68) {
        const op = selectRare('learn-rare'); if (op) return op;
      }
      if (event.id === 'monument-of-patches' && state.hp > state.maxHP * 0.54) {
        const op = attempt('buy-bearing'); if (op) return op;
      }
      if (event.id === 'smoking-canteen') {
        const op = (state.hp < state.maxHP * 0.85 && attempt('meal')) || attempt('buy-rare'); if (op) return op;
      }
      if (event.id === 'junk-shop') {
        const op = attempt('return-ring') ?? (warriorFiller && attempt('clean-up', { remove: [warriorFiller.id] }));
        if (op) return op;
      }
      if (event.id === 'patchwork-repairman' && smith && warriorFiller && smith !== warriorFiller) {
        const op = attempt('refit', { upgrade: [smith.id], remove: [warriorFiller.id] });
        if (op) return op;
      }
      if (event.id === 'scavenger-in-the-rubble' && warriorFiller) {
        const op = attempt('scrap', { remove: [warriorFiller.id] });
        if (op) return op;
      }
      if (event.id === 'ration-ticket' && state.hp >= state.maxHP - 10) {
        const op = attempt('carry-sack'); if (op) return op;
      }
      const rival = { 'ironback-toll': 'rebel-scout', 'watering-down-the-pot': 'pipe-regulator' }[event.id];
      if (event.id === 'ironback-toll') {
        const op = attempt('toll'); if (op) return op;
      }
      if (rival && state.hp >= state.maxHP * 0.74 && resolveCustomOp(state, ['attack', rival]).allowed) return ['attack', rival];
      if (event.id === 'two-wanderers' && (state.items.includes('spark-file') || state.items.includes('first-hammer'))) return ['pass'];
      return customPolicy(state, { engage: true });
    }
    case 'endpoint': return economy ? ['deliver'] : ['attack', customQuotes(state).duel.championId];
    default: assert.fail(`unhandled phase ${kind}`);
  }
}

export function simulateLab(config, policy = {}, observer) {
  let state = createCustomRun(config);
  const options = { ...policy, snapshotCards: labExtraCards(state.lab.mechanicIds) };
  let shopGold = null, endpointGold = null, freight = null, sourceWorld = null, eliteWins = 0, inElite = false;
  for (let step = 0; step < 8320; step++) {
    if (state.scene.kind === 'result') return { state, shopGold, endpointGold, freight, sourceWorld, eliteWins };
    if (state.scene.kind === 'shop' && shopGold === null) shopGold = state.gold;
    if (state.scene.kind === 'endpoint') { endpointGold = state.gold; sourceWorld = customQuotes(state).sourceWorld; }
    const op = labPolicy(state, options);
    if (op[0] === 'node') inElite = customReachable(state).find(node => node.col === op[2]).type === 'elite';
    if (op[0] === 'buy' && op[1] === 'good') freight = customStock(state)[0].price;
    const play = op[0] === 'play' && state.scene.combat.hand.find(instance => instance.id === op[1]);
    if (play && labCard(play.cardId)) observer?.plays?.add(play.cardId + (play.upgraded ? '+' : ''));
    const sink = observer && (fact => {
      if (fact.operation === 'lab-trigger' && ['penalties', 'avoided'].includes(fact.trigger)) observer.stress.add(`${fact.cardId}:${fact.trigger}`);
    });
    const next = dispatchCustom(state, op, sink);
    if (inElite && state.scene.kind === 'fight' && next.scene.kind === 'reward') eliteWins++;
    assert.ok(next.gold >= 0, `negative gold at seed ${config.seed}, ${op}`);
    state = next;
  }
  assert.fail(`soft lock at seed ${config.seed}`);
}
