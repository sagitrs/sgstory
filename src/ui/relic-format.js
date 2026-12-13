import { esc } from './components/primitives.js';
import { label, translator, worldCopy } from './i18n.js';
import { towerTranslator } from './tower-copy.js';
import { artSlot, formatCardRules } from './viewmodel.js';

const timing = {
  onCombatStart: ['Start of combat', '每场战斗开始时'],
  onTurnStart: ['Start of each turn', '每回合开始时'],
  onTurnEnd: ['End of each turn', '每回合结束时'],
  pickup: ['On pickup', '获得时'],
  trigger: ['Trigger', '触发条件'],
  special: ['Special', '特殊效果'],
};
const special = {
  'fathers-cipher-box': { id: 'special', rules: [
    'Carries Frequency Jam (surrendering the Box also removes it).',
    '携带特殊牌「同频干扰」（交出解密盒时一并移除）。',
  ] },
  'steam-clasp': { id: 'trigger', rules: [
    'First Attack played each combat (before damage): gain 4 Block, or 8 at half HP or less.',
    '每场战斗首次打出攻击牌时（结算伤害前）：获得 4 点格挡；生命不高于一半时改为 8 点。',
  ] },
  'thin-anvil-plate': { id: 'trigger', keywords: ['temper'], rules: [
    'First time Temper upgrades a card each combat: gain 3 Block.',
    '每场战斗首次以锻打强化牌时：获得 3 点格挡。',
  ] },
  'twin-chamber-pod': { id: 'trigger', keywords: ['energized', 'overload'], rules: [
    'First Energized–Overload offset each combat: gain 4 Block.',
    '每场战斗首次以储能抵消过载时：获得 4 点格挡。',
  ] },
  'cork-bracer': { id: 'trigger', rules: [
    'First time an enemy attack deals HP damage each combat: gain 4 Block.',
    '每场战斗首次被敌人攻击造成生命损失后：获得 4 点格挡。',
  ] },
};
const language = locale => locale === 'zh' ? 1 : 0;
const towerStatusNames = {
  energized: ['Energized', '储能'],
  overload: ['Overload', '过载'],
  'morning-rite': ['Morning Rite', '晨仪'],
  'temper-plate': ['Temper Plate', '淬层'],
  'blood-cost': ['Blood Cost', '血契'],
};
// Trigger shorthand for one-line first-gain summaries. Chinese reads as a
// prefix, English as a suffix; special/trigger relics stay verbatim.
const shortTiming = {
  onCombatStart: ['每战开局', 'at battle start'],
  onTurnStart: ['每回合', 'each turn'],
  onTurnEnd: ['回合结束', 'at turn end'],
  pickup: ['获得时', 'on pickup'],
};
const genericEffect = text => typeof text !== 'string' || !text.trim() ||
  /^(free( cost)?|costs? nothing|no effect|无效果|免费(代价)?|代价免费|undefined|null)$/i.test(text.trim());
const uniqueEffects = effects => {
  const seen = new Set();
  return (effects ?? []).filter(text => {
    if (genericEffect(text) || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
};

export function mechanicHelp(id, locale) {
  const t = towerTranslator(locale), lang = language(locale);
  const name = towerStatusNames[id]?.[lang] ?? label(locale, 'status', id);
  const energy = {
    energized: ['Adds 1 Energy per stack next turn.', '每层使下回合多获得 1 点能量。'],
    overload: ['Subtracts 1 Energy per stack next turn.', '每层使下回合少获得 1 点能量。'],
  };
  if (energy[id]) return { id, name, text: `${energy[id][lang]} ${t('nextEnergyRule')}` };
  if (id === 'morning-rite') return { id, name, text: t('riteRule') };
  if (id === 'temper') return { id, name: ['Temper', '锻打'][lang], text: t('temperRule') };
  const text = label(locale, 'statusHelp', id);
  return text ? { id, name, text } : null;
}

export function relicGlossary(def, locale) {
  const statuses = Object.values(def.hooks ?? {}).flat().filter(effect => effect.type === 'status').map(effect => effect.status);
  const ids = new Set([...statuses, ...(special[def.id]?.keywords ?? [])]);
  return [...ids].map(id => mechanicHelp(id, locale)).filter(Boolean);
}

function relicEffect(effect, locale, definitions) {
  const t = translator(locale);
  const name = towerStatusNames[effect.status]?.[language(locale)];
  if (effect.type === 'status' && name) {
    return t('statusRule', name, effect.amount, !effect.target || effect.target === 'self', effect.target === 'all-enemies');
  }
  switch (effect.type) {
    case 'gold': return t('pickupGold', effect.amount);
    case 'card': return t('pickupCard', worldCopy(locale, definitions.find(def => def.id === effect.cardId)) ?? t('unknownName'));
    case 'relic': return t('eventRelic');
    case 'upgrade': return t('eventUpgrade');
    case 'remove': return t('eventRemove');
    default: return formatCardRules({ effects: [effect] }, definitions, locale);
  }
}

export function relicHooks(def, locale, definitions = []) {
  const lang = language(locale);
  const hooks = Object.entries(def.hooks ?? {}).filter(([, effects]) => effects.length);
  if (hooks.length) return hooks.map(([id, effects]) => ({
    id, label: timing[id]?.[lang] ?? id, effects: effects.map(effect => relicEffect(effect, locale, definitions)),
  }));
  const rule = special[def.id];
  return rule ? [{ id: rule.id, label: timing[rule.id][lang], effects: [rule.rules[lang]] }] : [];
}

export function formatRelicRules(item, locale) {
  const zh = locale === 'zh';
  const lines = [];
  for (const { id, label, effects } of item.hooks ?? []) {
    const kept = uniqueEffects(effects);
    if (!kept.length) continue;
    const body = kept.join(zh ? '、' : ', ');
    const line = ['trigger', 'special'].includes(id) ? body : `${label}${zh ? '：' : ': '}${body}`;
    if (!lines.includes(line)) lines.push(line);
  }
  return lines.join(zh ? '；' : '; ') || item.description || '';
}

export function formatRelicMarkup(item) {
  if (!item.hooks?.length) return item.description ? `<p>${esc(item.description)}</p>` : '';
  return (item.hooks ?? []).map(({ label, effects }) => {
    const kept = uniqueEffects(effects);
    return kept.length ? `<section class="inspector-hook">
    <h3>${esc(label)}</h3><ul>${kept.map(effect => `<li>${esc(effect)}</li>`).join('')}</ul></section>` : '';
  }).join('');
}

// Concise first-gain banner and list line: name plus the trigger it opens with,
// plus a localized stored marker so a vaulted relic never looks equipped.
export function relicLine({ id, item, stored, locale } = {}) {
  const zh = locale === 'zh';
  const face = item ?? {};
  const name = face.name ?? face['zh-CN'] ?? id ?? '';
  if (!name) return '';
  const hooks = face.hooks?.length ? face.hooks : [];
  const hook = hooks.find(entry => !['trigger', 'special'].includes(entry.id) && uniqueEffects(entry.effects).length) ??
    hooks.find(entry => uniqueEffects(entry.effects).length);
  const effects = hook ? uniqueEffects(hook.effects) : [];
  const timing = hook && shortTiming[hook.id];
  const body = effects.join(zh ? '、' : ', ');
  const summary = body && timing ? zh ? `${timing[0]}${body}` : `${body} ${timing[1]}` : body;
  const line = summary ? `${name} · ${summary}` : name;
  return stored === true ? `${line} · ${zh ? '已归仓' : 'Stored'}` : line;
}

export function modernRelicView(def, locale, { floor, faction, origin, definitions }) {
  const t = translator(locale);
  const short = origin ?? label(locale, 'worldOrigin', floor) ?? t('floorChip', floor);
  const name = typeof def.name === 'object' ? def.name[locale === 'zh' ? 'zh-CN' : 'en'] :
    worldCopy(locale, def) ?? def['zh-CN'] ?? def.name;
  const view = {
    ...artSlot('pendant', def), name, category: 'relic', type: 'relic', typeLabel: t('relic'),
    definitionId: def.id, stackKey: JSON.stringify(['relic', def.id, floor]), displayRarity: def.rarity,
    scopeLabel: [faction ?? label(locale, 'scope', def.scope), label(locale, 'rarity', def.rarity)].filter(Boolean).join(' · '),
    origin: { kind: 'world', floor, short, full: t('cardOrigin', t('originWorld'), short) },
    costLabel: t('auto'), hooks: relicHooks(def, locale, definitions), glossary: relicGlossary(def, locale),
  };
  if (!view.hooks.length) view.description = worldCopy(locale, def, 'description');
  return { ...view, rules: formatRelicRules(view, locale) };
}
