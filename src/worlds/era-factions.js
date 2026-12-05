import { check, deepFreeze } from '../engine/types.js';

export const ERA_FACTIONS = deepFreeze({
  'slag-runner': 'furnace-kin', 'valve-keeper': 'furnace-kin', 'furnace-warden': 'furnace-kin', 'piston-colossus': 'furnace-kin',
  'battered-guard': 'furnace-kin', ironback: 'furnace-kin', 'rebel-scout': 'furnace-kin', 'pipe-regulator': 'furnace-kin',
  'family-guard': 'furnace-kin', 'veteran-guard': 'furnace-kin', 'helper-guard': 'furnace-kin',
  'shelter-guard': 'furnace-kin', 'guard-runner': 'furnace-kin', 'guard-tutor': 'furnace-kin',
  torg: 'dwarven', bardin: 'dwarven', mira: 'dwarven', daughter: 'dwarven', apprentice: 'dwarven',
  'senior-apprentice': 'dwarven', 'old-researcher': 'dwarven', 'young-shopkeeper': 'dwarven',
  'clinker-red': 'kiln-fauna', 'clinker-ochre': 'kiln-fauna',
  'mire-leech': 'marsh-fauna', 'amber-glasswing': 'marsh-fauna', 'jade-glasswing': 'marsh-fauna', 'prism-toad': 'marsh-fauna',
  'alchemist-construct': 'marsh-construct',
  reedkeeper: 'reedkeeper', ferryman: 'reedkeeper', 'reed-tutor': 'reedkeeper', pupil: 'reedkeeper',
  'shard-scout': 'shard-court', 'court-pilot': 'shard-court', 'sovereign-of-shards': 'shard-court', 'shard-minion': 'shard-court',
});

export const eraFaction = id => Object.hasOwn(ERA_FACTIONS, id) ? ERA_FACTIONS[id] : null;

export function validateEraFactionCoverage(encounters) {
  for (const { enemies, summons = [] } of encounters) {
    const summonIds = new Set(summons.map(profile => profile.id));
    for (const profile of [...enemies, ...summons]) {
      check(eraFaction(profile.id), 'era factions', `unknown profile ${profile.id}`);
      for (const { effects } of profile.intents) {
        for (const { type, enemyId } of effects) {
          if (type === 'summon') check(eraFaction(enemyId) && summonIds.has(enemyId), 'era factions', `unknown summon ${enemyId}`);
        }
      }
    }
  }
  return encounters;
}
