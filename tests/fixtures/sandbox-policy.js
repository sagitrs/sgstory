import assert from 'node:assert/strict';
import { createSandboxRun, currentCustomEvent, customCache, customDraft, customQuotes, customReachable, customStock,
  dispatchCustom, previewCustomPlay, resolveCustomOp } from '../../src/engine/custom-run.js';
import { sandboxUpgrade } from '../../src/engine/sandbox-policy.js';
import { ENCOUNTER_CATALOG } from '../../src/worlds/encounter-catalog.js';
import { fightAction } from './tower-policy.js';

export const root = 'tower/act2:f24/normal/root-lane/base';
export const bell = 'tower/act3:f29/boss/bell-yoke/base';
export const verdict = { mechanicIds: ['verdict'], openingSamples: true, curseStress: true };
export const bossPrintings = ENCOUNTER_CATALOG.printings.filter(printing => printing.kind === 'boss');
export const poolFor = (boss = bell, overrides = {}) => ({ normal: [root], elite: [], event: [], boss: [boss], ...overrides });
export const start = (seed = 0, options = {}) => createSandboxRun({ seed, pool: poolFor(), ...options });
export const at = (state, kind, r) => state.scene.kind === kind && (r === undefined || state.scene.r === r);
export const choose = (state, id, selection = null) => {
  const choice = currentCustomEvent(state)?.choices.find(choice => choice.id === id);
  assert.ok(choice, `missing choice ${id}`);
  return ['choice', id, choice.target ?? null, selection];
};
const best = (entries, rate) => [...entries].sort((a, b) => rate(b) - rate(a))[0];
const worth = {
  'flash-boiler': 12, 'bellows-stance': 12, 'venom-flask': 11, 'war-drum': 11, 'blade-flurry': 10,
  'heavy-hand': 9, 'marked-cut': 8.5, 'sundering-arc': 9, 'viper-strike': 10, 'bouncing-venom': 10,
  'noxious-cloud': 11, 'deadly-flask': 10, 'venom-blade': 10, footwork: 11, 'blade-dance': 10,
  'dagger-flurry': 10, 'leg-sweep': 10, 'fan-of-knives': 9, backstab: 9, 'iron-skin': 9, 'second-wind': 9,
  'iron-shackle': 7, cleave: 8, 'shield-bash': 8, 'barbed-mail': 8, 'shield-wall': 9, 'twin-cut': 8,
  'slag-bomb': 9, 'breaching-blow': 9, 'smoke-step': 9, neutralize: 8.5, 'whirlwind': 9,
  'shoal-cut': 9, 'silt-screen': 7.5, 'spring-release': 9, 'turning-pole': 9, 'sound-the-shallows': 10,
  'dew-reservoir': 9, 'moor-the-skiff': 10, 'last-stand-spike': 10, 'banner-rend': 8, 'hold-the-gap': 10,
  'thousand-forge-chisel': 8, strike: 5, defend: 5.5,
};
const value = id => worth[id] ?? (id?.startsWith('lc-') ? 8 : 6);

function labFight(state) {
  const { combat } = state.scene;
  const foes = combat.enemies.filter(enemy => enemy.hp > 0);
  const options = [['end', -0.01]];
  const end = foes.reduce((incoming, enemy) => incoming +
    enemy.definition.intents[enemy.intentIndex].effects.filter(e => e.type === 'attack')
      .reduce((sum, e) => sum + e.amount * (e.hits ?? 1), 0), 0);
  for (const instance of combat.hand) {
    const def = combat.cards.find(card => card.id === instance.cardId);
    for (const target of def.targetMode === 'single-enemy' ? foes.map(enemy => enemy.id) : [null]) {
      const p = previewCustomPlay(state, instance.id, target);
      if (!p.playable) continue;
      const score = p.targets.reduce((sum, result) => {
        const foe = foes.find(e => e.id === result.id);
        return sum + (foe ? foe.hp - result.hpAfter + (result.hpAfter === 0 ? 100 : 0) + (result.statusesApplied?.doom ?? 0) : 0);
      }, 0) + 1.3 * Math.min(Math.max(0, end - combat.player.block), p.blockGain) +
        p.draw * 2.5 + p.heal + p.energyGain * 5 - p.cost * 2 - p.player.hpLoss;
      options.push([['play', instance.id, target], score]);
    }
  }
  const op = best(options, entry => entry[1])[0];
  return typeof op === 'string' ? [op] : op;
}

// A fixed public-information policy. No state edits, hidden draws, or private doors.
export function policy(state, { deliver = true, aid = false, shop = !deliver } = {}) {
  switch (state.scene.kind) {
    case 'map': {
      const [{ r, col }] = customReachable(state);
      return ['node', r, col];
    }
    case 'fight': {
      if (state.lab) return labFight(state);
      const action = fightAction({ ...state, act2: true, act3: true });
      return action.type === 'END_TURN' ? ['end'] : ['play', action.cardInstanceId, action.targetId];
    }
    case 'reward': {
      const cache = customCache(state);
      if (cache.length) return ['cache', cache[0]];
      const rate = id => value(id) - 1.8 * state.deck.filter(card => card.cardId === id).length;
      const id = best(customDraft(state), rate);
      return ['draft', id && rate(id) >= (state.deck.length < 15 ? 7.5 : 8.5) ? id : null];
    }
    case 'event': {
      if (aid) {
        for (const choice of currentCustomEvent(state).choices.filter(choice => !choice.cost?.length && choice.effects.some(e => e.type === 'aid'))) {
          const op = choose(state, choice.id);
          if (resolveCustomOp(state, op).allowed) return op;
        }
      }
      return ['pass'];
    }
    case 'shop': {
      const stock = customStock(state);
      if (deliver && !stock[0].sold) return ['buy', 'good'];
      if (shop) {
        const offer = best(stock.filter(entry => entry.kind === 'card' && entry.id && !entry.sold && entry.price <= state.gold),
          entry => value(entry.id));
        if (offer && value(offer.id) >= 8.5 && state.deck.length < 14) return ['buy', offer.slot];
      }
      return ['pass'];
    }
    case 'rest': {
      const next = best(state.deck.filter(card => sandboxUpgrade(state, card.id)), card => value(card.cardId));
      return ['rest', state.maxHP - state.hp < 13 ? next?.id ?? null : null];
    }
    case 'endpoint': return deliver ? ['deliver'] : ['attack', customQuotes(state).duel.championId];
    default: assert.fail(`unhandled scene ${state.scene.kind}`);
  }
}

export function until(state, stop, options, override) {
  for (let i = 0; i <= 8320; i++) {
    if (stop(state)) return state;
    assert.notEqual(state.scene.kind, 'result', `unexpected ${state.scene.result} at row ${state.scene.r}, seed ${state.seed}`);
    state = dispatchCustom(state, override?.(state) ?? policy(state, options));
  }
  assert.fail('simulation did not terminate');
}
export const finish = (state, options, observe = () => {}) => until(state, s => at(s, 'result'), options, s => { observe(s); });
