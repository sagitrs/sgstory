import { check, deepFreeze } from './types.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { ERA_COUNTDOWN_CURSES, FREQUENCY_JAM } from '../worlds/era-items.js';
import { ERA_EVENTS, ERA_PACKS } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { ACT2_BOUND_SKILLS, ACT2_FLOORS, ACT2_LOCAL_CARDS } from '../worlds/tower-act2.js';
import { ACT3_BOUND_SKILLS, ACT3_FLOORS, ACT3_LOCAL_CARDS } from '../worlds/tower-act3.js';
import { TOWER_CARDS, TOWER_CURSES } from '../worlds/tower-keywords.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';

const cards = new Map();
function register(def, category, role, worldId) {
  const existing = cards.get(def.id);
  check(!existing || existing.def === def && existing.category === category && existing.role === role,
    'job policy', `ambiguous card: ${def.id}`);
  cards.set(def.id, deepFreeze({ def, category, role, ...(worldId && { worldId }) }));
}

for (const { id, starterCards, jobCards } of TRAVELER_JOBS) {
  for (const def of starterCards) register(def, def.heroId === undefined ? 'neutral' : `job:${id}`, 'starter');
  for (const def of jobCards) register(def, `job:${id}`, 'ordinary');
}
const locals = { ...Object.fromEntries(Object.entries(ERA_PACKS).map(([world, pack]) => [world, pack.cards])),
  act2: ACT2_LOCAL_CARDS, act3: ACT3_LOCAL_CARDS };
for (const [world, defs] of Object.entries(locals)) {
  for (const def of defs) register(def, `world:${world}`, 'ordinary', world);
}
const towerWorlds = new Map(['scale-fold', 'proofing-hammer', 'thousand-forge-chisel'].map(id => [id, 'kiln']));
for (const pack of [...ACT2_FLOORS, ...ACT3_FLOORS]) for (const id of pack.cardIds) {
  check(!towerWorlds.has(id) || towerWorlds.get(id) === pack.world, 'job policy', `ambiguous world card: ${id}`);
  towerWorlds.set(id, pack.world);
}
for (const def of TOWER_CARDS) {
  const world = towerWorlds.get(def.id);
  check(world, 'job policy', `unassigned Tower card: ${def.id}`);
  register(def, `world:${world}`, 'ordinary', world);
}
const skills = { ...Object.fromEntries(Object.entries(EXPEDITION_WORLDS).map(([world, pack]) => [world, pack.boundSkills])),
  act2: ACT2_BOUND_SKILLS, act3: ACT3_BOUND_SKILLS };
for (const [world, defs] of Object.entries(skills)) {
  for (const { card } of defs) register(card, 'floor-bound', 'linked', world);
}
for (const def of [...CURSE_CARDS, ...TOWER_CURSES]) register(def, 'curse', 'combat-only');
for (const def of STATUS_CARDS) register(def, 'status', 'combat-only');
for (const { card } of ERA_COUNTDOWN_CURSES) register(card, 'curse', 'countdown');
register(FREQUENCY_JAM, 'neutral', 'linked');

// Allies are generated per fight. Reserve only IDs belonging to authored cast.
const assistIds = new Set([...Object.values(ERA_EVENTS).flatMap(world => Object.values(world).flat()),
  ...[...ACT2_FLOORS, ...ACT3_FLOORS].flatMap(pack => pack.events)].flatMap(event =>
  event.cast.filter(ally => ally.aidSide).map(ally => `assist-${event.id}-${ally.id}`)));
const assist = Object.freeze({ category: 'neutral', role: 'combat-only' });
export const classifyCard = def => cards.get(def?.id) ?? (assistIds.has(def?.id) ? assist : undefined);
export const storyCardDefinition = id => cards.get(id)?.def;

const isTraining = instance => instance?.temporary === true && /^train-[1-9]\d*$/.test(instance.id) &&
  ['strike', 'defend'].includes(instance.cardId);
const training = Object.freeze({ category: 'neutral', role: 'training' });
export const classifyCardInstance = instance => isTraining(instance) ? training : classifyCard({ id: instance?.cardId });
const jobIdOf = job => typeof job === 'string' ? job : job?.id;
const compatible = (job, info) => info && getTravelerJob(jobIdOf(job)) &&
  (!info.category.startsWith('job:') || info.category === `job:${jobIdOf(job)}`);

const ordinarySources = ['draft', 'shop', 'event', 'settlement'];
export function canOffer(job, source, def) {
  const info = classifyCard(def);
  return Boolean(compatible(job, info) && info.role === 'ordinary' && ordinarySources.includes(source?.kind) &&
    (!info.worldId || source.worldId === info.worldId));
}

export function canAcquire(job, grant, def) {
  const info = classifyCard(def);
  if (!compatible(job, info)) return false;
  if (info.role === 'ordinary') return canOffer(job, grant, def);
  if (info.role === 'starter') return grant?.kind === 'starter' && getTravelerJob(jobIdOf(job)).starterDeck.includes(def.id);
  if (info.role === 'countdown') return (def.id === 'hungover' && grant?.kind === 'curse') ||
    (def.id === 'heavy-memory' && grant?.kind === 'linked');
  if (info.category === 'floor-bound') return grant?.kind === 'aid' && grant.worldId === info.worldId;
  return info.role === 'linked' && grant?.kind === 'linked';
}

export function canEmbark(job, instance, loadout) {
  if (typeof instance?.id !== 'string' || !instance.id.length) return false;
  const info = classifyCardInstance(instance);
  if (!compatible(job, info)) return false;
  if (instance.temporary || instance.id?.startsWith('train-')) return info.role === 'training' && loadout?.training === true;
  if (info.role === 'starter') return loadout?.core === true;
  if (info.role === 'ordinary' || info.role === 'countdown') return true;
  if (info.category === 'floor-bound') return info.worldId === loadout?.worldId &&
    Array.isArray(loadout?.aidIds) && loadout.aidIds.includes(instance.id);
  return info.role === 'linked' && loadout?.linkedJamId === instance.id;
}

export function vaultJobLock(job, instance) {
  const category = classifyCardInstance(instance)?.category;
  const required = category?.startsWith('job:') ? getTravelerJob(category.slice(4)) : null;
  return required && required.id !== jobIdOf(job) ? deepFreeze({ jobId: required.id,
    label: { en: `Requires ${required.name.en}`, 'zh-CN': `需要${required.name['zh-CN']}` } }) : null;
}
