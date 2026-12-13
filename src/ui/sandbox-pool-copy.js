import { worldsTranslator } from './worlds-copy.js';

const copy = {
  pool: ['Encounter Pool', '遭遇池'], runPool: ['Run Encounter Pool', '本局遭遇池'],
  presets: ['Quick floor presets', '楼层预设'], edit: ['Edit encounter pool', '自选遭遇'],
  use: ['Use this floor', '使用此层'], add: ['Add to pool', '并入'],
  normal: ['Normal', '普通战斗'], elite: ['Elite', '精英'], event: ['Event', '事件'], boss: ['Boss', '首领'],
  normalShort: ['Normal', '普通'], source: ['Source', '来源'], all: ['All sources', '所有来源'],
  select: ['Select group', '全选本组'], clear: ['Clear group', '移除本组'],
  details: ['Details', '详情'], shared: ['Shared face; no extra weight', '共享牌面，不增加权重'],
  original: ['Original', '原版'], depth: ['Tower', '塔内'], base: ['Base', '基础'], reprise: ['Reprise', '再遇'],
  variant: ['Variant', '变体'], formation: ['Enemy formation', '敌方编队'], cast: ['Event cast', '事件人物'],
  fixtures: ['Objects', '物件'], peaceful: ['Peaceful district', '和平街区'],
  contract: ['Endpoint contract', '终点合同'], duel: ['Duel', '决斗'], deliver: ['Deliver', '交付'],
  freight: ['Freight', '货物'], tribute: ['Tribute', '贡金'], tributeBase: ['Base tribute', '基础贡金'],
  shopPrice: ['Shop price', '商店价格'],
  needBoth: ['Select at least one Normal and one Boss.', '至少选择一张普通战斗与一张首领牌。'],
  needNormal: ['Select at least one Normal.', '至少选择一张普通战斗牌。'],
  needBoss: ['Select at least one Boss.', '至少选择一张首领牌。'],
  quiet: ['Event stops become Quiet passage.', '事件站将是平静路段。'],
  move: ['Quiet passage', '平静路段'],
  layers: ['Encounter Pool: who you meet. Card Lab: what cards you test.', '遭遇池决定遇见谁，试牌设置决定测试哪些牌'],
  readOnly: ['Selected printings only. This list does not show the deal or reveal doors.', '仅列所选印次，不显示发牌或门后内容。'],
  empty: ['None selected', '未选择'],
  mixStop: [n => `Mix · Stop ${n}/11`, n => `混池 · 第 ${n}/11 站`],
  startingJob: ['Starting job', '起始职业'],
  mix: ['Mix job cards', '跨职混池'],
  lootJobs: ['Jobs in the loot pool', '混池职业'],
  includeLocal: ['Include local/world cards', '包含本地/世界卡'],
  needJob: ['Select at least one job for mixed loot.', '跨职混池至少要选择一个职业。'],
  on: ['On', '开'], off: ['Off', '关'],
  stop: [n => `Sandbox · Stop ${n}/11`, n => `沙盘 · 第 ${n}/11 站`],
};
export const sandboxLanguage = locale => locale === 'zh' ? 'zh-CN' : 'en';
// Only these kind/id pairs use worlds-copy instead of an authored name.
const endpointKinds = {
  colossus: 'character', sovereign: 'character', 'crown-anvil': 'object', 'prism-socket': 'object',
};
const endpointFallback = {
  character: ['Guardian', '守关者'], object: ['Delivery point', '交付处'], destination: ['Destination', '目的地'],
};

function endpointText(value, lang, id) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text === id || /^(null|undefined|\[object .+\])$/i.test(text)) return null;
  if (/^[a-z][a-zA-Z0-9]*(?:[-_.:/][a-zA-Z0-9]+)*$/.test(text)) return null;
  const chinese = /\p{Script=Han}/u.test(text);
  if (lang === 'zh' ? !chinese : chinese || !/\p{Script=Latin}/u.test(text)) return null;
  return text;
}

export function endpointTargetName(target, locale) {
  const zh = locale === 'zh' || locale === 'zh-CN', lang = zh ? 'zh' : 'en';
  const { entityKind: kind, id, name } = target ?? {};
  const role = kind === 'character' || kind === 'object' ? kind : 'destination';
  const fallback = endpointFallback[role][zh ? 1 : 0];
  if (role === 'destination') return fallback;
  if (typeof id === 'string' && Object.hasOwn(endpointKinds, id)) {
    if (endpointKinds[id] !== kind) return fallback;
    const translated = endpointText(worldsTranslator(lang)(id), lang, id);
    if (translated) return translated;
  }
  const candidates = zh ? [name?.['zh-CN'], name?.zh, target.nameZh, target['zh-CN'], name] :
    [name?.en, target.nameEn, target.en, name];
  for (const candidate of candidates) {
    const text = endpointText(candidate, lang, id);
    if (text) return text;
  }
  return fallback;
}

// Single import point for origin labels; implementation lives in sandbox-source.
export { formatSourceLine, sourceLabel } from './sandbox-source.js';

export const sandboxText = (value, locale) => value?.[sandboxLanguage(locale)];
export const sandboxName = (def, locale) => sandboxText(def?.name, locale) ??
  (locale === 'zh' ? def?.nameZh ?? def?.['zh-CN'] : null) ?? def?.name;
export const sandboxTranslator = locale => (key, ...args) => {
  const value = copy[key][locale === 'zh' ? 1 : 0];
  return typeof value === 'function' ? value(...args) : value;
};
