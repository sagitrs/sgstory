import { towerCardDefinition } from '../worlds/tower-catalog.js';

const limit = 2;
const pageSize = 2;
const ids = cards => cards.map(card => card.id);
const unique = list => new Set(list).size === list.length;
const present = id => typeof id === 'string' && id.length > 0;
const faceKey = card => [card.cardId, card.definitionId ?? card.cardId, card.variant ?? card.variantId,
  !!card.upgraded, card.forgeRank ?? 0];
const sameFace = (a, b) => JSON.stringify(faceKey(a)) === JSON.stringify(faceKey(b));
const clampPage = (page, count) => Number.isSafeInteger(page) ? Math.max(0, Math.min(page, count - 1)) : 0;

function sameStamp(a, b) {
  return a === b || (a && b && typeof a === 'object' && typeof b === 'object' &&
    ['campaignId', 'revision', 'from', 'to'].every(key => a[key] === b[key]));
}

// Pass {...view.legacy, pending: view.pending, stamp} to bind the public
// intersection to a revision. The engine's example pairs are never inputs.
function candidates(legacy, core, stamp) {
  const { cards, slots, pending } = legacy;
  if (stamp == null || (legacy.stamp !== undefined && !sameStamp(legacy.stamp, stamp))) return null;
  if (pending !== undefined && pending?.kind !== 'legacy') return null;
  if (typeof stamp === 'object') {
    if (!present(stamp.campaignId) || !Number.isSafeInteger(stamp.revision) || stamp.revision < 0 ||
        !present(stamp.from) || !present(stamp.to) || stamp.from === stamp.to) return null;
    const expected = { campaignId: legacy.campaignId, revision: legacy.revision,
      from: pending?.from ?? legacy.from, to: pending?.to ?? legacy.to };
    if (Object.entries(expected).some(([key, value]) => value !== undefined && stamp[key] !== value)) return null;
  } else if (legacy.stamp !== stamp) return null;

  if (![core, cards, slots].every(Array.isArray) || !core.length ||
      ![...core, ...cards, ...slots].every(card => present(card?.id) && present(card.cardId) &&
        (towerCardDefinition(card.cardId) || (present(card.type) && Array.isArray(card.effects)))) ||
      !unique([...ids(core), ...ids(cards)]) || !unique(ids(slots))) return null;
  const starters = core.filter(card => ['strike', 'defend'].includes(card.cardId));
  if (slots.length !== starters.length ||
      !slots.every(slot => starters.some(card => card.id === slot.id && sameFace(card, slot)))) return null;
  if (!pending) return cards;
  const matches = (list, faces) => Array.isArray(list) && list.length === faces.length && unique(list) &&
    faces.every(card => list.includes(card.id));
  if (!present(pending.from) || !present(pending.to) ||
      !matches(pending.ids, cards) || !matches(pending.slots, slots)) return null;
  return pending.ids.map(id => cards.find(card => card.id === id));
}

function groupFaces(cards, rivets, zh, starter = false) {
  const groups = new Map();
  for (const face of cards) {
    const rivet = (rivets instanceof Map ? rivets.get(face.id) : rivets?.[face.id]) ?? 'none';
    const signature = starter ? face.cardId : JSON.stringify([...faceKey(face), rivet]);
    if (!groups.has(signature)) {
      const descriptor = [
        face.variant ?? face.variantId,
        face.upgraded && (zh ? '已强化' : 'Upgraded'),
        face.forgeRank && (zh ? `锻阶 ${face.forgeRank}` : `Forge rank ${face.forgeRank}`),
        rivet === 'ready' && (zh ? '铆钉可用' : 'Rivet ready'),
        rivet === 'spent' && (zh ? '铆钉已用' : 'Rivet spent'),
      ].filter(Boolean).join(' · ');
      groups.set(signature, { key: starter ? face.cardId : `group:${face.id}`, face, rivet, descriptor, ids: [] });
    }
    groups.get(signature).ids.push(face.id);
  }
  return [...groups.values()];
}

function counts(deck) {
  let attack = 0, defense = 0, other = 0;
  for (const card of deck) {
    const def = towerCardDefinition(card.cardId);
    const upgrade = card.upgraded && def?.upgrade;
    const hits = (card.type ?? upgrade?.type ?? def?.type) === 'attack';
    const blocks = (card.effects ?? upgrade?.effects ?? def?.effects)?.some(effect =>
      effect.type === 'block' && effect.amount > 0);
    if (hits) attack++;
    if (blocks) defense++;
    if (!hits && !blocks) other++;
  }
  return { attack, defense, other, total: deck.length };
}

function composition(core, cards, pairs, zh) {
  const swaps = new Map(pairs.map(({ id, slotId }) => [slotId, cards.find(card => card.id === id)]));
  const before = counts(core);
  const after = counts(core.map(card => swaps.get(card.id) ?? card));
  const result = {
    note: zh ? '基础配置，不含额外借出' : 'Base deck, excluding extra loans',
    dualNote: zh ? '兼具攻击与格挡的牌同时计入攻防' : 'Attacks that grant Block count in both categories',
  };
  for (const key of Object.keys(before)) {
    const delta = after[key] - before[key];
    result[key] = { before: before[key], after: after[key], delta, signed: delta > 0 ? `+${delta}` : String(delta) };
  }
  return result;
}

export function legacyModel({ legacy, core, rivets, draft, quote, locale }) {
  const zh = locale === 'zh' || locale === 'zh-CN';
  const { stamp, chosenIds, replacements, page: requested } = draft ?? {};
  const cards = candidates(legacy ?? {}, core, stamp);
  const invalid = {
    stamp, valid: false, groups: [], slots: [], page: 0, pageCount: 1, pageGroups: [], pairs: [],
    composition: null, canSubmit: false,
    reason: zh ? '传承选择已失效，请重新选择' : 'Invalid or stale legacy selection. Select again.',
  };
  if (!cards || !Array.isArray(chosenIds) || !Array.isArray(replacements) ||
      chosenIds.length > limit || !unique(chosenIds) || replacements.length > chosenIds.length ||
      ![...chosenIds].every(id => cards.some(card => card.id === id))) return invalid;

  const groups = groupFaces(cards, rivets, zh);
  const slots = groupFaces(legacy.slots, null, zh, true);
  const pairs = [];
  // Consume each slot group's prefix afresh, even after deleting an earlier pair.
  for (const key of replacements) {
    const group = slots.find(slot => slot.key === key);
    const slotId = group?.ids.find(id => !pairs.some(pair => pair.slotId === id));
    if (!slotId) return invalid;
    pairs.push({ id: chosenIds[pairs.length], slotId });
  }

  const missing = chosenIds.length - pairs.length;
  for (const group of [...groups, ...slots]) {
    const slot = slots.includes(group);
    group.count = group.ids.length;
    group.selected = slot ? replacements.filter(key => key === group.key).length :
      chosenIds.filter(id => group.ids.includes(id)).length;
    group.remaining = Math.min(group.count - group.selected, slot ? missing : limit - chosenIds.length);
    group.reason = null;
    if (group.remaining) continue;
    if (!slot && chosenIds.length === limit) group.reason = zh ? '已选满两张' : 'Selection full';
    else if (slot && !missing) group.reason = zh ? '已配齐替换' : 'All replacements assigned';
    else group.reason = zh ? '没有剩余' : 'No copies left';
  }

  const pageCount = Math.max(1, Math.ceil(groups.length / pageSize));
  const page = clampPage(requested, pageCount);
  let reason = null;
  if (!chosenIds.length) reason = zh ? '请选择原件或跳过' : 'Keep a card or skip';
  else if (missing) reason = zh ? `还需替换 ${missing} 张` : `Replace ${missing} more`;
  else {
    const result = quote?.(pairs);
    if (result?.allowed !== true) reason = result?.reasonKey || (zh ? '无法传承此组合' : 'Cannot keep this combination');
  }
  return { stamp, valid: true, groups, slots, page, pageCount,
    pageGroups: groups.slice(page * pageSize, (page + 1) * pageSize),
    pairs, composition: composition(core, cards, pairs, zh), reason, canSubmit: reason === null };
}

// desired is absolute within a group. Count from the draft, so replaying
// an action with the same (even pre-edit) model is a reference-preserving no-op.
export function legacyIntent(draft, action, model) {
  const { kind, key, desired } = action ?? {};
  if (!draft || !model || !sameStamp(draft.stamp, model.stamp)) return draft;
  const { chosenIds, replacements } = draft;
  if (kind === 'reset') return chosenIds.length || replacements.length || draft.page !== 0 ?
    { stamp: draft.stamp, chosenIds: [], replacements: [], page: 0 } : draft;
  if (!model.valid || !Number.isSafeInteger(desired)) return draft;
  if (kind === 'page') {
    const page = clampPage(desired, model.pageCount);
    return page === draft.page ? draft : { ...draft, page };
  }
  const slot = kind === 'add-slot' || kind === 'remove-slot';
  if (!slot && kind !== 'keep' && kind !== 'drop') return draft;
  const group = (slot ? model.slots : model.groups).find(item => item.key === key ||
    (kind === 'drop' && item.ids.includes(key)));
  if (!group || desired < 0 || desired > group.count) return draft;
  const list = slot ? replacements : chosenIds;
  const matches = value => slot ? value === key : group.ids.includes(value);
  const change = desired - list.filter(matches).length;
  if (kind === 'keep' || kind === 'add-slot') {
    if (change <= 0 || list.length + change > (slot ? chosenIds.length : limit)) return draft;
    if (slot) return { ...draft, replacements: [...list, ...Array(change).fill(key)] };
    const available = group.ids.filter(id => !chosenIds.includes(id));
    return { ...draft, chosenIds: [...chosenIds, ...available.slice(0, change)] };
  }
  if (change >= 0) return draft;
  const next = { ...draft, chosenIds: [...chosenIds], replacements: [...replacements] };
  for (let i = 0; i < -change; i++) {
    const index = slot ? next.replacements.lastIndexOf(key) :
      key === group.key ? next.chosenIds.findLastIndex(matches) : next.chosenIds.indexOf(key);
    if (index < 0) return draft;
    if (!slot) next.chosenIds.splice(index, 1);
    next.replacements.splice(index, 1);
  }
  return next;
}
