import { minigameControl, minigameMarkup, minigameReceiptText, minigameText } from './minigame-view.js';
import { digDelta } from './dig-stage.js';
import { formatRelicRules } from './relic-format.js';
import { currentCustomEvent, currentCustomNode, customCache, customDraft, customMap, customMinigameEntry, customQuotes, customStock, isInstantPlaytest,
  resolveCustomDiscovery, resolveCustomOp } from '../engine/custom-run.js';
import { resolveFloorCard } from '../engine/floor-pack-deal.js';
import { resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { ERA_ROW_FIXTURES } from '../worlds/era-rules.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { battleStage } from './battle-stage-view.js';
import { portalTranslator } from './portal-copy.js';
import { CAMP_HREF } from './portal-routes.js';
import { SANDBOX_LANES } from './sandbox-lanes.js';
import { customCustodyMicro, customTranslator } from './custom-copy.js';
import { floorPackButton, sourceBadge } from './floor-pack-view.js';
import { artSlot } from './viewmodel.js';
import { labTranslator } from './lab-copy.js';
import { labBattleCues, labBattleModel, labDrawer } from './lab-view.js';
import { encounterPicker, minigamePrintingsFor, mixPicker, poolFooter, runPoolButton } from './sandbox-pool-view.js';
import { formatSourceLine } from './sandbox-source.js';
import { endpointTargetName, sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { endpointLines, endpointPanel, isSandboxRun, sandboxBattle, sandboxFormatting, sandboxPalette } from './sandbox-run-view.js';
import { towerTranslator } from './tower-copy.js';
import { choiceSteps, cardPrinter, effectsText, eraBattleModel, eraCardCatalog, eraPickerOptions, itemView } from './worlds-era-view.js';
import { eraText, eraStory } from './worlds-era-story.js';
import { backdrop, button, heading, inspectorZone, worldsHud } from './worlds-view.js';

const p = value => `<p>${esc(value)}</p>`;
const nav = (...items) => `<nav class="worlds-fixed era-nav">${items.join('')}</nav>`;
const icons = { normal: 'combat', elite: 'elite', endpoint: 'boss', shop: 'shop', rest: 'rest', attack: 'attack',
  talk: 'talk', observe: 'observe', deliver: 'treasure', heal: 'rest', upgrade: 'anvil', back: 'advance', move: 'advance' };
const eventChoice = (state, id) => currentCustomEvent(state)?.choices.find(choice => choice.id === id);
export const customPicker = (state, locale, verb, entity, selection) => eraPickerOptions(state, locale, verb, entity, selection, {
  ...sandboxFormatting(state, locale), findChoice: eventChoice,
  resolve: (s, id, target, pick) => resolveCustomOp(s, id === 'rest' ? ['rest', pick] : ['choice', id, target, pick]),
});

export const separateSave = locale => locale === 'zh' ? '独立存档 · 不推进故事进度' : 'Separate save · No Story progress';

export function customSetup(locale, { draft, practice = draft, panel, state, failed, blockReplace, expertOpen, drawerOpen }) {
  if (locale === 'zh-CN') locale = 'zh';
  const t = customTranslator(locale), pt = portalTranslator(locale), zh = locale === 'zh';
  const resume = panel === 'resume';
  const lanes = SANDBOX_LANES.map(({ id, title, example, shortExample }) => {
    const active = draft.lane === id, name = sandboxText(title, locale);
    const label = zh ? '开玩' : 'Play';
    const sample = id === 'practice-encounter' ? minigamePrintingsFor(practice.cupGameId).find(p => p.id === practice.printingId)?.title : null;
    return `<div class="sandbox-lane" data-lane="${id}">
      ${button(`select-${id}`, `<span aria-hidden="true">${active ? '✓' : '○'}</span>
        <strong>${esc(name)}</strong><small>${esc(sandboxText(sample ?? example, locale))}</small>
        <small class="short-example">${esc(sandboxText(sample ?? shortExample, locale))}</small>`,
        `data-select-lane="${id}" aria-pressed="${active}"`)}
      ${button(`play-${id}`, label, `data-play-lane="${id}" aria-label="${esc(label + (zh ? '：' : ': ') + name)}"`)}
    </div>`;
  }).join('');
  return `<div class="portal-shell sandbox-entry" data-portal-section="custom">
    <nav class="portal-header"><a class="portal-back" data-focus-key="camp" href="${CAMP_HREF}">${zh ? '回营' : 'Back to Camp'}</a>
      ${button('settings', esc(t('settings')), 'aria-haspopup="dialog"')}</nav>
    <main class="portal-body" data-panel-key="sandbox">
      <header><h1>${zh ? '沙盘' : 'Sandbox'}</h1><p>${separateSave(locale)}</p></header>
      ${resume ? `<section class="portal-resume">${button('resume-custom', esc(pt('resumeExpedition')))}
        ${p(pt('savedExpedition', t(state.heroId), state.scene.r))}</section>` : ''}
      ${blockReplace ? p(zh ? '无法读取沙盘存档。原存档已保留，无法覆盖。' :
        'Cannot read this Sandbox save. It is protected from replacement.') : panel === 'recovery' && !failed ? p(t('corrupt')) : ''}
      ${lanes}
      <details class="sandbox-expert" data-expand-key="expert"${expertOpen ? ' open' : ''}>
        <summary data-focus-key="expert">${zh ? '专家设置' : 'Expert settings'}</summary>
        ${expertOpen ? expertMarkup(locale, draft, drawerOpen) : ''}
      </details>
      ${state?.lab ? button('lab-summary', esc(labTranslator(locale)(resume ? 'summary' : 'lastSummary')), 'aria-haspopup="dialog"') : ''}
    </main>
    <footer class="portal-footer">${poolFooter()}</footer></div>`;
}

export function expertMarkup(locale, { hero, seedText, pool, lab, mix, printingId, cupGameId }, drawerOpen) {
  if (locale === 'zh-CN') locale = 'zh';
  const pt = portalTranslator(locale);
  return `<section class="portal-custom-form"><h2>${esc(pt('configureExpedition'))}</h2>
      <div class="custom-fields"><label>${esc(sandboxTranslator(locale)('startingJob'))}<select id="custom-hero" data-focus-key="hero">
        ${TRAVELER_JOBS.map(({ id, name }) => `<option value="${esc(id)}"${hero === id ? ' selected' : ''}>${esc(sandboxText(name, locale))}</option>`).join('')}
        </select></label><label>${esc(pt('seed'))}<input id="custom-seed" data-focus-key="seed" maxlength="128" value="${esc(seedText)}" autocomplete="off"></label></div>
      ${printingId ? `<label>${locale === 'zh' ? '练习场次' : 'Practice encounter'}<select id="custom-printing" data-focus-key="practice">
        ${minigamePrintingsFor(cupGameId).map(({ id, title }) => `<option value="${esc(id)}"${printingId === id ? ' selected' : ''}>${esc(sandboxText(title, locale))}</option>`).join('')}
      </select></label>` : ''}
      ${mixPicker(mix, locale)}
      <p class="sandbox-layers">${esc(sandboxTranslator(locale)('layers'))}</p>
      ${labDrawer(lab, locale, drawerOpen)}
      ${encounterPicker(pool, locale, cupGameId)}
    </section>`;
}

export function deliveryText(state, t) {
  const { sourceWorld, deliver } = customQuotes(state);
  return t('delivery', t(sourceWorld), t(deliver.itemId), t('goldShort', deliver.price), t('goldShort', deliver.gold));
}
export function customForecast(state, locale, op, result = resolveCustomOp(state, op)) {
  const t = customTranslator(locale);
  if (!result.allowed) return [t(result.reasonKey)];
  const { bargain, attack, upgrade, heal, quote } = result.params;
  if (bargain) return effectsText(state, locale, bargain.forecast, eventChoice(state, op[1]), true, sandboxFormatting(state, locale));
  if (attack) return [attack.quote ? t('duelQuote', attack.encounter.enemies[0].maxHp) :
    `${t('encounterSize', attack.encounter.enemies.length)} · ${t('rosterHp', attack.encounter.enemies.map(def => def.maxHp).join(' + '))}`,
    attack.ally ? `${t('allyBattle')} · ${eraText(attack.ally.assistName, locale)}` : t('noAlly'),
    ...effectsText(state, locale, attack.forecast ?? [], undefined, true, sandboxFormatting(state, locale))];
  if (quote) return [t('deliverQuote', (isSandboxRun(state) ? towerTranslator(locale) : t)(quote.itemId), t('goldShort', quote.gold))];
  if (heal != null) return [t('healed', heal)];
  if (upgrade) return state.lab || isSandboxRun(state) ? effectsText(state, locale, [{ type: 'upgrade', cards: [upgrade] }], undefined, true,
    sandboxFormatting(state, locale)) : [t('upgrade')];
  return [];
}

export function customModel(state, locale, group) {
  if (!state) return { locale, phase: 'setup', band: 'custom-setup', palette: 'base', cards: [], entities: [] };
  if (state.scene.kind === 'minigame' || isInstantPlaytest(state)) {
    return { locale, phase: 'minigame', band: 'minigame', palette: 'kiln', sandbox: true, cards: [], entities: [] };
  }
  const t = customTranslator(locale);
  const { scene } = state;
  const { kind, combat } = scene;
  const node = currentCustomNode(state), card = node?.card;
  const sandbox = isSandboxRun(state), quotes = customQuotes(state);
  const world = card?.source?.worldId ?? card?.sourceWorld ?? quotes.sourceWorld;
  const palette = sandbox ? sandboxPalette(world) : world;
  const endpoint = sandbox ? customMap(state) : null;
  const event = currentCustomEvent(state);
  const battleEvent = combat && card?.kind === 'event' ? (sandbox ? resolveEncounterPrinting : resolveFloorCard)(card) : null;
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent?.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const formatting = sandboxFormatting(state, locale);
  const defs = [...new Map([...eraCardCatalog(state, formatting.extraCards), ...(combat?.cards ?? [])].map(def => [def.id, def])).values()];
  const { print, zone } = cardPrinter(state, locale, defs, ally, formatting);
  const pileZones = combat ? ['drawPile', 'discardPile', 'exhaustPile'].map(id => zone(id, combat[id])) : [];
  const item = id => (formatting.getItem ?? itemView)(id, locale, defs);
  const phase = combat ? 'combat' : kind;
  const room = ['event', 'shop', 'rest', 'endpoint'].includes(kind);
  const band = combat ? 'combat' : room ? 'climb-node' : `custom-${phase}`;
  const vm = { locale, phase, band, world, palette, event, node, card, item, print, sandbox,
    stop: sandbox && sandboxTranslator(locale)(state.loot ? 'mixStop' : 'stop', scene.r), endpointLines: sandbox && endpointLines(endpoint.boss, quotes, locale),
    floor: world === 'kiln' ? 21 : 22, maxHp: state.maxHP, cards: [], entities: [],
    inspectorZones: [zone('run', state.deck), inspectorZone('items', state.items.map(item), t('items')), ...pileZones] };
  if (combat) return (sandbox ? sandboxBattle : state.lab ? labBattleModel : eraBattleModel)(state, vm, { battleEvent, defs, pileZones });
  if (!room) return vm;
  const targets = event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))] : kind === 'endpoint' ? (sandbox ? endpoint.contract.targets : EXPEDITION_WORLDS[world].endpoint.targets) : [ERA_ROW_FIXTURES[kind]];
  vm.entities = targets.map(entity => ({ ...entity,
    name: sandbox && kind === 'endpoint' ? endpointTargetName(entity, locale) :
      eraText(entity.name, locale) ?? t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[entity.id] ?? entity.id),
    ...artSlot(entity.icon ?? (entity.entityKind === 'character' ? 'player' : 'observe'), entity) }));
  vm.title = eraText(event?.title, locale) ?? (sandbox && kind === 'endpoint' ? sandboxText(card.title, locale) : t(kind));
  vm.paragraphs = sandbox && kind === 'endpoint' && ['act2', 'act3'].includes(world) ? [] : eraStory(state, vm);
  const fixed = (id, name, data = {}) => ({ id, name, type: 'command', direct: true, playable: true,
    rules: '', keywords: [], ...artSlot(icons[id] ?? 'blessing'), ...data });
  const targeted = (id, entityKind, name = t(id), micro = '') => {
    const targetIds = vm.entities.filter(entity => entity.entityKind === entityKind).map(entity => entity.id);
    const resolve = target => ['talk', 'observe'].includes(id) ? resolveCustomDiscovery(state, id, target) : resolveCustomOp(state, ['attack', target]);
    const legalTargets = targetIds.filter(target => resolve(target).allowed);
    return { ...fixed(id, name, { direct: false }), verb: id, targetIds, legalTargets, micro, explicitTarget: true,
      playable: Boolean(legalTargets.length), disabledReason: !legalTargets.length && targetIds.length ? t(resolve(targetIds[0]).reasonKey) : '' };
  };
  const discovery = [targeted('talk', 'character'), targeted('observe', 'object')].filter(card => card.targetIds.length);
  if (event) {
    const decisions = event.choices.filter(choice => choice.id !== 'pass').map(choice => {
      const target = choice.target ?? null;
      const op = ['choice', choice.id, target, null];
      const needsPicker = choiceSteps(state, choice.id, null, eventChoice).length > 0;
      const result = needsPicker ? customPicker(state, locale, choice.id, target, null) : resolveCustomOp(state, op);
      const playable = needsPicker ? result.options.length > 0 : result.allowed;
      const forecast = playable && !needsPicker ? customForecast(state, locale, op, result) : [];
      const custody = customCustodyMicro(locale, choice.id);
      return fixed(choice.id, eraText(choice.label ?? choice.name, locale) ?? choice.id, { op, playable, forecast, custody,
        micro: custody ?? forecast[0], picker: needsPicker && { verb: choice.id, entity: target },
        disabledReason: playable ? '' : needsPicker ? result.reason : t(result.reasonKey) });
    });
    const main = [...discovery, ...(card.site === 'peaceful' ? [] : [targeted('attack', 'character')])];
    vm.cards = decisions.length + main.length <= 5 ? [...decisions, ...main] : group ?
      [fixed('back', t('back'), { group: false }), ...decisions] : [fixed('event-choices', t('eventDecision'), { group: true }), ...main];
  } else if (kind === 'rest') {
    vm.cards = [fixed('heal', t('heal'), { op: ['rest', null], micro: t('healed', resolveCustomOp(state, ['rest', null]).params.heal) }),
      fixed('upgrade', t('upgrade'), { picker: { verb: 'rest', entity: null }, playable: customPicker(state, locale, 'rest', null, null).options.length > 0 }), ...discovery];
  } else if (kind === 'endpoint') {
    const { duel, deliver } = customQuotes(state), op = ['deliver'];
    const result = resolveCustomOp(state, op);
    vm.cards = [targeted('attack', 'character', t('duelQuote', duel.hp)), fixed('deliver', t('deliver'), { op, playable: result.allowed,
      micro: t('goldShort', deliver.gold), disabledReason: !result.allowed && t(result.reasonKey) }), ...discovery];
    if (!sandbox) vm.paragraphs.push(t('duelQuote', duel.hp), t('deliverQuote', t(deliver.itemId), t('goldShort', deliver.gold)));
    if (!state.items.includes(deliver.itemId)) vm.paragraphs.push(t('missingGood', (sandbox ? towerTranslator(locale) : t)(deliver.itemId)));
  } else vm.cards = discovery;
  return vm;
}

function routeMarkup(state, t, locale) {
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${customMap(state).rows.map((row, i) => `<li data-row="${i + 1}">
    <span>${i + 1}</span>${row.map(({ r, col, id, type }) => {
      const status = r === state.scene.r ? 'reachable' : r > state.scene.r ? 'locked' : state.route.includes(id) ? 'cleared' : 'closed';
      const name = type === 'move' ? sandboxTranslator(locale)('move') : t(type === 'event' ? 'mystery' : type);
      return button(`node-${r}-${col}`, type === 'event' ? '?' : `${icon(icons[type])} ${esc(name)}`,
        `data-node-type="${type}" data-node-status="${status}" data-row-pick="${r}" data-col="${col}"
        aria-label="${esc(`${t('climbRow', r)} · ${name} · ${t(`${status}Node`)}`)}" ${status === 'reachable' ? '' : 'disabled'}`);
    }).join('')}</li>`).join('')}</ol>`;
}

export function customMarkup(state, vm, { page, narrative, host = { kind: 'sandbox' }, before, action }) {
  const gameId = customMinigameEntry(state);
  const { locale, phase } = vm, t = customTranslator(locale);
  if (phase === 'minigame') {
    const receipt = state.minigameReceipt;
    const id = state.scene.gameId ?? receipt?.gameId;
    const delta = before?.saboteur && action ? digDelta(before, action, receipt ?? state.scene.view) : undefined;
    const html = minigameMarkup(state.scene.view, locale, { receipt, gameId: id, host, before, action, delta });
    if (!receipt || !isInstantPlaytest(state)) return html;
    // The shared Sandbox footer supplies the picker. Only a direct trial can restart.
    const again = button(minigameControl(id, 'again'), esc(minigameText('again', locale, id)));
    return html.replace('<nav>', '<nav>' + again);
  }
  narrative = state.minigameReceipt ? minigameReceiptText(state.minigameReceipt, locale, host) : narrative;
  const hud = worldsHud(state, vm, vm.sandbox ? (key, ...args) => key === 'floorChip' ? vm.stop : t(key, ...args) : t);
  const poolButton = vm.sandbox ? runPoolButton(locale) : floorPackButton(locale);
  const badge = vm.sandbox ? (vm.card ? `<span class="floor-pack-badge">${esc(formatSourceLine(vm.card, locale, { expert: false }))}</span>` : '') : sourceBadge(vm.card?.sourcePackId);
  const stop = vm.stop || t('climbRow', state.scene.r);
  const arrival = `<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${esc(stop)}</span>
    <span>${vm.card?.site === 'peaceful' ? `<strong class="custom-peaceful">${esc(t('peaceful'))}</strong> ` : ''}${badge}</span></div>`;
  const block = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${art(backdrop(vm.palette), 'backdrop')}${body}</main>`;
  const forecast = (line = '') => `<div class="worlds-forecast" data-testid="worlds-forecast">
    <div data-forecast-lane="narrative">${esc(narrative)}</div><div data-forecast-lane="mechanics">${esc(line)}</div></div>`;
  const hand = (cards, draft = false) => `<div class="hand worlds-hand" data-testid="hand" data-count="${cards.length}" style="--wide-columns:${Math.max(cards.length, 1)}"><div class="card-row">${cards.map(card => {
    const standard = cardTile(card, { locale, lod: draft ? 'draft' : undefined, microOnly: !draft });
    const tile = draft && state.loot && card.origin?.short ? standard.replace('<span class="card-rule">', () =>
      `<small class="sandbox-loot-origin">${esc(card.origin.short)}</small><span class="card-rule">`) : standard;
    const direct = card.custody ? 'data-custody data-control=' : 'data-control=';
    return card.direct ? tile.replace('data-card-id=', direct).replace(' aria-pressed="false"', '') : tile;
  }).join('')}</div></div>`;
  if (phase === 'combat') return battleStage(vm, { hud, job: state.heroId, page, narrative,
    meta: `<span class="battle-stop" data-testid="worlds-arrival">${vm.sandbox ? badge : `${esc(stop)} · ${badge}`}</span>`,
    action: poolButton, cues: vm.cues ?? (state.lab ? labBattleCues(vm) : undefined) });
  const quote = vm.sandbox ? endpointPanel(vm.endpointLines) : p(deliveryText(state, t));
  if (phase === 'map') return `${hud}${block(`<div class="climb-map-heading">${heading(t('climbMap'))}${quote}${narrative ? p(narrative) : ''}</div>${routeMarkup(state, t, locale)}`)}${nav(poolButton)}`;
  if (phase === 'reward') {
    const cache = customCache(state);
    if (cache.length) return `${hud}${arrival}${block(`<div class="stage-content custom-cache">${heading(t('cacheTitle'))}${p(t('cacheHint'))}
      ${cache.map(id => { const view = vm.item(id); return button(`cache-${id}`, `${art(view)}<span><strong>${esc(view.name)}</strong>
        <small>${esc(view.scopeLabel)}</small><span>${esc(formatRelicRules(view, locale))}</span></span>`); }).join('')}</div>`)}
      ${nav(button('skip-cache', esc(t('skipCache'))), poolButton)}`;
    return `${hud}${arrival}${block(`<div class="stage-content">${heading(t('draftTitle'))}${p(t('draftHint'))}</div>`)}
      ${hand(customDraft(state).map(id => ({ ...vm.print({ id: `draft-${id}`, cardId: id }), direct: true, playable: true })), true)}
      ${nav(button('skip-draft', esc(t('skipDraft'))), poolButton)}`;
  }
  const stock = phase === 'shop' ? `<ul class="custom-stock">${customStock(state).map(offer => {
    const { id, slot, sold, price, kind } = offer;
    const view = id && (kind === 'card' ? vm.print({ id, cardId: id }) : vm.item(id));
    const allowed = resolveCustomOp(state, ['buy', slot]).allowed;
    const origin = state.loot && kind === 'card' && view?.origin?.short;
    return `<li>${button(`buy-${slot}`, `<strong>${esc(view?.name ?? t('emptyStockSlot'))}${origin ? ` <span class="sandbox-loot-origin">${esc(origin)}</span>` : ''}${view?.labId ? ` <span class="lab-shop-cost">${esc(t('energyAmount', view.cost))}</span>` : ''}</strong><span>${esc(sold ? t('soldStockSlot') : price != null ? t('goldShort', price) : '')}</span>
      ${view && !sold ? `<small>${esc(kind === 'relic' ? formatRelicRules(view, locale) : view.rules || view.description)}</small>` : ''}`, `data-stock-slot="${slot}" ${allowed ? '' : 'disabled'}`)}</li>`;
  }).join('')}</ul>` : '';
  return `${hud}${arrival}${block(`<div class="climb-story-heading">${heading(vm.title)}${button('read-story', icon('observe'), `aria-label="${esc(t('readStory'))}" aria-haspopup="dialog"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t('storyRegion'))}">${phase === 'shop' ? quote : `${vm.sandbox && phase === 'endpoint' ? quote : ''}${vm.paragraphs.map(p).join('')}`}${stock}</div>
      <div class="worlds-targets" style="--targets:${vm.entities.length}">${vm.entities.map(entity => `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
        ${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span></button>`).join('')}</div>`, 'climb-story-stage')}
    ${forecast(t('gesture'))}${hand(vm.cards)}${nav(gameId && button(minigameControl(gameId, 'enter'),
      esc(minigameText('enter', locale, gameId)), 'aria-haspopup="dialog"'),
      phase !== 'endpoint' ? button('pass', esc(t('pass'))) : '', poolButton)}`;
}
