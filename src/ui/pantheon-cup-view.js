import { KILN_CUP_DUEL_V2, PANTHEON_PAIRS, PANTHEON_TRIALS, cupTier, pantheonCupDuel } from '../engine/pantheon-cup-duel.js';
import { button, esc } from './components/primitives.js';
import { formatCardRules } from './viewmodel.js';
import { minigameControl } from './minigame-view.js';
import { worldCopy } from './i18n.js';

const copy = {
  title: ['Pantheon Cup Duel', '诸神酒桌 · 塔罗酒诡'], enter: ['Join the duel', '入席斗酒'], start: ['Start duel', '开桌'],
  intro: ['Shuffle three brews. Play Tarot and outlast the Keeper.', '洗乱三杯神酿，巧用塔罗，撑到司炉人醉倒。'],
  loss: ['Leaving forfeits unclaimed prizes and all XP for this table.', '离桌将放弃未领奖品和本桌全部经验。'],
  rules: ['Rules', '规则'], settings: ['Settings', '设置'], recall: ['Recall', '召回'], leave: ['Leave', '离桌'],
  again: ['Play again', '再试一桌'], picker: ['Return to picker', '返回选池'],
  player: ['Traveler', '旅人'], keeper: ['Keeper', '司炉人'], tipsy: ['Tipsy', '醉意'], tolerance: ['Tolerance', '酒量'],
  menu: ['Round menu · order shuffled', '本轮酒单 · 顺序已打乱'], tray: ['Round menu', '本轮酒单'],
  reroll: ['Redraw once', '免费换盘一次'], lock: ['Lock & shuffle', '锁定洗杯'], used: ['Redraw used', '已换盘'],
  play: ['Play Tarot or select a cup', '出塔罗或选杯自饮'], pick: ['Pick a cup to drink', '选一杯自饮'],
  dionysus: ['Pick two cups for yourself', '选自己喝的两杯'], ares: ['Pick a cup to smash', '选要砸的一杯'],
  cupid: ['Pick your drink · send gains', '选自己喝的杯 · 正值转赠'],
  cancel: ['Cancel', '取消'], confirm: ['Toast', '干杯'], cast: ['Play card', '打出'], smash: ['Smash', '砸杯'],
  recap: ['Recap', '回顾'], discard: ['Discarded', '弃牌'], unknown: ['Covered cup', '暗杯'],
  win: ['Victory', '获胜'], draw: ['Draw', '平局'], 'points-loss': ['Lost on points', '点数落败'],
  passout: ['Passed out', '醉倒'], forfeit: ['Forfeited', '已离桌'], overkill: ['Overkill', '超醉'],
  prize: ['Class Card', '职业牌'], hungover: ['Hungover', '醉酒'],
  reverse: ['Reverse · Keeper drinks −|Δ| before gifts', '逆饮 · 司炉人先喝 −|Δ| 再收转赠'],
  fog: ['Fog · all thresholds +2', '迷雾 · 所有门槛 +2'],
  seal: ['Seal · only one card unlocked', '封手 · 仅保留一张可尝试打出'],
  toll: ['Toll · +1 Tipsy per card before play', '杯税 · 每次出牌前醉意 +1'],
  ward: ['Last Stand · 15–18 → 12 · 19+ Overkill pierces', '不倒 · 15–18 回落至 12 · 19 点超醉穿透'],
  saved: ['Last Stand triggered → 12', '不倒触发 → 12'], pierced: ['Last Stand pierced', '已穿透不倒'],
  idle: ['Last Stand inactive', '不倒未触发'],
};
const lang = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
const chinese = locale => lang(locale) === 'zh-CN';
export function pantheonText(key, locale) {
  return copy[key]?.[chinese(locale) ? 1 : 0];
}

const art = {
  hermes: 'M3 10h6L20 4v16L9 14H3z M7 14v5h4l-1-4 M16 7v10',
  dionysus: 'M2 5h8l-1 7q-3 4-6 0z M6 14v5m-3 0h6 M14 5h8l-1 7q-3 4-6 0z M18 14v5m-3 0h6',
  heracles: 'M5 5Q8 12 2 19Q11 14 5 5Z M12 2Q15 11 8 21Q19 13 12 2Z M19 4Q22 12 15 20Q26 13 19 4Z',
  cupid: 'M8 9C2 2-3 12 8 18C19 12 14 2 8 9Z M16 9C10 2 5 12 16 18C27 12 22 2 16 9Z',
  zeus: 'M12 2a10 10 0 1 0 .1 0 M12 5l2 5 5 .5-4 3.5 1 5-4-3-4 3 1-5-4-3.5 5-.5z',
  ares: 'M3 4h9L8 9l4 2-3 5Q4 15 3 4Z M16 4h5q-1 11-9 12l4-6-4-2z M12 16v5m-5 0h10',
  hecate: 'M15 2A10 10 0 1 0 22 16A10 10 0 0 1 15 2Z M18 5v6m-3-3h6',
};
function badge(id) {
  return `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${art[id]}"/></svg>`;
}
const pairs = Object.fromEntries(PANTHEON_PAIRS.map(p => [p.id, p]));
const effects = {
  hermes: ['Peek', '看一杯', 'Reveal one covered cup', '查验一杯暗杯'],
  dionysus: ['Take 2', '自饮二', 'Drink two, leave one to Keeper', '自饮两杯，余杯归司炉人'],
  heracles: ['×2', '×2', 'Double an unmarked cup, even if negative', '未标记杯翻倍，负值也翻倍'],
  cupid: ['Send', '转赠', 'Send positive gains, keep losses and card', '正值转赠，负值和牌归自己'],
  zeus: ['Sort', '排序', 'Reveal and sort by current value ↑', '明示并按现值升序排列'],
  ares: ['Smash', '砸杯', 'Smash one, skip drink and draw', '砸一杯，免饮且不补牌'],
  hecate: ['Cool', '降温', 'Set to −3, block further changes', '固定为 −3，禁止再次改值'],
};
const signed = n => n < 0 ? `−${-n}` : `+${n}`;
const line = value => `<p>${esc(value)}</p>`;
const dialog = 'aria-haspopup="dialog"';
const disabled = value => `aria-disabled="${value}"`;
const control = (gameId, suffix, content, attrs) => button(minigameControl(gameId, suffix), content, attrs);
function words(locale) {
  const zh = chinese(locale), t = key => pantheonText(key, locale);
  const name = id => pairs[id].tarot[lang(locale)];
  const short = id => zh ? name(id) : id === 'hermes' ? 'Judge' : name(id).replace(/^The /, '');
  const brew = id => pairs[id].drink[lang(locale)];
  const effect = id => effects[id][zh ? 3 : 2];
  const micro = id => effects[id][zh ? 1 : 0];
  return { zh, t, name, short, brew, effect, micro };
}

function mode(host, zh) {
  if (host?.kind === 'camp') return zh ? '营地练杯 · 只长酒量' : 'Camp practice · XP only';
  if (host?.kind === 'tavern' || host?.practice) return zh ? '酒馆练习 · 奖品仅模拟' : 'Tavern practice · simulated prizes';
  if (host?.kind === 'sandbox') return zh ? '沙盘试桌 · 固定 Lv0' : 'Sandbox · fixed Lv0';
  return '';
}

function prizeDetail(prize, locale) {
  const name = worldCopy(locale, prize) ?? prize.name;
  return `<h3>${esc(name)}</h3>` + line(formatCardRules(prize, [prize], locale));
}

export function pantheonRules(locale, { prize, host } = {}) {
  const { t, zh, brew, name, effect } = words(locale);
  const camp = host?.kind === 'camp';
  return `<section data-pantheon>${[mode(host, zh), t('intro'),
    zh ? '每轮可免费换盘一次。锁定后可出任意张牌，再选一杯。司炉人盲选余杯之一。双方同时结算，醉意最低为 0。' :
      'Redraw once for free. Shuffle, play any number of cards, then drink. The Keeper takes a random remaining cup. Resolve together, minimum 0 Tipsy.',
    zh ? '达到上限即倒，同倒为平。第 9 轮后比剩余点数，多者胜。喝到的酒给对应塔罗，下轮可用，满手先弃最早的牌。门槛不消耗醉意。' :
      'Reach your limit and you fall. Both fall means a draw. After round 9, more points left wins. Drinks grant Tarot for next round. Discard oldest first. Thresholds cost no Tipsy.',
    !camp && (zh ? '胜选公示职业牌或 12G，司炉人达 19 点独胜额外 +6G。平局 4G。' :
      'Win the offered class card or 12G. A solo win at 19+ Keeper Tipsy adds 6G either way. Draws pay 4G.'),
    !camp && !host?.practice && host?.kind !== 'tavern' && (zh ? '醉倒获得醉酒，两个不同战斗节点后清除。' : 'Passing out adds Hungover for two distinct combat nodes.'),
    host?.kind !== 'sandbox' && (zh ? '结算按最终醉意获得经验，累计上限 100。升级从下桌生效。' :
      'Earn XP equal to final Tipsy, up to 100 total. New limits apply next table.'),
    t('loss')].filter(Boolean).map(line).join('')}
    ${!camp && prize ? prizeDetail(prize, zh ? 'zh' : 'en') : ''}
    ${PANTHEON_PAIRS.map(({ id, value, min }) => `<p>${badge(id)} ${brew(id)} ${signed(value)} · <b>${name(id)} ≥${min}</b> · ${effect(id)}</p>`).join('')}
    ${line(zh ? '第 3、6、9 轮试炼，醉意 8 起双重。' : 'Trials in rounds 3, 6 and 9. Double at 8+ Tipsy.')}
    ${PANTHEON_TRIALS.map(id => line(t(id))).join('')}</section>`;
}

function ward(last, t) {
  return last?.trialIds.includes('ward') ? t(last.saved ? 'saved' : last.keeperTipsy >= 19 ? 'pierced' : 'idle') : '';
}
function resultText(result, t) {
  return [t(result.outcome), result.overkill && `${t('overkill')} +${result.keeperTipsy - 15}`, ward(result.last, t)].filter(Boolean).join(' · ');
}
function score(result, t) {
  return `${t('player')} ${result.playerTipsy}/${cupTier(result.xpStart).playerMaxTipsy} · ${t('keeper')} ${result.keeperTipsy}/15`;
}
export function pantheonReceiptText(receipt, locale, host) {
  const { zh, t } = words(locale);
  const { xpStart, xpGain, xpEnd, gold, cardId, curse } = receipt;
  const start = cupTier(xpStart), end = cupTier(xpEnd);
  const level = end.level > start.level ? (zh ?
    `升级 Lv${start.level} → Lv${end.level} · 下桌醉意上限 ${end.playerMaxTipsy} · 手牌上限 ${end.handCap}` :
    `Level up Lv${start.level} → Lv${end.level} · Next table: Max Tipsy ${end.playerMaxTipsy} · Hand Cap ${end.handCap}`) : '';
  return [mode(host, zh), resultText(receipt, t), score(receipt, t),
    `XP ${xpStart} → ${xpEnd} (+${xpGain})${xpEnd === 100 ? ' MAX' : ''}`, level,
    host?.kind !== 'camp' && cardId && t('prize'), host?.kind !== 'camp' && `${gold}G`, curse && t('hungover')].filter(Boolean).join(' · ');
}

function recap(last, locale) {
  const { zh, t, name, brew } = words(locale);
  return [`${t('player')} ${last.playerTipsy} · ${t('keeper')} ${last.keeperTipsy}`,
    ...last.trialIds.map(t), ward(last, t),
    ...last.faces.map(({ id, value }, i) => {
      const owner = last.mine.includes(i) ? 'player' : last.opponent === i ? 'keeper' : last.smashed === i ? 'smash' : null;
      return `${i + 1} · ${brew(id)} ${signed(value)} · ${name(id)} → ${owner ? t(owner) : '—'}`;
    }),
    last.tax && `${zh ? '杯税' : 'Toll'} +${last.tax}`, last.transfer && `${zh ? '转赠' : 'Sent'} +${last.transfer}`,
    last.discarded.length && `${t('discard')} · ${last.discarded.map(name).join(', ')}`].filter(Boolean).map(line).join('');
}

function reason(card, view, { zh, t }) {
  if (view.phase === 'pick') return zh ? '终式已打出，只能选杯' : 'Finisher played. Pick cups only.';
  if (card.why === 'threshold') {
    const deficit = card.min - view.playerTipsy;
    return zh ? `还差 ${deficit} 点醉意` : `Need ${deficit} more Tipsy`;
  }
  if (card.why === 'seal') return zh ? '封手锁定' : 'Locked by Seal';
  if (card.why === 'tax') return zh ? `杯税 +1 将达到上限 ${view.playerMaxTipsy}` : `Toll +1 would reach your limit of ${view.playerMaxTipsy}`;
  if (card.why === 'no-target') return zh ? '没有合法目标' : 'No eligible cup';
  if (view.phase === 'tray') return t('lock');
  return '';
}

function trialLines(view, { t, zh }) {
  const next = Math.ceil(view.round / 3) * 3;
  return view.trialIds.length ? view.trialIds.map(t) :
    [zh ? `第 ${next} 轮试炼 · 醉意 8 起双重` : `Round ${next} trial · double at 8+ Tipsy`];
}
function prompt(view, { t, zh, name, effect }, card, selected = []) {
  if (card) {
    const finish = ['ares', 'cupid', 'dionysus'].includes(card.id);
    const target = selected.length ? ` · ${zh ? '杯' : 'Cup'} ${selected[0] + 1}` : '';
    const next = finish ? (zh ? ' · 打出后立即选杯' : ' · Pick immediately after play') : target;
    return `${name(card.id)} · ${effect(card.id)}${next}`;
  }
  if (view.phase === 'tray') return view.last?.discarded.length ?
    `${t('discard')} · ${view.last.discarded.map(name).join(', ')}` : t('lock');
  if (view.phase === 'pick' && selected.length === 2) {
    return `${t('player')} ${selected.map(i => i + 1).join(' + ')} · ${t('keeper')} ${remaining(selected) + 1}`;
  }
  if (selected.length) return `${t(view.finisher ?? 'pick')} · ${selected[0] + 1}`;
  return t(view.finisher ?? view.phase);
}
const remaining = selected => [0, 1, 2].find(i => !selected.includes(i));

export function pantheonAnnouncement(view, locale) {
  const w = words(locale);
  return [score(view, w.t), ...(view.outcome ? [resultText(view, w.t)] :
    [...trialLines(view, w), prompt(view, w), ...view.cups.map(c => cupLabel(c, w))])].join(' · ');
}

function cupLabel({ slot, id, mark, value }, { brew, t, name }) {
  const modifier = mark === 'double' ? ' ×2' : mark === 'moon' ? ' −3' : '';
  return `${slot + 1} · ${id ? `${brew(id)} ${signed(pairs[id].value)} → ${signed(value)} · ${name(id)}` : t('unknown')}${modifier}`;
}
function cups(view, w, b) {
  const { brew, short } = w;
  if (view.phase === 'tray') return view.tray.map(id =>
    `<div>${badge(id)}<b>${brew(id)} ${signed(pairs[id].value)}</b>${short(id)}</div>`).join('');
  return view.cups.map(c => {
    const { slot, id, mark, value } = c;
    const face = id ? `${badge(id)}<b>${brew(id)}</b>${signed(pairs[id].value)} → ${signed(value)}<span>${short(id)}</span>` :
      '<strong>?</strong>';
    const modifier = mark === 'double' ? ' ×2' : mark === 'moon' ? ' −3' : '';
    return b(`cup-${slot}`, `<b>${slot + 1}${modifier}</b>${face}`,
      `data-cup-slot="${slot}" aria-label="${cupLabel(c, w)}" aria-pressed="false"`);
  }).join('');
}

function hand(view, w, b, cinema = false) {
  const { name, short, effect, micro, zh } = w;
  return Array.from({ length: cinema ? 5 : view.handCap }, (_, i) => {
    const card = view.hand[i];
    if (!card) return '<span aria-hidden="true"></span>';
    const { id, min } = card, why = reason(card, view, w);
    const label = [name(id), `≥${min}`, effect(id), why].filter(Boolean).join(' · ');
    if (cinema) {
      const playable = view.phase === 'play' && !why && !card.locked &&
        view.choices?.['mg-cup-card']?.some(choice => choice.startsWith(i + '-'));
      const glow = playable ? (min >= 4 ? ' data-playable="high"' : ' data-playable="low"') : '';
      const lock = why ? '<i class="clasp" aria-hidden="true"></i>' : '';
      return b(`tarot-${i}`, `<i class="back" data-tarot-art-slot="${i}" aria-hidden="true"></i><b>${short(id)}<em>${micro(id)}</em></b><span>≥${min}</span>${lock}`,
        `data-tarot-slot="${i}" data-locked="${!!why}"${card.why === 'seal' ? ' data-sealed' : ''}${glow} aria-pressed="false" aria-label="${label}" title="${label}"`);
    }
    return b(`tarot-${i}`, `${badge(id)}<b>${short(id)}</b><span>≥${min}</span>${micro(id)}${why ? zh ? ' · 锁' : ' · ×' : ''}`,
      `data-tarot-slot="${i}" aria-pressed="false" aria-label="${label}" title="${label}" data-locked="${!!why}"`);
  }).join('');
}

function meters(view, { t }) {
  const bar = (label, n, max) => `<div>${label} <b>${n}/${max}</b><meter aria-label="${label} · ${t('tipsy')}" max="${max}" value="${Math.min(n, max)}"></meter></div>`;
  const { playerTipsy, keeperTipsy, xpStart } = view;
  const { playerMaxTipsy } = cupTier(xpStart);
  return `<div class="scores" aria-live="polite">${bar(t('player'), playerTipsy, playerMaxTipsy)}${bar(t('keeper'), keeperTipsy, 15)}</div>
    ${tolerance(view, t)}`;
}

function tolerance({ xpStart, xpEnd = xpStart }, t) {
  const { nextXP, level } = cupTier(xpEnd);
  return `<div data-tolerance="${level}">${t('tolerance')} Lv${level}
      <progress aria-label="XP" max="${nextXP ?? 100}" value="${xpEnd}"></progress> XP ${xpEnd}${nextXP ? '/' + nextXP : ' MAX'}</div>`;
}

function keeperPose(k) {
  return k >= 15 ? 'ko' : k >= 10 ? 'reeling' : k >= 5 ? 'flushed' : 'calm';
}

function drunkTier(p, m) {
  return 100 * p >= 85 * m ? 3 : 100 * p >= 66 * m ? 2 : 100 * p >= 36 * m ? 1 : 0;
}

const banter = {
  calm: ['Your pick.', '你先挑。'], flushed: ['One more!', '再来一杯！'],
  reeling: ["Table's tilting.", '桌子在转。'], trial: ['My turn.', '轮到我了。'], ko: ['…', '……'],
};

function cinemaStage(data, { zh, t }, b, settings, terminal, soundOn) {
  const { playerTipsy, keeperTipsy, round } = data;
  const max = data.playerMaxTipsy ?? cupTier(data.xpStart).playerMaxTipsy;
  const tier = drunkTier(playerTipsy, max), pose = keeperPose(keeperTipsy);
  const trial = pose !== 'ko' && data.trialIds?.length;
  const risk = tier === 3 ? (zh ? '危险' : 'At risk') : tier === 2 ? (zh ? '酣醉' : 'Reeling') : '';
  const plaque = (side, n, limit, note) => `<div data-meter="${side}">${t(side)}<b>${n}/${limit}</b>
    <meter aria-label="${t(side)} · ${t('tipsy')}" max="${limit}" value="${Math.min(n, limit)}"></meter><small>${note}</small></div>`;
  const speaker = `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 9h4l5-4v14l-5-4H3Z"/><path d="${soundOn ? 'M16 9q3 3 0 6M19 6q6 6 0 12' : 'M4 3l16 18'}"/></svg>`;
  const sound = b('sound', speaker, `aria-label="${zh ? '酒桌声音' : 'Table sound'}" aria-pressed="${!!soundOn}"`);
  return `<main class="minigame-scene pantheon-scene" data-pantheon data-cinema data-drunk-tier="${tier}" data-keeper-pose="${pose}" data-testid="pantheon-${terminal ? 'receipt' : 'table'}">
    <div class="pantheon-bg" aria-hidden="true"></div>
    <header><h1>${zh ? '诸神酒桌' : t('title')}<small>${zh ? '第 ' + round + '/9 轮' : 'Round ' + round + '/9'}</small></h1>
      ${b('rules', t('rules'), dialog)}${sound}${settings}${terminal ? '' : b('leave', t('leave'), dialog)}</header>
    <div data-stage aria-live="polite">
      ${plaque('player', playerTipsy, max, risk)}
      <div class="seat" aria-hidden="true"><div class="pantheon-keeper-art" data-art-slot="keeper"></div>${trial ? '<i data-wax></i>' : ''}</div>
      ${plaque('keeper', keeperTipsy, 15, banter[trial ? 'trial' : pose][zh ? 1 : 0])}
    </div>${tolerance(data, t)}`;
}

function cinemaCups(view, w, b) {
  const tray = view.phase === 'tray';
  const slots = tray ? view.tray.map((id, slot) => ({ id, slot, value: pairs[id].value })) : view.cups;
  return slots.map(c => {
    const { slot, id, mark, value } = c;
    const modifier = mark === 'double' ? ' ×2' : mark === 'moon' ? ' −3' : '';
    const original = id && pairs[id].value !== value ? signed(pairs[id].value) + ' → ' : '';
    const face = id ? `<span>${w.brew(id)} · ${w.short(id)}<b>${original}${signed(value)}</b></span>` : '<strong>?</strong>';
    const hit = tray ? `<div>${face}</div>` : b(`cup-${slot}`, `<b>${slot + 1}${modifier}</b>${face}`,
      `data-cup-slot="${slot}" aria-label="${cupLabel(c, w)}" aria-pressed="false"`);
    return `<section><div class="pantheon-cup-art" data-art-box="${slot}" aria-hidden="true"></div>${hit}</section>`;
  }).join('');
}

export function pantheonMarkup(view, locale, { story = false, receipt, host, gameId = KILN_CUP_DUEL_V2 } = {}) {
  const w = words(locale), { zh, t, short, brew } = w;
  const b = (suffix, label, attrs) => control(gameId, suffix, label, attrs);
  const data = receipt ?? view, terminal = receipt || view.phase === 'terminal';
  const cinema = host?.kind === 'tavern' && host.cinema;
  const settings = host?.settings ?? (terminal && !cinema ? '' : story && host?.kind !== 'camp' ?
    button('hamlet-recall', t('recall'), dialog) : button('settings', '⚙', `aria-label="${t('settings')}" ${dialog}`));
  const header = cinema ? '' : `<header><h1>${t('title')} <small>${data.round}/9</small></h1>${b('rules', t('rules'), dialog)}${settings}
    ${terminal ? '' : b('leave', t('leave'), dialog)}</header>`;
  const review = data.last ? b('recap', t('recap'), dialog) : '';
  const open = cinema ? cinemaStage(data, w, b, settings, terminal, cinema.soundOn) :
    `<main class="minigame-scene" data-pantheon data-testid="pantheon-${terminal ? 'receipt' : 'table'}">${header}${meters(data, w)}`;
  if (terminal || view.phase === 'claim') {
    const summary = receipt ? pantheonReceiptText(receipt, locale, host) : resultText(data, t);
    const name = view?.prize && (worldCopy(zh ? 'zh' : 'en', view.prize) ?? view.prize.name);
    const actions = terminal ? b('again', t('again'), disabled(!!host?.againDisabled)) + b('picker', esc(host?.back ?? t('picker'))) :
      (view.prize ? b('claim', t('prize') + (view.overkill ? ' +6G' : ''), dialog) : '') +
      b('gold', view.overkill ? '12G + 6G = 18G' : '12G');
    return `${open}
      <section class="result" aria-live="polite"><h2>${t(data.outcome)}</h2>${line(summary)}
      ${!terminal ? line(mode(host, zh)) + (name ? line(name) : '') : ''}${review}</section><nav>${actions}</nav></main>`;
  }
  const tray = view.phase === 'tray';
  const context = cinema ? (zh ? '奖品仅模拟' : 'Simulated prizes') : mode(host ?? (!story ? { kind: 'sandbox' } : null), zh);
  const actions = tray ? b('reroll', t(view.rerolled ? 'used' : 'reroll'), disabled(view.rerolled)) + b('lock', t('lock')) :
    b('cancel', t('cancel'), disabled(true)) + b('confirm', t(view.finisher === 'ares' ? 'smash' : 'confirm'), disabled(true));
  const menu = cinema && !tray ? (zh ? '酒单 · 已洗乱' : 'Menu · shuffled') : t(tray ? 'tray' : 'menu');
  return `${open}
    <div data-trial>${trialLines(view, w).map(line).join('')}</div>
    <div class="menu"><div><b>${menu}</b><small>${context}</small></div>
      ${view.tray.map(id => `<span>${badge(id)}${brew(id)} ${signed(pairs[id].value)} · ${short(id)}</span>`).join('')}</div>
    <div class="cups">${cinema ? cinemaCups(view, w, b) : cups(view, w, b)}</div>
    <div class="feedback"><p aria-live="polite">${prompt(view, w)}</p>${review}${cinema ? '<i class="mini" aria-hidden="true"></i>' : ''}</div>
    <div class="tarot"${cinema ? ' data-rail' : ''}>${hand(view, w, b, cinema)}</div>
    <nav>${actions}</nav></main>`;
}

// A published view is replaced on every command. Never carry previews across publications.
const previews = new WeakMap();
const pending = new WeakSet();

function actionFor(view, card, selected) {
  if (card) return ['mg-cup-card', `${card.slot}-${selected[0] ?? 'x'}`];
  if (view.finisher === 'dionysus') return selected.length === 2 ? ['mg-cup-take', String(remaining(selected))] : null;
  return selected.length ? ['mg-cup-take', String(selected[0])] : null;
}

function paint(root, view, w, card, selected = []) {
  const { t } = w;
  const action = actionFor(view, card, selected);
  const ready = action && pantheonCupDuel.allows(view, action);
  const active = !!card || !!selected.length;
  if (active) previews.set(root, { view, revision: view.revision, words: w, card, selected });
  else previews.delete(root);
  for (const node of root.querySelectorAll('[data-tarot-slot]')) {
    node.setAttribute('aria-pressed', String(Number(node.dataset.tarotSlot) === card?.slot));
  }
  for (const node of root.querySelectorAll('[data-cup-slot]')) {
    const slot = Number(node.dataset.cupSlot);
    node.setAttribute('aria-pressed', String(selected.includes(slot)));
    node.setAttribute('aria-disabled', String(!!card && !view.choices['mg-cup-card'].includes(`${card.slot}-${slot}`)));
  }
  const mini = root.querySelector('.feedback .mini');
  if (mini) {
    if (card) mini.dataset.previewSlot = String(card.slot);
    else delete mini.dataset.previewSlot;
  }
  root.querySelector('.feedback p').textContent = prompt(view, w, card, selected);
  root.querySelector('[data-control="pantheon-cancel"]').setAttribute('aria-disabled', String(!active));
  const confirm = root.querySelector('[data-control="pantheon-confirm"]');
  confirm.setAttribute('aria-disabled', String(!ready));
  confirm.textContent = t(card ? 'cast' : view.finisher === 'ares' ? 'smash' : 'confirm');
}

function clearOutside(event) {
  const root = event.currentTarget, preview = previews.get(root);
  if (preview && !root.contains(event.relatedTarget)) paint(root, preview.view, preview.words);
}

export function handlePantheonControl(clicked, { view, receipt, locale, modal, sheet, submit, host, gameId = KILN_CUP_DUEL_V2 }) {
  const id = clicked.dataset.control, key = suffix => minigameControl(gameId, suffix);
  const w = words(locale), { t, name, effect } = w;
  if (!id.startsWith(key('')) || (!view && !receipt)) return false;
  const commit = (...action) => {
    if (!view || pending.has(view) || !pantheonCupDuel.allows(view, action)) return;
    pending.add(view);
    try {
      const result = submit(...action);
      if (result?.then) {
        const release = () => pending.delete(view);
        result.then(release, release);
      }
    } catch (error) {
      pending.delete(view);
      throw error;
    }
  };
  if (view && pending.has(view)) return true;
  if (modal.open) {
    if (id === key('confirm-leave') && modal.dataset.sheet === key('leave')) commit('mg-forfeit');
    else if (id === key('award') && modal.dataset.sheet === key('claim') && view?.prize) commit('mg-claim', view.prize.id);
    else return false;
    return true;
  }
  if (id === key('rules')) sheet(id, t('title'), pantheonRules(locale, { prize: view?.prize, host }), '', clicked);
  else if (id === key('recap') && (receipt ?? view).last) sheet(id, t('recap'), recap((receipt ?? view).last, locale), '', clicked);
  else if (!view || receipt) return false;
  else if (id === key('leave')) sheet(id, t('leave'), line(t('loss')), control(gameId, 'confirm-leave', t('leave')), clicked);
  else if (id === key('claim') && view.phase === 'claim' && view.prize) {
    sheet(id, t('prize'), prizeDetail(view.prize, w.zh ? 'zh' : 'en'),
      control(gameId, 'award', t('prize') + (view.overkill ? ' +6G' : '')), clicked);
  } else if (id === key('gold')) commit('mg-claim', 'gold');
  else if (id === key('lock')) commit('mg-cup-lock');
  else if (id === key('reroll')) commit('mg-cup-reroll');
  else {
    const root = clicked.closest('[data-pantheon]');
    if (!root) return false;
    let preview = previews.get(root);
    if (preview && (preview.view !== view || preview.revision !== view.revision)) {
      previews.delete(root);
      preview = null;
      if (view.phase === 'play' || view.phase === 'pick') paint(root, view, w);
    }
    const { card, selected = [] } = preview ?? {};
    const slot = Number(clicked.dataset.cupSlot);
    if (clicked.dataset.tarotSlot !== undefined) {
      const next = view.hand[Number(clicked.dataset.tarotSlot)];
      if (!next) return false;
      const why = reason(next, view, w);
      if (why) sheet(id, name(next.id), line(why) + line(effect(next.id)), '', clicked);
      else paint(root, view, w, card === next ? null : next);
    } else if (!['play', 'pick'].includes(view.phase)) return false;
    else if (id === key('cancel')) paint(root, view, w);
    else if (id === key('confirm')) {
      const action = actionFor(view, card, selected);
      if (action && pantheonCupDuel.allows(view, action)) {
        paint(root, view, w);
        commit(...action);
      }
    } else if (view.cups[slot]) {
      if (card && !view.choices['mg-cup-card'].includes(`${card.slot}-${slot}`)) return true;
      const limit = view.finisher === 'dionysus' ? 2 : 1;
      const next = selected.includes(slot) ? selected.filter(i => i !== slot) : [...selected, slot].slice(-limit);
      paint(root, view, w, card, next);
    } else return false;
    root.addEventListener('focusout', clearOutside);
  }
  return true;
}
