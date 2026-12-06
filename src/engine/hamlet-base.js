import { resolveCardDefinition } from './effects.js';
import { check, deepFreeze, integer } from './types.js';
import { CIPHER_STRIP, STARTING_GOLD } from '../worlds/climb-rules.js';
import { BOX, FREQUENCY_JAM } from '../worlds/era-items.js';
import {
  ACTIVE_KEEPSAKES, appraisalAllows, CARD_SALVAGE_PRICES, classifyHamletCard, classifyHamletRelic, FIRST_AID_RATIO,
  hamletCardDefinition, HAMLET_TRACKS, INFIRMARY_HEAL_AMOUNT, INFIRMARY_HEAL_COST, instructionAllows,
  isHamletCardUpgradable, isTrainingCard, MAX_EMBARK_PRINCIPAL, MAX_TRACK_LEVEL, RELIC_SALVAGE_PRICES,
} from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

const validGold = gold => Number.isSafeInteger(gold) && gold >= 0;
const validId = id => typeof id === 'string' && id.length > 0;
const validInstance = card => validId(card?.id) && typeof card.upgraded === 'boolean';
const trackLevel = (base, id) => base.tracks[id];
const trackValue = (base, id) => HAMLET_TRACKS[id].levels[trackLevel(base, id)];
const validLevel = level => Number.isInteger(level) && level >= 0 && level <= MAX_TRACK_LEVEL;
const isCombatRelic = kind => kind === 'ordinary' || kind === 'story-rare';
const result = (reasonKey, fields = {}) => Object.freeze({ allowed: reasonKey === null, reasonKey, ...fields });
const requireAllowed = quote => check(quote.allowed, 'hamlet base', quote.reasonKey);

export function createHamletBase({ heroId = 'warrior' } = {}) {
  const hero = getHeroClass(heroId);
  check(hero, 'hamlet base', 'unknown hero');
  return deepFreeze({ treasury: STARTING_GOLD, hp: hero.maxHp, maxHP: hero.maxHp,
    tracks: Object.fromEntries(Object.keys(HAMLET_TRACKS).map(id => [id, 0])),
    core: structuredClone(hero.starterDeck), vaultCards: [], vaultRelics: [], keepsakes: [],
    linkedJamId: null, curses: [], nextId: hero.starterDeck.length + 1 });
}

export function quoteUpgradeTrack(base, trackId) {
  const track = validId(trackId) && Object.hasOwn(HAMLET_TRACKS, trackId) ? HAMLET_TRACKS[trackId] : null;
  const fromLevel = track ? trackLevel(base, trackId) : null;
  const canAdvance = validLevel(fromLevel) && fromLevel < MAX_TRACK_LEVEL;
  const cost = canAdvance ? track.costs[fromLevel] : null;
  const reason = !track ? 'unknownTrack' : !validLevel(fromLevel) ? 'invalidLevel' : !canAdvance ? 'maxLevel' :
    !validGold(base.treasury) ? 'invalidTreasury' : base.treasury < cost ? 'notEnoughGold' : null;
  return result(reason, { trackId, buildingId: track?.buildingId ?? null, fromLevel, toLevel: canAdvance ? fromLevel + 1 : null,
    cost, remainingTreasury: reason ? base.treasury : base.treasury - cost });
}

export function upgradeTrack(base, trackId) {
  const quote = quoteUpgradeTrack(base, trackId);
  requireAllowed(quote);
  const { fromLevel, toLevel, cost, remainingTreasury: treasuryAfter } = quote;
  const next = structuredClone(base);
  next.tracks[trackId] = toLevel;
  next.treasury = treasuryAfter;
  return deepFreeze({ base: next, entry: { kind: 'upgrade', trackId, fromLevel, toLevel, cost, treasuryAfter } });
}

export function quoteSalvage(base, { kind, id }, activeLeg = null) {
  const loans = activeLeg?.ownedLoans;
  const finish = (reason, gold = 0) => result(reason, { kind, id, gold, treasuryAfter: reason ? base.treasury : base.treasury + gold });
  if (kind !== 'card' && kind !== 'relic') return finish('unknownSalvageKind');
  if (!validGold(base.treasury)) return finish('invalidTreasury');
  const isCard = kind === 'card';
  const item = isCard ? base.vaultCards.find(card => card.id === id) : base.vaultRelics.find(relicId => relicId === id);
  if (!item || (isCard && base.core.some(card => card.id === id))) return finish('notInVault');
  if ((isCard ? loans?.cardIds : loans?.relicIds)?.includes(id)) return finish('itemLoaned');
  const relic = isCard ? null : classifyHamletRelic(id);
  if (isCard ? !validInstance(item) || classifyHamletCard(item) !== 'ordinary' : relic.kind !== 'ordinary') {
    return finish('notSalvageable');
  }
  const gold = isCard ? CARD_SALVAGE_PRICES[hamletCardDefinition(item.cardId).rarity] : RELIC_SALVAGE_PRICES[relic.rarity];
  return validGold(base.treasury + gold) ? finish(null, gold) : finish('invalidTreasury');
}

function salvage(base, kind, id, activeLeg) {
  const quote = quoteSalvage(base, { kind, id }, activeLeg);
  requireAllowed(quote);
  const { gold, treasuryAfter } = quote;
  const next = structuredClone(base);
  next.treasury = treasuryAfter;
  let details;
  if (kind === 'card') {
    details = { cardId: next.vaultCards.find(card => card.id === id).cardId };
    next.vaultCards = next.vaultCards.filter(card => card.id !== id);
  } else {
    details = { relicId: id };
    next.vaultRelics = next.vaultRelics.filter(relicId => relicId !== id);
  }
  return deepFreeze({ base: next, gold, entry: { kind: 'salvage', itemKind: kind, id, ...details, gold, treasuryAfter } });
}

export const salvageVaultCard = (base, instanceId, activeLeg = null) => salvage(base, 'card', instanceId, activeLeg);
export const salvageVaultRelic = (base, relicId, activeLeg = null) => salvage(base, 'relic', relicId, activeLeg);

export function applyFreeFirstAid(base, hpBeforeAid) {
  integer(base.maxHP, 'hamlet base maxHP', 1);
  integer(hpBeforeAid, 'hamlet return HP', -Number.MAX_SAFE_INTEGER);
  const hpAfterAid = Math.min(base.maxHP, Math.max(hpBeforeAid, Math.ceil(base.maxHP * FIRST_AID_RATIO)));
  return deepFreeze({ base: { ...structuredClone(base), hp: hpAfterAid }, hpBeforeAid, hpAfterAid });
}

export function quoteInfirmaryAid(base) {
  const cost = INFIRMARY_HEAL_COST;
  const validHealth = Number.isSafeInteger(base.maxHP) && base.maxHP > 0 && Number.isSafeInteger(base.hp) && base.hp >= 0;
  const reason = !validHealth ? 'invalidHealth' : base.hp >= base.maxHP ? 'fullHealth' :
    !validGold(base.treasury) ? 'invalidTreasury' : base.treasury < cost ? 'notEnoughGold' : null;
  const heal = validHealth ? Math.max(0, Math.min(INFIRMARY_HEAL_AMOUNT, base.maxHP - base.hp)) : 0;
  return result(reason, { cost, heal,
    treasuryAfter: reason ? base.treasury : base.treasury - cost });
}

export function buyInfirmaryAid(base) {
  const quote = quoteInfirmaryAid(base);
  requireAllowed(quote);
  const { heal, cost, treasuryAfter } = quote;
  const next = { ...structuredClone(base), hp: base.hp + heal, treasury: treasuryAfter };
  return deepFreeze({ base: next, heal, cost, entry: { kind: 'aid', heal, cost, treasuryAfter } });
}

// Cargo records use a separate stable spoil ID and provenance. The owned item
// is identified by `card.id` (kind 'card') or `relicId` ('relic'/'keepsake').
export function allOwnedRelicIds(base, activeLeg = null) {
  const cargoRelics = (activeLeg?.newCargo ?? []).filter(({ kind, relicId }) =>
    kind === 'relic' ? isCombatRelic(classifyHamletRelic(relicId).kind) :
      kind === 'keepsake' && classifyHamletRelic(relicId).kind === 'keepsake').map(spoil => spoil.relicId);
  return Object.freeze([...new Set([...base.vaultRelics, ...base.keepsakes, ...(activeLeg?.ownedLoans?.relicIds ?? []),
    ...cargoRelics])].sort());
}

// Match the ordinary playable and positive enemy damage predicate in pack-event-plan.
function playableCard(instance, heroId) {
  const kind = classifyHamletCard(instance, heroId);
  if (kind !== 'starter' && kind !== 'ordinary') return null;
  const def = resolveCardDefinition(hamletCardDefinition(instance.cardId, heroId), instance.upgraded);
  if (def.cost === null || ['status', 'curse'].includes(def.type)) return null;
  const damage = def.effects.some(effect => {
    const enemy = effect.target === 'all-enemies' || (effect.target !== 'self' &&
      ['single-enemy', 'all-enemies'].includes(def.targetMode) && (effect.target === 'target' || effect.type === 'attack'));
    return enemy && effect.amount > 0 && (effect.type === 'attack' || (effect.type === 'status' && effect.status === 'poison'));
  });
  return { damage, rare: def.rarity === 'rare' };
}

// Keep only picks that can participate in a complete minimum-size solution.
// There are only two capacity groups (rare/non-rare) and one required damage
// pick at most, so reserve a damage pick first rather than enumerating subsets.
function qualifyingPicks(candidates, count, needsDamage, rareRoom) {
  const totals = [0, 0];
  const damages = [0, 0];
  for (const { rare, damage } of candidates) {
    totals[Number(rare)]++;
    damages[Number(rare)] += Number(damage);
  }
  return candidates.filter(({ rare, damage }) => {
    const room = rareRoom - Number(rare);
    if (room < 0) return false;
    const available = totals[0] - Number(!rare) + Math.min(room, totals[1] - Number(rare));
    const damageFits = damages[0] > 0 || (room > 0 && damages[1] > 0);
    return available >= count - 1 && (!needsDamage || damage || (count > 1 && damageFits));
  }).map(({ id }) => id);
}

// selectedCards are the actual outbound faces, before adding training cards.
export function minimumViabilityShortfall(base, heroId, selectedCards, unchosenVaultCards) {
  const playable = selectedCards.flatMap(instance => playableCard(instance, heroId) ?? []);
  const missingPlayable = Math.max(0, 5 - playable.length);
  const missingDamage = !playable.some(card => card.damage);
  const count = Math.max(missingPlayable, Number(missingDamage));
  let qualifyingVaultCardIds = [];
  if (count > 0) {
    const extras = selectedCards.filter(instance => {
      const kind = classifyHamletCard(instance, heroId);
      return kind === 'ordinary' || (kind === 'starter' && instance.upgraded === true);
    });
    const slots = trackValue(base, 'card-case') - extras.length;
    if (slots >= count) {
      const level = trackLevel(base, 'instruction');
      const rareRoom = trackValue(base, 'instruction').rareMax - playable.filter(card => card.rare).length;
      const seen = new Set(selectedCards.map(card => card.id));
      const candidates = [];
      for (const card of unchosenVaultCards) {
        if (!validInstance(card) || seen.has(card.id) || classifyHamletCard(card, heroId) !== 'ordinary') continue;
        const { rarity } = hamletCardDefinition(card.cardId, heroId);
        if (!instructionAllows(level, { rarity, upgraded: card.upgraded })) continue;
        const facts = playableCard(card, heroId);
        if (!facts) continue;
        candidates.push({ id: card.id, ...facts });
        seen.add(card.id);
      }
      qualifyingVaultCardIds = qualifyingPicks(candidates, count, missingDamage, rareRoom);
    }
  }
  const needsVaultPick = qualifyingVaultCardIds.length > 0;
  const trainingLoaners = needsVaultPick ? [] : Array.from({ length: count }, (_, i) => ({
    id: `train-${i + 1}`, cardId: i === 0 && missingDamage ? 'strike' : 'defend', upgraded: false, temporary: true,
  }));
  return deepFreeze({ viable: count === 0, missingPlayable, missingDamage, needsVaultPick, qualifyingVaultCardIds, trainingLoaners });
}

const idsAreValid = ids => Array.isArray(ids) && [...ids].every(validId);
const uniqueIds = ids => new Set(ids).size === ids.length;
const hasLinkedJam = base => validId(base.linkedJamId) && !isTrainingCard({ id: base.linkedJamId }) &&
  ![...base.core, ...base.vaultCards, ...base.curses].some(card => card.id === base.linkedJamId ||
    card.cardId === FREQUENCY_JAM.id);
const jamIntegrity = base => base.keepsakes.includes(BOX) ? hasLinkedJam(base) : base.linkedJamId === null;
const carryCore = (base, upgradedStarterIds) => base.core.map(card => ({ ...card, upgraded: upgradedStarterIds.includes(card.id) }));

export function validateEmbarkLoadout(base, heroId, loadout = {}) {
  if (!getHeroClass(heroId)) return result('unknownHero');
  if (!loadout || ![Object.prototype, null].includes(Object.getPrototypeOf(loadout))) return result('invalidLoadout');
  const { upgradedStarterIds = [], vaultCardIds = [], relicIds = [], activeKeepsake = null, principal = 0 } = loadout;
  if (!validGold(base.treasury)) return result('invalidTreasury');
  if (!validGold(principal) || principal > Math.min(MAX_EMBARK_PRINCIPAL, base.treasury)) return result('invalidPrincipal');
  if (![upgradedStarterIds, vaultCardIds, relicIds].every(idsAreValid)) return result('invalidSelection');
  if (![upgradedStarterIds, vaultCardIds, relicIds].every(uniqueIds)) return result('duplicateSelection');
  if (!Object.keys(HAMLET_TRACKS).every(id => validLevel(trackLevel(base, id)))) return result('invalidLevel');

  if (!base.core.every(card => validInstance(card) && classifyHamletCard(card, heroId) === 'starter') ||
      !upgradedStarterIds.every(id => base.core.some(card => card.id === id && card.upgraded === true))) return result('invalidStarter');
  const vaultCards = vaultCardIds.map(id => base.vaultCards.find(card => card.id === id));
  if (!vaultCards.every(card => validInstance(card) && classifyHamletCard(card, heroId) === 'ordinary')) return result('invalidVaultCard');
  if (!uniqueIds([...base.core.map(card => card.id), ...vaultCardIds])) return result('duplicateSelection');
  if (upgradedStarterIds.length + vaultCardIds.length > trackValue(base, 'card-case')) return result('cardCaseCapacity');
  const extras = [...upgradedStarterIds.map(() => ({ rarity: 'common', upgraded: true })), ...vaultCards.map(card => ({
    rarity: hamletCardDefinition(card.cardId, heroId).rarity, upgraded: card.upgraded,
  }))];
  const instructionLevel = trackLevel(base, 'instruction');
  if (extras.some(card => !instructionAllows(instructionLevel, card)) ||
      extras.filter(card => card.rarity === 'rare').length > trackValue(base, 'instruction').rareMax) return result('instructionTier');

  const relics = relicIds.map(classifyHamletRelic);
  if (!relicIds.every(id => base.vaultRelics.includes(id)) || !relics.every(relic => isCombatRelic(relic.kind))) return result('invalidRelic');
  if (relicIds.length > trackValue(base, 'rack')) return result('rackCapacity');
  if (!appraisalAllows(trackLevel(base, 'appraisal'), { uncommonCount: relics.filter(relic => relic.rarity === 'uncommon').length,
    rareCount: relics.filter(relic => relic.rarity === 'rare').length })) return result('appraisalTier');

  if (activeKeepsake !== null && (!ACTIVE_KEEPSAKES.includes(activeKeepsake) || !base.keepsakes.includes(activeKeepsake))) {
    return result('invalidActiveKeepsake');
  }
  if (!jamIntegrity(base)) return result('invalidLinkedJam');
  if (!base.curses.every(card => validInstance(card) && classifyHamletCard(card) === 'countdown-curse')) return result('invalidCurse');
  const selectedCards = [...carryCore(base, upgradedStarterIds), ...vaultCards];
  if (!uniqueIds([...selectedCards, ...base.curses].map(card => card.id))) return result('duplicateSelection');
  const viability = minimumViabilityShortfall(base, heroId, selectedCards,
    base.vaultCards.filter(card => !vaultCardIds.includes(card.id)));
  return result(viability.needsVaultPick ? 'needsVaultPick' : null, viability);
}

export function buildEmbarkDeckAndItems(base, heroId, loadout = {}) {
  const quote = validateEmbarkLoadout(base, heroId, loadout);
  requireAllowed(quote);
  const { upgradedStarterIds = [], vaultCardIds = [], relicIds = [], activeKeepsake = null, principal = 0 } = loadout;
  const lockedLoadout = { upgradedStarterIds: [...upgradedStarterIds], vaultCardIds: [...vaultCardIds],
    relicIds: [...relicIds], activeKeepsake, principal };
  const { trainingLoaners } = quote;
  const originals = [...carryCore(base, upgradedStarterIds), ...vaultCardIds.map(id => base.vaultCards.find(card => card.id === id))];
  const linkedJamId = base.linkedJamId;
  const jam = linkedJamId === null ? [] : [{ id: linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false }];
  const deck = structuredClone([...originals, ...jam, ...base.curses, ...trainingLoaners]);
  const keepsakes = [...base.keepsakes];
  const ownedLoans = { cardIds: originals.map(card => card.id), relicIds: [...relicIds], keepsakeIds: [...keepsakes], linkedJamId };
  // `items` is the combat view. Story checks use `keepsakes` separately, so an
  // inactive passive still qualifies for turn-in without gaining a combat hook.
  const combatItems = [...relicIds, ...(activeKeepsake === null ? [] : [activeKeepsake])];
  return deepFreeze({ deck, items: combatItems, combatItems, keepsakes, lockedLoadout, ownedLoans, trainingLoaners, principal });
}

// The campaign owns the single-active-leg lock; callers may supply that leg to
// guard checkout. Originals stay in base custody until explicitly consumed.
export function checkoutLoadoutLoans(base, heroId, loadout, activeLeg = null) {
  check(activeLeg === null, 'hamlet checkout', 'activeLeg');
  const { items, ...embark } = buildEmbarkDeckAndItems(base, heroId, loadout);
  const treasuryAfter = base.treasury - embark.principal;
  const entry = { kind: 'loan', ownedLoans: embark.ownedLoans, principal: embark.principal, treasuryAfter };
  return deepFreeze({ base: { ...structuredClone(base), treasury: treasuryAfter }, ...embark, entry });
}

// consumedLoans is an ordered array of {kind, id}. Only committed actions
// change custody. The linked Jam can never be consumed independently of BOX.
export function commitLoanConsumption(base, ownedLoans, consumedLoans, { kind, id }) {
  const next = structuredClone(base);
  const consumed = [{ kind, id }];
  if (kind === 'card') {
    const card = [...next.core, ...next.vaultCards].find(card => card.id === id);
    check(ownedLoans.cardIds.includes(id) && ['starter', 'ordinary'].includes(classifyHamletCard(card)),
      'hamlet consume', 'notLoanedCard');
    next.core = next.core.filter(card => card.id !== id);
    next.vaultCards = next.vaultCards.filter(card => card.id !== id);
  } else if (kind === 'relic') {
    check(ownedLoans.relicIds.includes(id) && next.vaultRelics.includes(id) && isCombatRelic(classifyHamletRelic(id).kind),
      'hamlet consume', 'notLoanedRelic');
    next.vaultRelics = next.vaultRelics.filter(relicId => relicId !== id);
  } else if (kind === 'keepsake') {
    // Newly acquired keepsakes can also be turned in on the same leg.
    check(id !== CIPHER_STRIP && next.keepsakes.includes(id) && classifyHamletRelic(id).kind === 'keepsake',
      'hamlet consume', 'notTurnInKeepsake');
    if (id === BOX) {
      check(hasLinkedJam(next), 'hamlet consume', 'invalidLinkedJam');
      consumed.push({ kind: 'card', id: next.linkedJamId });
      next.linkedJamId = null;
    }
    next.keepsakes = next.keepsakes.filter(relicId => relicId !== id);
  } else {
    check(false, 'hamlet consume', 'unknownConsumptionKind');
  }
  check(!consumed.some(item => consumedLoans.some(prior => item.kind === prior.kind && item.id === prior.id)),
    'hamlet consume', 'alreadyConsumed');
  return deepFreeze({ base: next, consumedLoans: [...structuredClone(consumedLoans), ...consumed],
    entry: { kind: 'consume', consumed } });
}

function claimCardId(base, usedIds, wantedId, pendingIds) {
  integer(base.nextId, 'hamlet nextId', 1);
  let id = wantedId;
  if (id === undefined) {
    while (usedIds.has(`card-${base.nextId}`) || pendingIds?.has(`card-${base.nextId}`)) base.nextId++;
    id = `card-${base.nextId}`;
  }
  check(validId(id) && !isTrainingCard({ id }) && !usedIds.has(id), 'hamlet vault', 'invalid or duplicate card ID');
  const serial = /^card-([1-9]\d*)$/.exec(id);
  if (serial) {
    base.nextId = Math.max(base.nextId, Number(serial[1]) + 1);
    integer(base.nextId, 'hamlet nextId', 1);
  }
  usedIds.add(id);
  return id;
}

// Spoils are already earned; this applies no outbound tier or slot checks.
// Missing instance IDs may be allocated here; existing instance IDs are kept.
// BOX and its Jam are granted together (preserve an upstairs linkedJamId if supplied).
function insertSpoils(base, spoils, reservedCardIds = []) {
  const cardIds = new Set(reservedCardIds);
  for (const card of [...base.core, ...base.vaultCards, ...base.curses]) cardIds.add(card.id);
  if (base.linkedJamId !== null) cardIds.add(base.linkedJamId);
  const relicIds = new Set(allOwnedRelicIds(base));
  // Earlier grants without IDs must not take a later spoil's existing ID.
  const pendingIds = new Set(spoils.map(spoil => spoil.kind === 'card' ? spoil.card?.id :
    spoil.kind === 'keepsake' && spoil.relicId === BOX ? spoil.linkedJamId : undefined));
  for (const spoil of spoils) {
    if (spoil.kind === 'card') {
      const { card } = spoil;
      check(classifyHamletCard(card) === 'ordinary' && typeof card.upgraded === 'boolean', 'hamlet vault', 'notVaultableCard');
      const id = claimCardId(base, cardIds, card.id, pendingIds);
      base.vaultCards.push({ id, cardId: card.cardId, upgraded: card.upgraded });
    } else {
      const { relicId } = spoil;
      const { kind } = classifyHamletRelic(relicId);
      check((spoil.kind === 'relic' && isCombatRelic(kind)) || (spoil.kind === 'keepsake' && kind === 'keepsake'),
        'hamlet vault', 'notVaultableRelic');
      check(!relicIds.has(relicId), 'hamlet vault', 'duplicateRelic');
      relicIds.add(relicId);
      if (kind === 'keepsake') {
        if (relicId === BOX) {
          check(base.linkedJamId === null, 'hamlet vault', 'invalidLinkedJam');
          base.linkedJamId = claimCardId(base, cardIds, spoil.linkedJamId, pendingIds);
        }
        base.keepsakes.push(relicId);
      } else {
        base.vaultRelics.push(relicId);
      }
    }
  }
}

export function vaultSpoils(base, spoils) {
  const next = structuredClone(base);
  insertSpoils(next, spoils);
  return deepFreeze(next);
}

export function reconcileReturnedLoans(base, { ownedLoans, consumedLoans, keptSpoils = [], keptUpgradeDeltas = [],
  autoVaultedStoryRares = [], updatedCurses = null, principalReturned = 0, earnedReturned = 0, hpAfterAid }) {
  integer(principalReturned, 'hamlet returned principal', 0, MAX_EMBARK_PRINCIPAL);
  integer(earnedReturned, 'hamlet returned earnings');
  integer(base.treasury, 'hamlet treasury');
  integer(hpAfterAid, 'hamlet returned HP', 0, base.maxHP);
  const next = structuredClone(base);
  next.treasury += principalReturned + earnedReturned;
  integer(next.treasury, 'hamlet treasury');
  next.hp = hpAfterAid;

  // Upgrade deltas identify an original by instanceId (not by cargo/spoil ID).
  // There is no restoration step: surviving originals never left base ownership.
  const consumedCards = new Set(consumedLoans.filter(({ kind }) => kind === 'card').map(({ id }) => id));
  check(uniqueIds(keptUpgradeDeltas.map(delta => delta.instanceId)), 'hamlet return', 'duplicateUpgradeDelta');
  for (const { instanceId } of keptUpgradeDeltas) {
    check(ownedLoans.cardIds.includes(instanceId), 'hamlet return', 'notLoanedCard');
    if (consumedCards.has(instanceId)) continue;
    const card = [...next.core, ...next.vaultCards].find(card => card.id === instanceId);
    check(isHamletCardUpgradable(card) || (card?.upgraded === true &&
      ['starter', 'ordinary'].includes(classifyHamletCard(card))), 'hamlet return', 'notUpgradable');
    card.upgraded = true;
  }
  if (updatedCurses !== null) {
    check(updatedCurses.every(card => validInstance(card) && classifyHamletCard(card) === 'countdown-curse'),
      'hamlet return', 'invalidCurse');
    const usedIds = new Set(consumedCards);
    for (const card of [...next.core, ...next.vaultCards]) usedIds.add(card.id);
    if (next.linkedJamId !== null) usedIds.add(next.linkedJamId);
    for (const { id } of updatedCurses) claimCardId(next, usedIds, id);
    next.curses = structuredClone(updatedCurses);
  }
  const persistentSpoils = keptSpoils.filter(spoil => spoil.kind !== 'card' ||
    !['training', 'floor-bound'].includes(classifyHamletCard(spoil.card)));
  insertSpoils(next, persistentSpoils, consumedCards);
  for (const relicId of new Set(autoVaultedStoryRares)) {
    check(classifyHamletRelic(relicId).storyRare, 'hamlet return', 'notStoryRare');
    // Chronicle rewards may already be in the vault from their atomic event commit.
    if (!next.vaultRelics.includes(relicId)) insertSpoils(next, [{ kind: 'relic', relicId }]);
  }
  return deepFreeze(next);
}
