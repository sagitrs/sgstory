import { resolveCardDefinition } from '../engine/effects.js';
import { inspectLabPlay, previewLabEndTurn, resolveLabCardDef } from '../engine/lab-combat.js';
import { labExtraCards } from '../engine/lab-run-policy.js';
import { previewCustomPlay } from '../engine/custom-run.js';
import { getHeroClass } from '../worlds/heroes.js';
import { FREQUENCY_JAM } from '../worlds/era-items.js';
import { LAB_CATALOG, labCard } from '../worlds/lab-catalog.js';
import { esc } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { label, translateReason, translator, worldCopy } from './i18n.js';
import { labLanguage, labTranslator } from './lab-copy.js';
import { artSlot, cardView, enemyIntentView, smithDiff, statusesOf } from './viewmodel.js';
import { eraCombatPreview } from './worlds-era-view.js';
import { eraTranslator } from './worlds-era-copy.js';
import { eraText } from './worlds-era-story.js';
import { backdrop, button } from './worlds-view.js';

const packNames = (lab, locale) => LAB_CATALOG.packs.filter(pack => lab.mechanicIds.includes(pack.id))
  .map(pack => pack.title[labLanguage(locale)]).join(' / ');
export const labToggleText = (lab, locale) => {
  const t = labTranslator(locale);
  return `${t('title')} · ${packNames(lab, locale) || t('off')}`;
};
export function labConfigText(lab, locale) {
  const t = labTranslator(locale), on = value => t(value ? 'on' : 'switchOff');
  return `${labToggleText(lab, locale)} · ${t('samples')}: ${on(lab.openingSamples)} · ${t('stress')}: ${on(lab.curseStress)}`;
}
export function labDrawer(lab, locale, open) {
  const t = labTranslator(locale);
  return `<details class="lab-drawer"${open ? ' open' : ''}>
    <summary data-lab-toggle>${esc(labToggleText(lab, locale))}</summary>
    <div class="lab-options"><fieldset><legend>${esc(t('mechanics'))}</legend><div class="lab-packs">
      ${LAB_CATALOG.packs.map(pack => button(`lab-pack-${pack.id}`, esc(pack.title[labLanguage(locale)]),
    `data-mechanic-pack="${pack.id}" aria-pressed="${lab.mechanicIds.includes(pack.id)}"`)).join('')}
    </div></fieldset>
    ${[['openingSamples', 'samples'], ['curseStress', 'stress']].map(([key, label]) =>
    `<label class="lab-switch"><input type="checkbox" data-lab-setting="${key}"${lab[key] ? ' checked' : ''}>${esc(t(label))}</label>`).join('')}
    <p>${esc(t('scope'))}</p></div>
  </details>`;
}

function copyFace(view, def, locale) {
  const lang = labLanguage(locale);
  return { ...view, ...artSlot(def.icon, def), labId: def.id, name: def.names[lang], rules: def.rules[lang],
    micro: def.micro[lang].replace('{n}', '2').replace(/^1 uses$/, '1 use') };
}
export function labSmithDiff(def, defs, locale) {
  if (!labCard(def.id)) return smithDiff(def, defs, locale);
  const lang = labLanguage(locale);
  return `${def.names[lang]} → ${def.upgrade.names[lang]} · ${def.rules[lang]} → ${def.upgrade.rules[lang]}`;
}
export const labFormatting = (state, locale) => !state.lab ? {} : {
  extraCards: labExtraCards(state.lab.mechanicIds), upgradeText: labSmithDiff,
  formatCard: (view, def, instance) => labCard(def.id) ? copyFace(view, resolveCardDefinition(def, instance.upgraded), locale) : view,
};

function stressCue(scene, enemies, locale) {
  const { openingEnemyId, openingEnemyActed, stressCardId, pendingCurse } = scene.lab;
  if (!stressCardId) return null;
  const t = labTranslator(locale), trace = previewLabEndTurn(scene);
  const { curseHpLoss, stressCurses, stressInjection, outcome } = trace;
  const lethal = curseHpLoss > 0 && outcome === 'defeat';
  const opener = enemies.find(enemy => enemy.id === openingEnemyId);
  const curse = labCard(stressCardId).names[labLanguage(locale)];
  const penalty = curseHpLoss ? t(lethal ? 'lethalCurse' : 'penalty', curseHpLoss) :
    stressCurses.some(card => card.avoided) ? t('avoided') : '';
  const injection = !openingEnemyActed && opener ? t('schedules', opener.name, curse) :
    stressInjection ? t('incoming', curse) : pendingCurse ? t('queued', curse) : '';
  return { lethal, penalty, injection };
}

export function labBattleModel(state, vm, { battleEvent, defs, pileZones }) {
  const { scene, heroId, items } = state, { combat } = scene;
  const { locale, world, print } = vm, t = labTranslator(locale), et = eraTranslator(locale);
  const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale).map(status => status.id === 'doom' ?
    { ...status, label: t('doom'), short: t('doom') } : status) });
  const enemies = combat.enemies.filter(enemy => enemy.hp > 0).map(enemy => {
    const def = enemy.definition, person = battleEvent?.cast.find(person => person.id === def.id);
    const original = enemyIntentView(enemy, combat.player, combat.summons, defs, locale);
    return { ...actor(enemy, eraText(person?.name, locale) ?? worldCopy(locale, def), artSlot(person?.icon ?? 'combat', person, def)),
      intent: scene.sidecar.stunTarget === enemy.id ? { icon: 'wait', name: et('stunned'), compact: et('stunned'), original } : original };
  });
  const cards = combat.hand.map(instance => {
    const first = inspectLabPlay(scene, instance.id, null, items);
    const checked = first.targetMode === 'single-enemy' && first.legalTargets.length ?
      inspectLabPlay(scene, instance.id, first.legalTargets[0], items) : first;
    const def = resolveLabCardDef(scene, instance);
    const isLab = labCard(def.id);
    const view = isLab ? copyFace(cardView(def, instance.id, defs, locale, heroId), def, locale) : print(instance);
    const { bloodHp, hpBefore, hpAfter, blockedByLethal } = checked.hpCostBreakdown;
    const hpForecast = bloodHp ? blockedByLethal ? t('bloodBlocked', bloodHp) : t('blood', bloodHp, hpBefore, hpAfter) : '';
    const amount = def.effects[0]?.amount;
    const { signature, edge } = checked.quote;
    const flywheel = def.trigger === 'flywheel';
    const live = flywheel ? t('spend', checked.cost, def.effects[0].hits) :
      def.trigger === 'step-dial' ? t(signature, amount) :
      def.trigger === 'fold-guard' ? t(def.cost === 1 ? 'light' : 'full', amount) :
      signature === 'finale' ? t('finale', amount) :
      signature === 'pickupCombo' ? t('combo', amount) :
      signature === 'edgeBonus' ? t('edge', amount) :
      def.trigger === 'morph' && scene.lab.held[instance.id] ? t('morph', amount) : '';
    const jam = def.id === FREQUENCY_JAM.id;
    return { ...view, cost: flywheel ? 'X' : bloodHp ? '♥' : checked.cost, targetMode: checked.targetMode,
      micro: hpForecast || live || view.micro, live, hpForecast,
      rules: [hpForecast || live, view.rules].filter(Boolean).join(' · '),
      accent: signature === 'finale' ? 'finale' : signature === 'pickupCombo' ? 'combo' :
        def.trigger === 'edge' && edge ? 'edge' : '',
      playable: checked.reason === null, disabledReason: view.unplayable || (blockedByLethal && hpForecast) ||
        (jam && !first.legalTargets.length ? et('noJamTarget') : translateReason(locale, checked.reason)),
      legalTargets: checked.reason ? [] : checked.targetMode === 'none' ? ['player'] : checked.legalTargets,
      explicitTarget: jam, repeatable: checked.targetMode !== 'single-enemy' };
  });
  const hero = getHeroClass(heroId);
  return { ...vm, cards, enemies, stress: stressCue(scene, enemies, locale), handDensity: 'normal',
    battle: { type: 'combat', name: eraText(battleEvent?.title, locale) ?? et(world), turn: combat.turn, ...backdrop(world) },
    player: actor(combat.player, worldCopy(locale, hero), artSlot('player', hero)),
    piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
}

const doomState = (enemy, delta) => {
  const status = id => enemy.statuses.find(entry => entry.id === id)?.amount ?? 0;
  const doom = Math.min(30, status('doom') + (delta?.doomApplied ?? 0));
  const hp = delta?.hpAfter ?? enemy.hp;
  const hpAfterPoison = enemy.hp - status('poison');
  const executes = delta ? Boolean(delta.doomExecuteAfterAction) : hpAfterPoison > 0 && doom >= hpAfterPoison;
  return { doom, executes, width: Math.min(hp, doom) / enemy.maxHp * 100 };
};
export function labStage(vm) {
  const t = labTranslator(vm.locale);
  // Keep the shared actor geometry. Doom owns a dedicated strip before the
  // ordinary chips so it remains visible even when those chips overflow.
  const markup = stage({ ...vm, enemies: vm.enemies.map(enemy => ({ ...enemy, statuses: enemy.statuses.filter(s => s.id !== 'doom') })) });
  return markup.replaceAll(/<button type="button" class="actor enemy" data-target-id="([^"]+)"[\s\S]*?<\/button>/g, (html, id) => {
    const enemy = vm.enemies.find(enemy => esc(enemy.id) === id);
    const { doom, executes, width } = doomState(enemy);
    return html.replace('<span class="hp-ghost"', `<span class="lab-doom-bar" style="width:${width}%"${doom ? '' : ' hidden'}></span><span class="hp-ghost"`)
      .replace('<span class="status-list">', `<span class="lab-doom-strip"${doom ? '' : ' hidden'}>
        <span class="chip lab-doom-chip">${esc(t('doom'))} ${doom}</span><span class="lab-executes"${executes ? '' : ' hidden'}>${esc(t('executes'))}</span>
      </span><span class="status-list">`);
  });
}
export function labTray(vm, page) {
  const cards = new Map(vm.cards.map(card => [esc(card.id), card]));
  return tray(vm, page, true).replaceAll(/(<button[^>]*data-card-id="([^"]+)"[\s\S]*?<\/button>)/g, (tile, _, id) => {
    const { labId, accent } = cards.get(id);
    // The compact face uses the badge. Keep full rules in the tile's
    // accessible name and Details, without trying to fit both into 72 px.
    const face = tile.includes('class="card-micro"') ? tile.replace(/<span class="card-rule">[^<]*<\/span>/, '') : tile;
    return labId ? face.replace(`data-card-id="${id}"`, `data-card-id="${id}" data-lab-card="${esc(labId)}"${accent ? ` data-lab-accent="${accent}"` : ''}`) : face;
  }).replace('data-control="end-turn"', `data-control="end-turn"${vm.stress?.penalty || vm.stress?.injection ?
    ` aria-describedby="lab-end-preview"${vm.stress.lethal ? ' data-lab-lethal' : ''}` : ''}`);
}
export function labEndCue(vm) {
  if (!vm.stress?.penalty && !vm.stress?.injection) return '';
  const { lethal, penalty, injection } = vm.stress;
  return `<div id="lab-end-preview"${lethal ? ' data-tone="danger"' : ''}>${penalty ? `<strong>${esc(penalty)}</strong>` : ''}
    ${injection ? `<span>${esc(injection)}</span>` : ''}</div>`;
}

export function labCombatPreview(state, vm, card, targetId) {
  const t = labTranslator(vm.locale);
  const trace = previewCustomPlay(state, card.id, ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId);
  const targets = trace.targets.filter(foe => !foe.secondary).map(foe => {
    const { doom, ...statusesApplied } = foe.statusesApplied;
    return { ...foe, statusesApplied };
  });
  const common = eraCombatPreview(state, card, targetId, vm.locale, () => ({ ...trace, targets }));
  if (!trace.playable) return common;
  const exact = trace.exactKill && t('exact', trace.blockGain - trace.claspBlock);
  const extras = [];
  for (const foe of trace.targets) {
    const delta = common.targetDeltas[foe.id] ?? { ...foe, tone: foe.lethal ? 'lethal' : 'normal' };
    const doom = foe.statusesApplied.doom ?? 0;
    const spill = foe.secondary && t('spill', foe.totalDamage);
    const text = [spill && `${spill} · ${foe.hpBefore}→${foe.hpAfter}`, doom && `+${doom} ${t('doom')}`].filter(Boolean).join(' · ');
    if (text) extras.push(text);
    if (foe.doomExecuteAfterAction) extras.push(t('executes'));
    common.targetDeltas[foe.id] = { ...delta, doomApplied: doom, badgeText: text || delta.badgeText };
  }
  if (exact) common.targetDeltas.player.badgeText = exact;
  const handReactions = trace.handReactions.map(reaction => ({ ...reaction,
    text: reaction.kind === 'morph' ? t('morph', reaction.block) : t('discount', reaction.cost) }));
  // A Doom-only play has no shared Era effects. Don't add its generic fallback
  // ahead of the real effect text.
  const commonLine = extras.length && common.lineText === translator(vm.locale)('playCard') ? '' : common.lineText;
  const lineText = [card.hpForecast, card.live, commonLine, exact, ...extras].filter(Boolean).join(' · ');
  return { ...common, lineText, compactText: card.live || exact || extras[0] || common.compactText,
    handReactions };
}

export function paintLabDoom(node, enemy, delta, locale) {
  if (!enemy) return;
  const { doom, executes, width } = doomState(enemy, delta);
  const strip = node.querySelector('.lab-doom-strip');
  const bar = node.querySelector('.lab-doom-bar');
  strip.hidden = bar.hidden = !doom;
  bar.style.width = `${width}%`;
  strip.querySelector('.lab-doom-chip').textContent = `${labTranslator(locale)('doom')} ${doom}`;
  strip.querySelector('.lab-executes').hidden = !executes;
  node.toggleAttribute('data-lab-spill', Boolean(delta?.secondary));
  if (delta?.secondary) node.querySelector('[data-preview]').textContent = delta.badgeText;
}

export function paintLabHeld(node, reaction) {
  const badge = node.querySelector('.card-micro');
  if (!badge) return;
  if (reaction) {
    badge.dataset.labOriginal ??= badge.textContent;
    badge.textContent = reaction.text;
    node.dataset.labHeld = reaction.kind;
  } else if (badge.dataset.labOriginal !== undefined) {
    badge.textContent = badge.dataset.labOriginal;
    delete badge.dataset.labOriginal;
    delete node.dataset.labHeld;
  }
}

export async function copyLabText(panel, text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Local fallback for an unavailable/denied Clipboard API. Keep the
    // temporary selection inside the open modal so Chromium can copy it.
    const textarea = panel.querySelector('textarea');
    const focus = panel.ownerDocument.activeElement;
    textarea.focus({ preventScroll: true });
    textarea.select();
    try { return panel.ownerDocument.execCommand('copy'); }
    catch { return false; }
    finally { focus?.focus({ preventScroll: true }); }
  }
}
