import { DWARVEN_VEIN_DIG, DWARVEN_VEIN_DIG_V2, isDigCellAction } from '../engine/dwarven-vein-dig.js';
import { digAnnouncement, digMarkup, digReceiptText, digRules, digText, handleDigControl, saboteurRules } from './dwarven-dig-view.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { cupAnnouncement, cupCardDetail, cupMarkup, cupReceiptText, cupRules, cupText, handleCupControl } from './kiln-cup-view.js';
import { KILN_CUP_DUEL_V2 } from '../engine/pantheon-cup-duel.js';
import { handlePantheonControl, pantheonAnnouncement, pantheonMarkup, pantheonReceiptText, pantheonRules, pantheonText } from './pantheon-cup-view.js';
import { FORGE_OVERHEAT, FORGE_TECHNIQUES, forgeBand } from '../engine/forge-overheat.js';
import { button, esc } from './components/primitives.js';
import { worldCopy } from './i18n.js';
import { formatCardRules } from './viewmodel.js';

const views = Object.freeze({
  [FORGE_OVERHEAT]: { prefix: 'forge', markup: forgeMarkup, control: handleForgeControl,
    announcement: forgeAnnouncement, receipt: forgeReceiptText, rules: (locale, { upgrades }) => forgeRules(locale, upgrades) },
  [DWARVEN_VEIN_DIG]: { prefix: 'dig', markup: digMarkup, control: handleDigControl,
    announcement: digAnnouncement, receipt: digReceiptText, rules: digRules },
  [DWARVEN_VEIN_DIG_V2]: { prefix: 'dig', markup: digMarkup, control: handleDigControl,
    announcement: digAnnouncement, receipt: digReceiptText, rules: saboteurRules },
  [KILN_CUP_DUEL_V2]: { prefix: 'pantheon', markup: pantheonMarkup, control: handlePantheonControl,
    announcement: pantheonAnnouncement, receipt: pantheonReceiptText, rules: pantheonRules },
  [KILN_CUP_DUEL]: { prefix: 'cup', markup: cupMarkup, control: handleCupControl,
    announcement: cupAnnouncement, receipt: cupReceiptText, rules: cupRulesMarkup },
});
const viewFor = gameId => Object.hasOwn(views, gameId) ? views[gameId] : views[FORGE_OVERHEAT];
export const MINIGAME_VIEWS = Object.freeze(Object.keys(views));

const copy = {
  title: ['Forge Overheat', '炉温淬火'], group: ['Kiln Minigames', '熔炉小游戏'],
  enter: ['Try the Forge', '试炉'], now: ['Play Now', '立即试桌'], start: ['Start Forge', '开炉'],
  rules: ['Rules', '规则'], recall: ['Recall', '召回'], settings: ['Settings', '设置'],
  intro: ['Draw coals one by one. Hit 21° for Perfect.', '逐块添炭。炉温恰好 21° 时出炉可达完美。'],
  risk: ['Over 21° pays 2G scrap.', '超过 21° 过热，可回收 2 金。'],
  remaining: ['Remaining charcoal', '剩余炭值'], unknown: ['Coal back', '炭背'],
  armed: ['Stoker armed +2°', '鼓风待生效 +2°'], inactive: ['Stoker idle', '未鼓风'],
  known: ['Next coal', '下一块炭'], next: ['Next tier', '下一奖带'], used: ['Used', '已用'],
  temperature: ['Temperature', '炉温'],
  'mg-coal': ['Add coal', '添炭'], 'mg-take-out': ['Take out', '出炉'], 'mg-forfeit': ['Leave table', '离桌'],
  'mg-peek': ['Peek', '试温'], 'mg-stoker': ['Stoker', '鼓风'], 'mg-vent': ['Vent', '泄压'], 'mg-quench': ['Quench', '急冷'],
  unbaked: ['Unbaked', '生坯'], rough: ['Rough Forge', '粗锻'], tempered: ['Tempered', '成品'],
  perfect: ['Perfect', '完美'], overheat: ['Overheat Scrap', '过热废料'], forfeit: ['Forfeited', '已离桌'],
  perfectNow: ['Take out now for Perfect', '现在出炉可完美'],
  opened: ['The forge is lit.', '炉火已点燃。'], choose: ['Choose upgrade', '选择升级'],
  skip: ['Take 9G only', '只领 9 金'], upgrade: ['Upgrade + 9G', '升级并领 9 金'],
  eligible: ['Eligible upgrades', '可升级卡牌'], fallback: ['With no eligible cards, Perfect pays 17G.', '没有可升级牌时，完美出炉得 17 金。'],
  current: ['Current', '当前'], after: ['Upgraded', '升级后'], again: ['Play Again', '再试一桌'],
  picker: ['Return to Picker', '返回选池'], loss: ['Leaving forfeits any unclaimed forge rewards.', '离开将放弃所有未领取的炉桌奖品。'],
  include: ['Include in pool', '加入遭遇池'],
};
export const minigameText = (key, locale, gameId) =>
  (gameId === KILN_CUP_DUEL_V2 ? pantheonText(key, locale) : undefined) ??
  ((gameId === DWARVEN_VEIN_DIG || gameId === DWARVEN_VEIN_DIG_V2) ? digText(key, locale, gameId) : undefined) ??
  (gameId === KILN_CUP_DUEL && ['title', 'enter', 'start', 'intro', 'loss'].includes(key) ? cupText(key, locale) : copy[key][locale === 'zh' ? 1 : 0]);
export const minigameControl = (gameId, suffix) => `${viewFor(gameId).prefix}-${suffix}`;

export function miningFocus(verb, slot, cell) {
  if (isDigCellAction(verb)) return `dig-cell-${cell}`;
  if (verb === 'mg-discard') return `dig-slot-${slot}`;
}

export function minigameRules(gameId, locale, options = {}) {
  return viewFor(gameId).rules(locale, options);
}

function cupRulesMarkup(locale, { prize, host }) {
  const preview = prize ? `<section><h3>${esc(host?.prize ?? cupText('prizeLabel', locale))}</h3>${cupCardDetail(prize, locale)}</section>` : '';
  return preview + cupRules(locale, host);
}

export function minigameAnnouncement(scene, locale) {
  return viewFor(scene.gameId).announcement(scene.view, locale);
}

export function handleMinigameControl(clicked, gameId, options) {
  return viewFor(gameId).control(clicked, { ...options, gameId });
}
// The journal stores explicit actions, while revision-zero playtests carry the
// printing ID in the pool. Either may arrive through a storage event.
export const hasMinigameJournal = bytes => typeof bytes === 'string' && /"mg-|minigame\//.test(bytes);

const line = value => `<p>${esc(value)}</p>`;
const bands = [['<14°', 'unbaked', 0], ['14–16°', 'rough', 4], ['17–20°', 'tempered', 9], ['21°', 'perfect', 9], ['>21°', 'overheat', 2]];
const techniqueMicro = {
  'mg-peek': ['See next', '看下张'],
  'mg-stoker': ['Next +2°', '下张+2°'],
  'mg-vent': ['Temp −6°', '降温−6°'],
  'mg-quench': ['−2° & out', '−2°出炉'],
};
const techniques = {
  'mg-peek': ['Reveal the next raw coal value without drawing. Available with at least two coals left.', '查看下一块炭的原始温升，不抽取。至少余两块炭才可使用。'],
  'mg-stoker': ['Add 2° to the next coal you draw.', '下一块抽到的炭额外升温 2°。'],
  'mg-vent': ['Lower the temperature by 6°, to a minimum of 0°. Peek and Stoker stay active.', '炉温降低 6°，最低为 0°。试温与鼓风标记保留。'],
  'mg-quench': ['After your first draw, draw one coal at −2° (minimum 0°) and finish immediately. Stoker still applies.', '首次添炭后可用。抽一块炭，温升减 2°（最低 0°），立即出炉。鼓风仍生效。'],
};
const gold = (amount, locale) => locale === 'zh' ? `${amount} 金` : `${amount}G`;
export function minigameReceiptText(receipt, locale, host) {
  return viewFor(receipt.gameId).receipt(receipt, locale, host);
}

function forgeReceiptText(receipt, locale, host) {
  return `${minigameText(receipt.outcome, locale)} · ${receipt.temperature}° · ${gold(receipt.gold, locale)}${receipt.upgrade ?
    ` · ${host?.upgrade ?? (locale === 'zh' ? '已升级 1 张牌' : 'Card upgraded')}` : ''}`;
}

export function forgeRules(locale, upgrades) {
  const t = key => minigameText(key, locale), zh = locale === 'zh';
  return line(t('intro')) + line(zh ? '六块炭各用一次（+2° 至 +7°）。空堆或急冷自动出炉，过热仅回收金币。' :
    'Six coals (+2° through +7°), each drawn once. An empty pile or Quench ends the attempt. Overheat gives scrap gold with no injury.') +
    `<dl class="forge-rules">${FORGE_TECHNIQUES.map(verb =>
      `<dt>${esc(t(verb))}</dt><dd>${esc(techniques[verb][zh ? 1 : 0])}</dd>`).join('')}</dl>
    <ul class="forge-prizes">${bands.map(([range, band, prize]) => `<li><span>${esc(range)} · ${esc(t(band))}</span>
      <strong>${esc(gold(band === 'perfect' && upgrades === 0 ? 17 : prize, locale))}${band === 'perfect' && upgrades !== 0 ?
        zh ? ' + 一次可选升级' : ' + optional upgrade' : ''}</strong></li>`).join('')}</ul>` +
    (upgrades === undefined ? '' : line(`${t('eligible')} · ${upgrades}`)) + (upgrades ? '' : line(t('fallback')));
}

export function forgeAnnouncement(view, locale) {
  const t = key => minigameText(key, locale);
  if (view.phase === 'claim') return `${t('perfect')} · ${t('choose')}`;
  if (!view.last) return t('opened');
  const { verb, raw, delta } = view.last;
  if (verb === 'mg-peek') return `${t('known')} +${view.peek}°`;
  if (verb === 'mg-stoker') return t('armed');
  if (view.temperature === 21) return t('perfectNow');
  const heat = raw === undefined ? '' : `${raw === delta ? '' : `+${raw}° → `}+${delta}° · `;
  return `${t(verb)} · ${heat}${view.temperature}°`;
}

export function minigameMarkup(view, locale, { story = false, receipt, gameId = receipt?.gameId, host } = {}) {
  return viewFor(gameId).markup(view, locale, { story, receipt, host, gameId });
}

function forgeMarkup(view, locale, { story, receipt, host }) {
  const t = key => minigameText(key, locale), primary = (id, label = t(id), attrs = '') => button(id, esc(label), attrs);
  const action = id => primary(id, t(id), `aria-disabled="${!view.legal.includes(id)}"`);
  const header = `<header><h1>${esc(t('title'))}</h1>${primary('forge-rules', t('rules'), 'aria-haspopup="dialog"')}
    ${host ? host.settings : receipt ? '' : primary(story ? 'hamlet-recall' : 'settings', t(story ? 'recall' : 'settings'), 'aria-haspopup="dialog"')}</header>`;
  if (receipt) return `<main class="minigame-scene" data-testid="forge-receipt">${header}
    <div class="forge-intro">${line(host ? `${host.practice} · ${host.prize}` : t(receipt.outcome))}</div>
    <div class="forge-table"><strong class="forge-temperature">${receipt.temperature}°</strong>
    <p class="forge-band">${esc(gold(receipt.gold, locale))}</p></div>
    <div class="forge-feedback">${line(minigameReceiptText(receipt, locale, host))}</div><div></div>
    <nav>${primary('forge-again', t('again'), host?.againDisabled ? 'aria-disabled="true"' : '')}${primary('forge-picker', host?.back ?? t('picker'))}</nav></main>`;
  const { phase, temperature, remaining, stoker, peek, used, outcome, upgrades } = view;
  const known = peek ?? (remaining.length === 1 ? remaining[0] : null);
  const modifier = stoker ? 2 : 0;
  const nextTier = bands.find(([, band]) => band === forgeBand(temperature < 14 ? 14 : temperature < 17 ? 17 : temperature < 21 ? 21 : 22));
  const [threshold, tier, prize] = nextTier;
  const prizeText = (band, amount) => {
    if (band !== 'perfect') return gold(amount, locale);
    if (!upgrades.length) return gold(17, locale);
    return `${gold(amount, locale)} + ${host?.upgrade ?? (locale === 'zh' ? '升级' : 'Upgrade')}`;
  };
  const nextPrize = temperature >= 21 ? `${threshold} · ${t(tier)}` : `${t('next')} · ${threshold} ${t(tier)}`;
  const forecast = known == null ? '—' : `+${known}° → ${temperature + known + modifier}°`;
  const quench = known == null || !view.legal.includes('mg-quench') ? '' :
    ` · ${t('mg-quench')} ${temperature + Math.max(0, known + modifier - 2)}°`;
  return `<main class="minigame-scene" data-testid="forge-table">${header}
    <div class="forge-intro">${line(host?.practice ?? t('intro'))}${line(host ? t('intro') : t('risk'))}</div>
    <div class="forge-table">
      <div class="forge-heat"><span>${esc(t('temperature'))}</span><strong class="forge-temperature">${temperature}°</strong></div>
      <p class="forge-band">${esc(`${t(outcome)} · ${prizeText(outcome, view.gold)}`)}</p>
      <p class="forge-next">${esc(`${nextPrize} · ${prizeText(tier, prize)}`)}</p>
      <div class="forge-coals">${primary('forge-back', '◆', `aria-label="${esc(`${t('unknown')} · ${t('mg-coal')}`)}" aria-disabled="${!view.legal.includes('mg-coal')}"`)}
        <div><p>${esc(t('remaining'))}</p><p class="forge-values">${remaining.length ? remaining.map(coal => `+${coal}`).join('  ') : '—'}</p></div></div>
      <p class="forge-stoker">${esc(t(stoker ? 'armed' : 'inactive'))}</p>
      <p class="forge-preview">${esc(`${t('known')} ${forecast}${quench}`)}</p>
    </div>
    <div class="forge-feedback">${line(forgeAnnouncement(view, locale))}</div>
    <div class="forge-techniques" aria-label="${locale === 'zh' ? '技法' : 'Techniques'}">${FORGE_TECHNIQUES.map((verb, i) =>
      button(verb, `<span aria-hidden="true">${['◇', '↟', '↓', '◈'][i]}</span><strong>${esc(t(verb))}</strong>
        <small>${esc(used.includes(verb) ? t('used') : techniqueMicro[verb][locale === 'zh' ? 1 : 0])}</small>`, `aria-disabled="${!view.legal.includes(verb)}"`)).join('')}</div>
    <nav>${phase === 'claim' ? primary('forge-claim', host?.upgrade ?? t('choose'), 'aria-haspopup="dialog"') +
      primary('forge-skip', t('skip')) : action('mg-coal') + action('mg-take-out')}${host ? primary('mg-forfeit', host.abandon, 'aria-haspopup="dialog"') : action('mg-forfeit')}</nav>
  </main>`;
}

const cardName = (def, locale) => worldCopy(locale, def) ?? def.name;
export function forgeClaimMarkup(upgrades, locale, index) {
  const faceName = (def, rank) => `${cardName(def, locale)}${rank === undefined ? '' : ` +${rank}`}`;
  if (index === undefined) {
    const labels = upgrades.map(({ before, after, forgeRankBefore, forgeRankAfter }) =>
      `${faceName(before, forgeRankBefore)} → ${faceName(after, forgeRankAfter)}`);
    const counts = new Map(), ordinals = new Map();
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    return `<div class="forge-upgrades">${labels.map((label, i) => {
      const ordinal = (ordinals.get(label) ?? 0) + 1;
      ordinals.set(label, ordinal);
      return button(`forge-upgrade-${i}`, esc(`${label}${counts.get(label) > 1 ? ` #${ordinal}` : ''}`));
    }).join('')}</div>`;
  }
  const { before, after, forgeRankBefore, forgeRankAfter } = upgrades[index];
  return `<div class="forge-upgrade-detail reward-detail">${[[before, 'current', forgeRankBefore], [after, 'after', forgeRankAfter]]
    .map(([def, key, rank]) => `<section><h3>${esc(minigameText(key, locale))}</h3>
      <strong>${esc(faceName(def, rank))}</strong>
      ${line(formatCardRules(def, [before, after], locale))}</section>`).join('')}</div>`;
}

// Each host supplies its own dispatch and renders after its save completes.
export function handleForgeControl(clicked, { view, receipt, locale, modal, sheet, submit, host }) {
  const id = clicked.dataset.control, t = key => minigameText(key, locale);
  if (id === 'forge-rules' && (view || receipt)) {
    sheet(id, t('title'), forgeRules(locale, view?.upgrades.length), '', clicked);
    return true;
  }
  if (!view) return false;
  if (clicked.getAttribute('aria-disabled') === 'true') return true;
  if (id === 'forge-claim' && view.phase === 'claim') {
    sheet(id, host?.upgrade ?? t('choose'), forgeClaimMarkup(view.upgrades, locale), '', clicked);
  } else if (id.startsWith('forge-upgrade-') && modal.open && view.phase === 'claim') {
    const index = Number(id.slice('forge-upgrade-'.length));
    if (view.upgrades[index]) sheet('forge-upgrade', host?.upgrade ?? t('choose'), forgeClaimMarkup(view.upgrades, locale, index),
      button(`forge-award-${index}`, esc(host?.awardUpgrade ?? t('upgrade'))), clicked);
  } else if (id.startsWith('forge-award-') && modal.open && modal.dataset.sheet === 'forge-upgrade') {
    const card = view.upgrades[Number(id.slice('forge-award-'.length))];
    if (card) submit('mg-claim', card.instanceId);
  } else if (host && id === 'forge-confirm-leave' && modal.open && modal.dataset.sheet === 'forge-leave') {
    submit('mg-forfeit');
  } else if (modal.open) return false;
  else if (id === 'forge-skip') submit('mg-claim', 'skip');
  else if (id === 'mg-forfeit') sheet('forge-leave', host?.abandon ?? t(id), line(host?.abandonText ?? t('loss')), button('forge-confirm-leave', esc(host?.abandon ?? t(id))), clicked);
  else if (id === 'forge-back') submit('mg-coal');
  else if (view.legal.includes(id)) submit(id);
  else return false;
  return true;
}
