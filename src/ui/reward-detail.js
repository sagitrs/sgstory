import { classifyCard } from '../engine/job-policy.js';
import { LAB_CATALOG } from '../worlds/lab-catalog.js';
import { art, cardDetail, esc, tag } from './components/primitives.js';
import { label, translator } from './i18n.js';
import { formatRelicMarkup, mechanicHelp, relicLine } from './relic-format.js';
import { forgeText, towerTranslator } from './tower-copy.js';

// One forge source of truth and one relic summary line for the reward flow.
export { forgeText, relicLine };

const copy = {
  cache: [['Relic Details', '遗物详情'], ['Claim Relic', '确认领取']],
  buy: [['Purchase Details', '购买详情'], ['Confirm Purchase', '确认购买']],
  draft: [['Card Details', '卡牌详情'], ['Add to Deck', '收入牌组']],
};

export function rewardDetailCopy(kind, locale) {
  const lang = locale === 'zh' ? 1 : 0;
  const [title, confirm] = copy[kind];
  return { title: title[lang], confirm: confirm[lang] };
}

export function cardMechanicDetails(def, locale) {
  const t = towerTranslator(locale), zh = locale === 'zh';
  const localized = (en, cn) => zh ? cn : en;
  const entry = (id, name, text) => ({ id, name, text });
  const statuses = new Set(def.effects.map(effect => effect.status).filter(Boolean));
  return [
    ...[...statuses].map(id => mechanicHelp(id, locale)).filter(Boolean),
    def.temper && mechanicHelp('temper', locale),
    statuses.has('temper-plate') && entry('temper-plate', localized('Temper Plate', '淬层'), t('plateRule')),
    statuses.has('blood-cost') && entry('blood-cost', t('blood-cost'), t('bloodRule')),
    def.heavy && entry('stance', localized('Stance', '架势'), t('stanceRule')),
    def.masterwork && entry('masterwork', t('masterwork'),
      forgeText({ rank: def.forgeRank, damage: def.effects.find(effect => effect.type === 'attack')?.amount, locale }).rules),
    def.selfHpCost && entry('self-hp-cost', localized('Self-HP Cost', '自损'),
      localized('Pay this much HP to play the card. You must have at least 1 HP left.',
        '打出此牌时支付指定生命，且必须至少剩余 1 点生命。')),
    def.hpLossScale && entry('hp-loss-scale', localized('HP Loss Scale', '失血增伤'),
      t('hpLostRule')),
    (statuses.has('doom') || def.trigger === 'no-verdict') && entry('doom', localized('Doom', '厄运'),
      localized('After an enemy acts, it dies if its Doom equals or exceeds its remaining HP. Doom caps at 30.',
        '敌人行动后，若厄运层数达到或超过剩余生命，该敌人死亡。厄运最多 30 层。')),
    ['edge', 'no-edge'].includes(def.trigger) && entry('edge', localized('Edge', '牌缘'),
      localized('The leftmost and rightmost cards in hand are at its edges. A single card occupies both edges.',
        '手牌最左与最右的位置为牌缘。手中只有一张牌时，它同时位于两端。')),
    def.trigger === 'needle' && entry('exhaust', label(locale, 'keyword', 'exhaust'), label(locale, 'keywordHelp', 'exhaust')),
  ].filter(Boolean);
}

function glossaryMarkup(entries, locale) {
  const unique = new Map(entries.map(entry => [entry.name, entry.text]));
  if (!unique.size) return '';
  return `<section class="reward-glossary"><h3>${esc(translator(locale)('inspectorKeywords'))}</h3>
    <dl class="inspector-keywords">${[...unique].map(([name, text]) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join('')}</dl></section>`;
}

function rewardCardOrigin(view, locale) {
  if (view.origin) return view.origin;
  if (view.labId) {
    const pack = LAB_CATALOG.packs.find(pack => pack.orderedCards.some(card => card.id === view.labId));
    if (pack) return { full: pack.title[locale === 'zh' ? 'zh-CN' : 'en'] };
  }
  const world = classifyCard(view)?.worldId;
  if (world) {
    const t = towerTranslator(locale);
    return { full: t('cardOrigin', t('originWorld'), t(world)) };
  }
  return null;
}

export function rewardDetailMarkup(view, { kind, locale, price, gold }) {
  const zh = locale === 'zh', t = translator(locale);
  const wallet = price == null ? '' : `<div class="reward-price">
    <strong>${esc(zh ? `${price} 金币` : `${price}G`)}</strong>
    <span>${esc(zh ? `剩余 ${gold - price} 金币` : `${gold - price}G left`)}</span></div>`;
  const card = kind === 'card';
  const relic = kind === 'relic';
  const cost = card && view.cost !== null ? tag(t('energyAmount', view.cost), 'reward-energy') : '';
  const cardGlossary = card ? [...view.keywordDetails, ...(view.mechanicDetails ?? []).filter(entry =>
    !view.rules.includes(entry.text))] : [];
  return `<article class="reward-detail">
    <div class="reward-face">${art(view)}
      <div class="reward-print">${card ? cardDetail({ ...view, origin: rewardCardOrigin(view, locale) }, false, cost) :
        `<strong class="card-title">${esc(view.name)}</strong>
        ${view.scopeLabel ? tag(view.scopeLabel, 'scope-pill') : ''}`}${wallet}</div></div>
    ${relic ? formatRelicMarkup(view) + glossaryMarkup(view.glossary, locale) :
      card ? glossaryMarkup(cardGlossary, locale) :
        `<p>${esc(view.description)}</p>`}
  </article>`;
}
