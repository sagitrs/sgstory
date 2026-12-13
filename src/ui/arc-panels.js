import { StandeeArt } from './battle-standees.js';
import { esc } from './components/primitives.js';
import { CAMP_HREF, SANDBOX_HREF, TAVERN_HREF } from './portal-routes.js';

// Node D is presentation only. Panels never read storage, never mint a stamp
// and never decide eligibility: the caller passes the projected Public9 view
// plus local UI state, and every control maps by unique key into
// Screen.actions. Internally owned bilingual copy lives in this file.

export const PANEL_NAMES = Object.freeze(['start', 'advanced', 'pause', 'journey', 'recall', 'legacy', 'refit', 'letter']);
const NAMES = new Set(PANEL_NAMES);
const LOCAL_IDS = new Set(['advanced', 'more', 'pause', 'resume', 'recall', 'cancel', 'camp', 'tavern',
  'sandbox', 'seed', 'principal', 'select-card', 'select-slot', 'unpair', 'keep', 'drop', 'journey']);
const DEFAULT_LOADOUT = Object.freeze({ upgradedStarterIds: [], vaultCardIds: [], relicIds: [],
  activeKeepsake: null, principal: 0 });

export const localeOf = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh' : 'en';
export const personaOf = value => value === 'female' ? 'female' : 'male';

const copy = {
  startKicker: ['The Kiln Mouth', '炉口'],
  startTitle: ['Choose your Traveler', '选择你的旅人'],
  startLead: ['One tap enters Fight 1. Both jobs climb the same three acts.',
    '一次点击直接进入第一战。两个职业走同样的三幕。'],
  warrior: ['Warrior', '战士'],
  rogue: ['Rogue', '盗贼'],
  warriorTag: ['Strength makes every strike heavier.', '力量让每一击更重'],
  rogueTag: ['Stall with Weakness and let the poison work.', '用虚弱拖回合，让毒发作'],
  // Illustrative only: these numbers come from the unupgraded starter cards and
  // never advertise that the cards are already owned or playable.
  exampleLabel: ['Example', '示例'],
  warriorExample: ['+2 STR · Twin Cut', '力量 +2 · 双斩'],
  warriorFormula: ['4×2 → 6×2', '4×2 → 6×2'],
  rogueExample: ['Smoke Step · 7 Block', '烟步 · 7 甲'],
  rogueFormula: ['8 → 6 · Block all', '8 → 6 · 全挡'],
  enterKiln: ['Enter Kiln Mouth', '进入炉口'],
  enterAs: [job => `Enter the Kiln Mouth as the ${job}`, job => `以${job}身份进入炉口`],
  otherEntries: ['More ways in', '其他入口'],
  camp: ['Camp', '营地'],
  tavern: ['Tavern', '酒馆'],
  sandbox: ['Sandbox', '沙盒'],
  advanced: ['Advanced', '高级设置'],
  advancedTitle: ['Advanced options', '高级设置'],
  advancedLead: ['Optional seed, principal and loadout. Empty fields use the campaign defaults.',
    '可选种子、本金与装备。留空则使用本程默认值。'],
  seed: ['Seed', '种子'],
  seedNote: ['Leave blank to draw one legal seed once.', '留空则由系统生成一次合法种子。'],
  principal: ['Principal', '本金'],
  principalNote: ['0–200, never more than the current treasury.', '0–200，且不超过当前金库。'],
  loadout: ['Loadout', '装备'],
  loadoutEmpty: ['Empty save: no upgraded starters, vault cards or relics exist yet. A quick start uses the new Traveler’s legal starting kit.',
    '空档：还没有可携带的升级基础牌、仓库牌或遗物。快速开始按新旅人的合法起手装备出发。'],
  loadoutStarters: ['Upgraded starters', '升级基础牌'],
  loadoutVault: ['Vault cards', '仓库牌'],
  loadoutRelics: ['Relics', '遗物'],
  loadoutKeepsake: ['Keepsake', '信物'],
  noneYet: ['None available yet.', '暂无可用。'],
  back: ['Back', '返回'],
  pause: ['Pause', '暂停'],
  journey: ['Journey', '旅程'],
  escort: ['Escort', '护送胜印'],
  noEscort: ['No escort contract', '未签护送契约'],
  reviewRecall: ['Review recall', '查看召回代价'],
  backToRun: ['Back to run', '返回冒险'],
  emergency: ['Emergency recall', '紧急召回'],
  temporary: ['Temporary recall', '临时召回'],
  unknown: ['Unknown', '未知'],
  recall: ['Recall', '召回'],
  legacy: ['Legacy', '传承'],
  refit: ['Refit', '整备'],
  pauseTitle: ['Your hand is kept exactly as it is.', '原样保留这手牌，回来继续。'],
  pauseLead: ['Nothing is settled and no cards are discarded while you are away.',
    '离开期间不会结算，也不会弃掉任何一张牌。'],
  pauseNote: ['Resume when you are ready, or look around camp first.',
    '准备好后再继续，也可以先回营地看看。'],
  resume: ['Resume', '继续本程'],
  visitCamp: ['Visit Camp', '回营查看'],
  recallTitle: ['Review recall', '召回代价'],
  recallLead: ['The return is settled once, then you walk back to F20.',
    '归程只结算一次，随后回到 F20。'],
  principalLabel: ['Principal', '本金'],
  returnedLabel: ['Gold brought back', '带回金币'],
  lostLabel: ['Gold lost', '失去金币'],
  lostNone: ['No gold lost.', '不损失金币。'],
  lostSome: [amount => `${amount}G will not come back.`, amount => `有 ${amount} 金带不回来。`],
  keepCap: ['Keep cap', '可保件数'],
  keepCapValue: [cap => `Keep up to ${cap}.`, cap => `最多可保 ${cap} 件。`],
  eligible: ['Loot to decide', '待定战利品'],
  autoStored: ['Stored automatically', '自动入库'],
  hpAfterAid: ['HP after first aid', '急救后生命'],
  nextStops: ['Next stops', '下次前进'],
  nextStop: [(depth, row, col) => `${depth} · Row ${row}${col === null ? '' : ` · door ${col + 1}`}`,
    (depth, row, col) => `${depth} · 第 ${row} 行${col === null ? '' : ` · 第 ${col + 1} 门`}`],
  keep: ['Keep', '保留'],
  discard: ['Discard', '放弃'],
  drop: ['Drop', '放弃'],
  lostItems: ['Items lost', '失去的物品'],
  keptItems: ['Items kept', '带回清单'],
  keptSummary: [(count, first) => count === 1 ? `Keep ${first}` : `Keep ${count}${count ? ' · ' + first : ''}`,
    (count, first) => count === 1 ? `带回${first}` : `保留 ${count}${count ? ' 件 · ' + first : ''}`],
  dropSummary: [count => `Drop ${count}`, count => `放弃 ${count} 件`],
  recallFull: [names => `Full. Drop ${names} to swap.`, names => `已满，先放弃${names}才能换一件`],
  recallIneligible: ['Selection unavailable. Review the current loot.', '选择已失效，请重新查看战利品。'],
  recallConfirm: ['End run · Return to F20', '结束本程 · 回 F20'],
  cancel: ['Cancel', '取消'],
  emergencyWarning: ['Emergency recall mid-fight: this fight is lost and its rewards are forfeited.',
    '战斗紧急召回：本场战斗判负，战利品一并放弃。'],
  minigameWarning: ['The minigame forfeits its payout when you leave the table.',
    '小游戏弃局会放弃本桌收益。'],
  noSpoils: ['No loot needs a decision.', '没有需要取舍的战利品。'],
  legacyTitle: ['Legacy cards', '传承两张'],
  legacyLead: ['Two columns: pick original cards on the left, then the starter slots they replace on the right.',
    '两栏对照：左侧选原件，右侧选要被替换的基础牌槽位。'],
  candidates: ['Original cards', '原件'],
  slots: ['Starter slots', '基础牌槽位'],
  selectedCount: [(count, max) => `Selected ${count} of ${max}.`, (count, max) => `已选 ${count}/${max}。`],
  legacySubmit: ['Confirm legacy', '确认传承'],
  legacySkip: ['Skip legacy', '跳过传承'],
  unpair: ['Unpair', '取消配对'],
  needCard: ['Pick a card first.', '请先选择一张牌。'],
  fewCandidates: ['Fewer than two legal cards are available; choose what remains or skip.',
    '合法原件不足两张；可选取剩余或跳过。'],
  upgraded: ['Upgraded', '已升级'],
  forgeRank: [rank => `Forge rank ${rank}`, rank => `锻阶 ${rank}`],
  legacyEmpty: ['No legal original card to carry over. Skip to continue.',
    '没有可传承的合法原件，跳过即可继续。'],
  refitTitle: ['Bardin’s knee rivet', '巴林的护膝铆钉'],
  refitLead: ['Choose one card: its first play each fight gains +3 Block.',
    '选择一张牌：每场战斗首次打出它时获得 +3 格挡。'],
  refitDecline: ['Decline the rivet', '谢绝铆钉'],
  refitPending: ['No card was offered this time.', '这次没有提供可选牌。'],
  letterKicker: ['Epilogue letter', '幕末信件'],
  letterTitle: [act => ['An Act I letter', 'An Act II letter', 'An Act III letter'][act - 1] ?? 'A letter',
    act => ['第一幕来信', '第二幕来信', '第三幕来信'][act - 1] ?? '一封来信'],
  letterClose: ['Return to F20', '回到 F20'],
  witness: ['Signed', '署名'],
  letterUnavailable: ['No letter is ready yet.', '信件尚未生成。'],
};

export function arcText(key, locale = 'zh', ...args) {
  if (!Object.hasOwn(copy, key)) throw new Error(`Unknown arc-panels copy key: ${key}`);
  if (!['zh', 'zh-CN', 'en'].includes(locale)) throw new Error(`Unknown arc-panels locale: ${String(locale)}`);
  const value = copy[key][localeOf(locale) === 'zh' ? 1 : 0];
  return typeof value === 'function' ? value(...args) : value;
}

const WITNESS = { bardin: ['Bardin', '巴林'], ilen: ['Ilen', '艾琳'], lim: ['Lim', '林'] };
const witnessName = (id, lang) => WITNESS[id]?.[lang === 'zh' ? 1 : 0] ?? (lang === 'zh' ? '一位陌生人' : 'a stranger');
const LETTER_LINES = [
  [ (who, lang) => lang === 'zh' ? `铁水冷却时，你在炉口替${who}挡下最后一击。`
      : `You held the last blow at the kiln mouth for ${who}.`,
    ['The kiln fires remember which side you chose.', '炉城的炉火记住了你站在哪一边。'],
    ['The marsh waits ahead in the deep wells.', '深井里的沼泽在前方等你。'] ],
  [ (who, lang) => lang === 'zh' ? `潮水退去时，${who}在渡口收下了你的信。`
      : `${who} took your letter at the ferry as the tide fell.`,
    ['The marsh keeps the route you opened.', '沼泽记住了你打开的那条路。'],
    ['The spire bells are already ringing.', '尖塔的钟声已经响起。'] ],
  [ (who, lang) => lang === 'zh' ? `钟声落定时，${who}在庭院里读完最后一行。`
      : `${who} finished the last line in the courtyard as the bell fell silent.`,
    ['The kiln order answers to your name now.', '炉城的秩序如今回应你的名字。'],
    ['You may rest at F20, then climb again.', '你可以在 F20 歇息，再重新登塔。'] ],
];
const lineText = (value, lang) => Array.isArray(value) ? value[lang === 'zh' ? 1 : 0] : value;

const humanize = id => esc(String(id ?? '').replace(/[-_]+/g, ' '));
const clampInt = value => {
  const number = Number.parseInt(String(value), 10);
  return Number.isFinite(number) ? Math.max(0, Math.min(200, number)) : 0;
};
const safeLocal = local => ({
  advanced: local?.advanced === true,
  expanded: local?.expanded === true,
  dialog: typeof local?.dialog === 'string' ? local.dialog : null,
  pairs: Array.isArray(local?.pairs) ? local.pairs.filter(pair => pair && typeof pair.id === 'string' && typeof pair.slotId === 'string') : [],
  keptIds: Array.isArray(local?.keptIds) ? local.keptIds.filter(id => typeof id === 'string') : [],
  recallReason: ['full', 'ineligible'].includes(local?.recallReason) ? local.recallReason : null,
  dismissed: local?.dismissed === true,
  seed: typeof local?.seed === 'string' ? local.seed : '',
  loadout: {
    ...DEFAULT_LOADOUT,
    ...(local?.loadout && typeof local.loadout === 'object' ? local.loadout : {}),
    upgradedStarterIds: Array.isArray(local?.loadout?.upgradedStarterIds) ? [...local.loadout.upgradedStarterIds] : [],
    vaultCardIds: Array.isArray(local?.loadout?.vaultCardIds) ? [...local.loadout.vaultCardIds] : [],
    relicIds: Array.isArray(local?.loadout?.relicIds) ? [...local.loadout.relicIds] : [],
    activeKeepsake: typeof local?.loadout?.activeKeepsake === 'string' ? local.loadout.activeKeepsake : null,
    principal: clampInt(local?.loadout?.principal),
  },
  selectedId: typeof local?.selectedId === 'string' ? local.selectedId : null,
});

// Number only identical display names, in the order offered by the projection.
function displayNames(ids, labels, fallback) {
  const names = ids.map(id => labels?.[id] ?? fallback);
  const seen = new Map();
  return new Map(ids.map((id, i) => {
    const name = names[i];
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return [id, esc(names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} #${count}`)];
  }));
}

function registry() {
  const actions = {}, used = new Set();
  const add = (key, action) => {
    if (used.has(key)) throw new Error(`Duplicate arc-panel action key: ${key}`);
    used.add(key);
    actions[key] = action;
    return key;
  };
  return { actions, add };
}

const attrs = list => list.filter(Boolean).join(' ');
const control = (key, content, { attrs: extra = '', disabled = false, pressed = null, value = null } = {}) =>
  `<button type="button" class="arc-control" data-arc-action="${esc(key)}"` +
  (value !== null ? ` data-arc-value="${esc(value)}"` : '') +
  (pressed === null ? '' : ` aria-pressed="${pressed}"`) +
  (disabled ? ' aria-disabled="true"' : '') + (extra ? ` ${extra}` : '') + `>${content}</button>`;
const link = (key, href, content) =>
  `<a class="arc-control arc-link" href="${esc(href)}" data-arc-action="${esc(key)}">${content}</a>`;
const panelHead = (lang, kicker, title, lead) =>
  `<header class="arc-head"><p class="arc-kicker">${esc(kicker)}</p><h1 class="arc-title">${esc(title)}</h1>` +
  (lead ? `<p class="arc-lead">${esc(lead)}</p>` : '') + '</header>';

function standeeMarkup(persona, job) {
  const art = StandeeArt[`traveler-${persona}-${job}`];
  if (!art) return '<span class="arc-standee arc-standee-fallback" aria-hidden="true"></span>';
  return `<span class="arc-standee" aria-hidden="true"><img src="${esc(art.src)}" alt="" draggable="false" decoding="async"></span>`;
}

// Illustrative teaching diagrams only: the unupgraded starter numbers, no
// ownership or "playable now" claim. Decorative SVGs are id-free so two cards
// can never collide, and the box itself holds no interactive node.
const EXAMPLE_ICONS = {
  warrior: '<path d="M6.2 2.6l7.2 7.2-1.5 1.5L4.7 4.1z"/><path d="M2.4 13.6l4.5-4.5"/>' +
    '<path d="M2.2 10.4l3.4 3.4"/>',
  rogue: '<path d="M3.2 7.1a2.9 2.9 0 0 1 4.9-2.3 2.6 2.6 0 0 1 4.5 1.7 2.5 2.5 0 0 1-2.5 2.5H5.7' +
    'a2.5 2.5 0 0 1-2.3-1.9z"/><path d="M6.1 12.5c1.2.9 2.9.9 4.1 0"/>',
};
function exampleMarkup(lang, job) {
  const icon = EXAMPLE_ICONS[job];
  return `<div class="arc-job-example" data-arc-example="${job}">
      <p class="arc-example-label">${esc(arcText('exampleLabel', lang))}</p>
      <p class="arc-example-action"><svg class="arc-example-icon" viewBox="0 0 16 16" aria-hidden="true"
        focusable="false">${icon}</svg><span>${esc(arcText(`${job}Example`, lang))}</span></p>
      <p class="arc-example-formula">${esc(arcText(`${job}Formula`, lang))}</p>
    </div>`;
}

function startPanel({ view, local, lang, persona }) {
  const { actions, add } = registry();
  const jobs = [
    { id: 'warrior', name: arcText('warrior', lang), tag: arcText('warriorTag', lang) },
    { id: 'rogue', name: arcText('rogue', lang), tag: arcText('rogueTag', lang) },
  ];
  const cards = jobs.map(job => {
    const key = add(`job-${job.id}`, { kind: 'start', job: job.id });
    return `<section class="arc-job" data-arc-job="${job.id}">
      ${standeeMarkup(persona, job.id)}
      <h2 class="arc-job-name">${esc(job.name)}</h2>
      <p class="arc-job-tag">${esc(job.tag)}</p>
      ${exampleMarkup(lang, job.id)}
      <button type="button" class="arc-control arc-cta arc-primary" data-arc-action="${esc(key)}"
        data-arc-value="${esc(job.id)}" aria-label="${esc(arcText('enterAs', lang, job.name))}">${esc(arcText('enterKiln', lang))}</button>
    </section>`;
  }).join('');
  const advancedKey = add('advanced', { kind: 'local', id: 'advanced' });
  const nav = [
    link(add('nav-camp', { kind: 'local', id: 'camp' }), CAMP_HREF, esc(arcText('camp', lang))),
    link(add('nav-tavern', { kind: 'local', id: 'tavern' }), TAVERN_HREF, esc(arcText('tavern', lang))),
    link(add('nav-sandbox', { kind: 'local', id: 'sandbox' }), SANDBOX_HREF, esc(arcText('sandbox', lang))),
  ].join('');
  const advancedOpen = local.advanced || local.expanded;
  const advanced = advancedOpen ? advancedBody({ view, local, lang, add }) : '';
  return {
    actions,
    html: `<div data-arc="start" data-arc-persona="${persona}" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
      ${panelHead(lang, arcText('startKicker', lang), arcText('startTitle', lang), arcText('startLead', lang))}
      <div class="arc-jobs">${cards}</div>
      <div class="arc-start-extras">
        <button type="button" class="arc-control arc-secondary" data-arc-action="${esc(advancedKey)}"
          aria-expanded="${advancedOpen}">${esc(arcText('advanced', lang))}</button>
        <nav class="arc-links" aria-label="${esc(arcText('otherEntries', lang))}">${nav}</nav>
      </div>
      ${advanced}
    </div>`,
  };
}

function advancedBody({ view, local, lang, add, ownHead = false }) {
  const loadout = local.loadout;
  const empty = !view || (view.job == null && !local.loadout.upgradedStarterIds.length &&
    !local.loadout.vaultCardIds.length && !local.loadout.relicIds.length && !local.loadout.activeKeepsake);
  const list = (label, ids, key) => `<div class="arc-loadout-row" data-arc-loadout="${key}">
    <span class="arc-loadout-label">${esc(label)}</span>
    <span class="arc-loadout-value">${ids.length ? ids.map(humanize).join(' · ') : esc(arcText('noneYet', lang))}</span>
  </div>`;
  const seedKey = add('seed', { kind: 'local', id: 'seed', value: local.seed });
  const principalKey = add('principal', { kind: 'local', id: 'principal', value: String(loadout.principal) });
  const head = ownHead
    ? `<h1 class="arc-title">${esc(arcText('advancedTitle', lang))}</h1>` +
      `<p class="arc-lead">${esc(arcText('advancedLead', lang))}</p>`
    : `<h2 class="arc-subtitle">${esc(arcText('advancedTitle', lang))}</h2>` +
      `<p class="arc-note">${esc(arcText('advancedLead', lang))}</p>`;
  return `<section class="arc-advanced" data-arc-expanded="true" aria-label="${esc(arcText('advancedTitle', lang))}">
    ${head}
    <label class="arc-field"><span>${esc(arcText('seed', lang))}</span>
      <input type="text" inputmode="text" autocomplete="off" spellcheck="false" class="arc-input"
        data-arc-action="${esc(seedKey)}" value="${esc(local.seed)}" placeholder="${esc(arcText('seedNote', lang))}"></label>
    <p class="arc-note">${esc(arcText('seedNote', lang))}</p>
    <label class="arc-field"><span>${esc(arcText('principal', lang))}</span>
      <input type="number" inputmode="numeric" min="0" max="200" step="1" class="arc-input"
        data-arc-action="${esc(principalKey)}" value="${loadout.principal}"></label>
    <p class="arc-note">${esc(arcText('principalNote', lang))}</p>
    <div class="arc-loadout">
      <h3 class="arc-loadout-title">${esc(arcText('loadout', lang))}</h3>
      ${empty ? `<p class="arc-note arc-empty">${esc(arcText('loadoutEmpty', lang))}</p>` : ''}
      ${list(arcText('loadoutStarters', lang), loadout.upgradedStarterIds, 'starters')}
      ${list(arcText('loadoutVault', lang), loadout.vaultCardIds, 'vault')}
      ${list(arcText('loadoutRelics', lang), loadout.relicIds, 'relics')}
      ${list(arcText('loadoutKeepsake', lang), loadout.activeKeepsake ? [loadout.activeKeepsake] : [], 'keepsake')}
    </div>
  </section>`;
}

function advancedPanel({ view, local, lang }) {
  const { actions, add } = registry();
  const html = `<div data-arc="advanced" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    <header class="arc-head"><p class="arc-kicker">${esc(arcText('advanced', lang))}</p></header>
    ${advancedBody({ view, local, lang, add, ownHead: true })}
  </div>`;
  return { actions, html };
}

function pausePanel({ lang }) {
  const { actions, add } = registry();
  const resumeKey = add('resume', { kind: 'local', id: 'resume' });
  const campKey = add('camp', { kind: 'local', id: 'camp' });
  return { actions, html: `<div data-arc="pause" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    ${panelHead(lang, arcText('pause', lang), arcText('pauseTitle', lang), arcText('pauseLead', lang))}
    <p class="arc-note">${esc(arcText('pauseNote', lang))}</p>
    <div class="arc-actions">
      <button type="button" class="arc-control arc-primary" data-arc-action="${esc(resumeKey)}">${esc(arcText('resume', lang))}</button>
      <button type="button" class="arc-control arc-secondary" data-arc-action="${esc(campKey)}">${esc(arcText('visitCamp', lang))}</button>
    </div>
  </div>` };
}

export function setRecallIntent(keptIds, eligibleIds, cap, id, desired) {
  const kept = Array.isArray(keptIds) ? [...keptIds] : [];
  const eligible = new Set(Array.isArray(eligibleIds) ? eligibleIds : []);
  if (!Array.isArray(keptIds) || !Array.isArray(eligibleIds) ||
      !Number.isSafeInteger(cap) || cap < 0 || kept.length > cap ||
      eligible.size !== eligibleIds.length || [...eligible].some(key => typeof key !== 'string' || !key.trim()) ||
      new Set(kept).size !== kept.length || !kept.every(key => eligible.has(key)) ||
      !eligible.has(id) || (desired !== 'keep' && desired !== 'drop')) {
    return { keptIds: kept, reason: 'ineligible' };
  }
  if (kept.includes(id) === (desired === 'keep')) return { keptIds: kept, reason: null };
  if (desired === 'drop') return { keptIds: kept.filter(key => key !== id), reason: null };
  if (kept.length >= cap) return { keptIds: kept, reason: 'full' };
  kept.push(id);
  return { keptIds: kept, reason: null };
}

const emergencyRecall = recall => ['emergency-recall', 'defeat'].includes(recall.reason);
const loss = recall => Number.isFinite(recall.lostGold) ? Math.max(0, recall.lostGold) : 0;

function locationText(stop, lang) {
  if (!stop?.depth || stop.row == null) return arcText('unknown', lang);
  const depth = String(stop.depth).replace(/^tower:(\d+)$/, lang === 'zh' ? '$1层' : 'F$1');
  return esc(arcText('nextStop', lang, depth, stop.row, stop.col ?? null));
}

function nextStops(recall, lang) {
  const stops = recall?.next?.length ? recall.next.map(stop => locationText(stop, lang)).join(' / ') : arcText('unknown', lang);
  return `<p class="arc-next"><strong>${arcText('nextStops', lang)}</strong> · ${stops}</p>`;
}

function journeyPanel({ view, lang }) {
  const { actions, add } = registry();
  const { recall, contract } = view;
  const escort = contract?.accepted ? `${arcText('escort', lang)} ${contract.stamps.length}/${esc(contract.required)}`
    : arcText('noEscort', lang);
  const cost = recall ? `<p>${arcText(emergencyRecall(recall) ? 'emergency' : 'temporary', lang)} · ${arcText('lostLabel', lang)} ${loss(recall)}G · ${arcText('keepCapValue', lang, recall.keepCap)}</p>` : '';
  const review = recall ? control(add('recall', { kind: 'local', id: 'recall' }), arcText('reviewRecall', lang)) : '';
  const cancel = control(add('cancel-journey', { kind: 'local', id: 'cancel' }), arcText('backToRun', lang));
  return { actions, html: `<div data-arc="journey" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    <header class="arc-head"><h1 class="arc-title" tabindex="-1">${arcText('journey', lang)}</h1>
      <p>${locationText(view, lang)} · ${escort}</p></header>
    ${nextStops(recall, lang)}
    ${cost}
    <div class="arc-actions">${review}${cancel}</div>
  </div>` };
}

function recallPanel({ view, local, lang, labels }) {
  const { actions, add } = registry();
  const { recall } = view;
  if (!recall) throw new Error('arc-panels: recall panel requires an active recall projection');
  const { keepCap, autoIds, eligibleIds } = recall;
  const lost = loss(recall);
  const warning = (kind, key) => `<p class="arc-warning" role="alert" data-arc-warning="${kind}">${arcText(key, lang)}</p>`;
  const warnings = [
    emergencyRecall(recall) ? warning('emergency', 'emergencyWarning') : '',
    /minigame|forfeit|abandon/i.test(recall.reason) ? warning('minigame', 'minigameWarning') : '',
  ].join('');
  const loot = lang === 'zh' ? '战利品' : 'Loot';
  const names = displayNames(eligibleIds, labels.spoils, loot);
  const stored = displayNames(autoIds, labels.stored, loot);
  // displayNames already escaped each label, including those used in feedback.
  const kept = keepCap ? local.keptIds.filter(id => names.has(id)) : [];
  const selected = kept.map(id => names.get(id));
  const feedback = local.recallReason === 'full' && selected.length ? arcText('recallFull', lang, selected.join(lang === 'zh' ? '、' : ', '))
    : local.recallReason === 'ineligible' ? arcText('recallIneligible', lang) : '';
  const spoils = eligibleIds.map((id, index) => {
    const name = names.get(id);
    const row = `<li data-arc-spoil="${esc(id)}">`;
    if (!keepCap) return `${row}${name}</li>`;
    const pressed = kept.includes(id);
    const keep = add(`keep-${index}`, { kind: 'local', id: 'keep', value: id });
    const drop = add(`discard-${index}`, { kind: 'local', id: 'drop', value: id });
    return `${row}<div class="arc-spoil" role="group" aria-label="${name}">
      <span class="arc-spoil-name">${name}</span>
      ${control(keep, arcText('keep', lang), { value: id, pressed })}
      ${control(drop, arcText('drop', lang), { value: id, pressed: !pressed })}
    </div></li>`;
  }).join('');
  const cancel = add('cancel-recall', { kind: 'local', id: 'cancel' });
  const confirm = add('confirm-recall', { kind: 'local', id: 'recall' });
  return { actions, html: `<div data-arc="recall" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    <header class="arc-head"><h1 class="arc-title" tabindex="-1">${arcText('recallTitle', lang)}</h1></header>
    <div class="arc-recall-body" data-arc-recall-scroll>
      <div data-arc-recall-warning>${warnings}</div>
      <dl class="arc-summary">
        <div><dt>${arcText('principalLabel', lang)}</dt><dd data-arc-principal>${esc(recall.principal)}</dd></div>
        <div><dt>${arcText('returnedLabel', lang)}</dt><dd data-arc-returned>${esc(recall.earned)}</dd></div>
        <div class="arc-lost" data-arc-lost="${lost}"><dt>${arcText('lostLabel', lang)}</dt><dd>${lost}G</dd></div>
        <div><dt>${arcText('hpAfterAid', lang)}</dt><dd>${esc(recall.hp)}</dd></div>
        <div><dt>${arcText('keepCap', lang)}</dt><dd>${kept.length}/${esc(keepCap)}</dd></div>
      </dl>
      ${nextStops(recall, lang)}
      <h2 class="arc-subtitle">${arcText(keepCap ? 'eligible' : 'lostItems', lang)} · ${eligibleIds.length}</h2>
      ${keepCap && spoils ? `<p data-arc-recall-feedback role="status">${feedback}</p>` : ''}
      ${spoils ? `<ul class="arc-spoils">${spoils}</ul>` : `<p class="arc-note">${arcText('noSpoils', lang)}</p>`}
      ${selected.length > 1 ? `<details><summary>${arcText('keptItems', lang)} · ${selected.length}</summary>${selected.join(' · ')}</details>` : ''}
      <p data-arc-auto><strong>${arcText('autoStored', lang)} · ${autoIds.length}</strong> · ${autoIds.length ? [...stored.values()].join(' · ') : arcText('noneYet', lang)}</p>
    </div>
    <footer class="arc-recall-footer">
      <p role="status"><span>${arcText('keptSummary', lang, selected.length, selected[0])}</span> · ${arcText('dropSummary', lang, eligibleIds.length - kept.length)}</p>
      ${control(cancel, arcText('backToRun', lang))}
      <button type="button" class="arc-control arc-primary" data-arc-action="${confirm}">${arcText('recallConfirm', lang)}</button>
    </footer>
  </div>` };
}

const MAX_PAIRS = 2;

function legacyPanel({ view, local, lang, labels }) {
  const { actions, add } = registry();
  const legacy = view?.legacy ?? { cards: [], slots: [], pairs: [] };
  const pairs = local.pairs.slice(0, MAX_PAIRS);
  const pairedIds = new Set(pairs.map(pair => pair.id));
  const pairedSlots = new Set(pairs.map(pair => pair.slotId));
  const selected = local.selectedId;
  const atCap = pairs.length >= MAX_PAIRS;

  const fallback = lang === 'zh' ? '卡牌' : 'Card';
  const originals = displayNames(legacy.cards.map(face => face.id), labels.cards, fallback);
  const starters = displayNames(legacy.slots.map(face => face.id), labels.slots, fallback);
  const cards = legacy.cards.length ? legacy.cards.map(face => {
    const paired = pairedIds.has(face.id);
    // Paired cards only offer unpair; at the pair cap unpaired cards go inert.
    const key = paired ? add(`unpair-${face.id}`, { kind: 'local', id: 'unpair', value: face.id })
      : atCap ? null : add(`card-${face.id}`, { kind: 'local', id: 'select-card', value: face.id });
    const pressed = paired || selected === face.id;
    const disabled = !paired && atCap;
    return `<li class="arc-face${paired ? ' arc-face-paired' : ''}" data-arc-card="${esc(face.id)}">
      <button type="button" class="arc-control arc-face-btn"${key ? ` data-arc-action="${esc(key)}"` : ''}
        data-arc-value="${esc(face.id)}" aria-pressed="${pressed}"
        aria-label="${originals.get(face.id)}"${disabled ? ' aria-disabled="true"' : ''}>
        <span class="arc-face-name">${originals.get(face.id)}</span>
        ${paired ? `<span class="arc-face-tag">${esc(arcText('unpair', lang))}</span>` : ''}
      </button></li>`;
  }).join('') : '';

  const slots = legacy.slots.length ? legacy.slots.map(face => {
    const paired = pairedSlots.has(face.id);
    // A slot is only offerable once a card is staged and the pair cap allows it;
    // paired slots cannot be selected again (duplicate protection).
    const disabled = paired || !selected || atCap;
    const key = disabled ? null : add(`slot-${face.id}`, { kind: 'local', id: 'select-slot', value: face.id });
    const target = pairs.find(pair => pair.slotId === face.id);
    return `<li class="arc-slot${paired ? ' arc-slot-paired' : ''}" data-arc-slot="${esc(face.id)}">
      <button type="button" class="arc-control arc-slot-btn"${key ? ` data-arc-action="${esc(key)}"` : ''}
        data-arc-value="${esc(face.id)}" aria-disabled="${disabled}"
        aria-label="${starters.get(face.id)}"><span class="arc-face-name">${starters.get(face.id)}</span>
        ${target ? `<span class="arc-face-tag">${originals.get(target.id) ?? ''}</span>` : ''}</button></li>`;
  }).join('') : '';

  const submitKey = add('legacy-submit', { kind: 'submit', intent: { type: 'ARC', op: 'legacy',
    pairs: pairs.map(({ id, slotId }) => ({ id, slotId })) } });
  const skipKey = add('legacy-skip', { kind: 'submit', intent: { type: 'ARC', op: 'legacy', pairs: [] } });
  const notes = [
    pairs.length < MAX_PAIRS && legacy.cards.length < MAX_PAIRS ? arcText('fewCandidates', lang) : '',
    !selected && pairs.length < MAX_PAIRS ? arcText('needCard', lang) : '',
  ].filter(Boolean);
  return { actions, html: `<div data-arc="legacy" lang="${lang === 'zh' ? 'zh-CN' : 'en'}" data-arc-pairs="${pairs.length}">
    ${panelHead(lang, arcText('legacy', lang), arcText('legacyTitle', lang), arcText('legacyLead', lang))}
    <p class="arc-count" data-arc-count="${pairs.length}">${esc(arcText('selectedCount', lang, pairs.length, MAX_PAIRS))}</p>
    ${notes.map(note => `<p class="arc-note">${esc(note)}</p>`).join('')}
    <div class="arc-legacy">
      <section class="arc-column" aria-label="${esc(arcText('candidates', lang))}">
        <h2 class="arc-subtitle">${esc(arcText('candidates', lang))}</h2>
        ${cards ? `<ul class="arc-faces">${cards}</ul>` : `<p class="arc-note">${esc(arcText('legacyEmpty', lang))}</p>`}
      </section>
      <section class="arc-column" aria-label="${esc(arcText('slots', lang))}">
        <h2 class="arc-subtitle">${esc(arcText('slots', lang))}</h2>
        ${slots ? `<ul class="arc-faces">${slots}</ul>` : `<p class="arc-note">${esc(arcText('noneYet', lang))}</p>`}
      </section>
    </div>
    <div class="arc-actions">
      <button type="button" class="arc-control arc-primary" data-arc-action="${esc(submitKey)}"
        ${pairs.length ? '' : 'aria-disabled="true"'}>${esc(arcText('legacySubmit', lang))}</button>
      <button type="button" class="arc-control arc-secondary" data-arc-action="${esc(skipKey)}">${esc(arcText('legacySkip', lang))}</button>
    </div>
  </div>` };
}

function refitPanel({ view, local, lang, labels }) {
  const { actions, add } = registry();
  const pending = view?.pending;
  const ids = pending && pending.kind === 'refit' ? pending.ids : [];
  const selected = local.selectedId;
  const names = displayNames(ids, labels.cards, lang === 'zh' ? '卡牌' : 'Card');
  const choices = ids.map(id => {
    const key = add(`refit-${id}`, { kind: 'local', id: 'select-card', value: id });
    return `<li class="arc-face" data-arc-refit="${esc(id)}">
      <button type="button" class="arc-control arc-face-btn" data-arc-action="${esc(key)}"
        data-arc-value="${esc(id)}" aria-pressed="${selected === id}"><span class="arc-face-name">${names.get(id)}</span></button></li>`;
  }).join('');
  const acceptKey = selected ? add('refit-accept', { kind: 'submit', intent: { type: 'ARC', op: 'refit', id: selected } }) : null;
  const declineKey = add('refit-decline', { kind: 'submit', intent: { type: 'ARC', op: 'refit', id: null } });
  return { actions, html: `<div data-arc="refit" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    ${panelHead(lang, arcText('refitTitle', lang), arcText('refitTitle', lang), arcText('refitLead', lang))}
    ${ids.length ? `<ul class="arc-faces">${choices}</ul>` : `<p class="arc-note">${esc(arcText('refitPending', lang))}</p>`}
    <div class="arc-actions">
      <button type="button" class="arc-control arc-primary"${acceptKey ? ` data-arc-action="${esc(acceptKey)}"` : ''}
        ${selected ? '' : 'aria-disabled="true"'}>${esc(arcText('refitTitle', lang))}</button>
      <button type="button" class="arc-control arc-secondary" data-arc-action="${esc(declineKey)}">${esc(arcText('refitDecline', lang))}</button>
    </div>
  </div>` };
}

function letterPanel({ view, lang }) {
  const { actions, add } = registry();
  const letter = view?.letter;
  if (!letter) throw new Error('arc-panels: letter panel requires a letter projection');
  const act = letter.act;
  const who = witnessName(letter.personId, lang);
  const lines = LETTER_LINES[act - 1] ?? LETTER_LINES[2];
  const body = lines.map(value => `<p class="arc-letter-line">${
    typeof value === 'function' ? value(esc(who), lang) : lineText(value, lang)}</p>`).join('');
  const closeKey = add('letter-close', { kind: 'local', id: 'camp' });
  return { actions, html: `<div data-arc="letter" data-arc-act="${esc(act)}" lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
    ${panelHead(lang, arcText('letterKicker', lang), arcText('letterTitle', lang, act), '')}
    <article class="arc-letter" aria-label="${esc(arcText('letterTitle', lang, act))}">
      ${body}
      <p class="arc-letter-sign">— ${esc(who)}</p>
    </article>
    <div class="arc-actions">
      <a class="arc-control arc-primary" href="${esc(CAMP_HREF)}" data-arc-action="${esc(closeKey)}">${esc(arcText('letterClose', lang))}</a>
    </div>
  </div>` };
}

const BUILDERS = {
  start: startPanel, advanced: advancedPanel, pause: pausePanel, journey: journeyPanel, recall: recallPanel,
  legacy: legacyPanel, refit: refitPanel, letter: letterPanel,
};

// Empty-save rule: only start and advanced may render without a Public9 view.
const VIEW_OPTIONAL = new Set(['start', 'advanced']);

export function arcPanel({ name, view = null, local = null, locale = 'zh', persona = 'male', labels = {} } = {}) {
  if (typeof name !== 'string' || !NAMES.has(name)) throw new Error(`Unknown arc panel: ${String(name)}`);
  if (view == null && !VIEW_OPTIONAL.has(name)) throw new Error(`arc-panels: the ${name} panel requires a view`);
  if (view !== null && (typeof view !== 'object' || Array.isArray(view))) throw new Error('arc-panels: view must be a Public9 object');
  const lang = localeOf(locale);
  const state = safeLocal(local);
  const built = BUILDERS[name]({ view, local: state, lang, labels, persona: personaOf(persona) });
  for (const action of Object.values(built.actions)) {
    if (!action || !['start', 'choice', 'submit', 'local'].includes(action.kind)) {
      throw new Error(`arc-panels: invalid action kind for ${name}`);
    }
    if (action.kind === 'local' && !LOCAL_IDS.has(action.id)) {
      throw new Error(`arc-panels: unknown local action id ${action.id}`);
    }
  }
  return { html: built.html, vm: null, actions: built.actions };
}
