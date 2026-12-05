import { currentEraEvent, currentEraNode, hasEraKilnSenateSeat } from '../engine/world-era.js';
import { ERA_EVENTS } from '../engine/world-era-events.js';
import { eraNodesAt } from '../engine/world-era-map.js';
import { eraPeacefulSite } from '../worlds/era-rules.js';
import { eraTranslator } from './worlds-era-copy.js';
import { checkpointStory } from './worlds-story.js';
import { storyLocale } from './worlds-view.js';

export const eraText = (line, locale) => line?.[storyLocale(locale)];
export const storyParagraphs = text => text?.split(/\n\s*\n/u).filter(Boolean) ?? [];
export const eraDiscovery = (result, locale) => [result.lore, result.hostility.length && result.hostilityLore]
  .flatMap(line => storyParagraphs(eraText(line, locale)));

export function eraEventOnNode(node) {
  if (node?.type !== 'event') return null;
  const { world, star, contentId } = node;
  return (world === 'kiln' ? ERA_EVENTS.kiln[star] : ERA_EVENTS.marsh).find(event => event.id === contentId);
}

// Render from the durable choice and its authored outcome, not a session-only toast.
export function eraOutcome(state) {
  const { kind, visit, address } = state.scene;
  let event, row;
  if (kind === 'map') {
    const { world, star, rows } = state.visits[visit];
    row = rows.at(-1);
    event = eraEventOnNode(eraNodesAt(state.seed, world, star, row.r)[row.col]);
  } else if (kind === 'district' && address) {
    event = currentEraEvent(state);
    row = state.visits.find(entry => entry.kind === 'district' && entry.address === address)?.rows[0];
  }
  if (!event || !row) return null;
  const find = kind => row.ops.find(([op]) => op === kind);
  const key = find('event')?.[1] ?? (find('pass') ? 'pass' : find('win') ?
    event.cast.find(person => person.id === find('attack')?.[1])?.victoryOutcomeKey : null);
  const text = event.outcomes[key]?.text;
  return text ? { event, text } : null;
}

export function eraStory(state, vm) {
  const { locale, world, stars, event, outcome } = vm;
  const t = eraTranslator(locale);
  const lang = storyLocale(locale);
  const { kind } = state.scene;
  const local = (en, zh) => locale === 'zh' ? zh : en;
  if (outcome) return storyParagraphs(eraText(outcome.text, locale));
  if (event) return [eraText(event.intro, locale)];
  if (kind === 'district') return [checkpointStory('kiln.stop.order', lang), t('chooseAddress')];
  if (kind === 'junction' && eraPeacefulSite(world, stars)) return [checkpointStory(`${world}.stop.${stars === 0 ? 'order' : 'chaos'}`, lang),
    ...(world === 'kiln' ? [local('The rebels run the underground and post their resource figures. Even if the towns shrink, supplies will run out.',
      '叛军管理地下，并公布物资数字：即使城镇人口减少，物资也会耗尽。')] : [])];
  if (vm.node?.type === 'endpoint') return [checkpointStory(`${world}.endpoint`, lang)];
  if (vm.node?.type === 'shop') return [local('Every price is marked. Sold stock is not replaced.', '货品都标了价，售出后不再补货。')];
  if (vm.node?.type === 'rest') return [local('Dress your wounds, tune a card, or keep walking.', '包扎伤口、调校一张牌，或继续赶路。')];
  return [checkpointStory(kind, lang)].filter(Boolean);
}

export const eraSeat = (state, t) => hasEraKilnSenateSeat(state) ? [t('decodedTapes'), t('permanentSeat')] : [];
