import { composePacks } from '../engine/floor-pack-deal.js';
import { eraDistrictSlots } from '../engine/world-era.js';
import { ERA_ROWS, ERA_RULES } from '../worlds/era-rules.js';
import { FLOOR_CARD_LISTS, floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';
import { TOWER_DEPTHS } from '../worlds/tower-catalog.js';
import { esc } from './components/primitives.js';

const local = (locale, en, zh) => locale === 'zh' ? zh : en;
export const floorPackTitle = locale => local(locale, 'Floor Pack', '本层卡池');
export const floorPackButton = locale => `<button type="button" data-control="floor-pack" data-testid="floor-pack" aria-haspopup="dialog">${floorPackTitle(locale)}</button>`;
export const packBadge = ({ floor, star }) => `F${floor}-${star}★`;
export function printingBadge(printing) {
  if (!printing) return '';
  const { sourcePackId, depthId, star } = printing.source;
  const floor = TOWER_DEPTHS[depthId]?.floor ?? floorCardPack(sourcePackId).floor;
  return star == null ? `F${floor}` : packBadge({ floor, star });
}
export const sourceBadge = id => id ? `<span class="floor-pack-badge">${packBadge(floorCardPack(id))}</span>` : '';
export const packTitle = (pack, locale) => pack.title[local(locale, 'en', 'zh-CN')];
export const packCounts = pack => Object.keys(FLOOR_CARD_LISTS).map(key => pack?.[key]?.length ?? 0);
export const countLine = (counts, locale) => local(locale, ['Combat', 'Elite', 'Event', 'Boss'], ['战斗', '精英', '事件', '首领'])
  .map((name, i) => `${name} ${counts[i]}`).join(' · ');

// Only topology and counts cross this view boundary. In particular, no deal,
// stock, RNG, encounter, or door content is needed to describe the remaining route.
export function storyPackInfo(state, vm) {
  if (state?.mode !== 'eras' || vm.stars == null) return {};
  const id = storyPackId(vm.world, vm.stars);
  const { scene } = state;
  const visit = state.visits[scene.visit];
  const layout = floorCardPack(id).layout;
  if (layout !== 'climb11') return { ids: [id], services: layout === 'district4' ?
    eraDistrictSlots(state).filter(slot => !slot.used).length : Number(!visit?.rows.length) };
  const from = vm.node ? vm.node.r + Number(scene.kind === 'reward') : (visit?.rows.at(-1)?.r ?? 0) + 1;
  return { ids: [id], from };
}

export function floorPackMarkup(locale, { ids = [], from = 1, services } = {}) {
  const l = (en, zh) => local(locale, en, zh);
  if (!ids.length) return `<p>${l('No active Floor Pack in this scene.', '当前场景没有启用的楼层卡池。')}</p>`;
  const composed = ids.length === 1 ? composePacks(ids, ERA_RULES) : composePacks(ids);
  const { worldCardIds, ordinaryRelicIds } = composed.rewardPool;
  const remaining = ERA_ROWS.slice(from - 1);
  const count = (type, size) => remaining.filter(row => row.length === size && row.includes(type)).length;
  const slots = services != null ? [[l('Peaceful services', '和平服务'), services]] : [
    [l('Guaranteed normals', '必经普通战斗'), count('normal', 1)],
    [l('Normal / Elite forks (choose one)', '普通 / 精英岔路（二选一）'), count('elite', 2)],
    [l('? visits (choose one door each)', '? 事件（每站选一扇门）'), count('event', 2)],
    [l('Shop', '商店'), count('shop', 1)], [l('Rests', '休息'), count('rest', 1)], [l('Endpoint', '终点'), count('endpoint', 1)],
  ];
  return `<div class="floor-pack-summary">
    <ul>${ids.map(id => `<li>${sourceBadge(id)} ${esc(packTitle(floorCardPack(id), locale))}</li>`).join('')}</ul>
    <h3>${l('Available cards', '可用卡牌')}</h3><p>${countLine(packCounts(composed), locale)}</p>
    <h3>${l('Reward pool', '奖励池')}</h3><p>${l(`World cards ${worldCardIds.length} · Ordinary relics ${ordinaryRelicIds.length}`,
      `世界卡牌 ${worldCardIds.length} · 普通遗物 ${ordinaryRelicIds.length}`)}</p>
    <h3>${l('Remaining route slots', '剩余路线站点')}</h3>
    <dl>${slots.map(([name, n]) => `<div><dt>${name}</dt><dd>${n}</dd></div>`).join('')}</dl></div>`;
}
