import { ACT2_FLOORS } from '../worlds/tower-act2.js';
import { ACT3_FLOORS } from '../worlds/tower-act3.js';
import { worldsTranslator } from './worlds-copy.js';
import { eraText } from './worlds-era-story.js';
import { cardVisual } from './components/card-visual.js';
import { renderDeploymentBadge, renderDeploymentChoice } from './deployment-view.js';
import { arcTableLabel, eventLine, shopDelta } from './arc-route-copy.js';
import { forgeText, towerTranslator } from './tower-copy.js';
import { relicLine } from './relic-format.js';
import { esc } from './components/primitives.js';

// Node I is presentation only. The stage renders a projected Public9 view
// exactly as supplied: it never recomputes doors, prices, win odds or
// eligibility, never reads storage and never mints a revision stamp. Every
// control is keyed into Screen.actions for the controller to resolve.

const LOCAL_IDS = new Set(['draft-select', 'draft-take', 'draft-detail', 'relic-detail',
  'advanced', 'more', 'pause', 'resume', 'recall', 'cancel', 'camp', 'tavern',
  'sandbox', 'seed', 'principal', 'select-card', 'select-slot', 'unpair', 'keep']);
const ACTION_KINDS = new Set(['start', 'choice', 'submit', 'local']);
const SECONDARY_VERBS = new Set(['talk', 'observe', 'attack', 'stock', 'leave', 'back', 'cancel', 'more']);

const COPY = {
  kicker: ['The Stage', '战场'],
  titleStage: ['The road ahead', '前路'],
  titleDoors: ['Choose a door', '选择门牌'],
  titleClear: ['Clear Draft', '通层选牌'],
  titleDraft: ['Card Reward', '战后选牌'],
  titleRest: ['Campfire', '篝火'],
  leave: ['Leave', '离开'],
  skip: ['Skip', '跳过'],
  take: ['Take', '拿取'],
  detail: ['Details', '详情'],
  deck: ['Deck', '牌组'],
  stored: ['Stored', '已归仓'],
  settle: ['Floor cleared · Bring one back or lose it.', '本层结算 · 带回一张牌，跳过则放弃本次奖励。'],
  skipUpgrade: ['Skips upgrade this stop', '本次放弃强化'],
  reasonSold: ['Sold out', '已售罄'],
  reasonJob: ['Unavailable to this job', '当前职业不可用'],
  reasonExclusive: ['Only one Masterwork allowed', '只能持有一件神兵'],
  reasonHp: ['Not enough HP', '生命不足'],
  titleEvent: ['Event', '事件'],
  titleShop: ['Shop', '商店'],
  titleFight: ['Fight', '战斗'],
  titleReward: ['Rewards', '奖励'],
  titleEndpoint: ['Endpoint: Duel or Deliver', '终点：决斗或交付'],
  titleDeploy: ['Deployment choice', '部署选择'],
  place: [(depth, row) => `F${depth} · Row ${row}`, (depth, row) => `${depth}层 · 第 ${row} 行`],
  doorsCount: [count => `${count} doors`, count => `${count} 扇门`],
  riskLabel: ['Risk', '风险'],
  gainLabel: ['Gain', '可得'],
  doorChoice: ['Take this door', '走这扇门'],
  doorMinigameCue: ['Minigame', '小游戏'],
  riskNormal: ['Normal fight', '普通战'],
  riskElite: ['Elite fight', '精英战'],
  riskBoss: ['Endpoint fight', '终点战'],
  riskSafe: ['Safe stop', '安全站点'],
  riskConflict: ['Open conflict', '公开冲突'],
  riskMinigame: ['Minigame', '矿局小游戏'],
  riskRest: ['Rest site', '休息站'],
  riskShop: ['Shop', '商店'],
  riskEvent: ['Event', '事件'],
  riskDoor: ['Unmarked door', '未知门'],
  doorTypeFight: ['Fight', '战斗'],
  doorTypeElite: ['Elite', '精英'],
  doorTypeBoss: ['Boss', '首领'],
  doorTypeEvent: ['Event', '事件'],
  doorTypeShop: ['Shop', '商店'],
  doorTypeRest: ['Rest', '休息'],
  doorTypeMinigame: ['Mining', '矿局'],
  doorTypeDoor: ['Door', '门牌'],
  gainGold: ['Gold', '金币'],
  gainGoldNormal: ['Gold 14–18G', '金币 14–18G'],
  gainGoldElite: ['Gold 38–50G + relic chance', '金币 38–50G + 遗物机会'],
  gainGoldBoss: ['Gold 48–64G', '金币 48–64G'],
  gainRelic: ['Relic chance', '遗物机会'],
  gainMaterial: ['Act material', '本幕材料'],
  gainCard: ['Card reward', '卡牌奖励'],
  gainMinigame: ['Minigame payout', '矿局收益'],
  gainStamp: ['Escort stamp', '护送胜印'],
  gainSafe: ['No combat', '无战斗'],
  moreOptions: [count => `More options (${count})`, count => `更多选项（${count}）`],
  fewerOptions: ['Fewer options', '收起选项'],
  cancel: ['Cancel', '取消'],
  energyCost: [amount => `${amount} Energy`, amount => `${amount} 能量`],
  costLabel: ['Cost', '代价'],
  gain: ['Gain', '收益'],
  confirmNeeded: ['Needs confirmation', '需确认'],
  pickerCard: ['Pick a card', '选择卡牌'],
  pickerNative: ['Pick a target', '选择目标'],
  shortfallGold: [amount => `${amount}G short`, amount => `还差 ${amount}G`],
  shortfallEnergy: [amount => `${amount} Energy short`, amount => `还差 ${amount} 能量`],
  reasonWrongScene: ['Not available in this scene', '当前场景不可用'],
  reasonStaleRevision: ['The position has changed; try again', '局面已更新，请重试'],
  reasonPendingChoice: ['Resolve the current choice first', '请先处理当前选择'],
  reasonContractRequired: ['Accept the escort contract first', '请先签下护送契约'],
  reasonBuildRequired: ['Build a real card before the second guard', '第二次保护前需要先完成一次构筑'],
  reasonMissingMaterial: ['The act material is missing', '缺少本幕材料'],
  reasonInvalidLegacy: ['That legacy pairing is not legal', '传承组合不合法'],
  reasonAlreadyUsed: ['Already used this act', '本幕已经用过'],
  reasonInsufficientEnergy: ['Not enough Energy', '能量不足'],
  reasonNotEnoughGold: ['Not enough gold', '金币不足'],
  reasonAlreadyOwned: ['Already owned', '已经拥有'],
  reasonNoUnownedRelic: ['No unowned relic left', '没有可领取的遗物'],
  reasonUnavailableAid: ['That aid is unavailable', '该援助不可用'],
  reasonNoTarget: ['No legal target', '没有合法目标'],
  reasonStumble: ['You stumble', '你失手了'],
  escortLine: [(got, required, energy) => `Escort ${got}/${required} · Pay ${energy} Energy to guard`,
    (got, required, energy) => `护送 ${got}/${required} · 花 ${energy} 能量保护`],
  escortReady: [got => `Escort ${got}/2 · Guard is ready`, got => `护送 ${got}/2 · 保护已就绪`],
  escortSpent: [(got, required) => `Escort ${got}/${required} · No guard action left this fight`,
    (got, required) => `护送 ${got}/${required} · 本场无法再保护`],
  escortLead: ['A separate guard step; pressing it never settles the turn or pays gold.',
    '独立的保护步骤；按下它不会结束回合，也不会自动付金币。'],
  guard: ['Guard', '保护'],
  shopMore: [count => `More (${count})`, count => `更多（${count}）`],
  shopLeave: ['Leave shop', '离店'],
  endpointMore: ['Talk & inspect', '交谈与观察'],
  talk: ['Talk', '交谈'],
  observe: ['Inspect', '观察'],
  guardian: ['Guardian', '守关者'],
  stamps: ['Escort', '胜印'],
  missingStamps: [n => `Need ${n} more stamp${n === 1 ? '' : 's'}`, n => `还缺 ${n} 枚胜印`],
  materialMissing: [name => `Missing ${name}`, name => `缺${name} ×1`],
  materialReady: [name => `${name} ready`, name => `${name}已备`],
  balance: [amount => `Balance ${amount}G`, amount => `余额 ${amount}G`],
  core: ['core', '炉芯'],
  buy: [name => `Buy ${name}`, name => `购买${name}`],
  duelOutcome: [(name, hp) => hp == null ? `If you lose to ${name}, the leg ends.` : `${name}, ${hp} HP. Defeat ends the leg.`,
    (name, hp) => hp == null ? `若败给${name}，本程结束` : `${name} ${hp} HP，战败结束本程`],
  deliverOutcome: [(name, extra) => `Spend the ${name}${extra || ''} to clear without fighting.`,
    (name, extra) => `消耗${name}${extra || ''}，免战通层`],
  duel: ['Duel', '决斗'],
  deliver: ['Deliver', '交付'],
  deliverLocked: ['Deliver is not available', '暂不能交付'],
  battleMissing: ['No action is offered here', '此处没有可选动作'],
  relicTitle: ['Relic details', '遗物详情'],
  relicWhen: ['When', '何时'],
  relicEffect: ['What it does', '作用'],
  relicSynergy: ['Which card it pairs with', '组合卡牌'],
  relicRules: ['Rules: ', '规则：'],
  relicEmpty: ['No relic details are available.', '暂无可查看的遗物。'],
  deployLead: ['Pick one opening bonus for the next fight.', '为下一场战斗选择一项开场加成。'],
  deployBlock: ['+6 opening Block', '+6 开场格挡'],
  deployBlockBody: ['Start the next fight with 6 extra Block.', '下一场战斗开场多 6 点格挡。'],
  deployEnergy: ['+1 Energy on turn 1', '+1 首回合能量'],
  deployEnergyBody: ['Start the next fight with one extra Energy on turn 1.', '下一场战斗首回合多 1 点能量。'],
  noticeLabel: ['Last step: ', '上一步结果：'],
};

export const STAGE_TEXT_KEYS = Object.freeze(Object.keys(COPY));

const langOf = locale => {
  if (locale === 'en') return 'en';
  if (locale === 'zh' || locale === 'zh-CN') return 'zh';
  throw new Error(`Unknown arc-stage locale: ${String(locale)}`);
};

export function arcStageText(key, locale = 'zh', ...args) {
  if (!Object.hasOwn(COPY, key)) throw new Error(`Unknown arc-stage copy key: ${key}`);
  const lang = langOf(locale);
  const value = COPY[key][lang === 'zh' ? 1 : 0];
  return typeof value === 'function' ? value(...args) : value;
}

const int = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
};

function registry() {
  const actions = {}, used = new Set();
  const add = (key, action) => {
    if (used.has(key)) throw new Error(`Duplicate arc-stage action key: ${key}`);
    used.add(key);
    actions[key] = action;
    return key;
  };
  return { actions, add };
}

const arrive = (value, what) => {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`arc-stage: ${what} must be an array`);
  return value;
};

function readChoices(value) {
  const seen = new Set();
  return arrive(value, 'choices').map(choice => {
    if (!choice || typeof choice !== 'object' || Array.isArray(choice) ||
        typeof choice.key !== 'string' || choice.key === '') {
      throw new Error('arc-stage: every choice needs a stable key');
    }
    if (seen.has(choice.key)) throw new Error(`arc-stage: duplicate choice key ${choice.key}`);
    seen.add(choice.key);
    return choice;
  });
}

function readDoors(value) {
  const seen = new Set();
  return arrive(value, 'doors').map(door => {
    if (!door || typeof door !== 'object' || Array.isArray(door) ||
        typeof door.id !== 'string' || door.id === '') {
      throw new Error('arc-stage: every door needs a stable id');
    }
    if (seen.has(door.id)) throw new Error(`arc-stage: duplicate door id ${door.id}`);
    seen.add(door.id);
    return door;
  });
}

const priceOf = choice => ({
  gold: int(choice?.cost?.gold), hp: int(choice?.cost?.hp), energy: int(choice?.cost?.energy),
});

const priceText = (price, lang) => {
  const parts = [];
  if (price.gold) parts.push(`${price.gold}G`);
  if (price.hp) parts.push(`${price.hp} HP`);
  if (price.energy) parts.push(arcStageText('energyCost', lang, price.energy));
  return parts.join(' + ');
};

const interpolate = (template, args) => {
  const raw = esc(template);
  if (!args || typeof args !== 'object') return raw;
  return raw.replace(/\{([A-Za-z0-9_-]+)\}/g, (whole, key) =>
    Object.hasOwn(args, key) ? esc(args[key]) : whole);
};

const storyText = (copy, key, args, locale) => {
  if (key == null || key === '') return '';
  if (typeof key !== 'string') throw new Error('arc-stage: copy keys must be strings');
  const value = copy(key, locale);
  return interpolate(String(value ?? ''), args);
};

const REASONS = {
  soldOut: 'reasonSold', jobLocked: 'reasonJob', exclusive: 'reasonExclusive', notEnoughHp: 'reasonHp',
  wrongScene: 'reasonWrongScene', staleRevision: 'reasonStaleRevision', pendingChoice: 'reasonPendingChoice',
  contractRequired: 'reasonContractRequired', buildRequired: 'reasonBuildRequired',
  missingMaterial: 'reasonMissingMaterial', invalidLegacy: 'reasonInvalidLegacy',
  alreadyUsed: 'reasonAlreadyUsed', insufficientEnergy: 'reasonInsufficientEnergy',
  notEnoughGold: 'reasonNotEnoughGold', alreadyOwned: 'reasonAlreadyOwned',
  noUnownedRelic: 'reasonNoUnownedRelic', unavailableAid: 'reasonUnavailableAid',
  'no-target': 'reasonNoTarget', stumble: 'reasonStumble',
};

const reasonText = (key, lang) => {
  if (key == null || key === '') return '';
  const mapped = REASONS[key];
  if (!mapped) throw new Error(`Unknown arc-stage reason key: ${String(key)}`);
  return arcStageText(mapped, lang);
};

const RISKS = {
  normal: 'riskNormal', elite: 'riskElite', boss: 'riskBoss', endpoint: 'riskBoss', safe: 'riskSafe',
  conflict: 'riskConflict', minigame: 'riskMinigame', rest: 'riskRest', shop: 'riskShop',
  event: 'riskEvent', fight: 'riskNormal', door: 'riskDoor',
};

const riskText = (key, lang) => {
  const mapped = RISKS[key];
  if (!mapped) throw new Error(`Unknown arc-stage door risk key: ${String(key)}`);
  return arcStageText(mapped, lang);
};

const DOOR_TYPES = {
  fight: 'doorTypeFight', elite: 'doorTypeElite', boss: 'doorTypeBoss', event: 'doorTypeEvent',
  shop: 'doorTypeShop', rest: 'doorTypeRest', minigame: 'doorTypeMinigame', door: 'doorTypeDoor',
};

const doorName = (door, lang) => {
  const mapped = DOOR_TYPES[door.type];
  return mapped ? arcStageText(mapped, lang) : String(door.type ?? '');
};

const doorKind = door => {
  const type = typeof door.type === 'string' ? door.type : '';
  const risk = typeof door.riskKey === 'string' ? door.riskKey : '';
  if (type === 'boss' || risk === 'boss' || risk === 'endpoint') return 'boss';
  if (type === 'elite' || risk === 'elite') return 'elite';
  if (type === 'fight' || risk === 'normal') return 'normal';
  return '';
};

function gainText(door, lang) {
  const key = typeof door.gainKey === 'string' ? door.gainKey : '';
  const kind = doorKind(door);
  if (key === 'gold' || key === 'gold-range') {
    if (kind === 'elite') return arcStageText('gainGoldElite', lang);
    if (kind === 'boss') return arcStageText('gainGoldBoss', lang);
    return arcStageText(kind === 'normal' ? 'gainGoldNormal' : 'gainGold', lang);
  }
  const gains = {
    relic: 'gainRelic', material: 'gainMaterial', card: 'gainCard', minigame: 'gainMinigame',
    stamp: 'gainStamp', safe: 'gainSafe',
  };
  const mapped = gains[key];
  if (!mapped) throw new Error(`Unknown arc-stage door gain key: ${String(key)}`);
  return arcStageText(mapped, lang);
}

const verbish = choice => `${choice.key} ${choice.titleKey ?? ''} ${choice.intent?.verbId ?? ''} ` +
  `${choice.intent?.op ?? ''}`.toLowerCase();

const isSecondary = choice => {
  const segments = String(choice.key).split('/').map(segment => segment.toLowerCase());
  if (segments.some(segment => SECONDARY_VERBS.has(segment))) return true;
  if (SECONDARY_VERBS.has(String(choice.intent?.verbId ?? '').toLowerCase())) return true;
  return SECONDARY_VERBS.has(String(choice.titleKey ?? '').toLowerCase());
};

const priorityOf = choice => {
  const text = verbish(choice);
  if (choice.intent?.op === 'smith' || /smith/.test(text)) return 0;
  if (/lend-a-hand/.test(text) && /bardin/.test(text)) return 0;
  if (priceOf(choice).hp > 0 && /help|aid/.test(text)) return 0;
  if (choice.intent?.op === 'work' || /freight|material|good/.test(text)) return 1;
  return 2;
};

const orderChoices = choices => choices.map((choice, index) => ({ choice, index }))
  .sort((a, b) => priorityOf(a.choice) - priorityOf(b.choice) ||
    (a.choice.enabled === b.choice.enabled ? 0 : a.choice.enabled ? -1 : 1) || a.index - b.index)
  .map(entry => entry.choice);

const hasOwn = (object, key) => Object.hasOwn(object ?? {}, key);

function gainFromArgs(choice, locale, copy) {
  const args = choice.args && typeof choice.args === 'object' ? choice.args : {};
  for (const key of ['gainText', 'gain']) {
    if (hasOwn(args, key) && args[key] != null && args[key] !== '') return esc(args[key]);
  }
  for (const key of ['gainKey', 'rewardKey']) {
    if (typeof args[key] === 'string' && args[key] !== '') return esc(copy(args[key], locale));
  }
  return '';
}

function shortfallOf(choice) {
  const args = choice.args && typeof choice.args === 'object' ? choice.args : {};
  for (const key of ['shortfall', 'shortfallGold', 'gap', 'missingGold']) {
    const amount = Number(args[key]);
    if (Number.isFinite(amount) && amount > 0) return Math.floor(amount);
  }
  return 0;
}

const pickerHint = (picker, lang) => !picker ? '' :
  arcStageText(picker.kind === 'card' ? 'pickerCard' : 'pickerNative', lang);

function controlAttrs(choice, actionKey) {
  let attrs = `data-arc-action="${esc(actionKey)}" data-arc-choice-key="${esc(choice.key)}"`;
  attrs += ` data-arc-focus-key="${esc(actionKey)}"`;
  if (choice.confirm === true) attrs += ' data-arc-confirm="true"';
  if (choice.picker && typeof choice.picker === 'object') {
    const kind = choice.picker.kind === 'card' ? 'card' : 'native';
    attrs += ` data-arc-picker="${kind}" aria-haspopup="dialog"`;
    attrs += ` data-arc-picker-verb="${esc(choice.picker.verbId ?? '')}"`;
    attrs += ` data-arc-picker-entity="${esc(choice.picker.entityId ?? '')}"`;
    attrs += ` data-arc-picker-ids="${esc((Array.isArray(choice.picker.ids) ? choice.picker.ids : []).join(' '))}"`;
  }
  return attrs;
}

const lookup = (index, key) => index instanceof Map ? index.get(key) : hasOwn(index, key) ? index[key] : undefined;
const lineOf = value => typeof value === 'string' ? value : value?.text ?? value?.line;
const faceOf = (flow, choice) => lookup(flow?.faces, choice.key) ?? lookup(flow?.faces, choice.args?.id ?? choice.args?.cardId);

// Native verbs normally arrive with presenter labels. Keep a usable caption
// when a public choice has no authored title.
function nativeTitle(choice, lang, locale, formatItem) {
  const verb = endpointVerb(choice);
  const t = towerTranslator(lang);
  if (verb === 'buy') return choice.args?.id ? formatItem(choice.args.id, locale)?.name : t('soldStockSlot');
  if (verb === 'rest') return t(choice.picker ? 'upgrade' : 'rest');
  if (verb === 'pass') return arcStageText('leave', lang);
  if (verb === 'work') return lang === 'zh' ? '代工取得本幕材料' : 'Work for the act material';
  return ['talk', 'observe', 'attack', 'stillness', 'smith'].includes(verb) ? t(verb) : '';
}

function eventLabel(choice, { flow, lang, formatItem, locale }) {
  const stakes = flow.stakes;
  const choiceId = endpointVerb(choice);
  const line = lineOf(lookup(stakes?.byKey ?? stakes, choice.key)) ||
    eventLine({ eventId: stakes?.eventId, choiceId, locale: lang });
  if (!line) return '';
  const ids = choice.picker?.ids;
  if (choiceId !== 'trade-card' || !ids?.length) return esc(line);
  const names = ids.map(id => formatItem(id, locale)?.name).filter(name => name && !line.includes(name));
  return esc(names.length ? `${line} · ${names.join(' / ')}` : line);
}

function reasonBlock(choice, lang, locale, formatItem) {
  const reason = reasonText(choice.reasonKey, lang);
  if (!reason) return '';
  let extra = '';
  const args = choice.args && typeof choice.args === 'object' ? choice.args : {};
  if (choice.reasonKey === 'missingMaterial' && typeof args.itemId === 'string') {
    const item = formatItem(args.itemId, locale);
    extra = ` · ${esc(item?.name ?? args.itemId)}`;
  }
  return `<span class="arc-stage-reason" data-arc-reason="${esc(choice.reasonKey)}">${esc(reason)}${extra}</span>`;
}

function renderChoice(context) {
  const { choice, actionKey, add, lang, locale, copy, formatItem, flow, decision, balance } = context;
  const shop = flow && decision === 'shop';
  const event = decision === 'event' && eventLabel(choice, context);
  const rest = decision === 'rest' && flow.rest;
  const price = priceOf(choice);
  const amount = priceText(price, lang);
  const heal = rest && choice.key === 'rest/-/-' && (!rest.key || rest.key === choice.key) &&
    !choice.picker && !amount;
  const upgrade = decision === 'rest' && choice.key === 'rest/-/upgrade';
  const disabled = flow ? choice.enabled !== true : choice.enabled === false;
  const face = shop && choice.args?.kind === 'card' && faceOf(flow, choice);
  const title = event || storyText(copy, choice.titleKey, choice.args, locale) ||
    (flow && !face ? esc(nativeTitle(choice, lang, locale, formatItem)) : '');
  const body = event || heal ? '' : storyText(copy, choice.bodyKey, choice.args, locale);
  const gain = gainFromArgs(choice, locale, copy);
  const meta = [];
  if (!event && amount) {
    meta.push(`<span class="arc-stage-cost" data-arc-cost="${esc(amount)}" data-arc-cost-gold="${price.gold}"` +
      ` data-arc-cost-hp="${price.hp}" data-arc-cost-energy="${price.energy}">${arcStageText('costLabel', lang)} ${esc(amount)}</span>`);
  }
  const gap = shortfallOf(choice);
  if (shop && /^(buy|smith)\//.test(choice.key) && (!disabled || choice.reasonKey === 'notEnoughGold')) {
    const delta = shopDelta({ gold: balance, price: choice.cost?.gold, locale: lang });
    const short = gap || delta.shortfall;
    if (disabled && short > 0) {
      const label = lang === 'zh' ? `差 ${short} G` : `Short ${short} G`;
      meta.push(`<span class="arc-stage-shortfall" data-arc-shortfall="${short}">${esc(label)}</span>`);
    } else if (!disabled && delta.text) meta.push(`<span data-arc-affordable>${esc(delta.text)}</span>`);
  } else if (disabled && gap && choice.reasonKey === 'notEnoughGold') {
    meta.push(`<span class="arc-stage-shortfall" data-arc-shortfall="${gap}">${arcStageText('shortfallGold', lang, gap)}</span>`);
  }
  if (disabled) meta.push(reasonBlock(choice, lang, locale, formatItem));
  else {
    if (gain) meta.push(`<span class="arc-stage-gain" data-arc-gain>${arcStageText('gain', lang)} ${gain}</span>`);
    if (choice.confirm && !heal) meta.push(`<span class="arc-stage-badge" data-arc-confirm-badge>${arcStageText('confirmNeeded', lang)}</span>`);
    if (choice.picker) meta.push(`<span class="arc-stage-badge" data-arc-picker-badge>${pickerHint(choice.picker, lang)}</span>`);
  }
  const comparison = upgrade && !disabled && (flow.comparison ?? rest?.best);
  const delta = typeof comparison === 'string' ? comparison : comparison?.deltaText;
  const content = (face ? cardVisual(face, { locale: lang, surface: 'shop' }) :
    (title ? `<span class="arc-stage-choice-title">${title}</span>` : '') +
    (body ? `<span class="arc-stage-choice-body">${body}</span>` : '')) +
    (delta ? `<span class="arc-stage-status" data-arc-comparison>${esc(delta)}</span>` : '') +
    (meta.length ? `<span class="arc-stage-choice-meta">${meta.join('')}</span>` : '');
  const attrs = `data-arc-choice="${esc(choice.key)}"`;
  if (disabled) return `<li class="arc-stage-choice is-disabled" ${attrs} aria-disabled="true">${content}</li>`;
  add(actionKey, { kind: 'choice', key: choice.key });
  return `<li class="arc-stage-choice" ${attrs}>` +
    `<button type="button" class="arc-control arc-stage-choice-btn" ${controlAttrs(choice, actionKey)}>` +
    `${content}</button></li>`;
}

function doorsSection({ doors, choices, add, lang, locale, depth, row }) {
  const rendered = [];
  for (const door of doors) {
    const choice = choices.find(entry => entry.intent?.entityId === door.id ||
      String(entry.key).split('/').includes(door.id));
    const table = door.type === 'minigame' && (arcTableLabel(depth, row, choice?.args?.gameId, lang) ??
      arcTableLabel(depth, row, 'minigame', lang));
    const range = choice?.args?.goldRange ?? door.goldRange;
    const gain = Array.isArray(range) && range.length === 2 && range.every(Number.isFinite)
      ? `${arcStageText('gainGold', lang)} ${range.join('–')}G` +
        (doorKind(door) === 'elite' ? ` + ${arcStageText('gainRelic', lang)}` : '')
      : gainText(door, lang);
    const cues = [table && lang === 'zh' && door.riskKey === 'minigame' ? '小游戏' : riskText(door.riskKey, lang),
      choice?.args?.gainText || (table && lang === 'zh' && door.gainKey === 'minigame' ? '小游戏收益' : gain)];
    let action = '';
    if (choice) {
      if (choice.enabled === false) {
        action = `<span class="arc-stage-reason" data-arc-reason="${esc(choice.reasonKey ?? '')}">` +
          `${esc(reasonText(choice.reasonKey, lang))}</span>`;
      } else {
        const actionKey = add(`door-${door.id}`, { kind: 'choice', key: choice.key });
        action = `<button type="button" class="arc-control arc-stage-door-btn" ${controlAttrs(choice, actionKey)}>` +
          `${esc(arcStageText('doorChoice', lang))}</button>`;
      }
    }
    const minigame = door.gainKey === 'minigame' || door.riskKey === 'minigame'
      ? `<span class="arc-stage-door-cue" data-arc-door-minigame="true">${esc(arcStageText('doorMinigameCue', lang))}</span>`
      : '';
    rendered.push(`<li class="arc-stage-door" data-arc-door="${esc(door.id)}" data-arc-door-type="${esc(door.type ?? '')}">` +
      `<h3 class="arc-stage-door-name">${esc(table || doorName(door, lang))}</h3>` +
      `<div class="arc-stage-door-facts">` +
      `<span class="arc-stage-door-fact" data-arc-door-risk="${esc(door.riskKey ?? '')}">` +
      `<span class="arc-stage-label">${esc(arcStageText('riskLabel', lang))}</span>${esc(cues[0])}</span>` +
      `<span class="arc-stage-door-fact" data-arc-door-gain="${esc(door.gainKey ?? '')}">` +
      `<span class="arc-stage-label">${esc(arcStageText('gainLabel', lang))}</span>${esc(cues[1])}</span>` +
      `${minigame}</div>${action}</li>`);
  }
  return `<section class="arc-stage-doors" data-arc-stage="doors" data-arc-door-count="${doors.length}">` +
    `<ul class="arc-stage-door-list">${rendered.join('')}</ul></section>`;
}

function moreToggle(add, open, label) {
  const key = add('more', { kind: 'local', id: 'more' });
  return `<button type="button" class="arc-control arc-secondary arc-stage-more-toggle"` +
    ` data-arc-action="${key}" aria-expanded="${open}" data-arc-focus-key="${key}">${esc(label)}</button>`;
}

function restHeader(rest, lang) {
  const { before, after, heal } = rest ?? {};
  if (![before, after, heal].every(Number.isFinite)) return '';
  const hp = `${before} → ${after}`;
  const text = heal > 0 ? `${lang === 'zh' ? '休整' : 'Rest'} +${heal} HP · ${hp}`
    : lang === 'zh' ? `已满 ${hp} · 休整并前进` : `Full ${hp} · Rest and move on`;
  return `<div class="arc-stage-fire" data-arc-campfire>` +
    `<svg aria-hidden="true" width="52" height="56" viewBox="0 0 52 56">` +
    '<path fill="#fc773a" d="M24 2C36 10 30 20 39 17Q53 46 26 47Q1 44 11 20L16 26Q28 13 24 2Z"/>' +
    '<path fill="#ffdb75" d="M26 21Q45 42 26 46Q11 43 26 21Z"/>' +
    '<path stroke="#b86842" stroke-width="5" stroke-linecap="round" d="M8 44L43 52M9 52L44 44"/>' +
    '<circle fill="#ffcd72" cx="12" cy="12" r="2"/><circle fill="#ffcd72" cx="38" cy="7" r="1.5"/></svg>' +
    `<div><strong data-arc-heal>${esc(text)}</strong><p>${arcStageText('skipUpgrade', lang)}</p></div></div>`;
}

function choicesSection(context) {
  const { choices, add, lang, dialog, decision, flow, balance, row } = context;
  const shop = decision === 'shop';
  const event = decision === 'event';
  const rest = decision === 'rest';
  const pinned = shop || (event && [3, 6].includes(row));
  const pass = pinned && choices.find(choice => choice.key === 'pass/-/-' && choice.enabled);
  const available = choices.filter(choice => choice !== pass);
  const main = available.filter(choice => !isSecondary(choice));
  const primary = event || rest ? main : orderChoices(main);
  const shown = event || rest ? primary : primary.slice(0, 2);
  const hidden = [...primary.slice(shown.length), ...orderChoices(available.filter(isSecondary))];
  const moreOpen = dialog === 'more';
  const list = (entries, offset) => entries.map((choice, i) =>
    renderChoice({ ...context, choice, actionKey: `choice-${offset + i + 1}` })).join('');
  const more = hidden.length ? moreToggle(add, moreOpen,
    arcStageText(moreOpen ? 'fewerOptions' : shop ? 'shopMore' : 'moreOptions', lang, hidden.length)) : '';
  const cancel = dialog && dialog !== 'more'
    ? `<div class="arc-stage-dialog-close"><button type="button" class="arc-control arc-secondary"` +
      ` data-arc-action="${esc(add('cancel', { kind: 'local', id: 'cancel' }))}" data-arc-focus-key="cancel">` +
      `${arcStageText('cancel', lang)}</button></div>`
    : '';
  const stakes = flow?.stakes;
  let summary = '';
  if (event) {
    summary = stakes?.situation || stakes?.intro || lineOf(stakes) || eventLine({ eventId: stakes?.eventId, locale: lang });
  } else if (shop) {
    summary = lineOf(stakes?.smith ?? lookup(stakes, 'smith/-/-') ?? stakes);
  }
  const header = (shop && flow && balance != null ? `<p class="arc-stage-status" data-arc-balance>${arcStageText('balance', lang, balance)}</p>` : '') +
    (summary ? `<p data-arc-stakes>${esc(summary)}</p>` : '') + (rest ? restHeader(flow.rest, lang) : '');
  const body = `<section class="arc-stage-choices" data-arc-stage="choices" data-arc-primary-count="${shown.length}">` +
    header + `<ul class="arc-stage-choice-list">${list(shown, 0)}</ul>` +
    (moreOpen && hidden.length ? `<div class="arc-stage-more" data-arc-more="open"><ul class="arc-stage-choice-list">${list(hidden, shown.length)}</ul></div>` : '') +
    (decision ? '' : more) + cancel + '</section>';
  const footer = pass ? decisionButton(pass, `${decision}-leave`, add, arcStageText(shop ? 'shopLeave' : 'leave', lang), 'arc-secondary') : '';
  return { body, toggle: more, footer };
}

const guardOf = choices => choices.find(choice =>
  choice.intent?.op === 'guard' || String(choice.key).split('/').map(segment => segment.toLowerCase()).includes('guard'));

function escortSection({ choices, contract, add, lang, locale, copy, formatItem }) {
  const stamps = Array.isArray(contract?.stamps) ? contract.stamps.filter(Number.isFinite) : [];
  const required = int(contract?.required);
  const got = stamps.length;
  const guard = guardOf(choices);
  const price = priceOf(guard);
  const line = !guard
    ? arcStageText('escortSpent', lang, got, required)
    : price.energy > 0
      ? arcStageText('escortLine', lang, got, required, price.energy)
      : arcStageText('escortReady', lang, got);
  let control = '';
  if (guard) {
    const actionKey = add('escort-guard', { kind: 'choice', key: guard.key });
    if (guard.enabled === false) {
      control = `<span class="arc-stage-reason" data-arc-reason="${esc(guard.reasonKey ?? '')}">` +
        `${esc(reasonText(guard.reasonKey, lang))}</span>`;
    } else {
      control = `<button type="button" class="arc-control arc-primary arc-stage-escort-btn"` +
        ` ${controlAttrs(guard, actionKey)}>${esc(arcStageText('guard', lang))}` +
        (priceText(price, lang) ? ` · ${esc(priceText(price, lang))}` : '') +
        (guard.confirm === true
          ? `<span class="arc-stage-badge">${esc(arcStageText('confirmNeeded', lang))}</span>` : '') +
        '</button>';
    }
  }
  return `<section class="arc-stage-escort" data-arc-stage="escort" data-arc-escort-stamps="${got}"` +
    ` data-arc-escort-required="${required}" aria-live="polite">` +
    `<p class="arc-stage-escort-line" data-arc-escort-line>${esc(line)}</p>` +
    `<p class="arc-note">${esc(arcStageText('escortLead', lang))}</p>${control}</section>`;
}

function decisionButton(choice, key, add, label, style, attrs = '') {
  const control = choice?.enabled === true
    ? controlAttrs(choice, add(key, { kind: 'choice', key: choice.key }))
    : 'aria-disabled="true"';
  return `<button type="button" class="arc-control ${style}" ${control}${attrs}>${esc(label)}</button>`;
}

function endpointVerb(choice) {
  const [first, , last] = choice.key.split('/');
  return choice.intent?.verbId ?? (first === 'verb' ? last : first);
}

function isEndpoint(view, choices, doors) {
  if (view.scene === 'endpoint') return true;
  if (view.row !== 11 || doors.length || !['map', 'event', undefined, null].includes(view.scene)) return false;
  const verbs = new Set(choices.map(endpointVerb));
  return verbs.has('deliver') && (verbs.has('duel') || verbs.has('attack'));
}

const champions = [...ACT2_FLOORS, ...ACT3_FLOORS].map(floor =>
  floor.endpoint.targets.find(target => target.entityKind === 'character'));

function opponentName(duel, lang) {
  const id = duel?.intent?.entityId ?? duel?.key.split('/')[1];
  if (id === 'colossus' || id === 'sovereign') return worldsTranslator(lang)(id);
  return eraText(champions.find(target => target.id === id)?.name, lang) ?? arcStageText('guardian', lang);
}

function endpointSection({ choices, contract, add, lang, locale, formatItem, dialog, balance }) {
  const t = (key, ...args) => arcStageText(key, lang, ...args);
  const find = verb => choices.find(choice => endpointVerb(choice) === verb);
  const duel = find('duel') ?? find('attack');
  const deliver = find('deliver');
  const freight = find('freight');
  const material = contract?.material === true;
  const itemId = contract?.itemId ?? deliver?.args?.itemId ?? freight?.intent?.entityId;
  const name = (itemId && formatItem(itemId, locale)?.name) || t('gainMaterial');
  const shortName = itemId === 'sealed-forge-core' ? t('core') : name;
  const got = Array.isArray(contract?.stamps) ? contract.stamps.length : 0;
  const required = int(contract?.required);
  const issues = [];
  const reason = (key, text) => issues.push(`<span class="arc-stage-reason" data-arc-reason="${esc(key)}">${esc(text)}</span>`);
  if (contract?.accepted === false) reason('contractRequired', t('reasonContractRequired'));
  if (got < required) {
    // contractRequired also covers a signed contract with too few stamps.
    const key = contract.accepted && deliver?.reasonKey === 'contractRequired' ? 'contractRequired' : 'stamps';
    reason(key, t('missingStamps', required - got));
  }
  if (contract?.buildReady === false) reason('buildRequired', t('reasonBuildRequired'));
  for (const choice of [duel, deliver]) {
    if (!choice || choice.enabled || !choice.reasonKey) continue;
    if (choice.reasonKey === 'contractRequired' && (contract?.accepted === false || got < required)) continue;
    if (choice.reasonKey === 'buildRequired' && contract?.buildReady === false) continue;
    if (choice.reasonKey === 'missingMaterial' && contract) continue;
    const gap = shortfallOf(choice);
    reason(choice.reasonKey, gap && choice.reasonKey === 'notEnoughGold'
      ? t('shortfallGold', gap) : reasonText(choice.reasonKey, lang));
  }
  const status = [
    contract && `${t('stamps')} ${got}/${required}`,
    contract && t(material ? 'materialReady' : 'materialMissing', name),
    balance != null && t('balance', balance),
  ].filter(Boolean).join(' · ');
  const summary = `<p class="arc-stage-status" aria-live="polite"` +
    (contract && deliver?.reasonKey === 'missingMaterial' ? ' data-arc-reason="missingMaterial"' : '') +
    `>${esc(status)}</p>`;

  // A locked delivery can include replacement freight in its total. Only
  // quote the separate purchase, never add those two public amounts.
  let buy = '';
  const price = freight?.cost?.gold;
  if (!material && Number.isFinite(price)) {
    const gap = shortfallOf(freight);
    const after = balance != null && balance >= price ? ` · ${balance} → ${balance - price}G` : '';
    const label = `${t('buy', shortName)} ${price}G${after}` + (gap ? ` · ${t('shortfallGold', gap)}` : '');
    buy = decisionButton(freight, 'endpoint-freight', add, label, 'arc-primary', ` data-arc-cost-gold="${price}"`);
    if (!freight.enabled && freight.reasonKey) reason(freight.reasonKey, reasonText(freight.reasonKey, lang));
  }
  const hp = Number.isFinite(duel?.args?.hp) ? duel.args.hp : null;
  const extra = material && deliver?.cost?.gold > 0 ? ` + ${deliver.cost.gold}G` : '';
  const outcomes = `<p>${esc(t('duel'))} · ${esc(t('duelOutcome', opponentName(duel, lang), hp))}</p>` +
    `<p>${esc(t('deliver'))} · ${esc(t('deliverOutcome', shortName, extra))}</p>`;
  const readers = choices.filter(c => c.enabled && ['talk', 'observe'].includes(endpointVerb(c)));
  const open = dialog === 'more';
  const toggle = readers.length ? moreToggle(add, open, t('endpointMore')) : '';
  const secondary = open && readers.length ? `<div class="arc-stage-readers" data-arc-more="open">` +
    readers.map(choice => {
      const verb = endpointVerb(choice);
      return decisionButton(choice, `endpoint-${verb}`, add, t(verb), 'arc-secondary');
    }).join('') + '</div>' : '';
  const body = `<section class="arc-stage-endpoint" data-arc-stage="endpoint">` +
    summary + buy + issues.join('') + outcomes + toggle + secondary + '</section>';
  const ready = deliver?.enabled && contract?.canDeliver;
  const footer = decisionButton(duel, 'endpoint-duel', add, t('duel'), 'arc-secondary',
    ' data-arc-endpoint-action="duel"') +
    decisionButton(contract?.canDeliver === false ? null : deliver, 'endpoint-deliver', add, t('deliver'), ready ? 'arc-primary' : 'arc-secondary',
      ' data-arc-endpoint-action="deliver"');
  return { body, footer };
}

function relicSection({ relics, lang, locale, copy, formatItem }) {
  const cards = relics.map(relic => {
    const item = formatItem(relic.id, locale) ?? {};
    const name = item.name ?? relic.id;
    const rules = item.rules ?? '';
    const row = (key, when, value) => `<div data-arc-relic-${when}><dt>${esc(key)}</dt><dd>${value}</dd></div>`;
    return `<article class="arc-stage-relic" data-arc-relic="${esc(relic.id)}">` +
      `<h3 class="arc-stage-relic-name">${esc(name)}</h3>` +
      (rules ? `<p class="arc-stage-relic-rules"><span class="arc-stage-label">${esc(arcStageText('relicRules', lang))}</span>` +
        `${esc(rules)}</p>` : '') +
      `<dl class="arc-stage-relic-detail">` +
      row(arcStageText('relicWhen', lang), 'when', storyText(copy, relic.triggerKey, null, locale)) +
      row(arcStageText('relicEffect', lang), 'effect', storyText(copy, relic.effectKey, null, locale)) +
      row(arcStageText('relicSynergy', lang), 'synergy', storyText(copy, relic.synergyKey, null, locale)) +
      '</dl></article>';
  }).join('');
  return `<section class="arc-stage-relics" data-arc-stage="relics" data-arc-relic-count="${relics.length}">` +
    (cards || `<p class="arc-note">${esc(arcStageText('relicEmpty', lang))}</p>`) + '</section>';
}

const deployPick = choice => {
  const text = verbish(choice);
  if (choice.intent?.pick === 'block' || /block|\+6/.test(text)) return 'block';
  if (choice.intent?.pick === 'energy' || /energy|\+1/.test(text)) return 'energy';
  return '';
};

// Bind the shared renderer to the existing stamped Public9 choices. A pick
// attribute alone never authorizes a command.
function projectedDeploy(projection, choices, add) {
  const options = projection.options.map(({ pick }) => choices.find(c => c.enabled &&
    c.intent?.type === 'ARC' && c.intent.op === 'deploy' && c.intent.pick === pick));
  if (!options.every(Boolean)) return '';
  let html = renderDeploymentChoice(projection);
  for (const choice of options) {
    const pick = choice.intent.pick;
    const key = add('deploy-' + pick, { kind: 'choice', key: choice.key });
    const marker = `data-deployment-pick="${pick}"`;
    html = html.replace(marker, () => `${marker} data-arc-choice="${esc(choice.key)}" ${controlAttrs(choice, key)}`);
  }
  return `<section data-arc-stage="deploy">${html}</section>`;
}

function deploySection({ choices, add, lang, locale, copy, formatItem }) {
  const deployChoices = choices.filter(choice => choice.intent?.op === 'deploy' || deployPick(choice))
    .map(choice => ({ choice, pick: deployPick(choice) }))
    .sort((a, b) => (a.pick === 'block' ? 0 : 1) - (b.pick === 'block' ? 0 : 1));
  let options = '';
  if (deployChoices.length >= 2) {
    options = deployChoices.slice(0, 2).map(({ choice }, index) => renderChoice({
      choice, actionKey: `choice-${index + 1}`, add, lang, locale, copy, formatItem,
    })).join('');
  } else {
    const picks = [['block', 'deployBlock', 'deployBlockBody'], ['energy', 'deployEnergy', 'deployEnergyBody']];
    options = picks.map(([pick, title, body]) => {
      const actionKey = add(`deploy-${pick}`, { kind: 'submit', intent: { type: 'ARC', op: 'deploy', pick } });
      return `<li class="arc-stage-choice" data-arc-deploy="${pick}">` +
        `<button type="button" class="arc-control arc-stage-choice-btn" data-arc-action="${esc(actionKey)}"` +
        ` data-arc-focus-key="${esc(actionKey)}">` +
        `<span class="arc-stage-choice-title">${esc(arcStageText(title, lang))}</span>` +
        `<span class="arc-stage-choice-body">${esc(arcStageText(body, lang))}</span></button></li>`;
    }).join('');
  }
  return `<section class="arc-stage-deploy" data-arc-stage="deploy">` +
    `<p class="arc-note">${esc(arcStageText('deployLead', lang))}</p>` +
    `<ul class="arc-stage-deploy-list">${options}</ul></section>`;
}

function noticeSection({ notice, lang, locale, copy }) {
  const text = storyText(copy, notice, null, locale);
  if (!text) return '';
  return `<p class="arc-stage-notice" data-arc-notice><span class="arc-stage-label">` +
    `${esc(arcStageText('noticeLabel', lang))}</span>${text}</p>`;
}

function routeHeader(route) {
  if (!route) return '';
  const stops = route.landmarks?.some(stop => stop !== '—') ? route.landmarks.join(' → ') : '';
  const summary = lineOf(route) || [route.position, route.seals, route.material, stops].filter(Boolean).join(' · ');
  if (!summary) return '';
  const motion = route.motion;
  const step = Number.isInteger(motion?.from) && motion.to === motion.from + 1 &&
    motion.pace !== 'reduced' && !motion.reduced;
  const animate = step ? ` data-arc-step="${motion.pace === 'fast' ? 'fast' : 'standard'}"` : '';
  return `<p class="arc-stage-route" data-arc-route${animate}>${esc(summary)}</p>`;
}

function localAttrs(add, id, value, key = id) {
  add(key, { kind: 'local', id, value });
  return `data-arc-action="${key}" data-arc-focus-key="${key}"`;
}

function relicBanner({ flow, add, lang, locale, formatItem }) {
  const unique = new Map();
  for (const entry of flow.relicLines ?? []) {
    const key = entry?.id || lineOf(entry);
    if (key && !unique.has(key)) unique.set(key, entry);
  }
  if (!unique.size) return '';
  const first = unique.values().next().value;
  const line = lineOf(first) ||
    relicLine({ id: first.id, item: first.item ?? formatItem(first.id, locale), locale: lang });
  const stored = arcStageText('stored', lang);
  const vaulted = first.stored || line.endsWith(' · ' + stored);
  const text = vaulted ? line.replace(/ · (Stored|已归仓)$/, '') : line;
  return `<button type="button" class="arc-control arc-stage-banner" aria-haspopup="dialog"` +
    ` data-arc-relic-count="${unique.size}" ${localAttrs(add, 'relic-detail', first.id)}>` +
    `<span>${esc(text)}</span>` + (vaulted ? `<strong>${stored}</strong>` : '') +
    (unique.size > 1 ? `<strong>+${unique.size - 1}</strong>` : '') + '</button>';
}

function draftPreview(choice, face, { flow, add, lang }) {
  const zh = lang === 'zh';
  const comparison = lookup(flow.comparison, choice.key) ?? flow.comparison;
  const count = Number.isInteger(comparison) ? comparison :
    comparison?.copies ?? comparison?.count ?? comparison?.deckCount ?? comparison?.before ?? face.copies;
  const facts = [face.name];
  if (face.cost === null) facts.push(zh ? '不可打出' : 'Unplayable');
  else if (face.cost !== undefined) facts.push(arcStageText('energyCost', lang, face.cost));
  if (Number.isInteger(count) && count >= 0) facts.push(`${arcStageText('deck', lang)} ${count} → ${count + 1}`);
  let effect = face.rules || face.micro;
  if ((face.cardId ?? choice.args?.cardId) === 'thousand-forge-chisel') {
    const rank = face.forgeRank ?? 0;
    const forge = forgeText({ rank, locale: lang });
    effect = zh ? `${rank} 阶 ${forge.rules} · 下一阶 ${forge.next}` : `Rank ${rank} · ${forge.rules} · Next rank · ${forge.next}`;
  }
  return `<div data-arc-draft-preview><div aria-live="polite"><strong data-arc-comparison>${esc(facts.filter(Boolean).join(' · '))}</strong>` +
    `<p>${esc(effect || '')}</p></div><button type="button" class="arc-control arc-secondary" aria-haspopup="dialog" ` +
    `${localAttrs(add, 'draft-detail', choice.key)}>${arcStageText('detail', lang)}</button></div>`;
}

function draftSection(context) {
  const { choices, flow, lang, copy, locale, add, formatItem, scene } = context;
  const skip = choices.find(choice => choice.key === 'draft/-/-');
  const cards = choices.filter(choice => choice !== skip && choice.key.startsWith('draft/'));
  let selected, preview = '', hinted = false;
  const rows = cards.map((choice, i) => {
    const { key } = choice;
    const face = faceOf(flow, choice) ?? {
      name: choice.titleKey ? copy(choice.titleKey, locale) : choice.args?.cardId,
      rules: choice.bodyKey ? copy(choice.bodyKey, locale) : '',
    };
    const pressed = choice.enabled === true && key === flow.selectedKey;
    if (pressed) {
      selected = key;
      preview = draftPreview(choice, face, context);
    }
    const hint = hinted ? '' : lookup(flow.hintByKey, key);
    if (typeof hint === 'string' && hint.trim()) hinted = true;
    const attrs = choice.enabled === true ? localAttrs(add, 'draft-select', key, `draft-select-${i + 1}`)
      : 'disabled aria-disabled="true"';
    const label = [face.rules, ...(face.keywords ?? [])].filter(Boolean).join(' · ');
    return `<li><button type="button" class="arc-control arc-stage-card" data-arc-choice-key="${esc(key)}"` +
      ` aria-pressed="${pressed}" aria-description="${esc(label)}" ${attrs}>${cardVisual(face, { locale: lang, surface: 'draft', hint })}` +
      (pressed ? '<span class="arc-stage-check" aria-hidden="true">✓</span>' : '') +
      (choice.enabled ? '' : reasonBlock(choice, lang, locale, formatItem)) + '</button></li>';
  }).join('');
  const body = (scene === 'clear' ? `<p data-arc-settlement>${arcStageText('settle', lang)}</p>` : '') +
    `<ul class="arc-stage-draft" data-arc-stage="draft">${rows}</ul>${preview}`;
  const take = selected ? localAttrs(add, 'draft-take', selected)
    : 'data-arc-action="draft-take" disabled aria-disabled="true"';
  const footer = (skip ? decisionButton(skip, 'draft-skip', add, arcStageText('skip', lang), 'arc-secondary') : '') +
    `<button type="button" class="arc-control arc-primary" ${take}>${arcStageText('take', lang)}</button>`;
  return { body, footer };
}

export function arcStage({ view, flow = null, local = null, locale = 'zh', copy, formatItem, balance = null } = {}) {
  if (!view || typeof view !== 'object' || Array.isArray(view)) {
    throw new Error('arc-stage: view must be a Public9 object');
  }
  if (typeof copy !== 'function') throw new Error('arc-stage: copy(key, locale) must be injected');
  if (typeof formatItem !== 'function') throw new Error('arc-stage: formatItem(id, locale) must be injected');
  const lang = langOf(locale);
  const { actions, add } = registry();
  const choices = readChoices(view.choices);
  const doors = readDoors(view.doors);
  const contract = view.contract && typeof view.contract === 'object' && !Array.isArray(view.contract)
    ? view.contract : null;
  const relics = Array.isArray(view.relics) ? view.relics.filter(relic => relic && typeof relic.id === 'string') : [];
  const scene = typeof view.scene === 'string' && view.scene ? view.scene : 'camp';
  const dialog = local?.expanded ? 'more' : typeof local?.dialog === 'string' && local.dialog ? local.dialog : null;
  const draft = choices.some(choice => choice.key.startsWith('draft/'));
  const endpoint = !view.pending && !draft && isEndpoint(view, choices, doors);
  const shop = !view.pending && !draft && scene === 'shop';
  const modern = flow && !view.pending;
  const decision = endpoint ? 'endpoint' : shop ? 'shop' : !modern ? null :
    draft && ['reward', 'clear'].includes(scene) ? 'draft' : doors.length ? 'doors' :
    !draft && ['event', 'rest'].includes(scene) ? scene : null;
  if (!Number.isFinite(balance)) balance = null;
  // Standalone Public9 previews predate versioned keys. Live screens always
  // supply the audited projection (or an explicit null).
  const deployPending = view.pending?.kind === 'deploy' && view.depth === 'tower:22' &&
    (flow?.deploymentChoice || (flow?.deploymentChoice === undefined && view.pending.key?.endsWith('/dwarven-vein-dig')));
  const battle = scene === 'fight' || scene === 'elite';
  const choiceScene = draft || ['event', 'shop', 'rest', 'district', 'revisit'].includes(scene);
  const rewardScene = ['reward', 'treasure', 'relic'].includes(scene);

  let titleKey = 'titleStage';
  if (draft) titleKey = scene === 'clear' ? 'titleClear' : 'titleDraft';
  else if (endpoint) titleKey = 'titleEndpoint';
  else if (deployPending) titleKey = 'titleDeploy';
  else if (battle) titleKey = 'titleFight';
  else if (scene === 'shop') titleKey = 'titleShop';
  else if (decision === 'rest') titleKey = 'titleRest';
  else if (choiceScene) titleKey = 'titleEvent';
  else if (rewardScene && relics.length) titleKey = 'titleReward';
  else if (doors.length) titleKey = 'titleDoors';

  const place = typeof view.depth === 'string' && Number.isFinite(view.row)
    ? `<p class="arc-note arc-stage-place" data-arc-depth="${esc(view.depth)}" data-arc-row="${esc(view.row)}">` +
      `${esc(arcStageText('place', lang, view.depth.replace(/^tower:/, ''), view.row))}</p>`
    : '';
  const sections = [];
  const context = { choices, add, lang, locale, copy, formatItem, dialog, decision, flow, balance, scene, depth: view.depth, row: view.row };
  if (view.depth === 'tower:22' && flow?.deploymentBadge) sections.push(renderDeploymentBadge({ deployment: flow.deploymentBadge, locale }));
  if (flow?.relicLines?.length) sections.push(relicBanner(context));
  let frame;
  if (decision) {
    if (endpoint) frame = endpointSection({ ...context, contract });
    else if (decision === 'draft') frame = draftSection(context);
    else if (decision === 'doors') frame = { body: doorsSection({ ...context, doors }) };
    else frame = choicesSection(context);
    sections.push(frame.body);
  } else {
    if (doors.length) sections.push(doorsSection({ ...context, doors }));
    if (battle && contract?.accepted === true) {
      sections.push(escortSection({ choices, contract, add, lang, locale, copy, formatItem }));
    }
    if (choiceScene && choices.length) {
      sections.push(choicesSection(context).body);
    }
    if (!flow?.relicLines && rewardScene && relics.length) sections.push(relicSection({ relics, lang, locale, copy, formatItem }));
  }
  if (deployPending) sections.push(flow?.deploymentChoice ? projectedDeploy(flow.deploymentChoice, choices, add) : deploySection(context));
  if (typeof view.notice === 'string' && view.notice && !(decision === 'draft' && view.notice.startsWith('synergy-'))) {
    sections.push(noticeSection({ notice: view.notice, lang, locale, copy }));
  }

  for (const [key, action] of Object.entries(actions)) {
    if (!action || !ACTION_KINDS.has(action.kind)) throw new Error(`arc-stage: invalid action kind for ${key}`);
    if (action.kind === 'local' && !LOCAL_IDS.has(action.id)) {
      throw new Error(`arc-stage: unknown local action id ${action.id}`);
    }
    if (action.kind === 'submit' && action.intent?.confirmed === true) {
      throw new Error(`arc-stage: stage never confirms on the caller's behalf (${key})`);
    }
  }

  const heading = `<h1 class="arc-title"${decision ? ' tabindex="-1" data-arc-focus-key="decision-title"' : ''}>` +
    `${esc(arcStageText(titleKey, lang))}</h1>`;
  const content = decision
    ? `<div>${routeHeader(flow?.route)}<header class="arc-head">${heading}${frame.toggle ?? ''}</header></div>` +
      `<div class="arc-stage-body">${sections.join('')}</div>` +
      `<footer class="arc-stage-bar${endpoint ? ' arc-stage-endpoint-actions' : ''}">${frame.footer ?? ''}</footer>`
    : `<header class="arc-head"><p class="arc-kicker">${esc(arcStageText('kicker', lang))}</p>` +
      `${heading}${routeHeader(flow?.route) || place}</header>${sections.join('')}`;
  const html = `<div data-arc="stage" data-arc-scene="${esc(scene)}"` +
    (decision ? ` data-arc-decision="${decision}"` : '') +
    `${Number.isFinite(view.row) ? ` data-arc-row="${esc(view.row)}"` : ''}` +
    ` lang="${lang === 'zh' ? 'zh-CN' : 'en'}">${content}</div>`;
  return { html, vm: null, actions, decision };
}
