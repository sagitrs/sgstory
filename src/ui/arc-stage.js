import { ACT2_FLOORS } from '../worlds/tower-act2.js';
import { ACT3_FLOORS } from '../worlds/tower-act3.js';
import { worldsTranslator } from './worlds-copy.js';
import { eraText } from './worlds-era-story.js';
import { esc } from './components/primitives.js';

// Node I is presentation only. The stage renders a projected Public9 view
// exactly as supplied: it never recomputes doors, prices, win odds or
// eligibility, never reads storage and never mints a revision stamp. Every
// control is keyed into Screen.actions for the controller to resolve.

const LOCAL_IDS = new Set(['advanced', 'more', 'pause', 'resume', 'recall', 'cancel', 'camp', 'tavern',
  'sandbox', 'seed', 'principal', 'select-card', 'select-slot', 'unpair', 'keep']);
const ACTION_KINDS = new Set(['start', 'choice', 'submit', 'local']);
const SECONDARY_VERBS = new Set(['talk', 'observe', 'attack', 'stock', 'leave', 'back', 'cancel', 'more']);

const COPY = {
  kicker: ['The Stage', '战场'],
  titleStage: ['The road ahead', '前路'],
  titleDoors: ['Choose a door', '选择门牌'],
  titleClear: ['Clear Draft', '通层选牌'],
  titleDraft: ['Card Reward', '战后选牌'],
  draftLead: ['Choose one card to keep, or skip this reward.', '选择一张牌带走，或跳过本次奖励。'],
  titleEvent: ['Event', '事件'],
  titleShop: ['Shop', '商店'],
  titleFight: ['Fight', '战斗'],
  titleReward: ['Rewards', '奖励'],
  titleEndpoint: ['Endpoint: Duel or Deliver', '终点：决斗或交付'],
  titleDeploy: ['Deployment choice', '部署选择'],
  place: [(depth, row) => `F${depth} · Row ${row}`, (depth, row) => `${depth}层 · 第 ${row} 行`],
  doorsLead: ['Each door shows its risk and what it can give. One door is still a real choice.',
    '每扇门都标明风险与可得物。只有一扇门时也照常显示。'],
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
  choicesLead: ['Two clear choices first; everything else opens in one more layer.',
    '先列出两项明确选择，其余选项一层展开。'],
  moreOptions: [count => `More options (${count})`, count => `更多选项（${count}）`],
  fewerOptions: ['Fewer options', '收起选项'],
  cancel: ['Cancel', '取消'],
  free: ['Free', '免费'],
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
  relicLead: ['When it triggers, what it does, and which card it pairs with.',
    '说明何时触发、有什么作用、跟哪张牌组合。'],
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
  return parts.length ? parts.join(' + ') : arcStageText('free', lang);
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

function choiceBody(choice, lang, locale, copy, formatItem) {
  const title = storyText(copy, choice.titleKey, choice.args, locale);
  const body = storyText(copy, choice.bodyKey, choice.args, locale);
  const price = priceOf(choice);
  const gain = gainFromArgs(choice, locale, copy);
  const parts = [];
  if (title) parts.push(`<span class="arc-stage-choice-title">${title}</span>`);
  if (body) parts.push(`<span class="arc-stage-choice-body">${body}</span>`);
  const meta = [
    `<span class="arc-stage-cost" data-arc-cost="${esc(priceText(price, lang))}"` +
      ` data-arc-cost-gold="${price.gold}" data-arc-cost-hp="${price.hp}"` +
      ` data-arc-cost-energy="${price.energy}">${esc(arcStageText('costLabel', lang))} ${esc(priceText(price, lang))}</span>`,
    gain ? `<span class="arc-stage-gain" data-arc-gain>${esc(arcStageText('gain', lang))} ${gain}</span>` : '',
    choice.confirm === true ? `<span class="arc-stage-badge" data-arc-confirm-badge>${esc(arcStageText('confirmNeeded', lang))}</span>` : '',
    choice.picker ? `<span class="arc-stage-badge" data-arc-picker-badge>${esc(pickerHint(choice.picker, lang))}</span>` : '',
  ].filter(Boolean).join('');
  parts.push(`<span class="arc-stage-choice-meta">${meta}</span>`);
  return { html: parts.join(''), price, gain };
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

function disabledBlock(choice, lang, locale, formatItem) {
  const { price } = choiceBody({ ...choice, titleKey: '', bodyKey: '' }, lang, locale,
    () => '', formatItem);
  const shortfall = shortfallOf(choice);
  const short = shortfall && choice.reasonKey === 'notEnoughGold'
    ? `<span class="arc-stage-shortfall" data-arc-shortfall="${shortfall}">${esc(arcStageText('shortfallGold', lang, shortfall))}</span>`
    : '';
  return `<span class="arc-stage-choice-meta"><span class="arc-stage-cost" data-arc-cost="${esc(priceText(price, lang))}">` +
    `${esc(arcStageText('costLabel', lang))} ${esc(priceText(price, lang))}</span>${short}</span>` +
    reasonBlock(choice, lang, locale, formatItem);
}

function renderChoice({ choice, actionKey, add, lang, locale, copy, formatItem }) {
  const title = storyText(copy, choice.titleKey, choice.args, locale);
  const body = storyText(copy, choice.bodyKey, choice.args, locale);
  const card = choiceBody(choice, lang, locale, copy, formatItem);
  if (choice.enabled === false) {
    return `<li class="arc-stage-choice is-disabled" data-arc-choice="${esc(choice.key)}" aria-disabled="true">` +
      (title ? `<span class="arc-stage-choice-title">${title}</span>` : '') +
      (body ? `<span class="arc-stage-choice-body">${body}</span>` : '') +
      disabledBlock(choice, lang, locale, formatItem) + '</li>';
  }
  add(actionKey, { kind: 'choice', key: choice.key });
  return `<li class="arc-stage-choice" data-arc-choice="${esc(choice.key)}">` +
    `<button type="button" class="arc-control arc-stage-choice-btn" ${controlAttrs(choice, actionKey)}>` +
    `${card.html}</button></li>`;
}

function doorsSection({ doors, choices, add, lang, locale }) {
  const rendered = [];
  for (const door of doors) {
    const choice = choices.find(entry => entry.intent?.entityId === door.id ||
      String(entry.key).split('/').includes(door.id));
    const cues = [riskText(door.riskKey, lang), gainText(door, lang)];
    let action = '';
    if (choice) {
      const actionKey = add(`door-${door.id}`, { kind: 'choice', key: choice.key });
      if (choice.enabled === false) {
        action = `<span class="arc-stage-reason" data-arc-reason="${esc(choice.reasonKey ?? '')}">` +
          `${esc(reasonText(choice.reasonKey, lang))}</span>`;
      } else {
        action = `<button type="button" class="arc-control arc-stage-door-btn" ${controlAttrs(choice, actionKey)}>` +
          `${esc(arcStageText('doorChoice', lang))}</button>`;
      }
    }
    const minigame = door.gainKey === 'minigame' || door.riskKey === 'minigame'
      ? `<span class="arc-stage-door-cue" data-arc-door-minigame="true">${esc(arcStageText('doorMinigameCue', lang))}</span>`
      : '';
    rendered.push(`<li class="arc-stage-door" data-arc-door="${esc(door.id)}" data-arc-door-type="${esc(door.type ?? '')}">` +
      `<h3 class="arc-stage-door-name">${esc(doorName(door, lang))}</h3>` +
      `<div class="arc-stage-door-facts">` +
      `<span class="arc-stage-door-fact" data-arc-door-risk="${esc(door.riskKey ?? '')}">` +
      `<span class="arc-stage-label">${esc(arcStageText('riskLabel', lang))}</span>${esc(cues[0])}</span>` +
      `<span class="arc-stage-door-fact" data-arc-door-gain="${esc(door.gainKey ?? '')}">` +
      `<span class="arc-stage-label">${esc(arcStageText('gainLabel', lang))}</span>${esc(cues[1])}</span>` +
      `${minigame}</div>${action}</li>`);
  }
  return `<section class="arc-stage-doors" data-arc-stage="doors" data-arc-door-count="${doors.length}">` +
    `<p class="arc-note">${esc(arcStageText('doorsLead', lang))}</p>` +
    `<ul class="arc-stage-door-list">${rendered.join('')}</ul></section>`;
}

function moreToggle(add, open, label) {
  const key = add('more', { kind: 'local', id: 'more' });
  return `<button type="button" class="arc-control arc-secondary arc-stage-more-toggle"` +
    ` data-arc-action="${key}" aria-expanded="${open}" data-arc-focus-key="${key}">${esc(label)}</button>`;
}

function choicesSection({ draft, choices, add, lang, locale, copy, formatItem, dialog, shop = false }) {
  const pass = shop && choices.find(choice => choice.key === 'pass/-/-');
  if (pass) choices = choices.filter(choice => choice !== pass);
  const primary = orderChoices(choices.filter(choice => !isSecondary(choice)));
  const secondary = orderChoices(choices.filter(isSecondary));
  const shown = primary.slice(0, 2);
  const hidden = [...primary.slice(2), ...secondary];
  const moreOpen = dialog === 'more';
  const rendered = shown.map((choice, index) =>
    renderChoice({ choice, actionKey: `choice-${index + 1}`, add, lang, locale, copy, formatItem }));
  const more = hidden.length ? moreToggle(add, moreOpen,
    arcStageText(moreOpen ? 'fewerOptions' : shop ? 'shopMore' : 'moreOptions', lang, hidden.length)) : '';
  const expanded = moreOpen ? hidden.map((choice, index) =>
    renderChoice({ choice, actionKey: `choice-${shown.length + index + 1}`, add, lang, locale, copy, formatItem }))
    .join('') : '';
  const cancel = dialog && dialog !== 'more'
    ? `<div class="arc-stage-dialog-close"><button type="button" class="arc-control arc-secondary"` +
      ` data-arc-action="${esc(add('cancel', { kind: 'local', id: 'cancel' }))}" data-arc-focus-key="cancel">` +
      `${esc(arcStageText('cancel', lang))}</button></div>`
    : '';
  const items = `<section class="arc-stage-choices" data-arc-stage="choices" data-arc-primary-count="${shown.length}">` +
    (shop ? '' : `<p class="arc-note">${esc(arcStageText(draft ? 'draftLead' : 'choicesLead', lang))}</p>`) +
    `<ul class="arc-stage-choice-list">${rendered.join('')}</ul>` +
    (moreOpen && expanded ? `<div class="arc-stage-more" data-arc-more="open"><ul class="arc-stage-choice-list">${expanded}</ul></div>` : '') +
    (shop ? '' : more) + cancel + '</section>';
  if (!shop) return { body: items };
  const leave = pass?.enabled === true
    ? decisionButton(pass, 'shop-leave', add, arcStageText('shopLeave', lang), 'arc-secondary')
    : '';
  return { body: items, toggle: more, footer: leave };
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
        ` · ${esc(priceText(price, lang))}` +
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
    `<p class="arc-note">${esc(arcStageText('relicLead', lang))}</p>` +
    (cards || `<p class="arc-note">${esc(arcStageText('relicEmpty', lang))}</p>`) + '</section>';
}

const deployPick = choice => {
  const text = verbish(choice);
  if (choice.intent?.pick === 'block' || /block|\+6/.test(text)) return 'block';
  if (choice.intent?.pick === 'energy' || /energy|\+1/.test(text)) return 'energy';
  return '';
};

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

export function arcStage({ view, local = null, locale = 'zh', copy, formatItem, balance = null } = {}) {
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
  const decision = endpoint ? 'endpoint' : shop ? 'shop' : null;
  if (!Number.isFinite(balance)) balance = null;
  const deployPending = view.pending?.kind === 'deploy';
  const battle = scene === 'fight' || scene === 'elite';
  const choiceScene = draft || ['event', 'shop', 'rest', 'district', 'revisit'].includes(scene);
  const rewardScene = ['reward', 'treasure', 'relic'].includes(scene);

  let titleKey = 'titleStage';
  if (draft) titleKey = scene === 'clear' ? 'titleClear' : 'titleDraft';
  else if (endpoint) titleKey = 'titleEndpoint';
  else if (deployPending) titleKey = 'titleDeploy';
  else if (battle) titleKey = 'titleFight';
  else if (scene === 'shop') titleKey = 'titleShop';
  else if (choiceScene) titleKey = 'titleEvent';
  else if (rewardScene && relics.length) titleKey = 'titleReward';
  else if (doors.length) titleKey = 'titleDoors';

  const place = typeof view.depth === 'string' && Number.isFinite(view.row)
    ? `<p class="arc-note arc-stage-place" data-arc-depth="${esc(view.depth)}" data-arc-row="${esc(view.row)}">` +
      `${esc(arcStageText('place', lang, view.depth.replace(/^tower:/, ''), view.row))}</p>`
    : '';
  const sections = [];
  const context = { choices, add, lang, locale, copy, formatItem, dialog };
  let frame;
  if (decision) {
    frame = endpoint ? endpointSection({ ...context, contract, balance }) : choicesSection({ ...context, shop });
    sections.push(frame.body);
  } else {
    if (doors.length) sections.push(doorsSection({ doors, choices, add, lang, locale }));
    if (battle && contract?.accepted === true) {
      sections.push(escortSection({ choices, contract, add, lang, locale, copy, formatItem }));
    }
    if (choiceScene && choices.length) {
      sections.push(choicesSection({ ...context, draft }).body);
    }
    if (rewardScene && relics.length) sections.push(relicSection({ relics, lang, locale, copy, formatItem }));
  }
  if (deployPending) sections.push(deploySection({ choices, add, lang, locale, copy, formatItem }));
  if (typeof view.notice === 'string' && view.notice) {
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
    ? `<header class="arc-head">${heading}${frame.toggle ?? ''}</header>` +
      `<div class="arc-stage-body">${sections.join('')}</div>` +
      `<footer class="arc-stage-bar${endpoint ? ' arc-stage-endpoint-actions' : ''}">${frame.footer}</footer>`
    : `<header class="arc-head"><p class="arc-kicker">${esc(arcStageText('kicker', lang))}</p>` +
      `${heading}${place}</header>${sections.join('')}`;
  const html = `<div data-arc="stage" data-arc-scene="${esc(scene)}"` +
    `${Number.isFinite(view.row) ? ` data-arc-row="${esc(view.row)}"` : ''}` +
    ` lang="${lang === 'zh' ? 'zh-CN' : 'en'}">${content}</div>`;
  return { html, vm: null, actions, decision };
}
