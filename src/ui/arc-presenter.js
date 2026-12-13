import { deepFreeze } from '../engine/types.js';
import { arcBackdrop, arcEnemy } from './arc-art.js';
import { arcPanel, arcText, localeOf } from './arc-panels.js';
import { arcStage, arcStageText } from './arc-stage.js';
import { esc } from './components/primitives.js';
import { minigameText } from './minigame-view.js';
import { towerTranslator } from './tower-copy.js';
import { eraText } from './worlds-era-story.js';
import { formatRelicRules } from './relic-format.js';
import { towerMarkup, towerModel } from './tower-view.js';

// One mounted Story screen. A repaint (even at the same revision) retires
// the previous registry. Never use the DOM to reconstruct an intent.
let current;
function publish({ html, actions, vm }) {
  current = Object.freeze({ html, vm, actions: deepFreeze(actions) });
  return current;
}

export function readArcAction(screen, key) {
  return screen && screen === current && typeof key === 'string' && Object.hasOwn(screen.actions, key)
    ? screen.actions[key] : null;
}

const canJourney = view => view.recall && !['minigame', 'clear'].includes(view.scene);

function controls(actions, view, locale, choice, label) {
  const button = (key, label, extra = '') => `<button type="button" class="arc-control arc-secondary"
    data-control="arc-${key}" data-arc-action="${key}" data-arc-focus-key="${key}" ${extra}>${esc(label)}</button>`;
  const local = id => {
    actions[id] = { kind: 'local', id };
    return button(id, arcText(id, locale), 'aria-haspopup="dialog"');
  };
  let guard = '';
  if (choice) {
    if (choice.enabled) actions['escort-guard'] = { kind: 'choice', key: choice.key };
    guard = button('escort-guard', `${arcStageText('guard', locale)} · ${choice.cost.energy} ⚡`,
      `data-arc-stage="escort" aria-label="${esc(label)}" ${choice.enabled ? '' : 'disabled'}`);
  }
  return guard + local('pause') + (canJourney(view) ? local('journey') : '');
}

const scroll = body => `<div style="grid-row:1/-1;min-height:0;overflow:auto">${body}</div>`;
function nav(body, decision = null) {
  const attr = ['endpoint', 'shop'].includes(decision) ? ` data-arc-decision="${decision}"` : '';
  return `<nav class="arc-actions"${attr} style="padding:8px 14px 0">${body}</nav>`;
}

function panelLabels(name, view, vm, leg) {
  const cardName = card => card && vm.print(card).name;
  const instance = id => leg.deck.find(card => card.id === id);
  const names = (ids, resolve) => Object.fromEntries(ids.map(id => [id, resolve(id)]));
  if (name === 'legacy') {
    const faces = list => Object.fromEntries(list.map(face => [face.id, cardName(face)]));
    return { cards: faces(view.legacy.cards), slots: faces(view.legacy.slots) };
  }
  if (name === 'refit') return { cards: names(view.pending.ids, id => cardName(instance(id))) };
  if (name === 'recall') {
    const cargo = [...leg.newCargo, ...leg.upgradeDeltas];
    const spoils = names(view.recall.eligibleIds, id => {
      const spoil = cargo.find(entry => entry.id === id);
      if (spoil?.relicId) return vm.item(spoil.relicId).name;
      return cardName(spoil?.card ?? instance(spoil?.instanceId));
    });
    return { spoils, stored: names(view.recall.autoIds, id => vm.item(id).name) };
  }
}

function panelScreen(name, view, local, locale, persona, vm, leg) {
  const panel = arcPanel({ name, view, local, locale, persona, labels: panelLabels(name, view, vm, leg) });
  const { actions } = panel;
  // The controller restores focus by matching the key on the next paint.
  if (name === 'pause') {
    actions.pause = actions.resume;
    delete actions.resume;
    panel.html = panel.html.replace('data-arc-action="resume"', 'data-arc-action="pause"');
  }
  if (name === 'legacy' && !actions['legacy-submit'].intent.pairs.length) delete actions['legacy-submit'];
  const pending = ['legacy', 'letter', 'refit'].includes(name);
  const html = pending ? `<section data-arc="pending" style="padding:0">${nav(controls(actions, view, locale))}${panel.html}</section>` : panel.html;
  // Retire combat targets while a replacement panel owns the screen.
  const panelVM = vm && { ...vm, phase: 'panel', band: 'arc-panel', cards: [], entities: [] };
  return publish({ html: ['journey', 'recall'].includes(name) ? html : scroll(html), actions, vm: panelVM });
}

// Public9 leaves copy keys empty for native verbs. Resolve only display
// text here. The original choice key still belongs to the controller.
function nativeCopy(choice, vm) {
  const { locale, event } = vm, t = towerTranslator(locale);
  const [verb, entity, option] = choice.key.split('/');
  const { args } = choice;
  const local = (en, zh) => locale === 'zh' ? zh : en;
  const card = cardId => {
    const face = vm.print({ id: cardId, cardId });
    return [face.name, face.rules];
  };
  const authored = event?.choices.find(c => c.id === verb);
  if (authored) return [eraText(authored.label, locale)];
  switch (verb) {
    case 'contract': return choice.intent?.accept ?? (option === 'true')
      ? [local('Accept the escort', '签下护送契约'), local('Guard the convoy in two fights and bring the act material.', '在两场战斗中保护车队，并备好本幕材料。')]
      : [local('Decline the escort', '暂不签约')];
    case 'draft': return args.cardId ? card(args.cardId) : [t('skipDraft')];
    case 'smith': return [t('smith'), t('upgrade')];
    case 'work': return [local('Work for the act material', '代工取得本幕材料')];
    case 'buy': {
      if (!args.id) return [t('soldStockSlot')];
      if (args.kind === 'card') return card(args.id);
      const item = vm.item(args.id);
      return [item.name, formatRelicRules(item, locale)];
    }
    case 'rest': return choice.picker ? [t('upgrade')] : [t('rest'), t('healed', args.heal)];
    case 'pass': return [t('leaveNode')];
    case 'mg-start': return [minigameText('enter', locale, entity)];
    case 'return': return [t('finishReturn')];
    case 'next-floor': return [t('onwardCamp')];
    case 'freight': return [t('freight'), vm.item(entity).name];
    case 'talk': case 'observe': case 'attack': {
      const target = [...(event?.cast ?? []), ...(event?.fixtures ?? [])].find(e => e.id === entity);
      return [t(verb), eraText(target?.name, locale)];
    }
    case 'stillness': case 'heal': case 'embark': return [t(verb)];
    case 'infirmary-aid': return [t('heal')];
    case 'salvage-card': case 'salvage-relic': return [t('salvage')];
    case 'upgrade-track': return [t('upgrade')];
    case 'SWITCH_JOB': return [arcText(entity, locale)];
    case 'address': return [entity === '-' ? t('back') : t('reconstruction')];
    default: return [];
  }
}

function stageScreen(view, local, vm, copy) {
  const { locale } = vm;
  const formatItem = id => {
    const item = vm.item(id);
    return { name: item.name, rules: formatRelicRules(item, locale) };
  };
  const labels = new Map();
  const choices = view.choices.map(choice => {
    if (choice.titleKey) return choice;
    const [title, body] = nativeCopy(choice, vm);
    if (!title) return choice;
    const titleKey = choice.key.startsWith('pass/') ? 'leave' : 'title/' + choice.key;
    const bodyKey = choice.bodyKey || (body ? 'body/' + choice.key : '');
    labels.set(titleKey, title);
    if (!choice.bodyKey && body) labels.set(bodyKey, body);
    return { ...choice, titleKey, bodyKey };
  });
  const deploy = view.pending?.kind === 'deploy';
  const doors = view.pending ? [] : view.doors;
  const draft = choices.some(choice => choice.key.startsWith('draft/'));
  const list = !deploy && !doors.length && choices.length && !draft;
  const scene = deploy ? 'reward' : list && !['shop', 'rest', 'district', 'revisit', 'endpoint'].includes(view.scene)
    ? 'event' : view.scene;
  const endpoint = !view.pending && !draft && !doors.length &&
    (scene === 'endpoint' || view.row === 11 && choices.some(c => c.key.startsWith('deliver/')));
  const primary = endpoint && choices.some(c => c.intent?.verbId === 'duel')
    ? choices.filter(c => c.intent?.verbId !== 'attack') : choices;
  const stage = arcStage({
    view: { ...view, doors, scene, choices: primary, notice: local.dismissed ? null : view.notice },
    local, locale, copy: (key, lang) => labels.get(key) ?? copy(key, lang), formatItem, balance: vm.view.gold,
  });
  if (!stage.decision && view.notice && !local.dismissed) {
    stage.actions.dismiss = { kind: 'local', id: 'cancel' };
    stage.html += `<button type="button" class="arc-control arc-secondary" data-arc-action="dismiss">${esc(arcText('cancel', locale))}</button>`;
  }
  if (!stage.decision && !['reward', 'treasure', 'relic'].includes(scene)) {
    for (const relic of view.relics) {
      const item = formatItem(relic.id);
      const lines = [['relicRules', item.rules], ['relicWhen', copy(relic.triggerKey, locale)],
        ['relicEffect', copy(relic.effectKey, locale)], ['relicSynergy', copy(relic.synergyKey, locale)]];
      const body = lines.filter(([, text]) => text).map(([label, text]) =>
        `<p><strong>${esc(arcStageText(label, locale))}</strong> ${esc(text)}</p>`).join('');
      stage.html += `<section data-arc="relic"><article class="arc-stage-relic" data-arc-relic="${esc(relic.id)}">
        <h3 class="arc-stage-relic-name">${esc(item.name)}</h3>${body}</article></section>`;
    }
  }
  for (const [key, action] of Object.entries(stage.actions)) {
    if (action.kind === 'choice' && !view.choices.some(c => c.key === action.key && c.enabled)) delete stage.actions[key];
  }
  return stage;
}

export function presentArc({ api, state, local = {}, locale = 'zh', persona, page = 0, narrative = '', subhand, story }) {
  locale = localeOf(locale);
  if (state === null) return panelScreen('start', null, local, locale, persona, null);
  const view = api.arcPublic(state), tower = api.arcTower(state);
  const vm = towerModel(tower, locale, { subhand, dismissed: local.dismissed, arcView: view });
  const review = view.recall && view.scene !== 'clear' && ['journey', 'recall'].includes(local.dialog);
  const name = local.dialog === 'pause' || review ? local.dialog : view.pending?.kind;
  if (['pause', 'journey', 'recall', 'letter', 'refit', 'legacy'].includes(name)) {
    return panelScreen(name, view, local, locale, persona, vm, tower.activeLeg);
  }
  const combat = vm.phase === 'combat';
  const native = !view.pending && (combat || vm.phase === 'minigame');
  const stage = native ? { html: '', actions: {} } : stageScreen(view, local, vm, api.storyCopy);
  let guard;
  if (native && combat && view.contract?.accepted) {
    const { stamps, required } = view.contract;
    guard = view.choices.find(c => c.intent?.op === 'guard' || c.key.split('/').includes('guard'));
    narrative = guard ? arcStageText('escortLine', locale, stamps.length, required, guard.cost.energy)
      : arcStageText('escortSpent', locale, stamps.length, required);
  }
  const toolbar = controls(stage.actions, view, locale, guard, narrative);
  const body = native ? toolbar : nav(toolbar, stage.decision) + stage.html;
  const arcArt = { depth: view.depth, enemy: arcEnemy, backdrop: arcBackdrop };
  if (!tower.activeLeg || (!native && (combat || vm.phase === 'minigame'))) {
    const html = scroll(`<section data-arc="interlude" style="padding:0">${body}</section>`);
    return publish({ html, vm: { ...vm, phase: 'panel', band: 'arc-panel', cards: [] }, actions: stage.actions });
  }
  const html = towerMarkup(tower, { ...vm, persona }, { page, narrative, arcStage: body, arcArt, story });
  return publish({ html, vm, actions: stage.actions });
}
