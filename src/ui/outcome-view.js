import { resolveCardDefinition } from '../engine/effects.js';
import { getRunCardDefinitions } from '../engine/run.js';
import { getWorldPack } from '../worlds/index.js';
import { label, translator, worldCopy } from './i18n.js';
import { cardView, inspectorModifier, smithDiff } from './viewmodel.js';

const named = (entries, id) => entries?.find(entry => entry.id === id);
const signed = n => n < 0 ? `−${-n}` : `+${n}`;
const range = ({ before, after }) => `${before} → ${after}`;
const join = parts => parts.filter(Boolean).join(' · ');

export function outcomePresenter(state, locale) {
  const t = translator(locale);
  const definitions = getRunCardDefinitions(state.registry, state.heroId);
  const name = def => worldCopy(locale, def) ?? t('unknownName');
  const pack = floor => getWorldPack(state.registry, floor);
  const event = group => named(pack(group.source.floor)?.pools?.events, group.source.contentId);
  const choice = group => named(event(group)?.choices, group.action.choiceId);
  const modifier = (kind, id, floor) => {
    const owner = floor === undefined ? state.registry.find(entry => named(entry.pools?.[`${kind}s`], id)) : pack(floor);
    return { def: named(owner?.pools?.[`${kind}s`], id), floor: owner?.floor };
  };
  const enemy = id => name(state.registry.flatMap(({ pools }) => Object.values(pools?.enemies ?? {}).flatMap(list =>
    list.flatMap(encounter => [...encounter.enemies, ...(encounter.summons ?? [])]))).find(def => def.id === id));
  const card = ({ cardId, cardInstanceId, upgraded }) => cardView(resolveCardDefinition(named(definitions, cardId), upgraded),
    cardInstanceId, definitions, locale, state.heroId);
  const diff = fact => smithDiff(named(definitions, fact.cardId), definitions, locale, { title: 'outcomeUpgradeDiff' });
  const relic = fact => {
    const { def, floor } = modifier('relic', fact.modifierId, fact.modifierFloor);
    return { ...inspectorModifier(def, floor, 'relic', definitions, locale), count: fact.count };
  };
  const gainedRelic = count => t(count > 1 ? 'outcomeDuplicate' : 'outcomeGained', count);
  function actor(source) {
    if (!source) return '';
    switch (source.kind) {
      case 'enemy': return enemy(source.id);
      case 'hand': case 'card': return name(named(definitions, source.id));
      default: return name(modifier(source.kind, source.id).def);
    }
  }
  const timing = source => source?.kind === 'hand' ? t('inHandTiming') : label(locale, 'timing', source?.timing);
  const hp = fact => t('previewHp', `${range(fact)} (${signed(fact.after - fact.before)})`);
  function factText(fact, group, compact = false) {
    const { operation, source, before, after } = fact;
    const delta = after - before;
    let text;
    let tone = delta < 0 ? 'danger' : delta > 0 ? 'positive' : 'normal';
    switch (operation) {
      case 'gold': {
        const price = ['BUY_CARD', 'BUY_RELIC', 'REMOVE_CARD'].includes(group.action.type);
        text = price ? t('outcomePrice', -delta) : t('outcomeGold', signed(delta));
        tone = delta < 0 ? 'cost' : 'positive';
        break;
      }
      case 'heal': text = delta ? hp(fact) : t('outcomeFullHp'); break;
      case 'lose-hp': text = hp(fact); break;
      case 'floor-recovery': text = join([t('floorRecovery'), hp(fact)]); break;
      case 'blessing-expired': case 'blessing': {
        const blessing = name(modifier('blessing', fact.modifierId, fact.modifierFloor).def);
        text = operation === 'blessing-expired' ? join([t('blessingExpired'), blessing]) :
          join([t('outcomeGained'), blessing, label(locale, 'scope', fact.scope)]);
        break;
      }
      case 'relic': text = join([gainedRelic(fact.count), name(modifier('relic', fact.modifierId, fact.modifierFloor).def)]); break;
      case 'upgrade': text = join([t('outcomeUpgraded'), diff(fact)]); break;
      case 'remove': text = join([t('outcomeRemoved'), card(fact).name]); break;
      case 'card': {
        const view = card(fact);
        text = join([t('outcomeGained'), view.name, view.type === 'curse' ? view.typeLabel :
          group.action.type === 'CHOOSE_BLESSING' && t('outcomePermanent')]);
        break;
      }
      case 'inject': {
        const injection = `${card(fact).name} → ${label(locale, 'pile', fact.pile)}`;
        return { text: join([`${actor(source)}: ${injection}`, !compact && timing(source)]), tone: 'danger' };
      }
      case 'block': text = t('blockAmount', signed(delta)); break;
      case 'energy': text = t('energyAmount', signed(delta)); break;
      case 'draw': text = t('drawBadge', fact.count); break;
      case 'status': text = `${signed(delta)} ${label(locale, 'status', fact.status)}`; break;
      case 'retain-block': text = t('microRetainBlock'); break;
      case 'enemy-hp': text = hp(fact); break;
      case 'summon': text = t('summon', enemy(fact.enemyId)); break;
    }
    if (fact.cause) text = join([label(locale, 'status', fact.cause), text]);
    return { text: join([actor(source), !compact && timing(source), text]), tone };
  }
  const displayFacts = group => group.facts.filter(fact => !(group.action.type === 'CHOOSE_BLESSING' &&
    fact.operation === 'heal' && fact.after === fact.before));
  const defeat = group => {
    const fatal = group.facts.findLast(fact => fact.operation === 'lose-hp' && fact.after === 0);
    if (!fatal) return;
    return join([actor(fatal.source) || (choice(group) && name(choice(group))),
      fatal.cause && label(locale, 'status', fatal.cause), t('previewHp', range(fatal))]);
  };
  const combatFact = fact => fact.source || fact.cause;
  function compactCombat(group) {
    const facts = group.facts.filter(combatFact);
    const loss = facts.find(fact => fact.operation === 'lose-hp');
    if (loss?.source?.kind === 'hand') {
      const copies = facts.filter(fact => fact.operation === 'lose-hp' && fact.source?.kind === 'hand' && fact.source.id === loss.source.id);
      const count = new Set(copies.map(fact => fact.source.cardInstanceId)).size;
      const who = actor(loss.source);
      return { text: `${count > 1 ? t('outcomeCopies', who, count) : who}: ${t('hpDelta', signed(copies.reduce((sum, fact) =>
        sum + fact.after - fact.before, 0)))}`, tone: 'danger' };
    }
    const featured = loss ?? facts.find(fact => fact.operation === 'inject') ?? facts.find(fact =>
      (fact.before !== fact.after) || fact.count > 0 || fact.operation === 'retain-block');
    return featured && factText(featured, group, true);
  }
  function summary(group) {
    if (group.destination.phase === 'defeat') return { text: join([t('defeatCause'), defeat(group)]), tone: 'danger' };
    const combat = compactCombat(group);
    if (combat || group.destination.phase === 'reward') return combat;
    const lines = displayFacts(group).map(fact => factText(fact, group, true));
    return { text: join(lines.map(line => line.text)), tone: lines.find(line => line.tone === 'danger')?.tone ??
      lines.find(line => line.tone !== 'normal')?.tone ?? 'normal' };
  }
  function slotSummary(group) {
    const recovery = group.facts.find(fact => fact.operation === 'floor-recovery');
    return recovery ? factText(recovery, group) : summary(group);
  }
  function title(group) {
    const { floor, nodeId } = group.source;
    const record = state.path.find(entry => entry.floor === floor && entry.nodeId === nodeId);
    return join([t('floorChip', floor), event(group) ? name(event(group)) : label(locale, 'node', record?.type),
      choice(group) && name(choice(group))]);
  }
  return { t, card, diff, relic, gainedRelic, displayFacts, factText, defeat, compactCombat, summary, slotSummary, title,
    eventName: group => name(event(group)), choiceName: group => name(choice(group)) };
}
