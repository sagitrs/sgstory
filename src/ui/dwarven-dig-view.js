import { MINE_WIDTH, tunnelOrientations } from '../engine/dwarven-vein-dig.js';
import { button, esc } from './components/primitives.js';

const copy = {
  title: ['Dwarven Vein Dig', '矮人掘金道'], enter: ['Enter the Mine', '下矿'], start: ['Start Digging', '开掘'],
  intro: ['Link tunnels to reach a vein.', '从入口铺设巷道，接通一条暗脉。'],
  risk: ['Connect a vein to settle, or cash out early.', '接通暗脉即结算，也可提前收工。'],
  gold: ['Gold', '金脉'], ore: ['Ore', '小矿'], cave: ['Cave-in', '塌方'],
  north: ['North', '北'], east: ['East', '东'], south: ['South', '南'], west: ['West', '西'],
  prize: ['Gold 22G · Minor Ore 9G · Cave-in 0G', '金脉 22 金 · 小矿 9 金 · 塌方 0 金'],
  loss: ['Leaving forfeits the mine payout.', '离桌将放弃本桌收益。'],
  rules: ['Rules', '规则'], settings: ['Settings', '设置'], recall: ['Recall', '召回'],
  'gold-vein': ['Gold Vein', '金脉'], 'minor-ore': ['Minor Ore', '小矿'], 'cave-in': ['Cave-in', '塌方'],
  'deep-cashout': ['Deep Tunnel Cashout', '深巷收工'], cashout: ['Cashout', '收工'], forfeit: ['Forfeited', '已离桌'],
  straight: ['Straight', '直道'], bend: ['Bend', '弯道'], tee: ['Tee', '三岔'], cross: ['Cross', '四通'],
  survey: ['Survey', '勘脉图'], blast: ['Blast', '爆破'],
  peek: ['Peek vein', '查暗脉'], clear: ['Clear tile', '拆巷道'],
  entrance: ['Mine entrance', '矿井入口'], bedrock: ['Bedrock', '基岩'], empty: ['Unexcavated', '未开挖'],
  goal: ['Hidden vein', '暗脉未揭'], tunnel: ['Tunnel', '巷道'], open: ['Connected', '已连通'],
  island: ['Disconnected', '已断开'], target: ['Legal target', '可选目标'],
  emptySlot: ['Empty slot', '空槽'], hand: ['Miner’s hand', '矿工手牌'], deck: ['Deck', '牌堆'],
  board: ['Mine board', '矿井棋盘'], rotate: ['Rotate', '旋转'], discard: ['Discard', '弃牌'],
  leave: ['Leave table', '离桌'], cash: ['Cash out', '收工'], picker: ['Return to Picker', '返回选池'],
  again: ['Play Again', '再试一桌'],
  opened: ['Select a card to see its legal targets.', '选择手牌，查看可用目标。'],
  placed: ['Tunnel placed', '已铺设巷道'], blasted: ['Tunnel removed', '已拆除巷道'],
  discarded: ['Discarded', '已弃牌'], surveyed: ['Survey revealed', '勘查发现'],
};
export const digText = (key, locale) => copy[key]?.[locale === 'zh' ? 1 : 0];
const line = value => `<p>${esc(value)}</p>`;
const labelGold = (gold, locale) => locale === 'zh' ? `${gold} 金` : `${gold}G`;
const coordinate = cell => `${String.fromCharCode(65 + cell % MINE_WIDTH)}${1 + Math.floor(cell / MINE_WIDTH)}`;
const svg = (content, className = '') => `<svg class="${className}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${content}</svg>`;

const paths = ['M32 32V0', 'M32 32H64', 'M32 32V64', 'M32 32H0'];
const tunnel = mask => svg(`<path d="${paths.filter((_, i) => mask & (1 << i)).join(' ')}"/>
  <circle cx="32" cy="32" r="5"/>`, 'dig-passage');

const glyphs = {
  entrance: '<path d="M15 53V32a17 17 0 0 1 34 0v21ZM22 53V33a10 10 0 0 1 20 0v20M12 53h40M49 34h15m-9-5 6 5-6 5"/>',
  bedrock: '<path d="m4 27 17-12 18 4 11 13 10 3-13 15-26-2-9-9Zm17-12 5 16-14 8m14-8 24 1m-24-1-5 17"/>',
  goal: '<path d="M19 28v-6a13 13 0 0 1 26 0v6M16 28h32v24H16Z"/><circle cx="32" cy="39" r="3"/><path d="M32 42v4"/>',
  'gold-vein': '<path d="m8 36 14-19h21l13 19-24 20ZM8 36h48M22 17l10 39 11-39M48 8v9m-5-4.5h10"/>',
  'minor-ore': '<path d="m10 35 10-16 20-4 13 14 1 16-18 9-19-4ZM20 19l8 17 25-7M28 36l8 18m-8-18-18-1"/>',
  'cave-in': '<path d="M8 49h48L45 33l-8 8-9-12-9 9Zm7-28 6-9 7 7-3 7Zm22-7 5-4 7 6-3 9-9-4Z"/>',
  survey: '<path d="m8 16 16-6 16 6 16-6v38l-16 6-16-6-16 6ZM24 10v38m16-32v38M33 25l13 12m0-12L33 37"/>',
  blast: '<path d="m14 29 24-8 10 25-24 9Zm24-8 7-11 7 5m-2-7 3-4m3 13h5"/>',
  cashout: '<circle cx="32" cy="32" r="20"/><path d="M26 22h9a5 5 0 0 1 0 10h-6a5 5 0 0 0 0 10h9M32 18v28"/>',
  forfeit: '<path d="M33 53H14V11h19M26 32h29m-10-9 10 9-10 9"/>',
};
const icon = key => svg(glyphs[key] ?? glyphs.cashout, 'dig-glyph');
const veinBadge = { 'gold-vein': 'gold', 'minor-ore': 'ore', 'cave-in': 'cave' };
const portLabel = (mask, t) => ['north', 'east', 'south', 'west'].filter((_, i) => mask & (1 << i)).map(t).join(' / ');
const handLabel = (card, mask, t) => [t(card ?? 'emptySlot'), mask && portLabel(mask, t)].filter(Boolean).join(' · ');
const goalKey = cell => cell.vein ?? cell.kind;
const disabled = value => `aria-disabled="${value}"`;
const dialog = 'aria-haspopup="dialog"';

export function digRules(locale) {
  return (locale === 'zh' ? [
    '入口在 A2，东壁三格各藏一条暗脉。金脉 22 金，小矿 9 金，塌方 0 金，无伤害或诅咒。',
    '选隧道牌，可先旋转，再点亮格放置。新巷必须接通入口，与已有隧道的共边开口必须一致。边界、基岩和固定设施的封闭侧不通行。',
    '牌组共 12 张：3 直道、3 弯道、2 三岔、1 四通、2 勘脉图、1 爆破。起手为直道、弯道、勘脉图。接着摸到的两张直道可用于接通中脉。',
    '勘脉图公开一格暗脉。爆破拆掉一段巷道，断开的巷道可重新接通。任一手牌都可弃掉；用牌从牌堆补入同一槽。',
    '接通暗脉即结算。手牌耗尽或提前收工时，仍接通入口且进入第 2 或第 3 施工列得 4 金，其余得 0 金。',
  ] : [
    'Start at A2. One gold vein (22G), one minor ore vein (9G) and one cave-in (0G) lie along the east wall. There is no injury or curse.',
    'Select a tunnel, rotate if needed, then tap a highlighted cell. It must connect to the entrance and match every edge shared with an existing tunnel. Borders, bedrock and closed facility edges are sealed.',
    'The 12 cards include 3 Straights, 3 Bends, 2 Tees, 1 Cross, 2 Surveys and 1 Blast. Start with a Straight, Bend and Survey. The next two draws are Straights, enough to reach the middle vein with the opening Straight.',
    'Survey reveals a vein. Blast removes a tunnel, and you can reconnect disconnected tunnels. You can discard any card. After using a card, draw into the same slot.',
    'Connecting a vein settles the table. If you cash out or run out of cards, earn 4G for reaching the second or third dig column with a tunnel still connected to the entrance. Otherwise earn 0G.',
  ]).map(line).join('');
}

export function digAnnouncement(view, locale) {
  const t = key => digText(key, locale);
  const { last } = view;
  if (!last) return t('opened');
  if (last.verb === 'mg-discard') return `${t('discarded')} · ${t(last.card)}`;
  const at = coordinate(last.cell);
  if (last.verb === 'mg-survey') return `${t('surveyed')} · ${at} · ${t(view.cells[last.cell].vein)}`;
  return `${t(last.verb === 'mg-place' ? 'placed' : 'blasted')} · ${at}`;
}

export const digReceiptText = ({ outcome, gold }, locale) => `${digText(outcome, locale)} · ${labelGold(gold, locale)}`;

function cellLabel(cell, index, t, target) {
  return [coordinate(index), t(goalKey(cell)), cell.kind === 'tunnel' && t(cell.connected ? 'open' : 'island'),
    cell.mask && portLabel(cell.mask, t), target && t('target')].filter(Boolean).join(' · ');
}

export function digMarkup(view, locale, { story, receipt, host }) {
  const t = key => digText(key, locale);
  const b = (id, key, attrs = '') => button(id, esc(t(key)), attrs);
  const header = `<header><h1>${t('title')}</h1>${b('dig-rules', 'rules', dialog)}
    ${host ? host.settings : receipt ? '' : story ? b('hamlet-recall', 'recall', dialog) : b('settings', 'settings', dialog)}</header>`;
  if (receipt) return `<main class="minigame-scene dig-scene" data-testid="dig-receipt">${header}
    <div class="forge-intro">${host ? line(`${host.practice} · ${host.prize}`) : ''}</div>
    <div class="dig-result" data-outcome="${receipt.outcome}">${icon(receipt.outcome)}
      <strong>${esc(digReceiptText(receipt, locale))}</strong></div><div></div><div></div>
    <nav>${b('dig-again', 'again', disabled(Boolean(host?.againDisabled)))}
      ${button('dig-picker', esc(host?.back ?? t('picker')))}</nav></main>`;

  return `<main class="minigame-scene dig-scene" data-testid="dig-table">${header}
    <div class="forge-intro">${line(host ? `${host.practice} · ${t('intro')}` : t('intro'))}${line(t('risk'))}</div>
    <div class="dig-board-space"><div class="dig-board" role="group" aria-label="${t('board')}">
      ${view.cells.map((cell, i) => {
        const face = cell.kind === 'tunnel' ? tunnel(cell.mask) : cell.kind === 'empty' ? '' : icon(goalKey(cell));
        const attrs = `class="dig-cell" data-cell="${i}" data-kind="${cell.kind}" aria-label="${esc(cellLabel(cell, i, t, false))}"
          ${cell.vein ? `data-vein="${cell.vein}"` : ''} ${cell.kind === 'tunnel' ? `data-connected="${cell.connected}"` : ''}`;
        const content = `${face}<small aria-hidden="true">${coordinate(i)}</small>
          ${cell.vein ? `<span class="dig-vein-label" aria-hidden="true">${t(veinBadge[cell.vein])}</span>` : ''}`;
        return cell.kind === 'bedrock' || cell.kind === 'entrance'
          ? `<div ${attrs} role="img">${content}</div>`
          : button(`dig-cell-${i}`, content, attrs);
      }).join('')}
    </div></div>
    <div class="dig-feedback"><p>${esc(digAnnouncement(view, locale))}</p><span>${t('deck')} · ${view.remaining}</span></div>
    <div class="dig-hand" role="group" aria-label="${t('hand')}">${view.hand.map((card, slot) => {
      const [mask] = tunnelOrientations(card);
      return button(`dig-slot-${slot}`, `<span class="dig-card-glyph">${mask ? tunnel(mask) : card ? icon(card) : ''}</span>
        <strong>${t(card ?? 'emptySlot')}</strong>${card === 'survey' || card === 'blast' ? `<small>${t(card === 'survey' ? 'peek' : 'clear')}</small>` : ''}`,
      `data-slot="${slot}" aria-label="${esc(handLabel(card, mask, t))}" aria-pressed="false" ${disabled(!card)}`);
    }).join('')}</div>
    <nav>${b('dig-rotate', 'rotate', disabled(true))}${b('dig-discard', 'discard', disabled(true))}
      ${b('dig-cashout', 'cash')}${button('dig-leave', esc(host?.abandon ?? t('leave')), dialog)}</nav>
  </main>`;
}

// The current DOM owns the preview. Replacing a published view clears it.
const previews = new WeakMap();
function paint(table, view, locale, slot, rot) {
  const t = key => digText(key, locale);
  previews.set(table, { slot, rot });
  const targets = view.targets[slot]?.[rot] ?? [];
  const masks = tunnelOrientations(view.hand[slot]);
  for (const hand of table.querySelectorAll('[data-slot]')) {
    const i = Number(hand.dataset.slot), selected = i === slot;
    hand.setAttribute('aria-pressed', String(selected));
    const mask = tunnelOrientations(view.hand[i])[selected ? rot : 0];
    hand.setAttribute('aria-label', handLabel(view.hand[i], mask, t));
    if (mask) hand.querySelector('.dig-card-glyph').innerHTML = tunnel(mask);
  }
  for (const button of table.querySelectorAll('button[data-cell]')) {
    const i = Number(button.dataset.cell), target = targets.includes(i);
    button.toggleAttribute('data-target', target);
    button.setAttribute('aria-label', cellLabel(view.cells[i], i, t, target));
  }
  table.querySelector('[data-control="dig-rotate"]').setAttribute('aria-disabled', String(masks.length < 2));
  table.querySelector('[data-control="dig-discard"]').setAttribute('aria-disabled', String(slot === null));
}

export function handleDigControl(clicked, { view, receipt, locale, modal, sheet, submit, host }) {
  const id = clicked.dataset.control, t = key => digText(key, locale);
  if (id === 'dig-rules' && (view || receipt)) {
    sheet(id, t('title'), digRules(locale), '', clicked);
    return true;
  }
  if (!view || !id.startsWith('dig-')) return false;
  if (id === 'dig-confirm-leave' && modal.open && modal.dataset.sheet === 'dig-leave') {
    submit('mg-forfeit');
    return true;
  }
  if (modal.open || clicked.getAttribute('aria-disabled') === 'true') return true;
  const table = clicked.closest('.dig-scene');
  if (!table) return false;
  const { slot, rot } = previews.get(table) ?? { slot: null, rot: 0 };
  if (clicked.dataset.slot !== undefined) {
    const next = Number(clicked.dataset.slot);
    paint(table, view, locale, next === slot ? null : next, 0);
  } else if (id === 'dig-rotate') {
    paint(table, view, locale, slot, (rot + 1) % tunnelOrientations(view.hand[slot]).length);
  } else if (id === 'dig-discard') submit('mg-discard', slot);
  else if (id === 'dig-cashout') submit('mg-cashout');
  else if (id === 'dig-leave') {
    const title = host?.abandon ?? t('leave');
    sheet(id, title, line(host?.abandonText ?? t('loss')), button('dig-confirm-leave', esc(title)), clicked);
  } else if (clicked.dataset.cell !== undefined) {
    const cell = Number(clicked.dataset.cell);
    if (view.targets[slot]?.[rot]?.includes(cell)) {
      const card = view.hand[slot];
      if (card === 'survey' || card === 'blast') submit(`mg-${card}`, slot, cell);
      else submit('mg-place', slot, cell, rot);
    } else if (view.cells[cell].vein) {
      const vein = view.cells[cell].vein;
      sheet('dig-vein', `${coordinate(cell)} · ${t(vein)}`, line(t('prize')), '', clicked);
    }
  } else return false;
  return true;
}
