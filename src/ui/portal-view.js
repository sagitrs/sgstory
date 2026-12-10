import { minigameReceiptText } from './minigame-view.js';
import { quoteInfirmaryAid } from '../engine/hamlet-base.js';
import { towerDestinations } from '../engine/tower-run.js';
import { HAMLET_BUILDINGS, HAMLET_TRACKS } from '../worlds/hamlet-rules.js';
import { kilnRouteForStar, TOWER_DEPTHS } from '../worlds/tower-catalog.js';
import { esc, icon } from './components/primitives.js';
import { campBuildingName, portalLanguage, portalTranslator } from './portal-copy.js';
import { CAMP_HREF, PORTAL_HREFS, SANDBOX_HREF, TAVERN_HREF, campIdentity, campReturnHref } from './portal-routes.js';
import { TAVERN_TABLES } from '../worlds/tavern-tables.js';
import { jobName, outfitterBadge, travelerTranslator } from './traveler-copy.js';

const unpromotedBridge = state => Boolean(state) &&
  (!state.base || ['bridge', 'bridge4', 'bridge5', 'bridge6'].includes(state.mode));
const identityOf = (state, { storyAway, storyRecovery, legacyBridge } = {}) => campIdentity({
  hasStory: Boolean(state), storyRecovery,
  storyAway: storyAway || state?.activeLeg != null,
  legacyBridge: legacyBridge || unpromotedBridge(state),
});

export function projectCampState({ storyState, storyAway, storyRecovery, legacyBridge } = {}) {
  const identity = identityOf(storyState, { storyAway, storyRecovery, legacyBridge });
  const base = identity === 'ready' ? storyState.base : null;
  return {
    identity, stats: base ? { hp: base.hp, maxHP: base.maxHP, treasury: base.treasury } : null,
    canInspectBuildings: true,
    canRegisterTraveler: identity === 'no-traveler',
    canResumeStory: identity === 'away',
    canOpenVault: identity === 'ready' || identity === 'no-traveler',
    canUpgrade: Boolean(base), canAid: Boolean(base), canSalvage: Boolean(base), canEmbarkStory: Boolean(base),
    canOpenCustom: true,
  };
}

export function portalSubtitle(storyState, locale, storyFacts) {
  const t = portalTranslator(locale), identity = identityOf(storyState, storyFacts);
  if (identity === 'recovery') return t('recoveryShort');
  if (identity === 'away') return t('awayShort');
  if (identity === 'no-traveler') return t('firstExpedition');
  if (storyState.openCommission) return t('resumeEcho');
  const legacyKiln = storyState.kilnMode === 'legacy-era';
  // Before Act I is complete, tower:21 is only a placeholder for a carried Kiln route.
  if ((!legacyKiln || storyState.act1Complete) && storyState.mode === 'tower' && Array.isArray(storyState.unlockedDepths)) {
    const highest = Math.max(0, ...towerDestinations(storyState).map(id => TOWER_DEPTHS[id]?.floor ?? 0));
    if (highest) return t('chronicleOpen', highest);
    if (!legacyKiln) return t('firstExpedition');
  }
  if (legacyKiln) return kilnRouteForStar(storyState.stars?.kiln)?.title[portalLanguage(locale)] ?? t('legacyEra');

  // Old base routes use existing names, not a guessed Chronicle depth.
  const cleared = storyState.chronicleLedger?.cleared;
  const world = storyState.scene?.world ?? (cleared?.kiln && !cleared.marsh ? 'marsh' : 'kiln');
  return t(world === 'marsh' ? 'marsh' : world === 'preview' ? 'previewF23' : 'kiln');
}

const customOutcomes = new Set(['victory-duel', 'victory-deliver', 'defeat', 'abandoned', 'withdrawn']);

// customReceipt is the decoded read-only slot (or null), never URL-derived data.
export function projectReturnsView({ storyState, customReceipt, requestedReturn, locale } = {}) {
  const t = portalTranslator(locale), last = storyState?.lastReturn;
  const story = last ? {
    title: t(last.reason === 'defeat' ? 'defeatReceipt' : ['deliver', 'duel-win'].includes(last.reason) ? 'clearReceipt' : 'returnReceipt'),
    detail: [t('receiptLine', last.principalReturned, last.earnedReturned, last.keptIds.length, last.hpAfterAid),
      last.minigameReceipt && minigameReceiptText(last.minigameReceipt, locale)].filter(Boolean).join(' · '),
  } : null;
  const focused = requestedReturn != null;
  const matches = !focused || (campReturnHref(requestedReturn.runId, requestedReturn.revision) !== null &&
    customReceipt?.runId === requestedReturn.runId && customReceipt?.revision === requestedReturn.revision);
  const scene = matches ? customReceipt?.scene : null;
  const custom = scene?.kind === 'result' && customOutcomes.has(scene.result) ? {
    title: t('customReturn', t(scene.result)), detail: t('unchangedRow', scene.r),
  } : null;
  return {
    story, custom, focused,
    notice: focused && !custom ? t('replacedReturn') : '',
    empty: !story && !custom && !focused ? t('noReturns') : '',
  };
}

const p = text => `<p>${esc(text)}</p>`;
const button = (control, body, attrs = '') => `<button type="button" data-control="${control}"${attrs ? ` ${attrs}` : ''}>${body}</button>`;
const dialog = 'aria-haspopup="dialog"';
const settings = t => button('settings', icon('settings'), `${dialog} aria-label="${esc(t('settings'))}"`);
const buildings = {
  'training-hall': ['combat', 'card-case', 'trainingStat', 'trainingPurpose'],
  reliquary: ['relic', 'rack', 'rackStat', 'reliquaryPurpose'],
  'waystone-depot': ['treasure', 'packs', 'packStat', 'depotPurpose'],
  'hearth-infirmary': ['rest', 'cauldron', 'restStat', 'infirmaryPurpose'],
};

// Returns specs match the existing sheet host's { title, body } convention.
export function returnsSheetMarkup(options = {}) {
  const t = portalTranslator(options.locale);
  const { story, custom, focused, notice, empty } = projectReturnsView(options);
  const card = ({ title, detail }) => `<div class="returns-card"><strong>${esc(title)}</strong>${p(detail)}</div>`;
  const group = (key, title, body) => `<section class="returns-group" data-returns-group="${key}"${key === 'custom' && focused ? ' data-return-highlight' : ''}>
    <h3>${esc(title)}</h3>${body}</section>`;
  return { title: t('returns'), body: `<div class="portal-returns">${story ? group('story', t('storyReturns'), card(story)) : ''}
    ${custom || notice ? group('custom', t('customReturns'), custom ? card(custom) : `<p class="returns-card">${esc(notice)}</p>`) : ''}
    ${empty ? p(empty) : ''}</div>` };
}

// The ready-state upgrade rows come from the Story controller's existing quoting view.
export function campBuildingSheetMarkup({ buildingId, upgrades = '', locale, ...story } = {}) {
  const building = HAMLET_BUILDINGS.find(({ id }) => id === buildingId);
  if (!building) return null;
  const t = portalTranslator(locale), camp = projectCampState(story);
  const purpose = p(t(buildings[buildingId][3]));
  const aid = camp.canAid && buildingId === 'hearth-infirmary' ? quoteInfirmaryAid(story.storyState.base) : null;
  const aidAction = aid?.heal ? button('hamlet-aid', `${esc(t('aidTitle'))} · ${esc(t('aid', aid.heal, aid.cost))}`,
    aid.allowed ? '' : 'disabled') : '';
  const action = camp.canRegisterTraveler ? button('camp-register', esc(t('registerTraveler'))) :
    camp.canResumeStory ? p(t('away')) : camp.identity === 'recovery' ? p(t('recoverReplace')) : '';
  return { title: campBuildingName(building, locale), body: `<div class="camp-building-sheet">
    ${aidAction}${purpose}${camp.canUpgrade ? upgrades : action}</div>` };
}

export function campMarkup(options = {}) {
  const { locale, storyState, requestedReturn, jobBadge, persona, jobId = storyState?.activeLeg?.jobId ?? storyState?.heroId } = options;
  const t = portalTranslator(locale), jt = travelerTranslator(locale), camp = projectCampState(options);
  const outfitJob = storyState && camp.identity !== 'recovery' && jobName(jobId, locale) ? jobId : '';
  const outfitter = button('camp-outfitter', `${icon('pendant')}<span class="camp-outfitter-copy">
    <strong>${esc(jt('outfitter'))}</strong><small>${esc(jt('outfitterSubtitle'))}</small></span>
    <span class="camp-outfitter-badge" data-outfitter-job="${esc(outfitJob)}">${esc(outfitterBadge(persona, outfitJob, locale))}</span>`,
  `class="camp-outfitter" ${dialog}`);
  const zh = portalLanguage(locale) === 'zh-CN';
  const tavern = `<a class="camp-tavern" data-control="camp-tavern" href="${TAVERN_HREF}">
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
      <path d="M4 5h12v8a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 7h3a2 2 0 0 1 0 4h-3M3 21h15M7 8h6"/>
    </svg><strong>${zh ? '营地酒馆' : 'Camp Tavern'}</strong><small>${zh ? '自由游玩' : 'Free play'}</small>
    <span class="camp-tavern-badge">${TAVERN_TABLES.length} ${zh ? '桌开放' : 'tables'}</span></a>`;
  const notice = camp.identity === 'recovery' ? t('recoverReplace') : '';
  // The ordinary Camp never needs to read the Custom slot for its status or subtitle.
  const receipt = projectReturnsView({ storyState, locale, requestedReturn,
    customReceipt: requestedReturn != null ? options.customReceipt : null });
  const customReturn = receipt.notice || (receipt.custom ? `${receipt.custom.title} · ${receipt.custom.detail}` : '');
  const status = customReturn || notice || (camp.canResumeStory ? t('away') : receipt.story ? `${receipt.story.title} · ${receipt.story.detail}` : t('campLine'));
  const hud = camp.stats ? `<span class="health" aria-label="${esc(t('healthLabel', camp.stats.hp, camp.stats.maxHP))}">♥ ${esc(camp.stats.hp)}/${esc(camp.stats.maxHP)}</span>
    <span class="gold hamlet-treasury">${esc(t('treasury'))} <b>${esc(camp.stats.treasury)}G</b></span>` :
    `<span>${esc(camp.canRegisterTraveler ? t('campNoTraveler') : t(camp.canResumeStory ? 'awayShort' : 'recoveryShort'))}</span>`;
  const buildingCards = HAMLET_BUILDINGS.map(building => {
    const [glyph, trackId, stat, purpose] = buildings[building.id];
    const level = camp.stats ? storyState.base.tracks[trackId] : null;
    return button(`hamlet-building-${building.id}`, `${icon(glyph)}<strong>${esc(campBuildingName(building, locale))}</strong>
      <small class="hamlet-key-stat">${esc(level == null ? t(purpose) : t(stat, HAMLET_TRACKS[trackId].levels[level]))}</small>`,
    `class="hamlet-building" ${dialog}`);
  }).join('');
  const footerAction = camp.canResumeStory ? button('resume-story', esc(t('resumeStory'))) :
    camp.canOpenVault ? button('hamlet-vault', `${icon('treasure')} ${esc(t('vault'))}`, dialog) :
      button('camp-recovery', esc(t('recoverStory')), dialog);
  return `<div class="worlds" data-portal-camp="${camp.identity}">
    <header class="hud hamlet-hud"><div class="hud-stats"><strong class="floor-chip">F20</strong><div class="camp-vitals">
      ${jobBadge ? `<span class="traveler-identity" data-testid="traveler-identity">${esc(jobBadge)}</span>` : ''}
      <div class="camp-balances">${hud}</div></div></div>${settings(t)}</header>
    <main class="stage camp-stage" data-testid="stage">
      <h1>${esc(t('camp'))}</h1>
      <div class="camp-entrances">
        <button type="button" class="camp-portal" data-control="camp-portal">${icon('portal')}
          <strong>${esc(t('portal'))}</strong><small>${esc(portalSubtitle(storyState, locale, options))}</small></button>
        <a class="camp-sandbox" href="${SANDBOX_HREF}" data-control="camp-sandbox">${icon('star-orbit')}
          <strong>${esc(t('sandbox'))}</strong><small>${esc(t('sandboxSubtitle'))}</small></a>
      </div>
      <div class="camp-utility">${outfitter}${tavern}</div>
      <div class="hamlet-buildings">${buildingCards}</div>
      <aside class="camp-status" role="status"${!customReturn && receipt.story && camp.identity === 'ready' ? ' data-testid="last-return"' : ''}>${esc(status)}</aside>
    </main>
    <footer class="camp-footer">${footerAction}${button('camp-returns', esc(t('returns')), dialog)}</footer>
  </div>`;
}

const sectionCopy = {
  chronicle: ['towerNav', 'chronicleTitle', 'chronicleIntro'],
  echo: ['echoNav', 'echoTitle', 'echoIntro'],
  custom: [null, 'customTitle', 'customIntro'],
};

// body and footer are trusted markup slots supplied by the owning controller.
// Everything textual (including headerMeta) is escaped here.
export function portalMarkup({ activeSection = 'chronicle', body = '', footer = '', locale, headerMeta = '' } = {}) {
  const sandbox = activeSection === 'sandbox' || activeSection === 'custom';
  const section = sandbox ? 'custom' : Object.hasOwn(PORTAL_HREFS, activeSection) ? activeSection : 'chronicle';
  const t = portalTranslator(locale), [, title, intro] = sectionCopy[section];
  const nav = sandbox ? '' : `<nav class="portal-nav" aria-label="${esc(t('portal'))}">${Object.entries(PORTAL_HREFS).map(([id, href]) =>
    `<a href="${href}"${id === section ? ' aria-current="page"' : ''}>${esc(t(sectionCopy[id][0]))}</a>`).join('')}</nav>`;
  return `<div class="portal-shell" data-portal-section="${section}">
    <header class="hud portal-header"><div class="portal-identity"><strong><span class="floor-chip">F20</span> · ${esc(t(sandbox ? 'sandbox' : 'portal'))}</strong>
      ${headerMeta ? `<small>${esc(headerMeta)}</small>` : ''}</div>
      <a class="portal-back" href="${CAMP_HREF}">${esc(t('returnToCamp'))}</a>${settings(t)}</header>
    ${nav}
    <main class="portal-body"><h1>${esc(t(title))}</h1>${p(t(intro))}${body}</main>
    <footer class="portal-footer">${footer}</footer>
  </div>`;
}
