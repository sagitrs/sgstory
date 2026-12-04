import { deepFreeze } from '../engine/types.js';
import { encounter, enemy, guard, hit } from './builders.js';

export const ROUTE_REVISION = 1;
export const EXCHANGE = 'forge-exchange';
export const BASE = 'f20-base';
export const CARGO = deepFreeze({ id: 'sealed-forge-core', kind: 'cargo', nameKey: 'core', icon: 'treasure' });
export const ENTITIES = deepFreeze({
  merchant: { id: 'merchant', nameKey: 'forgeMerchant', icon: 'shop' },
  runesmith: { id: 'runesmith', nameKey: 'runesmith', icon: 'anvil' },
  'hearth-guard': { id: 'hearth-guard', nameKey: 'hearthGuard', icon: 'block' },
});
export const VERBS = deepFreeze({
  trade: { target: 'merchant', icon: 'shop', cost: 30 },
  rob: { target: 'merchant', icon: 'combat', cost: 0 },
  commission: { target: 'runesmith', icon: 'anvil', cost: 20 },
});
export const ROBBERY = deepFreeze({
  ...encounter('exchange-robbery', 'Exchange robbery',
    enemy('merchant', 'Forge Merchant', 24, guard('Block', 5), hit('Attack', 6)),
    enemy('hearth-guard', 'Hearth-Guard', 28, hit('Attack', 7), guard('Block', 4))),
  gold: 12,
});
export const KILN_ART = deepFreeze({
  [BASE]: './assets/art/worlds/f20-base.webp',
  [EXCHANGE]: './assets/art/worlds/f21-kiln.webp',
});
