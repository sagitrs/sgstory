import { CUP_TYPES, KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { storyCardDefinition } from '../engine/job-policy.js';
import { listHeroClasses } from '../worlds/heroes.js';
import { button, esc } from './components/primitives.js';
import { worldCopy } from './i18n.js';
import { cardMechanicDetails, rewardDetailMarkup } from './reward-detail.js';
import { isLegacyTableVersion, tableVersionBadge, tableVersionLabel } from './table-labels.js';
import { cardView } from './viewmodel.js';

const copy = {
  title: ['Classic Cup Passing', '递杯旧玩法'], enter: ['Sit for a Drink', '坐下拼酒'], start: ['Start Duel', '开桌'],
  intro: ['Two rounds, five cups each.', '两盘各五杯，杯序未揭。'],
  risk: ['Drink or serve. At 5 Tipsy, you pass out.', '自己喝或递杯。醉意达 5 即晕倒。'],
  prizeLabel: ['Win prize', '胜局奖牌'],
  prize: ['Common card or 12G for a win', '胜局可领普通职业牌或 12 金'],
  rules: ['Rules', '规则'], recall: ['Recall', '召回'], settings: ['Settings', '设置'],
  player: ['Traveler', '旅人'], keeper: ['Keeper', '司炉人'],
  tipsy: ['Tipsy', '醉意'], shield: ['Tin Lid active', '锡盖防护中'], bare: ['No shield', '无防护'],
  water: ['Water', '清水'], amber: ['Amber', '琥珀'], 'kiln-red': ['Kiln-Red', '炉红'],
  nose: ['Nose', '闻香'], 'cool-rag': ['Cool Rag', '冷布'], 'tin-lid': ['Tin Lid', '锡盖'],
  peek: ['Peek cup', '看下杯'], cool: ['Tipsy −1', '醉意−1'], lid: ['Shield −1', '烈酒−1'],
  unknown: ['Covered cup', '杯盖未揭'], next: ['Next cup', '下一杯'],
  empty: ['Empty slot', '空位'], noHand: ['No tricks', '无戏法'],
  opened: ['The first cups are ready.', '第一盘已摆好。'],
  recap: ['Keeper recap', '司炉回顾'], drawn: ['Drew', '摸到'], discarded: ['Discarded', '弃掉'],
  drink: ['Drink', '自己喝'], serve: ['Serve', '递杯'], leave: ['Leave table', '离桌'],
  drinkSelf: ['Drink Self', '自己喝'], passKeeper: ['Pass to Keeper', '递给司炉人'],
  claim: ['Claim card', '领取卡牌'], gold: ['Take 12G', '领 12 金'],
  win: ['Victory', '获胜'], draw: ['Draw', '平局'], 'points-loss': ['Points loss', '点数落败'],
  passout: ['Passed out', '醉倒'], forfeit: ['Forfeited', '已离桌'], hungover: ['Hungover', '醉酒'],
  again: ['Play Again', '再试一桌'], picker: ['Return to Picker', '返回选池'],
  loss: ['Leaving forfeits any unclaimed duel rewards.', '离开将放弃所有未领取的拼酒奖品。'],
  version: ['Table version', '桌版本'], remaining: ['remaining', '剩余'],
  peeked: ['Peeked next cup', '闻香：下一杯'],
  legacySummary: ['Five-cup legacy · Nose / Cool Rag / Tin Lid · pass out at 5',
    '五杯旧制 · 闻香 / 冷布 / 锡盖 · 醉意 5 晕倒'],
  legacyStory: ['This campaign chose the five-cup legacy table.', '本程选用五杯旧玩法。'],
  legacySandbox: ['This sandbox table uses the five-cup legacy rules.', '本桌选用五杯旧玩法。'],
  legacyTavern: ['Archived five-cup table · resumed with its original rules.', '归档五杯旧桌 · 按原规则续玩。'],
  legacyGeneric: ['Five-cup legacy table · not the 3-cup default.', '五杯旧玩法 · 非默认三杯酒桌。'],
};
const chinese = locale => locale === 'zh' || locale === 'zh-CN';
export const cupText = (key, locale) => copy[key][chinese(locale) ? 1 : 0];
const line = value => `<p>${esc(value)}</p>`;
const cardName = (def, locale) => worldCopy(chinese(locale) ? 'zh' : 'en', def) ?? def.name;
const knownCard = id => storyCardDefinition(id) ?? listHeroClasses().flatMap(hero => hero.classCards).find(card => card.id === id);
const goldText = (gold, locale) => chinese(locale) ? `${gold} 金` : `${gold}G`;
const roundText = (round, locale) => chinese(locale) ? `第 ${round}/2 盘` : `Round ${round}/2`;

export function cupReceiptText(receipt, locale, host) {
  const card = receipt.cardId && knownCard(receipt.cardId);
  return [tableVersionLabel(KILN_CUP_DUEL, locale), cupText(receipt.outcome, locale),
    `${cupText('player', locale)} ${receipt.playerTipsy}/5`,
    `${cupText('keeper', locale)} ${receipt.keeperTipsy}/5`, goldText(receipt.gold, locale),
    card && cardName(card, locale), receipt.curse && (host?.hungover ?? cupText('hungover', locale))].filter(Boolean).join(' · ');
}

export function cupCardDetail(prize, locale) {
  const lang = chinese(locale) ? 'zh' : 'en';
  const view = cardView(prize, prize.id, [prize], lang, prize.heroId);
  return rewardDetailMarkup({ ...view, mechanicDetails: cardMechanicDetails(prize, lang) }, { kind: 'card', locale: lang });
}

export function cupRules(locale, host) {
  if (chinese(locale)) return [
    '旧版五杯玩法：本桌不含塔罗、试炼与酒量成长。',
    '每盘各有 2 杯清水（醉意−1）、1 杯琥珀（+1）、2 杯炉红（+2）。醉意最低为 0，达到 5 即晕倒。第一盘旅人先手，第二盘司炉人先手。',
    '每回合可先出一张戏法，然后决定自己喝或递杯。自己喝到清水可再行动一次；其余情况交换。杯喝完先换盘或结算。',
    '起手各一张牌，首次达到醉意 1 和 3 时各摸一张。上限两张，满手时公开弃掉新牌。换盘仅清除锡盖，醉意、手牌和门槛保留。',
    '闻香：公开下一杯。已知杯型或只剩一种杯型时不可用。冷布：自己的醉意减 1，醉意为 0 时不可用。锡盖：本盘下一杯自己喝到的酒减 1，清水不消耗锡盖。已有锡盖时不可用。',
    '司炉人每回合选第一项可用戏法：醉意至少 3 用冷布；下杯未知且同时剩水和酒时用闻香；无锡盖且还剩酒时用锡盖；否则跳过。已知是水就自己喝，已知是酒就递杯。未知时，余水至少占一半就自己喝，否则递杯。',
    `司炉人晕倒或十杯后旅人醉意更低即胜，选择公示普通职业牌或 12 金。平局 4 金，点数落败或离桌 0 金。${host ? '旅人晕倒时记作醉酒（仅模拟）。' : '旅人晕倒即获得醉酒（不可打出，结算两个不同战斗节点后移除）。'}`,
  ].map(line).join('');
  return [
    'Classic five-cup rules: no Tarot, trials or tolerance growth at this table.',
    'Each round has 2 Water (Tipsy −1), 1 Amber (+1), and 2 Kiln-Red (+2). Tipsy bottoms out at 0. At 5, you pass out. The Traveler starts round 1 and the Keeper starts round 2.',
    'Play up to one trick each turn, then drink or serve. Drinking your own water starts another turn for you. Otherwise, turns alternate. An empty queue advances the round or settles the duel first.',
    'Each seat starts with one trick and draws on first reaching Tipsy 1 and 3. If your two slots are full, you publicly discard the new trick. Tipsy, thresholds and hands carry into round 2. Tin Lids clear.',
    'Nose reveals the next cup. It is unavailable when the type is known or only one type remains. Cool Rag lowers your Tipsy by 1 and requires positive Tipsy. Tin Lid reduces your next alcohol cup by 1 this round. Water leaves it armed. You can only use it while unshielded.',
    'Keeper plays the first legal trick in this order: Cool Rag at Tipsy 3 or higher, Nose if the cup is unknown and both water and alcohol remain, Tin Lid if unshielded and alcohol remains. Otherwise the Keeper skips the trick. The Keeper drinks known water and serves known alcohol. If the cup is unknown, the Keeper drinks when at least half the remaining cups are water and serves otherwise.',
    `Win if the Keeper passes out or your Tipsy is lower after ten cups. Choose the disclosed common class card or 12G. A draw pays 4G. Losing on points or leaving pays 0G. ${host ? 'Passing out records Hungover (Practice only).' : 'Passing out adds Hungover, an unplayable card that clears after two distinct combat nodes.'}`,
  ].map(line).join('');
}

export function kilnCupRulesMarkup(locale, { prize, host } = {}) {
  const preview = prize ? `<section><h3>${esc(host?.prize ?? cupText('prizeLabel', locale))}</h3>${cupCardDetail(prize, locale)}</section>` : '';
  return preview + cupRules(locale, host);
}

function describeEvent(event, locale) {
  const t = key => cupText(key, locale);
  if (event.round) return roundText(event.round, locale);
  if (event.threshold) return `${t(event.drinker)} · ${t(event.discarded ? 'discarded' : 'drawn')} ${t(event.trick)}`;
  if (event.trick) return [t(event.actor), t(event.trick), event.cup && t(event.cup)].filter(Boolean).join(' · ');
  const action = t(event.actor === event.drinker ? 'drink' : 'serve');
  return `${t(event.actor)} · ${action} ${t(event.cup)} · ${t(event.drinker)} ${event.tipsy}/5${event.shielded ? ` · ${t('lid')}` : ''}`;
}

export function cupAnnouncement(view, locale) {
  const events = view.last.some(event => event.drinker && event.cup) ? [...view.last, ...view.recap] : view.last;
  const lines = events.map(event => describeEvent(event, locale));
  if (view.phase === 'claim') lines.push(cupText('win', locale));
  return [tableVersionLabel(KILN_CUP_DUEL, locale), lines.join('. ') || cupText('opened', locale)].join(' · ');
}

function legacyBanner(locale, { story, host } = {}) {
  if (!isLegacyTableVersion(KILN_CUP_DUEL)) return '';
  const t = key => cupText(key, locale);
  const kind = host?.kind ?? (story ? 'story' : 'sandbox');
  const note = kind === 'story' ? t('legacyStory') : kind === 'tavern' ? t('legacyTavern') :
    kind === 'sandbox' ? t('legacySandbox') : t('legacyGeneric');
  return `<aside class="cup-legacy-banner" role="note" data-table-version="${KILN_CUP_DUEL}" data-legacy="true" data-cup-banner="legacy" aria-label="${esc(`${t('title')} · ${t('version')}`)}"><span class="cup-version-badge">${esc(tableVersionBadge(KILN_CUP_DUEL, locale))}</span><strong>${esc(tableVersionLabel(KILN_CUP_DUEL, locale))}</strong><small>${esc(note)}</small></aside>`;
}

function gauges(view, locale, receipt) {
  const t = key => cupText(key, locale);
  return `<div class="cup-gauges">${['player', 'keeper'].map(id => {
    const seat = view?.[id];
    const tipsy = seat?.tipsy ?? receipt[`${id}Tipsy`];
    return `<section class="cup-gauge" data-cup-seat="${id}" data-tipsy="${tipsy}">
      <div><strong>${t(id)}</strong> <span>${tipsy}/5</span></div>
      <meter min="0" max="5" value="${tipsy}" aria-label="${t(id)} · ${t('tipsy')}"></meter>
      ${seat ? `<small>${t(seat.lid ? 'shield' : 'bare')}</small>` : ''}
      ${seat && id === 'keeper' ? `<small>${seat.hand.map(t).join(' · ') || t('noHand')}</small>` : ''}
    </section>`;
  }).join('')}</div>`;
}

export function cupMarkup(view, locale, { story, receipt, host }) {
  const t = key => cupText(key, locale);
  const b = (id, key, attrs = '') => button(id, esc(t(key)), attrs);
  const dialog = 'aria-haspopup="dialog"';
  const header = `<header><h1>${t('title')}</h1>${b('cup-rules', 'rules', dialog)}
    ${host?.settings ?? (receipt ? '' : story ? b('hamlet-recall', 'recall', dialog) : b('settings', 'settings', dialog))}</header>`;
  const recap = receipt ? [...(receipt.last ?? []), ...(receipt.recap ?? [])] :
    [...view.last.filter(event => event.threshold), ...view.recap];
  const recapList = `<ol class="cup-recap" id="cup-recap" hidden>${recap.map(event =>
    `<li>${esc(describeEvent(event, locale))}</li>`).join('')}</ol>`;
  const recapButton = b('cup-toggle-recap', 'recap',
    `aria-expanded="false" aria-controls="cup-recap" aria-disabled="${!recap.length}"`);
  if (receipt) {
    const card = receipt.cardId && knownCard(receipt.cardId);
    return `<main class="minigame-scene cup-scene" data-testid="cup-receipt" data-table-version="${KILN_CUP_DUEL}" data-legacy="true" data-cup-outcome="${esc(receipt.outcome)}">${header}${legacyBanner(locale, { story, host })}
      <div class="forge-intro">${line(host?.practice ? `${host.practice} · ${host.prize}` : t(receipt.outcome))}</div>
      <div class="cup-table cup-result">${gauges(null, locale, receipt)}
        <div>${card ? `<strong class="cup-result-card">${esc(cardName(card, locale))}</strong>${line(host?.prize ?? t('prizeLabel'))}`
          : `<strong>${goldText(receipt.gold, locale)}</strong>`}
          ${receipt.curse ? line(host?.hungover ?? (chinese(locale) ? '醉酒 · 两场不同战斗后清除' : 'Hungover · clears after 2 distinct combats')) : ''}</div>
        ${recapList}</div>
      <div class="forge-feedback cup-feedback">${line(cupReceiptText(receipt, locale, host))}${recapButton}</div><div></div>
      <nav>${b('cup-again', 'again', host?.againDisabled ? 'aria-disabled="true"' : '')}${button('cup-picker', esc(host?.back ?? t('picker')))}</nav></main>`;
  }

  const claim = view.phase === 'claim';
  const micro = { nose: 'peek', 'cool-rag': 'cool', 'tin-lid': 'lid' };
  const trayTotal = CUP_TYPES.reduce((sum, type) => sum + view.remaining[type], 0);
  const drinkLegal = view.legal.includes('mg-drink');
  return `<main class="minigame-scene cup-scene" data-testid="cup-table" data-table-version="${KILN_CUP_DUEL}" data-legacy="true">${header}${legacyBanner(locale, { story, host })}
    <div class="forge-intro">${line(host?.practice ?? t('intro'))}${line(t('risk'))}${line(t('legacySummary'))}</div>
    <div class="cup-table">
      <div class="cup-round" data-cup-round="${view.round}"><strong>${roundText(view.round, locale)}</strong>
        <div class="cup-counts" data-cup-remaining="${trayTotal}">${CUP_TYPES.map(type =>
          `<span data-cup-type="${type}">${t(type)} <b>${view.remaining[type]}</b></span>`).join('')}<span class="cup-total" data-cup-total="${trayTotal}">${t('remaining')} ${trayTotal}/5</span></div></div>
      ${gauges(view, locale)}
      <div class="cup-face-row">
        <div class="cup-face" data-known="${view.known !== null}" data-cup-known="${view.known ?? ''}"><small>${t('next')}</small>
          <strong>${claim ? '—' : t(view.known ?? 'unknown')}</strong>
          ${view.peek ? `<small class="cup-peek" data-cup-peek="${view.peek}">${t('peeked')} · ${t(view.peek)}</small>` : ''}</div>
        ${view.prize ? button('cup-prize', `<small>${esc(host?.prize ?? t('prizeLabel'))}</small><strong>${esc(cardName(view.prize, locale))}</strong>`, dialog) : `<span>${t('gold')}</span>`}
      </div>
      ${recapList}
    </div>
    <div class="forge-feedback cup-feedback">
      ${line(claim ? t('win') : view.last.length ? describeEvent(view.last[0], locale) : t('opened'))}
      ${recapButton}
    </div>
    <div class="cup-tricks" data-cup-trick="${claim ? 'closed' : view.legal.includes('mg-trick') ? 'ready' : 'used'}" aria-label="${chinese(locale) ? '手中戏法' : 'Trick hand'}">${[0, 1].map(index => {
      const trick = view.player.hand[index];
      if (!trick) return `<span class="cup-empty">${t('empty')}</span>`;
      const legal = view.choices['mg-trick']?.includes(trick) ?? false;
      return button(`cup-trick-${index}`, `<strong>${t(trick)}</strong><small>${t(micro[trick])}</small>`,
        `data-action="mg-trick" data-choice="${trick}" data-trick="${trick}" data-legal="${legal}" aria-disabled="${!legal}"`);
    }).join('')}</div>
    <nav>${claim ?
      b('cup-claim', 'claim', `${dialog} data-action="mg-claim" data-choice="${esc(view.prize?.id ?? '')}" aria-disabled="${!view.prize}"`) +
      b('cup-gold', 'gold', 'data-action="mg-claim" data-choice="gold"') :
      b('cup-drink', 'drinkSelf', `data-action="mg-drink" data-choice="self" aria-disabled="${!drinkLegal}"`) +
      b('cup-serve', 'passKeeper', `data-action="mg-drink" data-choice="keeper" aria-disabled="${!drinkLegal}"`)}${button('mg-forfeit', esc(host?.abandon ?? t('leave')), `${dialog} data-action="mg-forfeit"`)}</nav>
  </main>`;
}

export function handleCupControl(clicked, { view, receipt, locale, modal, sheet, submit, host }) {
  const id = clicked.dataset.control, action = clicked.dataset.action, choice = clicked.dataset.choice;
  const t = key => cupText(key, locale);
  const leave = () => sheet('cup-leave', host?.abandon ?? t('leave'), line(host?.abandonText ?? t('loss')),
    button('cup-confirm-leave', esc(host?.abandon ?? t('leave')), 'data-action="mg-forfeit"'), clicked);
  if (id === 'cup-rules' && (view || receipt)) {
    sheet(id, t('title'), kilnCupRulesMarkup(locale, { host }), '', clicked);
    return true;
  }
  if (clicked.getAttribute?.('aria-disabled') === 'true') return true;
  if (id === 'cup-toggle-recap' && !modal.open && (view || receipt)) {
    const list = clicked.closest('main').querySelector('#cup-recap');
    list.hidden = !list.hidden;
    clicked.setAttribute('aria-expanded', String(!list.hidden));
    return true;
  }
  if (!view) return false;
  if (id === 'cup-award' && modal.open && modal.dataset.sheet === 'cup-claim') submit('mg-claim', view.prize.id);
  else if (id === 'cup-confirm-leave' && modal.open && modal.dataset.sheet === 'cup-leave') submit('mg-forfeit');
  else if (modal.open) return false;
  else if (id === 'cup-prize' || id === 'cup-claim') {
    sheet(view.phase === 'claim' ? 'cup-claim' : 'cup-prize', cardName(view.prize, locale), cupCardDetail(view.prize, locale),
      view.phase === 'claim' ? button('cup-award', esc(t('claim')), `data-action="mg-claim" data-choice="${esc(view.prize?.id ?? '')}"`) : '', clicked);
  } else if (id === 'cup-gold') submit('mg-claim', 'gold');
  else if (id === 'cup-drink' || id === 'cup-serve') submit('mg-drink', id === 'cup-drink' ? 'self' : 'keeper');
  else if (clicked.dataset.trick) submit('mg-trick', clicked.dataset.trick);
  else if (id === 'mg-forfeit') leave();
  // Wave 2 hosts may dispatch the explicit action surface instead of the legacy ids.
  else if (action === 'mg-drink' && (choice === 'self' || choice === 'keeper')) submit('mg-drink', choice);
  else if (action === 'mg-trick' && choice) submit('mg-trick', choice);
  else if (action === 'mg-claim' && choice === 'gold') submit('mg-claim', 'gold');
  else if (action === 'mg-claim' && choice && view.phase === 'claim' && choice === view.prize?.id) {
    sheet('cup-claim', cardName(view.prize, locale), cupCardDetail(view.prize, locale),
      button('cup-award', esc(t('claim')), `data-action="mg-claim" data-choice="${esc(choice)}"`), clicked);
  } else if (action === 'mg-forfeit') leave();
  else return false;
  return true;
}

export function renderKilnCupMarkup(view, locale, options = {}) {
  return cupMarkup(view, locale, options);
}

export function handleKilnCupControl(clicked, options) {
  return handleCupControl(clicked, options);
}
