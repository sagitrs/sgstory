import { DWARVEN_VEIN_DIG_V2, MINE_WIDTH, SABOTEUR_MINE_WIDTH, tunnelOrientations } from '../engine/dwarven-vein-dig.js';
import { digDirections, digPreview, digRecap, digTile } from './dig-stage.js';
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
const saboteurCopy = {
  title: ['Dwarven Vein Dig · Saboteur Duel', '矮人掘金道 · 破坏者对抗版'],
  intro: ['Read the Saboteur’s next move and protect your route.', '看清破坏者的下一步，守住你的巷道。'],
  short: ['Saboteur Duel', '破坏者对抗'], intent: ['Enemy Intent', '敌方预告'],
  hidden: ['Hidden', '暗堆'], spent: ['Out of cards', '敌牌已用完'],
  hub: ['Reinforced Hub', '加固岔口'], 'dead-end': ['Dead End', '死胡同'],
  rockfall: ['Rockfall', '落石'], stumble: ['Stumble', '失手'],
  recap: ['Recap', '回顾'], noRecap: ['No reactions yet.', '破坏者尚未出手。'],
  noTarget: ['no legal target', '无合法目标'], deduced: ['Deduced', '推断'],
  cancel: ['Cancel', '取消'], confirm: ['Confirm', '确认'],
  safe: ['No counterattack this turn', '本次不会反击'],
  warning: ['Discard may trigger a counterattack', '弃牌可能触发反击'],
  only: ['Only one legal orientation', '仅一个合法朝向'],
  blocked: ['No orientation connects and matches here', '无朝向可匹配并连通入口'],
  occupied: ['Requires an empty dig site', '只能铺在空施工格'],
  surveyTarget: ['Choose a hidden vein', '请选择未揭暗脉'],
  blastTarget: ['Choose a tunnel or plug', '请选择巷道或岩塞'],
  handCount: ['Cards', '手牌'], lastMark: ['Last sabotage site', '最近破坏位置'],
};
export const digText = (key, locale, gameId) =>
  ((gameId === DWARVEN_VEIN_DIG_V2 ? saboteurCopy[key] : undefined) ?? copy[key])?.[locale === 'zh' ? 1 : 0];
const line = value => `<p>${esc(value)}</p>`;
const labelGold = (gold, locale) => locale === 'zh' ? `${gold} 金` : `${gold}G`;
const coordinate = (cell, width) => `${String.fromCharCode(65 + cell % width)}${1 + Math.floor(cell / width)}`;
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
Object.assign(glyphs, {
  'dead-end': '<path d="M3 32h15m0-10 12-6 15 6 6 12-9 13-15 2-13-13Zm12-6 4 13-9 6 6 13"/>',
  rockfall: '<path d="M15 6l10 10m7-11 6 12m12-7-3 12M16 39l14-14 19 7 4 16-13 9-17-4Z"/>',
  stumble: '<path d="M25 12h14l-4 27h-6Zm7 38h.1"/>',
});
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

export function saboteurRules(locale) {
  const paragraphs = locale === 'zh' ? [
    '从 A2 入口和 B2 加固岔口铺路，接通东侧暗脉即结算。金脉 22 金、小矿 9 金、塌方 0 金。',
    '选择隧道，选格前后均可旋转，确认后铺设。每条共边的开口都要匹配，新格须连通入口。手牌用完补原槽。起手三岔、直道、勘脉图，首次补牌必为爆破。',
    '铺路或弃牌后，破坏者打出一张明牌。死胡同封堵一个出口，落石拆除一块连通的普通旧巷道，失手或无合法目标也消耗牌。刚铺的隧道和加固岔口免受落石。',
    '矿工共 12 张牌，包括 2 直道、2 弯道、3 三岔、1 四通、2 勘脉图、2 爆破。破坏者共 6 张牌，包括 3 死胡同、2 落石、1 失手。',
    '勘脉图揭开一格暗脉，揭开两格可推断第三格。爆破可拆除普通巷道和岩塞。使用工具不会触发反击。',
    '收工或耗尽手牌时，若仍连通 C 列或更深处可得 4 金，否则得 0 金。离桌不计收益。',
    '优先截断接近已知金脉的路线，也会压缩出口。同分处理编号较小的格。',
  ] : [
    'Dig from A2 through the reinforced hub at B2. Reaching a vein settles the table. Gold pays 22G, minor ore 9G, and a cave-in 0G.',
    'Rotate before or after choosing a highlighted square, then confirm placement. Shared edges must match and the new tunnel must connect to the entrance. Your opening hand is Tee, Straight and Survey. The first refill is Blast.',
    'After you place or discard, the Saboteur plays its face-up card. Dead End plugs one outlet. Rockfall removes an older connected tunnel. Stumble and cards with no legal target are spent. The hub and your newest tile are safe from Rockfall this turn.',
    'The miner has 12 cards: 2 Straights, 2 Bends, 3 Tees, 1 Cross, 2 Surveys and 2 Blasts. The Saboteur has 3 Dead Ends, 2 Rockfalls and 1 Stumble.',
    'Survey reveals a vein. Reveal two to deduce the third. Blast removes normal tunnels and plugs. Tools give the Saboteur no turn.',
    'Cash out or run out of cards with a connected tunnel in column C or farther for 4G. A shallower mine or leaving the table pays 0G.',
    'It blocks the shortest routes to known gold first. Ties go to the earlier square.',
  ];
  return paragraphs.map(line).join('') + `<details><summary>${locale === 'zh' ? '评分细则' : 'Target scoring'}</summary>${
    line(locale === 'zh' ? '金脉权重 6，小矿或未知 2，塌方 0。同格同分取较小的旋转编号。' :
      'Gold has weight 6, ore and unknown have weight 2, and cave-ins have weight 0. On the same square, ties go to the earlier rotation.')
  }</details>`;
}

function recapText(entry, locale) {
  const name = digText(entry.card, locale, DWARVEN_VEIN_DIG_V2);
  if (entry.reason === 'stumble') return name;
  if (entry.reason === 'no-target') return `${name} · ${digText('noTarget', locale, DWARVEN_VEIN_DIG_V2)}`;
  const at = coordinate(entry.cell, SABOTEUR_MINE_WIDTH);
  return locale === 'zh' ? `${at} ${entry.card === 'dead-end' ? '被封' : name}` : `${name} at ${at}`;
}

function playerAnnouncement(view, locale, width) {
  const t = key => digText(key, locale);
  const { last } = view;
  if (!last) return t('opened');
  if (last.verb === 'mg-discard') return `${t('discarded')} · ${t(last.card)}`;
  const at = coordinate(last.cell, width);
  if (last.verb === 'mg-survey') return `${t('surveyed')} · ${at} · ${t(view.cells[last.cell].vein)}`;
  return `${t(last.verb === 'mg-place' ? 'placed' : 'blasted')} · ${at}`;
}

export function digAnnouncement(view, locale) {
  const player = playerAnnouncement(view, locale, view.saboteur ? SABOTEUR_MINE_WIDTH : MINE_WIDTH);
  const entry = view.saboteur?.recap.at(-1);
  return entry && view.last?.reacted ? `${player} · ${recapText(entry, locale)}` : player;
}

export const digReceiptText = ({ outcome, gold }, locale) => `${digText(outcome, locale)} · ${labelGold(gold, locale)}`;

function cellLabel(cell, index, t, target, width, marked) {
  return [coordinate(index, width), t(goalKey(cell)), cell.deduced && t('deduced'), marked && t('lastMark'), cell.kind === 'tunnel' && t(cell.connected ? 'open' : 'island'),
    cell.mask && portLabel(cell.mask, t), target && t('target')].filter(Boolean).join(' · ');
}

export function digMarkup(view, locale, { story, receipt, host, gameId, before, delta }) {
  const duel = gameId === DWARVEN_VEIN_DIG_V2;
  const width = duel ? SABOTEUR_MINE_WIDTH : MINE_WIDTH;
  const t = key => digText(key, locale, gameId);
  const b = (id, key, attrs = '') => button(id, esc(t(key)), attrs);
  const header = `<header><h1>${t(duel ? 'short' : 'title')}</h1>${b('dig-rules', 'rules', dialog)}
    ${host ? host.settings : receipt ? '' : story ? b('hamlet-recall', 'recall', dialog) : b('settings', 'settings', dialog)}</header>`;
  if (receipt) return `<main class="minigame-scene dig-scene${duel ? ' dig-duel' : ''}" data-testid="dig-receipt">${header}
    <div class="forge-intro">${host ? line(`${host.practice} · ${host.prize}`) : ''}</div>
    <div class="dig-result" data-outcome="${receipt.outcome}">${icon(receipt.outcome)}
      <strong>${esc(digReceiptText(receipt, locale))}</strong>${duel && delta ? digRecap(delta, locale) : ''}</div><div></div><div></div>
    <nav>${b('dig-again', 'again', disabled(Boolean(host?.againDisabled)))}
      ${button('dig-picker', esc(host?.back ?? t('picker')))}</nav></main>`;

  const enemy = view.saboteur;
  const marked = enemy?.recap.findLast(entry => entry.cell !== undefined)?.cell;
  const intent = enemy ? `<div class="dig-intent"><p><strong>${esc(t('intent'))}</strong>
      ${enemy.faceUp ? icon(enemy.faceUp) : ''}<span>${esc(t(enemy.faceUp ?? 'spent'))}</span></p>
    <p>${esc(t('hidden'))} · ${Object.entries(enemy.remaining).map(([card, count]) => `${esc(t(card))} ${count}`).join(' · ')}</p></div>` :
    `<div class="forge-intro">${line(host ? `${host.practice} · ${t('intro')}` : t('intro'))}${line(t('risk'))}</div>`;
  return `<main class="minigame-scene dig-scene${duel ? ' dig-duel' : ''}" data-testid="dig-table">${header}
    ${intent}
    <div class="dig-board-space"><div class="dig-board" role="group" aria-label="${t('board')}">
      ${view.cells.map((cell, i) => {
        const tile = duel ? digTile(cell, i, { before, delta }) : '';
        const face = tile || (cell.kind === 'tunnel' ? tunnel(cell.mask) : cell.kind === 'empty' ? '' : icon(goalKey(cell)));
        const attrs = `class="dig-cell" data-cell="${i}" data-kind="${cell.kind}" aria-label="${esc(cellLabel(cell, i, t, false, width, i === marked))}"
          ${i === marked ? 'data-sabotage-mark' : ''} ${cell.deduced ? 'data-deduced' : ''} ${cell.vein ? `data-vein="${cell.vein}"` : ''} ${cell.kind === 'tunnel' ? `data-connected="${cell.connected}"` : ''}`;
        const content = `${face}<small aria-hidden="true">${coordinate(i, width)}</small>
          ${cell.vein ? `<span class="dig-vein-label" aria-hidden="true">${t(veinBadge[cell.vein])}${cell.deduced ? `<br>${t('deduced')}` : ''}</span>` : ''}`;
        return ['bedrock', 'entrance', 'hub'].includes(cell.kind)
          ? `<div ${attrs} role="img">${content}</div>`
          : button(`dig-cell-${i}`, content, attrs);
      }).join('')}
    </div></div>
    ${enemy ? `<div class="dig-feedback"><div data-dig-history>
      ${(delta && digRecap(delta, locale)) || line(digAnnouncement(view, locale))}${line(`${t('handCount')} ${view.hand.filter(Boolean).length} · ${t('deck')} ${view.remaining}`)}</div>
      ${b('dig-recap', 'recap', dialog)}
      <div data-dig-status role="status" hidden><p data-dig-message></p>${line(t('warning'))}</div>
      ${b('dig-discard', 'discard', 'hidden ' + disabled(true))}</div>` :
      `<div class="dig-feedback"><p>${esc(digAnnouncement(view, locale))}</p><span>${t('deck')} · ${view.remaining}</span></div>`}
    <div class="dig-hand" role="group" aria-label="${t('hand')}">${view.hand.map((card, slot) => {
      const [mask] = tunnelOrientations(card);
      return button(`dig-slot-${slot}`, `<span class="dig-card-glyph">${mask ? tunnel(mask) : card ? icon(card) : ''}</span>
        <strong>${t(card ?? 'emptySlot')}</strong>${card === 'survey' || card === 'blast' ? `<small>${t(card === 'survey' ? 'peek' : 'clear')}</small>` : ''}`,
      `data-slot="${slot}" aria-label="${esc(handLabel(card, mask, t))}" aria-pressed="false" ${disabled(!card)}`);
    }).join('')}</div>
    <nav>${duel ? ['rotate', 'cancel', 'confirm'].map(key => b('dig-' + key, key, 'hidden ' + disabled(true))).join('') +
      button('dig-cashout', esc(`${t('cash')} ${labelGold(view.cashoutGold, locale)}`)) :
      b('dig-rotate', 'rotate', disabled(true)) + b('dig-discard', 'discard', disabled(true)) + b('dig-cashout', 'cash')}${button('dig-leave', esc(host?.abandon ?? t('leave')), dialog)}</nav>
  </main>`;
}

// The current DOM owns the preview. Replacing a published view clears it.
const previews = new WeakMap();
function paint(table, view, locale, slot, rot, gameId) {
  const width = view.saboteur ? SABOTEUR_MINE_WIDTH : MINE_WIDTH;
  const t = key => digText(key, locale, gameId);
  const duel = gameId === DWARVEN_VEIN_DIG_V2;
  if (!duel) previews.set(table, { slot, rot });
  const targets = (duel ? view.targets[slot]?.flat() : view.targets[slot]?.[rot]) ?? [];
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
    button.setAttribute('aria-label', cellLabel(view.cells[i], i, t, target, width, button.hasAttribute('data-sabotage-mark')));
  }
  if (duel) return;
  table.querySelector('[data-control="dig-rotate"]').setAttribute('aria-disabled', String(masks.length < 2));
  table.querySelector('[data-control="dig-discard"]').setAttribute('aria-disabled', String(slot === null));
}

const control = (table, key) => table.querySelector(`[data-control="dig-${key}"]`);
const atCell = (table, cell) => table.querySelector(`button[data-cell="${cell}"]`);
const rotations = ({ view, slot, cell, card }) => tunnelOrientations(card)
  .flatMap((_, rot) => cell === null || view.targets[slot]?.[rot]?.includes(cell) ? [rot] : []);
const routeOf = (table, options) => options.route ?? table.ownerDocument?.location?.href;

function paintPreview(table, state) {
  const { view, slot, card, cell, rot, locale, mode } = state;
  const t = key => digText(key, locale, DWARVEN_VEIN_DIG_V2);
  const active = slot !== null, locked = mode === 'locked';
  const masks = tunnelOrientations(card);
  const choices = rotations(state);
  // Hover can suggest a different angle without changing the player's hand.
  const angle = choices.includes(rot) ? rot : choices[0];
  const legal = active && cell !== null && (masks.length ? angle !== undefined : view.targets[slot]?.[0]?.includes(cell));
  const canRotate = masks.length > 1 && (!locked || choices.length > 1);
  table.querySelector('.dig-stage-preview')?.remove();
  table.querySelector('[data-preview]')?.removeAttribute('data-preview');
  if (cell !== null) {
    const target = atCell(table, cell);
    target.dataset.preview = legal ? mode : 'illegal';
    if (legal) target.insertAdjacentHTML('beforeend', masks.length ? digPreview(masks[angle]) :
      svg(glyphs[card], 'dig-stage-preview'));
  }
  const message = [];
  if (cell !== null) message.push(coordinate(cell, SABOTEUR_MINE_WIDTH));
  if (cell !== null && !legal) {
    message.push(t(!masks.length ? card + 'Target' : view.cells[cell].kind === 'empty' ? 'blocked' : 'occupied'));
  } else if (active) {
    if (!masks.length) message.push(t(card), t('safe'));
    else {
      message.push(digDirections(masks[angle], locale));
      if (!canRotate) message.push(t('only'));
    }
  }
  table.querySelector('[data-dig-message]').textContent = message.join(' · ');
  table.querySelector('[data-dig-status]').hidden = !active;
  table.querySelector('[data-dig-history]').hidden = active;
  for (const key of ['cashout', 'leave', 'recap']) control(table, key).hidden = active;
  for (const [key, enabled] of Object.entries({
    rotate: canRotate, cancel: active, confirm: locked && legal, discard: active && view.legal.includes('mg-discard'),
  })) {
    const button = control(table, key);
    button.hidden = !active;
    button.setAttribute('aria-disabled', String(!enabled));
  }
}

// Also callable by hosts that invalidate a scene without replacing its DOM.
export function clearDigPreview(table) {
  const state = previews.get(table);
  if (!state?.controller) return;
  state.controller.abort();
  previews.delete(table);
  paint(table, state.view, state.locale, null, 0, DWARVEN_VEIN_DIG_V2);
  paintPreview(table, { ...state, slot: null, card: null, cell: null, mode: 'hand' });
}

function aim(table, state, cell, mode) {
  state.cell = cell;
  state.mode = mode;
  if (mode === 'locked') {
    const legal = rotations(state);
    if (legal.length && !legal.includes(state.rot)) {
      state.rot = legal[0];
      paint(table, state.view, state.locale, state.slot, state.rot, DWARVEN_VEIN_DIG_V2);
    }
  }
  paintPreview(table, state);
}

function selectCard(table, options, slot) {
  const { view, locale, sceneToken = view, version, signal } = options;
  const card = view.hand[slot];
  if (!card || signal?.aborted) return;
  const controller = new AbortController();
  const state = { view, locale, sceneToken, version, route: routeOf(table, options), controller,
    slot, card, rot: 0, cell: null, mode: 'hand' };
  previews.set(table, state);
  const cancel = () => clearDigPreview(table);
  const listen = (type, handler) => table.addEventListener(type, handler, { signal: controller.signal });
  signal?.addEventListener('abort', cancel, { signal: controller.signal });
  const cellOf = target => target?.closest?.('button[data-cell]');
  const preview = event => {
    const target = cellOf(event.target);
    if (target && state.mode !== 'locked' && event.pointerType !== 'touch') {
      aim(table, state, Number(target.dataset.cell), 'preview');
    }
  };
  const leave = event => {
    const target = cellOf(event.target);
    if (!target || target === cellOf(event.relatedTarget)) return;
    if (event.buttons) cancel();
    else if (state.mode === 'preview') aim(table, state, null, 'hand');
  };
  listen('pointerover', preview);
  listen('focusin', preview);
  listen('pointerout', leave);
  listen('focusout', leave);
  listen('pointercancel', cancel);
  listen('dragend', cancel);
  listen('pointermove', event => {
    const target = cellOf(event.target);
    if (target && event.buttons && target.hasPointerCapture?.(event.pointerId) &&
        target !== cellOf(table.ownerDocument.elementFromPoint(event.clientX, event.clientY))) cancel();
  });
  listen('keydown', event => {
    const target = cellOf(event.target);
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
      control(table, 'slot-' + slot).focus();
    } else if (target && event.key === 'Enter') {
      event.preventDefault();
      aim(table, state, Number(target.dataset.cell), 'locked');
    } else if (target && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const width = SABOTEUR_MINE_WIDTH;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -width, ArrowDown: width }[event.key];
      const from = Number(target.dataset.cell);
      for (let i = from + step; i >= 0 && i < view.cells.length; i += step) {
        if (Math.abs(step) === 1 && Math.floor(i / width) !== Math.floor(from / width)) break;
        const next = atCell(table, i);
        if (next) {
          next.focus();
          break;
        }
      }
    }
  });
  paint(table, view, locale, slot, 0, DWARVEN_VEIN_DIG_V2);
  paintPreview(table, state);
}

function duelControl(table, clicked, options) {
  const { view, submit } = options;
  const { control: id, slot, cell } = clicked.dataset;
  const state = previews.get(table);
  if (slot !== undefined) {
    clearDigPreview(table);
    if (Number(slot) !== state?.slot) selectCard(table, options, Number(slot));
  } else if (!state) {
    return ['dig-rotate', 'dig-confirm', 'dig-cancel', 'dig-discard'].includes(id);
  } else if (id === 'dig-cancel') {
    clearDigPreview(table);
    control(table, 'slot-' + state.slot).focus();
  } else if (cell !== undefined) aim(table, state, Number(cell), 'locked');
  else if (id === 'dig-rotate') {
    const locked = state.mode === 'locked';
    const choices = rotations(locked ? state : { ...state, cell: null });
    if (choices.length > 1) {
      state.rot = choices[(choices.indexOf(state.rot) + 1) % choices.length];
      paint(table, view, state.locale, state.slot, state.rot, DWARVEN_VEIN_DIG_V2);
      aim(table, state, locked ? state.cell : null, locked ? 'locked' : 'hand');
    }
  } else if (id === 'dig-confirm' || id === 'dig-discard') {
    const { card, slot, cell, rot, mode } = state;
    const selected = control(table, 'slot-' + slot)?.getAttribute('aria-pressed') === 'true';
    const locked = mode === 'locked' && atCell(table, cell)?.dataset.preview === 'locked';
    clearDigPreview(table);
    const tool = card === 'blast' || card === 'survey';
    const verb = id === 'dig-discard' ? 'mg-discard' : tool ? 'mg-' + card : 'mg-place';
    if (!selected || !view.legal.includes(verb) || view.hand[slot] !== card || view.phase !== 'play') return true;
    if (verb === 'mg-discard') submit(verb, slot);
    else if (locked && view.targets[slot]?.[rot]?.includes(cell)) {
      if (tool && rot === 0) submit(verb, slot, cell);
      else if (!tool && tunnelOrientations(card)[rot]) submit(verb, slot, cell, rot);
    }
  } else return false;
  return true;
}

export function handleDigControl(clicked, options) {
  const { view, receipt, locale, modal, sheet, submit, host, gameId, sceneToken = view, version } = options;
  const table = clicked.closest('.dig-scene');
  const current = previews.get(table);
  if (current && !current.controller && gameId === DWARVEN_VEIN_DIG_V2) {
    previews.delete(table);
    return true;
  }
  if (current?.controller && (!view || receipt || options.signal?.aborted || gameId !== DWARVEN_VEIN_DIG_V2 || table.isConnected === false ||
      current.sceneToken !== sceneToken || current.locale !== locale || current.version !== version ||
      current.route !== routeOf(table, options) || current.card !== view.hand[current.slot])) {
    clearDigPreview(table);
    return true;
  }
  const id = clicked.dataset.control, t = key => digText(key, locale, gameId);
  if (id === 'dig-rules' && (view || receipt)) {
    sheet(id, t('title'), (gameId === DWARVEN_VEIN_DIG_V2 ? saboteurRules : digRules)(locale), '', clicked);
    return true;
  }
  if (!view || !id.startsWith('dig-')) return false;
  if (id === 'dig-confirm-leave' && modal.open && modal.dataset.sheet === 'dig-leave') {
    submit('mg-forfeit');
    return true;
  }
  if (modal.open || clicked.getAttribute('aria-disabled') === 'true') return true;
  if (!table) return false;
  if (gameId === DWARVEN_VEIN_DIG_V2 && duelControl(table, clicked, options)) return true;
  const { slot, rot } = previews.get(table) ?? { slot: null, rot: 0 };
  if (clicked.dataset.slot !== undefined) {
    const next = Number(clicked.dataset.slot);
    paint(table, view, locale, next === slot ? null : next, 0, gameId);
  } else if (id === 'dig-rotate') {
    paint(table, view, locale, slot, (rot + 1) % tunnelOrientations(view.hand[slot]).length, gameId);
  } else if (id === 'dig-discard') submit('mg-discard', slot);
  else if (id === 'dig-cashout') submit('mg-cashout');
  else if (id === 'dig-recap' && view.saboteur) {
    const { recap } = view.saboteur;
    const body = recap.length ? `<ol class="dig-recap">${recap.map(entry => `<li>${esc(recapText(entry, locale))}</li>`).join('')}</ol>` : line(t('noRecap'));
    sheet(id, t('recap'), body, '', clicked);
  } else if (id === 'dig-leave') {
    const title = host?.abandon ?? t('leave');
    sheet(id, title, line(host?.abandonText ?? t('loss')), button('dig-confirm-leave', esc(title)), clicked);
  } else if (clicked.dataset.cell !== undefined) {
    const cell = Number(clicked.dataset.cell);
    if (gameId !== DWARVEN_VEIN_DIG_V2 && view.targets[slot]?.[rot]?.includes(cell)) {
      const card = view.hand[slot];
      if (card === 'survey' || card === 'blast') submit(`mg-${card}`, slot, cell);
      else submit('mg-place', slot, cell, rot);
    } else if (view.cells[cell].vein) {
      const vein = view.cells[cell].vein;
      sheet('dig-vein', `${coordinate(cell, view.saboteur ? SABOTEUR_MINE_WIDTH : MINE_WIDTH)} · ${t(vein)}`, line(t('prize')), '', clicked);
    }
  } else return false;
  return true;
}
