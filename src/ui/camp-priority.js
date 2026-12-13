import { HAMLET_TRACKS } from '../worlds/hamlet-rules.js';
import { trackEffect } from './hamlet-copy.js';
import { minigameReceiptText } from './minigame-view.js';

// Source-mode badge. Keep the catalog (and the Tavern host) out of camp.
export const CAMP_TAVERN_TABLE_COUNT = 3;

const decisions = {
  legacy: ['Continue legacy', '继续传承'],
  refit: ['Choose a refit', '选择整备'],
  letter: ['Read the letter', '阅读来信'],
  deploy: ['Deploy rewards', '部署奖励'],
  contract: ['Decide whether to sign', '决定签约'],
  reward: ['Claim rewards', '领取奖励'],
};
const scenes = {
  fight: ['Fight', '战斗'], shop: ['Shop', '商店'], event: ['Event', '事件'],
  rest: ['Campfire', '篝火'], map: ['Map', '地图'], junction: ['Junction', '岔路'],
  district: ['District', '街区'], minigame: ['Minigame', '小游戏'],
  clear: ['Floor cleared', '通层结算'], endpoint: ['Endpoint', '终点'],
  revisit: ['Revisit', '重访'], camp: ['Camp', '营地'], reward: ['Rewards', '奖励'],
};
const outcomes = {
  defeat: ['Defeat', '战败'], deliver: ['Delivered', '交付完成'], 'duel-win': ['Duel won', '决斗胜利'],
  'safe-recall': ['Safe recall', '安全撤回'], 'emergency-recall': ['Emergency recall', '紧急撤回'],
  'peaceful-return': ['Peaceful return', '和平返回'],
};
const copy = (table, key, zh) => Object.hasOwn(table, key) ? table[key][zh ? 1 : 0] : '';
const join = (...parts) => parts.filter(Boolean).join(' · ');
const amount = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => amount(n) && n > 0;

// focused/custom/notice come from projectReturnsView after both keys were checked.
// Spoil IDs are opaque instance keys. Only H's verified, localized names can be shown.
function returnSummary(receipt, zh) {
  if (receipt?.focused) {
    if (!receipt.custom) return receipt.notice || '';
    return join(zh ? '沙盘结果 · 故事未改变' : 'Sandbox result · Story unchanged', receipt.custom.title);
  }
  const last = receipt?.lastReturn ?? receipt;
  if (!last || !Array.isArray(last.keptIds)) return '';
  const { principalReturned, earnedReturned, hpAfterAid, minigameReceipt } = last;
  const names = receipt.keptNames ?? {};
  const kept = [];
  for (const id of last.keptIds) {
    const name = Object.hasOwn(names, id) && names[id];
    if (typeof name === 'string' && name.trim() && name !== id) kept.push(name);
  }
  const unknown = last.keptIds.length - kept.length;
  if (unknown || !kept.length) kept.push(zh ? `${unknown} 件` : `${unknown} item${unknown === 1 ? '' : 's'}`);
  return join(zh ? '上次带回' : 'Last return', copy(outcomes, last.reason, zh),
    amount(principalReturned) && (zh ? `本金 ${principalReturned}G` : `Principal ${principalReturned}G`),
    amount(earnedReturned) && (zh ? `净带回 ${earnedReturned}G` : `Net earned ${earnedReturned}G`),
    (zh ? '留物 ' : 'Kept ') + kept.join(zh ? '、' : ', '),
    amount(hpAfterAid) && (zh ? `救助后生命 ${hpAfterAid}` : `HP after aid ${hpAfterAid}`),
    minigameReceipt && minigameReceiptText(minigameReceipt, zh ? 'zh' : 'en'));
}

// H supplies quotes in building/track order. Arc adds the current public choice
// (explicit null if missing). Only native legacy quotes omit the choice property.
function upgradeSuggestion(tracks, treasury, zh) {
  if (!amount(treasury)) return null;
  let best, gap;
  for (const quote of tracks) {
    const { trackId, buildingId, cost, fromLevel, toLevel, choice } = quote;
    if (!Object.hasOwn(HAMLET_TRACKS, trackId)) continue;
    const track = HAMLET_TRACKS[trackId];
    if (track.buildingId !== buildingId || !amount(fromLevel) || toLevel !== fromLevel + 1 ||
        toLevel >= track.levels.length || !positive(cost)) continue;
    const arc = Object.hasOwn(quote, 'choice');
    if (arc && (choice?.key !== `upgrade-track/${trackId}/-` || choice.cost?.gold !== cost)) continue;
    const reason = quote.reasonKey ?? quote.reason;
    if (quote.allowed === true && !reason && (!arc || choice.enabled === true) &&
        cost <= treasury && quote.remainingTreasury === treasury - cost) {
      if (!best || cost < best.cost) best = quote;
    } else if (quote.allowed === false && reason === 'notEnoughGold' && cost > treasury &&
        (!arc || (choice.enabled === false && choice.reasonKey === reason))) {
      if (!gap || cost < gap.cost) gap = quote;
    }
  }
  if (!best && !gap) return null;
  const { trackId, buildingId, cost, fromLevel, toLevel, remainingTreasury } = best ?? gap;
  const name = HAMLET_TRACKS[trackId].name[zh ? 'zh-CN' : 'en'];
  const effect = level => trackEffect(trackId, level, zh ? 'zh' : 'en');
  const before = effect(fromLevel), after = effect(toLevel);
  const shortfall = best ? 0 : cost - treasury;
  const balance = best ? (zh ? `余款 ${remainingTreasury}G` : `${remainingTreasury}G left`) :
    (zh ? `还差 ${shortfall}G` : `${shortfall}G short`);
  return {
    kind: best ? 'upgrade' : 'shortfall', buildingId, trackId, before, after, cost, shortfall,
    remainingTreasury: best ? remainingTreasury : null,
    label: zh ? `查看${name}升级 · ${cost}G` : `View ${name} upgrade · ${cost}G`,
    detail: join(`${before} → ${after}`, balance),
  };
}

// phase = { scene, pending, sceneLabel? } from verified public state. location
// contains display numbers, never a depth ID. next is a reachable localized
// { kind: 'goal' | 'memory', label, detail } supplied by the host.
export function campPriority({ identity, unavailable, jobLabel, location, phase, paused,
  receipt, treasury, tracks = [], next, locale } = {}) {
  const zh = locale === 'zh-CN' || locale === 'zh';
  const recovery = unavailable || !['away', 'ready', 'no-traveler'].includes(identity);
  const returnLine = recovery || (identity === 'no-traveler' && !receipt?.focused) ? '' : returnSummary(receipt, zh);
  const hero = (kind, title, detail, control, href = null, reason = null, suggestion = null) => ({
    kind, title, detail, primary: { control, label: title, href },
    returnLine, suggestion, reason,
  });
  if (unavailable || identity === 'conflict') {
    return hero('recovery', zh ? '暂时无法读取 · 重试' : 'Temporarily unavailable · Retry', '',
      'reload-save', null, unavailable ? 'unavailable' : 'conflict');
  }
  if (recovery) {
    return hero('recovery', zh ? '恢复故事' : 'Recover Story', '', 'camp-recovery', null, 'recovery');
  }
  if (identity === 'no-traveler') {
    return hero('empty', zh ? '开始故事' : 'Start Story', '', 'start-story', '#start');
  }
  const { scene, pending, sceneLabel } = phase ?? {};
  const subtitle = sceneLabel || copy(scenes, scene, zh);
  const { floor, row } = location ?? {};
  const place = join(positive(floor) && `F${floor}`, jobLabel,
    positive(row) && (zh ? `第 ${row} 行` : `Row ${row}`));
  const decision = pending?.kind ?? (scene === 'reward' ? 'reward' : null);
  const action = copy(decisions, decision, zh);
  if (action) return hero('pending', action, join(place, subtitle), 'resume-story', null, decision);
  if (identity === 'away' || pending) {
    const target = positive(floor) || positive(row) ? place : subtitle;
    const title = target ? (zh ? `继续 ${target}` : `Continue ${target}`) :
      (zh ? '继续上次冒险' : 'Continue adventure');
    const detail = target === place ? subtitle : jobLabel;
    return hero(paused ? 'paused' : 'active', title, join(paused && (zh ? '已暂停' : 'Paused'), detail), 'resume-story');
  }
  const fallback = next?.label && ['goal', 'memory'].includes(next.kind) ?
    { kind: next.kind, label: next.label, detail: next.detail || '' } :
    { kind: 'goal', label: zh ? '查看可选路线' : 'Explore available routes', detail: '' };
  const suggestion = upgradeSuggestion(tracks, treasury, zh) ?? fallback;
  return hero('idle', zh ? '选择下一程' : 'Choose a route', jobLabel || '', 'camp-portal', '#portal/chronicle', null, suggestion);
}
