import { resolveWorldVerb, worldLore } from '../engine/world-v3.js';
import { resolveClimbVerb } from '../engine/world-climb.js';
import { resolveEraVerb } from '../engine/world-era.js';
import { projectTravelerCarry } from '../engine/traveler-serialize.js';
import { dispatchWorldsV7Session, projectSafeBridge6 } from '../engine/tower-serialize.js';
import { towerPageKey } from './tower-storage.js';
import { openWorldsTravelerSlot, travelerCarryKey, worldsTravelerCodec } from './traveler-storage.js';
import { climbForecast, climbMarkup, climbModel, pickerOptions } from './worlds-climb-view.js';
import { createTraveler, dispatchTraveler, resolveTravelerVerb, travelerTowerView } from '../engine/traveler-run.js';
import { worldsMarkup, worldsModel, attackDetails, button, forecast, storyLocale } from './worlds-view.js';
import { storyText, endpointConfirm } from './worlds-story.js';
import { esc } from './components/primitives.js';
export { previewHamletPlay, resolveHamletVerb } from '../engine/hamlet-run.js';
export { resolveTowerVerb } from '../engine/tower-run.js';
export { eraCombatPreview, eraForecast, eraMarkup, eraModel, eraPickerOptions } from './worlds-era-view.js';
export { createTraveler, dispatchTraveler, resolveTravelerVerb, travelerTowerView, resolveClimbVerb, resolveEraVerb,
  resolveWorldVerb, worldsTravelerCodec, openWorldsTravelerSlot, towerPageKey, travelerCarryKey,
  dispatchWorldsV7Session, projectSafeBridge6, projectTravelerCarry, climbForecast, climbMarkup, climbModel,
  worldsMarkup, worldsModel };

export function legacyActions(ctx) {
  const { state, vm, locale, modal, t, paragraph, sheet, closeButton, confirmButton, inspectReward, commit, entityTitle } = ctx;
  let { offer } = ctx;
  function confirmation(verb, entityId, result) {
    const fight = attackDetails(state, result.params.plan, t, locale);
    if (fight) return [fight.roster, ...fight.mechanics].map(paragraph).join('');
    const preface = state.scene.kind === 'endpoint' && storyText(endpointConfirm(state.scene.world, result.params.side), storyLocale(locale));
    return (preface ? paragraph(preface) : '') + paragraph(forecast(state, verb, entityId, result, t, locale)) +
      (result.params.plan?.kind === 'duel' ? paragraph(t('noAlly')) : '');
  }

  function connectClimb(verb, entityId, origin, selection, title) {
    const result = resolveClimbVerb(state, verb, entityId, selection);
    if (!result.allowed) return;
    if (verb === 'buy' || (verb === 'draft' && selection != null)) return inspectReward(verb, result, origin, selection);
    const lore = result.lore?.[storyLocale(locale)];
    if (result.readOnly) {
      if (lore) sheet('lore', entityTitle(entityId), paragraph(lore), closeButton(), origin);
    } else if (result.requiresConfirm) {
      ctx.offer = offer = { command: result.command };
      sheet(verb, title ?? t(verb), climbForecast(state, locale, verb, result).map(paragraph).join(''), closeButton('cancel') + confirmButton(), origin);
    } else if (result.command) commit(result.command);
  }

  function climbPicker(card, origin) {
    const { verb, entityId } = card.picker;
    const picks = pickerOptions(state, locale, verb, entityId);
    if (!picks.options.length) return;
    ctx.offer = offer = { climbPicker: { verb, entityId, title: card.name } };
    sheet('climb-picker', t(picks.kind === 'relic' ? 'chooseSacrifice' : 'chooseUpgrade'), `<div class="worlds-picks climb-picks">${
      picks.options.map(({ id, name, detail }, index) => button(`climb-pick-${id}`,
        `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`, index === 0 ? 'autofocus' : '')).join('')}</div>`, closeButton('cancel'), origin);
  }

  function connect(verb, entityId, origin) {
    const result = resolveWorldVerb(state, verb, entityId);
    if (!result.allowed) return;
    if (result.loreKey) {
      const lore = worldLore(state, entityId)?.[storyLocale(locale)];
      if (lore) sheet('lore', entityTitle(entityId), paragraph(lore), closeButton(), origin);
    } else if (result.requiresConfirm) {
      ctx.offer = offer = { command: result.command };
      sheet(verb, t(verb), confirmation(verb, entityId, result), closeButton('cancel') + confirmButton(), origin);
    } else if (result.command) {
      commit(result.command);
    } else if (verb === 'decrypt') {
      ctx.offer = offer = { verb, entityId };
      decryptSheet(origin);
    } else if (verb === 'upgrade') {
      ctx.offer = offer = { verb, entityId };
      upgradeSheet(result, origin);
    } else if (result.params.sides) {
      // World definitions can offer the same challenge on both sides.
      ctx.offer = offer = { verb, entityId };
      sheet('faction', t(verb), `<div class="worlds-picks">${result.params.sides.map(side =>
        button(`faction-${side}`, esc(t(side)))).join('')}</div>`, closeButton('cancel'), origin);
    }
  }

  const stripPatterns = Object.freeze({ 'short-short-long': '··—', 'long-short-short': '—··' });
  function decryptSheet(origin, selection, result) {
    offer.command = result?.command;
    const hint = result?.reasonKey;
    const picks = Object.entries(stripPatterns).map(([pattern, marks]) => button(`pattern-${pattern}`,
      `<span class="strip-marks" aria-hidden="true">${marks}</span>${esc(t(pattern))}`,
      `aria-pressed="${selection === pattern}" aria-describedby="strip-prompt${hint && selection === pattern ? ' strip-hint' : ''}"
      ${(selection ?? 'short-short-long') === pattern ? 'autofocus' : ''}`));
    const prompt = state.deal?.layout === 'pool' ? 'cipherPrompt' : 'decryptPrompt';
    sheet('decrypt', t('researcherTitle'), `<p id="strip-prompt">${esc(t(prompt))}</p>
      <div class="worlds-picks">${picks.join('')}</div>${hint ? `<p id="strip-hint">${esc(t(hint))}</p>` : ''}`,
    button('close-sheet', esc(t('cancel'))) + button('print-strip', esc(t('printStrip')), offer.command ? '' : 'disabled'), origin);
  }

  function upgradeSheet(result, origin, selection) {
    const { verb, entityId } = offer;
    const picks = result.params.eligible.map(id => button(`pick-${id}`, esc(vm.print(state.deck.find(card => card.id === id)).name),
      `aria-pressed="${id === selection}"`));
    const card = selection && vm.print({ ...state.deck.find(card => card.id === selection), upgraded: true });
    sheet('upgrade', t(verb), `${paragraph(forecast(state, verb, entityId, result, t, locale))}<div class="worlds-picks">${picks.join('')}</div>
      ${card ? paragraph(`${card.name} · ${t('energyAmount', card.cost)} · ${card.rules}`) : ''}`,
    closeButton('cancel') + confirmButton(!selection), origin);
    if (selection) modal.querySelector(`[data-control="pick-${selection}"]`).focus({ preventScroll: true });
  }

  function pick(id) {
    if (modal.open && modal.dataset.sheet === 'decrypt' && offer?.verb === 'decrypt' && id.startsWith('pattern-')) {
      const selection = id.slice('pattern-'.length);
      if (Object.hasOwn(stripPatterns, selection)) {
        decryptSheet(null, selection, resolveWorldVerb(state, offer.verb, offer.entityId, selection));
      }
      return;
    }
    if (modal.open && offer && (id.startsWith('pick-') || id.startsWith('faction-'))) {
      const { verb, entityId } = offer;
      const selection = id.slice(id.indexOf('-') + 1);
      const result = resolveWorldVerb(state, verb, entityId, selection);
      if (result.allowed && result.command) {
        offer.command = result.command;
        if (verb === 'upgrade') upgradeSheet(result, null, selection);
        else sheet(verb, t(verb), confirmation(verb, entityId, result), closeButton('cancel') + confirmButton());
      } else {
        sheet(verb, t(verb), paragraph(t(result.reasonKey)), closeButton());
      }
      return;
    }
  }
  return { connect, connectClimb, climbPicker, pick };
}
