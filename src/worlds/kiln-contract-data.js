import { deepFreeze } from '../engine/types.js';
import { encounter, enemy, guard, hit } from './builders.js';
import { floor21Kiln } from './floor21-kiln.js';

export const TRIAL_REVISION = 1;
export const ROUTE_REVISION = 2;
export const BASE = 'f20-base';
export const LANDING = 'refuge-landing';
export const EXCHANGE = 'forge-exchange';
export const GATE = 'pressure-gate';
export const FOUNDRY = 'crown-foundry';
export const KEEPER = 'valve-keeper';
export const LOCKER = 'supply-locker';
export const RELIEF_GUARD = 'relief-hearth-guard';
export const CARGO = deepFreeze({ id: 'sealed-forge-core', kind: 'cargo', nameKey: 'core', icon: 'treasure', floor: floor21Kiln.floor });
export const SUPPLIES = deepFreeze(['brass-brace', 'forge-tonic']);
export const REST_HP = 12;

const { enemies, cards, relics } = floor21Kiln.pools;
export const KILN_CARDS = cards;
export const KILN_RELICS = relics;
export const SLAG = enemies.normal.find(def => def.id === 'slag-runner-patrol');
export const VALVE = enemies.normal.find(def => def.id === 'valve-keeper-post');
export const COLOSSUS = enemies.boss.find(def => def.id === 'piston-colossus-fight');
export const RELIEF = deepFreeze(encounter('relief-guard-post', 'Relief Hearth-Guard',
  enemy(RELIEF_GUARD, 'Relief Hearth-Guard', 28, hit('Attack', 7), guard('Block', 4))));
export const ROBBERY = deepFreeze({
  ...encounter('exchange-robbery', 'Exchange robbery',
    enemy('merchant', 'Forge Merchant', 24, guard('Block', 5), hit('Attack', 6)),
    enemy('hearth-guard', 'Hearth-Guard', 28, hit('Attack', 7), guard('Block', 4))),
  gold: 12,
});
export const ENCOUNTERS = deepFreeze(Object.fromEntries([
  [SLAG, LANDING, 'slagRunner'], [ROBBERY, EXCHANGE, 'exchangeFight'], [RELIEF, EXCHANGE, 'reliefGuard'],
  [VALVE, GATE, 'valveKeeper'], [COLOSSUS, FOUNDRY, 'pistonColossus'],
].map(([def, location, nameKey]) => [def.id, { def, location, nameKey }])));
export const ENTITIES = deepFreeze({
  merchant: { entityKind: 'character', nameKey: 'forgeMerchant', icon: 'shop' },
  runesmith: { entityKind: 'character', nameKey: 'runesmith', icon: 'anvil' },
  'hearth-guard': { entityKind: 'character', nameKey: 'hearthGuard', icon: 'block' },
  [RELIEF_GUARD]: { entityKind: 'character', nameKey: 'reliefGuard', icon: 'block' },
  'slag-runner': { entityKind: 'character', nameKey: 'slagRunner', icon: 'combat', art: SLAG.enemies[0].art },
  [KEEPER]: { entityKind: 'character', nameKey: 'valveKeeper', icon: 'block', art: VALVE.enemies[0].art },
  'piston-colossus': { entityKind: 'character', nameKey: 'pistonColossus', icon: 'combat', art: COLOSSUS.enemies[0].art },
  [LOCKER]: { entityKind: 'object', nameKey: 'supplyLocker', icon: 'treasure' },
  'boundary-stele': { entityKind: 'object', nameKey: 'boundaryStele', icon: 'pedestal' },
  'ancestor-hearth': { entityKind: 'object', nameKey: 'ancestorHearth', icon: 'rest' },
  'pressure-gauge': { entityKind: 'object', nameKey: 'pressureGauge', icon: 'settings' },
  'crown-anvil': { entityKind: 'object', nameKey: 'crownAnvil', icon: 'anvil' },
});
export const DISCOVERY_VERBS = deepFreeze({ talk: { icon: 'talk' }, observe: { icon: 'observe' } });
// Negative cost is a credit. Fixed controls resolve like targeted verbs, but
// bind to the scene itself (null target) instead of a portrait.
export const VERBS = deepFreeze({
  trade: { phase: 'exchange', target: 'merchant', icon: 'shop', cost: 30 },
  rob: { phase: 'exchange', target: 'merchant', icon: 'combat', cost: 0, confirm: true },
  commission: { phase: 'exchange', target: 'runesmith', icon: 'anvil', cost: 20 },
  freeUpgrade: { phase: 'exchange', target: 'runesmith', icon: 'anvil', cost: 0 },
  reliefFight: { phase: 'exchange', target: RELIEF_GUARD, icon: 'combat', cost: 0, encounter: RELIEF.id },
  landingFight: { phase: 'landing', target: 'slag-runner', icon: 'combat', cost: 0, encounter: SLAG.id },
  gateFight: { phase: 'gate', target: KEEPER, icon: 'combat', cost: 0, encounter: VALVE.id },
  pay: { phase: 'gate', target: KEEPER, icon: 'shop', cost: 12 },
  slay: { phase: 'foundry', target: 'piston-colossus', icon: 'combat', cost: 0, encounter: COLOSSUS.id },
  pledge: { phase: 'foundry', target: 'piston-colossus', icon: 'treasure', cost: 50, confirm: true },
  'brass-brace': { phase: 'gate', target: 'supply', icon: 'block', cost: 0 },
  'forge-tonic': { phase: 'gate', target: 'supply', icon: 'rest', cost: 0 },
  leave: { phase: 'exchange', target: null, cost: 0 },
  withdraw: { phase: 'exchange', target: null, cost: 0 },
  landingPass: { phase: 'landing', target: null, cost: 0 },
  retreat: { phase: 'gate', target: null, cost: 0 },
  gateExit: { phase: 'gate', target: null, cost: 0 },
  extract: { phase: 'foundry', target: null, cost: 0 },
  unload: { phase: 'interlude', target: null, cost: -60 },
  forfeit: { phase: 'interlude', target: null, cost: 0, confirm: true },
  rest: { phase: 'interlude', target: null, cost: 15 },
  returnKiln: { phase: 'interlude', target: null, cost: 0 },
});
export const KILN_ART = deepFreeze({
  [BASE]: './assets/art/worlds/f20-base.webp',
  ...Object.fromEntries([LANDING, EXCHANGE, GATE, FOUNDRY].map(location => [location, floor21Kiln.theme.art])),
});
