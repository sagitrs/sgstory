// Pure presentation projections for minigame results and Tavern badges.
// Nothing here reads storage, the DOM, time or randomness: every fact comes
// from the public receipt, the supplied ledger row and the frozen printing.
import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2 } from '../engine/dwarven-vein-dig.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { CUP_XP, KILN_CUP_DUEL_V2 as CUP, PANTHEON_PAIRS, cupTier } from '../engine/pantheon-cup-duel.js';
import { deepFreeze } from '../engine/types.js';

const HOSTS = Object.freeze(['story', 'tavern', 'sandbox']);
const LOCALES = Object.freeze(['zh-CN', 'zh', 'en']);
const isZh = locale => locale === 'zh-CN' || locale === 'zh';
const t = (locale, zh, en) => isZh(locale) ? zh : en;
const local = (value, locale) => value ? (isZh(locale) ? value['zh-CN'] : value.en) : null;
const signed = value => value >= 0 ? `+${value}` : String(value);

const pairById = new Map(PANTHEON_PAIRS.map(pair => [pair.id, pair]));
const faceName = (id, locale) => local(pairById.get(id)?.drink, locale) ?? String(id);
const named = (ids, locale) => ids.map(id => faceName(id, locale)).join(isZh(locale) ? '、' : ', ');

const DEPTHS = Object.freeze({
  'tower:23': { floor: 'F23', site: ['炉冠', 'Kiln Crown'] },
  'tower:21': { floor: 'F21', site: ['炉口', 'Kiln Mouth'] },
  'tower:22': { floor: 'F22', site: ['炉腹', 'Kiln Belly'] },
});
const GAME_DEPTH = Object.freeze({
  [FORGE_OVERHEAT]: 'tower:23', [KILN_CUP_DUEL]: 'tower:21', [CUP]: 'tower:21',
  [DWARVEN_VEIN_DIG]: 'tower:22', [DWARVEN_VEIN_DIG_V2]: 'tower:22',
});
const OUTCOMES = Object.freeze({
  win: ['胜利', 'Victory'], draw: ['平局', 'Draw'], passout: ['醉倒', 'Passed out'],
  'points-loss': ['点负', 'Points loss'], forfeit: ['放弃', 'Forfeited'],
  perfect: ['完美', 'Perfect'], tempered: ['回火', 'Tempered'], rough: ['粗坯', 'Rough'],
  unbaked: ['欠火', 'Unbaked'], overheat: ['过热', 'Overheat'],
  'gold-vein': ['金脉', 'Gold vein'], 'minor-ore': ['贫矿', 'Minor ore'],
});
const outcomeLabel = (outcome, locale) => {
  const known = OUTCOMES[outcome];
  return known ? t(locale, known[0], known[1]) : String(outcome);
};

function originOf(printing, gameId, locale) {
  const depthId = printing?.source?.depthId ?? GAME_DEPTH[gameId] ?? null;
  const depth = depthId ? DEPTHS[depthId] ?? null : null;
  return deepFreeze({
    printingId: printing?.id ?? null,
    title: local(printing?.title, locale),
    sourceTitle: local(printing?.sourceTitle, locale),
    sourcePackId: printing?.source?.sourcePackId ?? null,
    depthId,
    floor: depth?.floor ?? null,
    site: depth ? t(locale, depth.site[0], depth.site[1]) : null,
    label: depth ? `${depth.floor} ${t(locale, depth.site[0], depth.site[1])}` : local(printing?.sourceTitle, locale),
  });
}

function tierSummary(tier) {
  return { level: tier.level, playerMaxTipsy: tier.playerMaxTipsy, handCap: tier.handCap };
}

// XP is a v2-cup fact only. Five-cup, Forge and Dig ledgers carry none.
function xpSection({ host, receipt, ledger, locale }) {
  if (!receipt || receipt.gameId !== CUP) return null;
  const row = ledger?.[CUP] ?? null;
  const xpStart = Number.isInteger(receipt.xpStart) ? receipt.xpStart : row?.toleranceXP ?? 0;
  const pending = receipt.outcome == null;
  const forfeit = receipt.outcome === 'forfeit';
  const sandbox = host === 'sandbox';
  // Forfeit never moves XP; pending has not settled yet; sandbox never accumulates.
  const settledEnd = Number.isInteger(receipt.xpEnd) ? receipt.xpEnd
    : xpStart + (Number.isInteger(receipt.xpGain) ? receipt.xpGain : 0);
  const xpEnd = sandbox ? 0 : pending || forfeit ? xpStart : settledEnd;
  const gain = sandbox || pending || forfeit ? 0 : xpEnd - xpStart;
  const potentialGain = pending && !sandbox ? Math.min(100 - xpStart, receipt.playerTipsy ?? 0) : null;
  const before = cupTier(sandbox ? 0 : xpStart), after = cupTier(sandbox ? 0 : xpEnd);
  const nextThreshold = after.nextXP;
  const toNext = nextThreshold == null ? null : nextThreshold - xpEnd;
  const status = sandbox ? 'sandbox' : pending ? 'pending' : forfeit ? 'forfeit' : 'settled';

  const unlocks = [];
  let prior = before;
  if (!sandbox && !pending && !forfeit) {
    for (let level = before.level + 1; level <= after.level; level++) {
      const tier = cupTier(CUP_XP[level]);
      if (tier.playerMaxTipsy > prior.playerMaxTipsy) unlocks.push({
        type: 'max-tipsy', amount: tier.playerMaxTipsy - prior.playerMaxTipsy, value: tier.playerMaxTipsy,
        note: t(locale, '下桌生效', 'Takes effect next table'),
      });
      if (tier.handCap > prior.handCap) unlocks.push({
        type: 'hand-cap', amount: tier.handCap - prior.handCap, value: tier.handCap,
        note: t(locale, '下桌生效', 'Takes effect next table'),
      });
      prior = tier;
    }
  }

  const lines = [];
  if (sandbox) {
    lines.push(t(locale, '沙盘 · 经验不累计：0 / 0 / 0', 'Sandbox · XP does not accumulate: 0 / 0 / 0'));
  } else if (pending) {
    lines.push(t(locale, `待领：经验 ${xpStart} → ${xpStart + potentialGain}（+${potentialGain}）`,
      `Pending: XP ${xpStart} → ${xpStart + potentialGain} (+${potentialGain})`));
    const lost = t(locale, `放弃则失去 ${potentialGain} 经验`, `Abandoning forfeits ${potentialGain} XP`);
    lines.push(receipt.gold ? `${lost}${t(locale, `与 ${receipt.gold} 模拟金币`, ` and ${receipt.gold} practice gold`)}` : lost);
  } else if (forfeit) {
    lines.push(t(locale, `放弃 · 经验 ${xpStart}（+0）`, `Forfeit · XP ${xpStart} (+0)`));
  } else {
    lines.push(t(locale, `经验 ${xpStart} → ${xpEnd}（+${gain}）`, `XP ${xpStart} → ${xpEnd} (+${gain})`));
    lines.push(toNext == null ? t(locale, '满级', 'Max level')
      : t(locale, `距 Lv${after.level + 1} 还差 ${toNext}`, `${toNext} to Lv${after.level + 1}`));
  }
  for (const unlock of unlocks) {
    const label = unlock.type === 'max-tipsy' ? t(locale, '上限', 'max') : t(locale, '手牌', 'hand');
    lines.push(t(locale, `下桌生效：${label} +${unlock.amount} → ${unlock.value}`,
      `Takes effect next table: ${label} +${unlock.amount} → ${unlock.value}`));
  }

  return deepFreeze({
    gameId: CUP, status, xpStart, xpEnd, gain, ...(pending && { potentialGain }),
    tierBefore: tierSummary(before), tierAfter: tierSummary(after),
    level: after.level, nextThreshold, toNext, maxLevel: nextThreshold == null,
    unlocks, lines,
  });
}

function cupLast(last, receipt, locale) {
  const { round, faces, mine, opponent, smashed, tax, transfer, saved, received = [], discarded = [] } = last;
  const lines = [];
  lines.push(t(locale, `第 ${round} 轮 · ${last.playerTipsy} : ${last.keeperTipsy}`,
    `Round ${round} · ${last.playerTipsy} : ${last.keeperTipsy}`));
  if (faces?.length) lines.push(t(locale, '杯面：', 'Cups: ') + faces
    .map(face => `${faceName(face.id, locale)} ${signed(face.value)}`).join('、'));
  const slots = Array.isArray(mine) ? mine : (faces ?? []).map((_, slot) => slot).filter(slot => slot !== opponent);
  const drinker = slots.map(slot => ({ face: faces[slot], slot })).filter(({ face }) => face);
  if (drinker.length) lines.push(t(locale, '自饮：', 'You drank: ') + drinker
    .map(({ face }) => `${faceName(face.id, locale)} ${signed(face.value)}`).join('、'));
  if (faces && opponent != null && faces[opponent]) lines.push(t(locale, '司炉人饮：', 'Keeper drank: ') +
    `${faceName(faces[opponent].id, locale)} ${signed(faces[opponent].value)}`);
  if (smashed != null) lines.push(t(locale, `战车粉碎第 ${smashed + 1} 杯`, `Chariot smashed cup ${smashed + 1}`));
  if (tax) lines.push(t(locale, `税 +${tax}`, `Tax +${tax}`));
  if (transfer) lines.push(t(locale, `转赠 ${transfer}`, `Transfer ${transfer}`));
  if (saved) lines.push(t(locale, '守杯救回 12', 'Ward saved the Keeper at 12'));
  if (received.length) lines.push(t(locale, '获得：', 'Received: ') + named(received, locale));
  if (discarded.length) lines.push(t(locale, '弃置：', 'Discarded: ') + named(discarded, locale));
  const overkill = Math.max(0, last.keeperTipsy - 15);
  if (overkill > 0) lines.push(t(locale, `司炉人超限 ${overkill}`, `Keeper over limit by ${overkill}`));
  const maxTipsy = 13 + 2 * cupTier(Number.isInteger(receipt.xpStart) ? receipt.xpStart : 0).level;
  if (round === 9 && last.playerTipsy < maxTipsy && last.keeperTipsy < 15) {
    const margin = (maxTipsy - last.playerTipsy) - (15 - last.keeperTipsy);
    const verdict = margin > 0 ? t(locale, '胜', 'win') : margin < 0 ? t(locale, '负', 'loss') : t(locale, '平', 'draw');
    lines.push(t(locale, `九轮比余量：${signed(margin)}（${verdict}）`, `Round-nine margin: ${signed(margin)} (${verdict})`));
  }
  if (receipt.outcome && receipt.outcome !== 'forfeit') {
    lines.push(t(locale, `结果：${outcomeLabel(receipt.outcome, locale)}`, `Result: ${outcomeLabel(receipt.outcome, locale)}`));
  }
  return lines;
}

function lastSection({ receipt, locale }) {
  // Clone so freezing the projection never freezes a caller-owned receipt.
  const last = receipt?.last ? structuredClone(receipt.last) : null;
  if (!last) {
    // A forfeit may end before any decisive toast; Dig never records one.
    const lines = receipt?.outcome === 'forfeit'
      ? [t(locale, '放弃本桌：没有可复述的终局事实。', 'Forfeited: there is no decisive final fact to report.')]
      : receipt?.outcome ? forgeOrDigLast({}, receipt, locale)
        : [t(locale, '尚无已确认的终局事实。', 'No confirmed final fact yet.')];
    return deepFreeze({ last: null, outcome: receipt?.outcome ?? null, lines });
  }
  const lines = receipt?.gameId === CUP && Array.isArray(last.faces)
    ? cupLast(last, receipt, locale)
    : forgeOrDigLast(last, receipt, locale);
  if (receipt?.outcome === 'forfeit') {
    lines.push(t(locale, '本桌放弃，仅复述已公开事实。', 'Table forfeited; only public facts are repeated.'));
  }
  return deepFreeze({ last, outcome: receipt?.outcome ?? null, lines });
}

function forgeOrDigLast(last, receipt, locale) {
  const lines = [];
  if (receipt?.outcome) lines.push(t(locale, `结果：${outcomeLabel(receipt.outcome, locale)}`,
    `Result: ${outcomeLabel(receipt.outcome, locale)}`));
  const temperature = Number.isInteger(last.temperature) ? last.temperature : receipt?.temperature;
  if (Number.isInteger(temperature)) lines.push(t(locale, `出炉 ${temperature}°`, `Finished at ${temperature}°`));
  if (receipt?.gold) lines.push(t(locale, `金币 ${receipt.gold}`, `Gold ${receipt.gold}`));
  return lines;
}

function prizeSection({ host, receipt, retry, locale }) {
  const practice = host === 'tavern';
  const pending = receipt == null || receipt.outcome == null;
  const gold = receipt?.gold ?? 0;
  const card = receipt?.cardId ?? receipt?.offeredCardId ?? null;
  const curse = receipt?.curse ?? null;
  const lines = [];
  if (pending) {
    lines.push(t(locale, '待领：奖品尚未结算。', 'Pending: the prize is not yet settled.'));
    lines.push(t(locale, '放弃将失去本桌奖励。', 'Abandoning forfeits this table’s reward.'));
  } else if (practice) {
    lines.push(receipt?.outcome === 'forfeit'
      ? t(locale, '放弃：无模拟金币。', 'Forfeited: no practice gold.')
      : t(locale, `模拟 · 模拟金币 ${gold}`, `Practice · ${gold} simulated gold`));
    lines.push(t(locale, '不写入真实钱包、牌组或诅咒。', 'No real wallet, deck or curse changes.'));
  } else if (receipt?.outcome === 'forfeit') {
    lines.push(t(locale, '放弃：没有真实奖励。', 'Forfeited: no real rewards.'));
  } else {
    if (gold) lines.push(t(locale, `金币 +${gold}`, `Gold +${gold}`));
    if (card) lines.push(t(locale, `职业牌：${card}`, `Class card: ${card}`));
    if (curse) lines.push(t(locale, '获得诅咒：宿醉', 'Gained curse: Hungover'));
    if (!gold && !card && !curse) lines.push(t(locale, '没有奖品。', 'No prize.'));
  }
  if (retry) lines.push(t(locale, '复盘 · 不计分（实际保留 0）', 'Replay · Unscored (0 kept)'));
  return deepFreeze({
    practice, pending, real: !practice && !retry && !pending && receipt?.outcome !== 'forfeit',
    kept: !practice && !retry && !pending && receipt?.outcome !== 'forfeit' ? gold : 0,
    gold, offeredCardId: card, curse, retry: Boolean(retry), lines,
  });
}

function detailsSection({ host, gameId, printing, locale }) {
  const tavern = host === 'tavern';
  return deepFreeze({
    origin: originOf(printing, gameId, locale),
    actions: {
      replayLast: tavern, playAgain: tavern, retryLast: tavern,
      returnToStory: host === 'story', leaveSandbox: host === 'sandbox',
    },
  });
}

export function tableResult({ host, receipt = null, ledger = null, printing = null, locale = 'en', retry = false }) {
  if (!HOSTS.includes(host)) throw new TypeError('Invalid table host');
  if (!LOCALES.includes(locale)) throw new TypeError('Invalid table locale');
  if (receipt !== null && (typeof receipt !== 'object' || Array.isArray(receipt))) throw new TypeError('Invalid table receipt');
  if (receipt?.gameId != null && typeof receipt.gameId !== 'string') throw new TypeError('Invalid table receipt');
  const gameId = receipt?.gameId ?? null;
  return deepFreeze({
    host, locale, gameId, retry: Boolean(retry),
    last: lastSection({ receipt, locale }),
    xp: xpSection({ host, receipt, ledger, locale }),
    prize: prizeSection({ host, receipt, retry, locale }),
    details: detailsSection({ host, gameId, printing, locale }),
  });
}

const zeroRow = () => ({ played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0,
  bests: { bestGold: null, bestTemp: null, bestOver: null } });
const goldFormat = (value, locale) => value == null ? '—' : t(locale, `${value} 金`, `${value}G`);
const tempFormat = value => value == null ? '—' : `${value}°`;
const overFormat = value => value == null ? '—' : `+${value}`;

// Badges read the Tavern ledger only. Story saves are never inspected.
export function tavernBadgesProjection({ ledger, last = null, printings = [], locale = 'en' }) {
  if (!LOCALES.includes(locale)) throw new TypeError('Invalid table locale');
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) throw new TypeError('Invalid Tavern ledger');
  const byGameId = new Map(printings.filter(Boolean).map(printing => [printing.gameId, printing]));
  const rows = [];
  for (const [gameId, order] of [[FORGE_OVERHEAT, 1], [CUP, 2], [DWARVEN_VEIN_DIG_V2, 3]]) {
    const row = ledger[gameId]?.bests ? ledger[gameId] : zeroRow();
    const printing = byGameId.get(gameId) ?? null;
    const metrics = {
      bestGold: { value: row.bests.bestGold ?? null, display: goldFormat(row.bests.bestGold, locale) },
      ...(gameId === FORGE_OVERHEAT && { bestTemp: { value: row.bests.bestTemp ?? null, display: tempFormat(row.bests.bestTemp) } }),
      ...(gameId === CUP && { bestOver: { value: row.bests.bestOver ?? null, display: overFormat(row.bests.bestOver) } }),
    };
    rows.push(deepFreeze({
      gameId, order, title: local(printing?.title, locale),
      origin: originOf(printing, gameId, locale),
      counts: { played: row.played, finished: row.finished, abandoned: row.abandoned, wins: row.wins, perfects: row.perfects },
      medals: {
        firstFinished: row.finished > 0, firstWin: row.wins > 0, perfect: row.perfects > 0,
        perfects: row.perfects,
      },
      bests: metrics,
    }));
  }
  let retry = null;
  if (last && typeof last.gameId === 'string') {
    const printing = byGameId.get(last.gameId) ?? null;
    retry = deepFreeze({
      gameId: last.gameId, tableId: last.tableId ?? null, seed: last.seed ?? null,
      title: local(printing?.title, locale),
      label: t(locale, '重试该桌', 'Retry this table'),
    });
  }
  return deepFreeze({ tables: rows, last: retry });
}
