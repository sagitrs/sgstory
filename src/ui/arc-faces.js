import { resolveCardDefinition } from '../engine/effects.js';
import { isMasterworkCard, towerCardDefinition } from '../worlds/tower-catalog.js';
import { worldCopy } from './i18n.js';

// Story faces are a read-only printing adapter. The E2 card renderer owns the
// DOM; this module only restores the identity and optional payment fields that
// the printer intentionally drops, and answers two small planning questions
// from real card definitions: draft synergy and upgrade comparison.
//
// No function here mutates an input, invents an instance id, or guesses a card
// from its localized name.

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';
const hasText = value => text(value).trim() !== '';
const isZh = locale => /^zh/i.test(text(locale));
const finite = value => typeof value === 'number' && Number.isFinite(value);

// A definition is its own card id. An instance carries a separate cardId (or
// definitionId). Never promote a definition id to a command instance id.
function definitionShaped(value) {
  return isObject(value) && value.cardId === undefined && value.definitionId === undefined &&
    (Array.isArray(value.effects) || value.masterwork === true || value.upgrade !== undefined ||
      (typeof value.type === 'string' && value.pool !== undefined));
}

function identityOf(value) {
  if (!isObject(value)) return { definition: false, id: null, cardId: null, upgraded: false };
  if (definitionShaped(value)) {
    return { definition: true, id: null, cardId: value.id ?? null, upgraded: Boolean(value.flags?.upgraded) };
  }
  return { definition: false, id: value.id ?? null, cardId: value.cardId ?? value.definitionId ?? null,
    upgraded: Boolean(value.upgraded) };
}

function definitionFor(cardId, fallback) {
  const known = typeof cardId === 'string' ? towerCardDefinition(cardId) : undefined;
  return known ?? (definitionShaped(fallback) ? fallback : undefined);
}

function resolveFaceDefinition(def, upgraded) {
  return isObject(def) ? resolveCardDefinition(def, Boolean(upgraded)) : null;
}

function isMasterwork(cardId, def, ...values) {
  return Boolean(isMasterworkCard(cardId) || def?.masterwork === true ||
    values.some(value => isObject(value) && (value.masterwork === true ||
      (Number.isInteger(value.forgeRank) && value.forgeRank > 0) || value.masterworkRemaining != null)));
}

function firstOwn(objects, key) {
  for (const object of objects) {
    if (isObject(object) && Object.hasOwn(object, key) && object[key] !== undefined) return object[key];
  }
  return undefined;
}

function firstText(objects, key) {
  for (const object of objects) {
    if (isObject(object) && hasText(object[key])) return object[key];
  }
  return undefined;
}

function safePrint(print, instance) {
  if (typeof print !== 'function') return undefined;
  try {
    const view = print(instance);
    return isObject(view) ? view : undefined;
  } catch {
    return undefined;
  }
}

// Localized card name from the real definition. Tower-local cards author their
// own zh-CN field; permanent class/starter cards live in the shared world copy.
function printedCardName(def, locale, upgraded = false) {
  if (!isObject(def)) return '';
  const resolved = resolveFaceDefinition(def, upgraded) ?? def;
  if (isZh(locale)) {
    const shared = worldCopy('zh', resolved);
    if (hasText(shared)) return shared;
    const authored = text(resolved['zh-CN']);
    if (hasText(authored)) return authored;
  }
  return text(resolved.name);
}

const withoutUpgradeMark = name => name.endsWith('+') ? name.slice(0, -1) : name;

// C3 face consumed by cardVisual(face, {locale, surface, hint, rivet}).
// `print` is the printer's view (localized name, art, micro, rules, keywords).
// When it is partial or absent, the face is derived from the real definition.
export function storyFace(instance, print) {
  const view = typeof print === 'function' ? safePrint(print, instance) : (isObject(print) ? print : undefined);
  const identity = identityOf(instance);
  // A caller may hand the definition in either position. A definition id is a
  // card id, never a command instance id.
  const viewDefinition = definitionShaped(view);
  const cardId = identity.cardId ?? (viewDefinition ? view.id ?? null : isObject(view) ? view.cardId ?? null : null);
  const def = definitionFor(cardId, instance) ?? (viewDefinition ? view : undefined);
  const masterwork = isMasterwork(cardId, def, instance, view);
  const upgradedFlag = firstOwn([view, instance], 'upgraded');
  const upgraded = masterwork ? false :
    Boolean(upgradedFlag ?? instance?.flags?.upgraded ?? def?.flags?.upgraded ?? identity.upgraded);
  const resolved = resolveFaceDefinition(def, upgraded);

  let id;
  if (viewDefinition) id = identity.definition ? null : identity.id;
  else if (identity.definition) id = isObject(view) ? view.id ?? null : null;
  else id = identity.id ?? (isObject(view) ? view.id ?? null : null);
  const name = firstText([view, instance], 'name') ?? printedCardName(def, 'en', upgraded) ?? '';

  // 0 and null are meaningful costs: only an absent field falls through.
  const costField = firstOwn([view, instance], 'cost');
  const cost = costField !== undefined ? costField : resolved?.cost;
  const artField = firstOwn([view, instance], 'artPath');
  const artPath = hasText(artField) ? artField : artField === null ? null :
    (hasText(def?.art) ? def.art : null);
  const hasArtField = firstOwn([view, instance], 'hasArt');
  const hasArt = hasArtField === undefined ? artPath !== null : Boolean(hasArtField);
  const fallbackIcon = firstText([view, instance], 'fallbackIcon') ?? (hasText(def?.type) ? def.type : 'skill');
  const micro = firstText([view, instance], 'micro') ?? '';
  const rules = firstText([view, instance], 'rules') ?? '';
  const keywordSource = Array.isArray(view?.keywords) ? view.keywords :
    Array.isArray(instance?.keywords) ? instance.keywords : [];
  const keywords = keywordSource.filter(keyword => typeof keyword === 'string');

  const face = { id, cardId, name, cost, upgraded, artPath, hasArt, fallbackIcon, micro, rules, keywords };
  const bloodCost = firstOwn([view, instance], 'bloodCost');
  const hpCost = firstOwn([view, instance], 'hpCost');
  const forgeRank = firstOwn([instance, view], 'forgeRank');
  const masterworkRemaining = firstOwn([view, instance], 'masterworkRemaining');
  if (bloodCost !== undefined) face.bloodCost = bloodCost;
  if (hpCost !== undefined) face.hpCost = hpCost;
  if (forgeRank !== undefined) face.forgeRank = forgeRank;
  if (masterworkRemaining !== undefined) face.masterworkRemaining = masterworkRemaining;
  return face;
}

// Stable grouping key for an effective face. The real instance id is excluded:
// copies with the same printed/effective state share a key, and the host keeps
// each copy's own id beside the group.
export function effectiveFaceKey(face) {
  const item = isObject(face) ? face : {};
  const cost = Object.hasOwn(item, 'cost') ? item.cost : undefined;
  return JSON.stringify([
    item.cardId ?? null,
    Boolean(item.upgraded),
    Number.isInteger(item.forgeRank) ? item.forgeRank : 0,
    item.masterworkRemaining == null ? null : item.masterworkRemaining,
    cost === undefined ? 'absent' : cost,
    text(item.micro),
    text(item.rules),
    Array.isArray(item.keywords) ? item.keywords.map(text) : [],
    item.bloodCost ?? null,
    item.hpCost ?? null,
    item.rivet ?? 'none',
    item.attached ?? item.attachment ?? null,
  ]);
}

function effectList(resolved) {
  return Array.isArray(resolved?.effects) ? resolved.effects : [];
}

function statusGain(resolved, status, { self = false } = {}) {
  return effectList(resolved).reduce((sum, effect) => {
    if (effect?.type !== 'status' || effect.status !== status) return sum;
    const target = effect.target ?? 'self';
    if ((target === 'self') !== self) return sum;
    return sum + (finite(effect.amount) && effect.amount > 0 ? effect.amount : 0);
  }, 0);
}

function attackEffects(resolved) {
  return effectList(resolved).filter(effect => effect?.type === 'attack' &&
    effect.target !== 'self' && !effect.condition && !effect.conditional && !effect.if);
}

function multiHitProfile(resolved) {
  const attacks = attackEffects(resolved);
  if (!attacks.some(effect => (effect.hits ?? 1) >= 2)) return null;
  return { hits: attacks.reduce((sum, effect) => sum + (Number.isInteger(effect.hits) && effect.hits > 0 ? effect.hits : 1), 0) };
}

function cardRecord(value) {
  const identity = identityOf(value);
  const def = definitionFor(identity.cardId, value);
  const resolved = resolveFaceDefinition(def, identity.upgraded || Boolean(value?.upgraded)) ??
    (isObject(value) && Array.isArray(value.effects) ? value : null);
  return {
    cardId: identity.cardId ?? def?.id ?? null,
    def: def ?? null,
    resolved,
  };
}

function pairName(record, locale) {
  if (!isObject(record?.def)) return '';
  return withoutUpgradeMark(printedCardName(record.def, locale, record.resolved?.flags?.upgraded));
}

function warriorHint(strengthRecord, strength, attackRecord, hits, locale) {
  const delta = strength * hits;
  if (!(delta > 0) || hits < 2) return undefined;
  const strengthName = pairName(strengthRecord, locale);
  const attackName = pairName(attackRecord, locale);
  if (!hasText(strengthName) || !hasText(attackName)) return undefined;
  if (isZh(locale)) return `先${strengthName}，${attackName} ${hits} 击共多 ${delta} 基础伤害`;
  const hitWord = hits === 2 ? 'two hits' : `${hits} hits`;
  return `${strengthName} first · ${attackName} +${delta} over ${hitWord}`;
}

const ROGUE_HINT = ['Weaken their hits while poison ticks', '虚弱减轻来袭，等毒发作'];

// The first-win pairs are checked by card id and real effect amounts before the
// generic effect matches. A hint is only emitted when both halves carry proven
// effects, one on the candidate and one already in the deck.
export function draftHint({ candidate, deck, locale } = {}) {
  const candidateRecord = cardRecord(candidate);
  if (!candidateRecord.resolved) return undefined;
  const deckRecords = Array.isArray(deck) ? deck.filter(isObject).map(cardRecord) : [];
  const candidateStrength = statusGain(candidateRecord.resolved, 'strength', { self: true });
  const candidateMulti = multiHitProfile(candidateRecord.resolved);
  const owned = record => record.cardId !== null && record.cardId === candidateRecord.cardId;

  // Warrior, designated first-win pair: Grit -> Twin Cut.
  if (candidateStrength > 0 && candidateRecord.cardId === 'grit') {
    const twinCut = deckRecords.find(record => !owned(record) && record.cardId === 'twin-cut' &&
      multiHitProfile(record.resolved)?.hits === 2);
    if (twinCut) {
      const delta = candidateStrength * 2;
      return isZh(locale) ? `先斗志，双斩两击共多 ${delta} 基础伤害` :
        `Grit first · Twin Cut +${delta} over two hits`;
    }
  }
  if (candidateMulti?.hits === 2 && candidateRecord.cardId === 'twin-cut') {
    const grit = deckRecords.find(record => !owned(record) && record.cardId === 'grit' &&
      statusGain(record.resolved, 'strength', { self: true }) > 0);
    if (grit) {
      const delta = statusGain(grit.resolved, 'strength', { self: true }) * 2;
      return isZh(locale) ? `先斗志，双斩两击共多 ${delta} 基础伤害` :
        `Grit first · Twin Cut +${delta} over two hits`;
    }
  }

  // Any other proven Strength + multi-hit pairing gets the same accurate
  // per-hit arithmetic with the real card names.
  if (candidateStrength > 0) {
    for (const record of deckRecords) {
      if (owned(record)) continue;
      const profile = multiHitProfile(record.resolved);
      if (!profile) continue;
      const hint = warriorHint(candidateRecord, candidateStrength, record, profile.hits, locale);
      if (hint) return hint;
    }
  }
  if (candidateMulti) {
    for (const record of deckRecords) {
      if (owned(record)) continue;
      const strength = statusGain(record.resolved, 'strength', { self: true });
      if (!(strength > 0)) continue;
      const hint = warriorHint(record, strength, candidateRecord, candidateMulti.hits, locale);
      if (hint) return hint;
    }
  }

  // Rogue, designated first-win pair: Neutralize's Weak with Venom Blade's
  // poison. Poison ticks independently; Weak only reduces incoming hits.
  const candidatePoison = statusGain(candidateRecord.resolved, 'poison') > 0;
  const candidateWeak = statusGain(candidateRecord.resolved, 'weak') > 0;
  const hasPartner = (status) => deckRecords.some(record => !owned(record) &&
    statusGain(record.resolved, status) > 0);
  if ((candidatePoison && hasPartner('weak')) || (candidateWeak && hasPartner('poison'))) {
    return ROGUE_HINT[isZh(locale) ? 1 : 0];
  }
  return undefined;
}

function sumEffect(resolved, type) {
  return effectList(resolved).reduce((sum, effect) => {
    if (effect?.type !== type || effect.condition || effect.conditional || effect.if) return sum;
    if (type === 'attack' && effect.target === 'self') return sum;
    const amount = finite(effect.amount) ? effect.amount : 0;
    const hits = type === 'attack' && Number.isInteger(effect.hits) && effect.hits > 0 ? effect.hits : 1;
    return sum + amount * hits;
  }, 0);
}

function attackDisplay(resolved) {
  const attacks = attackEffects(resolved);
  if (attacks.length === 1) {
    const effect = attacks[0];
    const amount = finite(effect.amount) ? effect.amount : 0;
    const hits = Number.isInteger(effect.hits) && effect.hits > 0 ? effect.hits : 1;
    return hits > 1 ? `${amount}×${hits}` : String(amount);
  }
  return String(attacks.reduce((sum, effect) => {
    const amount = finite(effect.amount) ? effect.amount : 0;
    const hits = Number.isInteger(effect.hits) && effect.hits > 0 ? effect.hits : 1;
    return sum + amount * hits;
  }, 0));
}

function comparisonName(candidate, def, locale) {
  if (!candidate.printed) {
    const localized = withoutUpgradeMark(printedCardName(def, locale, false));
    if (hasText(localized)) return localized;
  }
  const faceName = withoutUpgradeMark(text(candidate.before.name));
  if (hasText(faceName)) return faceName;
  return withoutUpgradeMark(printedCardName(def, locale, false));
}

function attackDeltaText(candidate, def, locale) {
  const name = comparisonName(candidate, def, locale);
  const before = attackDisplay(candidate.beforeDef);
  const after = attackDisplay(candidate.afterDef);
  const delta = candidate.attackDelta;
  if (isZh(locale)) return `${name} ${before} → ${after}，同费 +${delta} 基础伤害`;
  return `${name} ${before} → ${after} · +${delta} base DMG, same cost`;
}

function blockDeltaText(candidate, def, locale) {
  const name = comparisonName(candidate, def, locale);
  const before = sumEffect(candidate.beforeDef, 'block');
  const after = sumEffect(candidate.afterDef, 'block');
  const delta = candidate.blockDelta;
  if (isZh(locale)) return `${name} ${before} → ${after}，同费 +${delta} 格挡`;
  return `${name} ${before} → ${after} · +${delta} Block, same cost`;
}

// No provable same-cost numeric delta: show the real printed before/after and
// label it as an example, never as the best choice.
function previewText(candidate, locale) {
  const beforeText = text(candidate.before.rules) || text(candidate.before.micro);
  const afterText = text(candidate.after.rules) || text(candidate.after.micro);
  const beforeName = text(candidate.before.name);
  const afterName = text(candidate.after.name);
  const detail = [beforeName, beforeText].filter(Boolean).join(' ');
  const next = [afterName, afterText].filter(Boolean).join(' ');
  const body = [detail, next].filter(Boolean).join(' → ');
  return isZh(locale) ? `强化示例：${body}` : `Upgrade preview: ${body}`;
}

function comparisonCandidate(instance, print, locale) {
  const identity = identityOf(instance);
  const cardId = identity.cardId;
  const def = definitionFor(cardId, instance);
  const masterwork = isMasterwork(cardId, def, instance);
  const rank = Number.isInteger(instance?.forgeRank) ? instance.forgeRank : 0;
  // Exactly one upgrade dimension: ordinary cards only set upgraded, Masterwork
  // cards only advance the permanent forge rank.
  const afterInstance = masterwork ? { ...instance, upgraded: false, forgeRank: rank + 1 } : { ...instance, upgraded: true };
  const beforePrint = typeof print === 'function' ? safePrint(print, instance) : (isObject(print) ? print : undefined);
  const afterPrint = typeof print === 'function' ? safePrint(print, afterInstance) : undefined;
  const before = storyFace(instance, beforePrint);
  const after = storyFace(afterInstance, afterPrint);
  const beforeDef = resolveFaceDefinition(def, before.upgraded);
  const afterDef = resolveFaceDefinition(def, after.upgraded);
  const costBefore = before.cost !== undefined ? before.cost : beforeDef?.cost;
  const costAfter = after.cost !== undefined ? after.cost : afterDef?.cost;
  const sameCost = finite(costBefore) && finite(costAfter) && costBefore === costAfter;
  const attackDelta = sumEffect(afterDef, 'attack') - sumEffect(beforeDef, 'attack');
  const blockDelta = sumEffect(afterDef, 'block') - sumEffect(beforeDef, 'block');
  return { attackDelta, after, afterDef, before, beforeDef, blockDelta, cardId, def, id: instance?.id ?? null,
    printed: Boolean(beforePrint), sameCost };
}

// Compare legal upgrades in original deck order. Ranking is same-cost
// unconditional direct attack base damage first, then same-cost block, then
// deck order. Strength, poison, conditional effects, target counts and future
// draws are deliberately excluded.
export function upgradeComparison({ deck, eligibleIds, print, locale } = {}) {
  const eligible = new Set(Array.isArray(eligibleIds) ? eligibleIds : []);
  const candidates = (Array.isArray(deck) ? deck : [])
    .filter(card => isObject(card) && eligible.has(card.id))
    .map(card => comparisonCandidate(card, print, locale));
  if (!candidates.length) return null;

  let bestAttack = null;
  let bestBlock = null;
  for (const candidate of candidates) {
    if (!candidate.sameCost) continue;
    if (candidate.attackDelta > 0 && (!bestAttack || candidate.attackDelta > bestAttack.attackDelta)) bestAttack = candidate;
  }
  if (!bestAttack) {
    for (const candidate of candidates) {
      if (!candidate.sameCost) continue;
      if (candidate.blockDelta > 0 && (!bestBlock || candidate.blockDelta > bestBlock.blockDelta)) bestBlock = candidate;
    }
  }
  const chosen = bestAttack ?? bestBlock ?? candidates[0];
  const deltaText = bestAttack ? attackDeltaText(chosen, chosen.def, locale) :
    bestBlock ? blockDeltaText(chosen, chosen.def, locale) : previewText(chosen, locale);
  return { id: chosen.id, before: chosen.before, after: chosen.after, deltaText };
}
