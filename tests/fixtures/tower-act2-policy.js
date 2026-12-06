import assert from 'node:assert/strict';
import { dispatchWorldsV7Session } from '../../src/engine/tower-serialize.js';
import { currentTowerEvent, resolveTowerVerb, towerQuotes, towerReachable, towerStock } from '../../src/engine/tower-run.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { classifyTowerRelic, isTowerCardUpgradable, towerCardDefinition } from '../../src/worlds/tower-catalog.js';
import { instructionAllows } from '../../src/worlds/hamlet-rules.js';
import { act as act1, at, embark as embark1, fightAction, loadoutFor as loadout1, stamp, start, toCamp as toCamp1,
  verb } from './tower-policy.js';

export const opt = Object.freeze({ maxAct: 2 });
export const depths = ACT2_FLOORS.map(pack => pack.depthId);
export const packOf = s => ACT2_FLOORS.find(pack => pack.id === s.activeLeg.packId);
export const socketOf = s => packOf(s).endpoint.targets[1].id;
export const resolve = (s, verbId, target, selection) => resolveTowerVerb(s, verbId, target, selection, opt);
export const step = (s, command, record) => dispatchWorldsV7Session(s, stamp(s, command), record, opt);
export const act = (s, ...args) => step(s, verb(...args));
export const embark = (s, id, loadout = {}, routeKind = 'chronicle') => act(s, 'embark', id, { loadout, routeKind });
export const end = { type: 'END_TURN' };

export function readyForAct2(seed, hero) {
  // Start the cohort from native, legitimately cleared campaigns. No Echo or epilogue.
  let s = start(seed, hero);
  for (const depth of ['tower:21', 'tower:22', 'tower:23']) {
    for (let attempt = 0; !s.milestones.some(seal => seal.depthId === depth); attempt++) {
      assert.ok(attempt < 4, `Act I entry: ${hero}/${seed}/${depth}`);
      if (attempt) s = prepareRetry(s, 100);
      s = toCamp1(embark1(s, depth, loadout1(s, { principal: Math.min(s.base.treasury, attempt ? 200 : 100) })),
        { deliver: true, shop: false });
    }
  }
  return s;
}

export function prepareRetry(state, reserve) {
  let s = state;
  while (s.base.treasury >= reserve + 20 && resolve(s, 'infirmary-aid').allowed) s = act1(s, 'infirmary-aid');
  return s;
}

const ratings = {
  'dew-reservoir': 10, 'snatch-the-tide': 8, 'borrow-the-vein': 4,
  'canopy-ebb': 9, 'wellbottom-echo': 8.5, 'moor-the-skiff': 10, 'shoal-cut': 8, 'silt-screen': 8,
  'spring-release': 10, 'turning-pole': 9, 'sound-the-shallows': 11, 'pulse-stitch': 8,
  'scale-fold': 8.5, 'proofing-hammer': 8, 'flash-boiler': 12, 'bellows-stance': 10, 'venom-flask': 11,
  'war-drum': 10, 'second-wind': 10, 'blade-flurry': 10, 'heavy-hand': 9, 'sundering-arc': 9, cleave: 8,
  'blade-dance': 10, 'dagger-flurry': 10, 'venom-blade': 9, 'viper-strike': 9, 'bouncing-venom': 8, footwork: 9,
  'noxious-cloud': 9, 'leg-sweep': 8.5, 'fan-of-knives': 8, 'slag-bomb': 9, 'brass-brace': 8,
  'breaching-blow': 8, neutralize: 8, 'smoke-step': 8.5, strike: 5, defend: 5,
};
const value = id => ratings[id] ?? 6;
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];
const cardFor = (s, card) => towerCardDefinition(card.cardId, s.heroId);
export function loadoutFor(s, principal = 0) {
  const { core, vaultCards, vaultRelics, tracks } = s.base;
  const faces = [...vaultCards, ...core.filter(card => card.upgraded)].filter(card => !cardFor(s, card).masterwork &&
    instructionAllows(tracks.instruction, { rarity: cardFor(s, card).rarity === 'starter' ? 'common' : cardFor(s, card).rarity,
      upgraded: card.upgraded }));
  const bestTwo = faces.sort((a, b) => value(b.cardId) - value(a.cardId)).slice(0, 2);
  const relic = best(vaultRelics.filter(id => classifyTowerRelic(id).rarity === 'common'), id =>
    ({ 'wake-bead': 4, 'bud-rattle': 3, 'ferry-weight': 2, 'root-caliper': 1 }[id] ?? 0));
  return { principal, relicIds: relic ? [relic] : [], vaultCardIds: bestTwo.filter(card => vaultCards.includes(card)).map(card => card.id),
    upgradedStarterIds: bestTwo.filter(card => core.includes(card)).map(card => card.id) };
}

export function choice(s, id, selection) {
  const found = currentTowerEvent(s)?.choices.find(choice => choice.id === id);
  assert.ok(found, `missing ${id}`);
  return act(s, id, found.target ?? null, selection);
}

export function policy(s, { deliver = false, shopFreight = false } = {}) {
  const leg = s.activeLeg, { scene, deck, combatItems } = leg;
  const { kind, draft } = scene;
  if (kind === 'fight') return fightAction({ scene, heroId: s.heroId, items: combatItems, act2: true });
  if (kind === 'clear' || kind === 'reward') {
    const score = id => value(id) - 2 * deck.filter(c => c.cardId === id).length;
    const id = best(draft, score);
    const pick = id && score(id) >= (deck.length < 15 ? 7.5 : 8.5) ? id : null;
    return kind === 'reward' ? verb('draft', null, pick) : { type: 'RETURN', legId: leg.legId, reason: scene.outcome,
      confirmed: true, finalDraftCardId: pick, commissionRelicId: scene.commissionRelics[0] ?? null };
  }
  const [node] = towerReachable(s);
  if (node) return verb('select-node', node.id);
  if (kind === 'shop') {
    const good = towerStock(s).find(offer => offer.kind === 'good');
    if (deliver && shopFreight && resolve(s, 'buy', good.slot).allowed) return verb('buy', good.slot);
    return verb('pass');
  }
  if (kind === 'rest') {
    const upgrade = best(deck.filter(card => isTowerCardUpgradable(card, s.heroId)), card => value(card.cardId));
    return verb('rest', null, s.base.maxHP - leg.hp <= 9 ? upgrade?.id ?? null : null);
  }
  if (kind === 'endpoint') {
    return deliver && resolve(s, 'deliver', socketOf(s)).allowed ? verb('deliver', socketOf(s)) : verb('duel', towerQuotes(s).duel.championId);
  }
  if (kind === 'event') {
    const free = currentTowerEvent(s).choices.find(choice => choice.effects.some(e => e.type === 'aid' || e.type === 'heal') &&
      resolve(s, choice.id, choice.target ?? null).allowed);
    return free ? verb(free.id, free.target ?? null) : verb('pass');
  }
  if (kind === 'revisit') return verb('return');
  assert.fail(`unhandled scene ${kind}`);
}

export function until(s, stop, options, observe) {
  for (let i = 0; i < 4000; i++) {
    if (stop(s)) return s;
    assert.ok(s.activeLeg, `${s.heroId}/${s.seed}: ${s.lastReturn?.reason} before checkpoint`);
    const command = policy(s, options);
    s = step(s, observe?.(s, command) ?? command);
  }
  assert.fail(`${s.heroId}/${s.seed}: Act II reached the step limit`);
}
export const toCamp = (s, options, observe) => until(s, x => !x.activeLeg, options, observe);
export const atEvent = (s, id) => currentTowerEvent(s)?.id === id;
export const select = (s, col = 0) => act(s, 'select-node', towerReachable(s).find(node => node.col === col).id);
export const toRow = (s, row, options) => until(s, x => at(x, 'map', row), options);
