import { climbEventOutcome, currentClimbEvent, hasKilnSenateSeat } from '../engine/world-climb.js';
import { climbEvent, CLIMB_EVENTS } from '../engine/world-climb-events.js';
import { generateClimbMap } from '../engine/world-climb-map.js';
import { climbRelic } from '../worlds/climb-relics.js';
import { CIPHER_STRIP, RESEARCH_TRADES } from '../worlds/climb-rules.js';
import { checkpointStory } from './worlds-story.js';
import { storyLocale } from './worlds-view.js';

export function climbOutcome(state) {
  if (state?.mode !== 'climb' || state.scene.kind !== 'map') return null;
  const { world } = state.scene;
  const tail = state.floors[world].rows.at(-1);
  const outcome = tail && climbEventOutcome(state, world, tail.r);
  if (!outcome) return null;
  return { ...outcome, event: eventOnRow(state, world, tail.r), revision: state.revision };
}

export function eventOnRow(state, world, r) {
  if (![3, 6].includes(r)) return null;
  const row = state.floors[world].rows[r - 1];
  return climbEvent(world, generateClimbMap(state.seed, world, CLIMB_EVENTS).rows[r - 1][row.col].contentId);
}

export function outcomeParagraphs(state, outcome, t, locale) {
  const lang = storyLocale(locale);
  const lines = outcome.text[lang].split('\n\n');
  const exchange = outcome.event.id === 'researcher' && outcome.key.startsWith('trade-') && RESEARCH_TRADES[outcome.key.slice(6)];
  if (exchange) {
    // The receipt is the last completed row. The reducer appended these prizes
    // in order, then appended the unique strip only if it wasn't held already.
    const prizes = state.items.filter(id => id !== CIPHER_STRIP).slice(-exchange.count);
    lines.push([...prizes.map(id => climbRelic(id).name[lang]), t(CIPHER_STRIP)].join(' · '));
  }
  if (outcome.event.id === 'researcher' && outcome.key === 'share-a-drink') {
    lines.push(`+${t('goldShort', 150)} · ${locale === 'zh' ? '醉酒' : 'Hungover'} (${t('hungoverCount', 2)})`);
  }
  return lines;
}

export function climbStory(state, locale) {
  const lang = storyLocale(locale);
  const { kind, world, r } = state.scene;
  const en = locale !== 'zh';
  const event = currentClimbEvent(state);
  if (event) return event.paragraphs.map(paragraph => paragraph[lang]);
  if (kind === 'stop') {
    const order = state.chaosByWorld[world] === 0;
    const base = checkpointStory(`${world}.stop.${order ? 'order' : 'chaos'}`, lang);
    if (world !== 'kiln') return [base];
    if (order && hasKilnSenateSeat(state)) return [base, checkpointStory('kiln.stop.order.seat', lang)];
    if (order) return [base];
    return [base, en ? 'The rebels take charge of the entire underground and disclose the shortage: supplies will run out even if the towns shrink.' :
      '叛军接管整个地下，并公开物资短缺的真相：即使城镇人口减少，物资仍会耗尽。'];
  }
  if (kind === 'node') {
    if (r === 11) return [checkpointStory(`${world}.endpoint`, lang)];
    if (r === 4) return [en ? 'No one watches the counter. Each price is marked; whatever sells is not replaced.' : '柜台无人值守。每件货品都标了价，售出后不再补货。'];
    return [en ? 'The bench is quiet. Rest your wounds, work on a card, or move on.' : '长凳旁很安静。你可以包扎伤口、磨炼一张牌，也可以继续赶路。'];
  }
  const beat = checkpointStory(kind, lang);
  return beat ? [beat] : [];
}
