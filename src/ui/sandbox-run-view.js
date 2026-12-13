import { customSandboxUpgrade, isSandboxRun, previewCustomEndTurn, previewCustomPlay, sandboxJobCards } from '../engine/custom-run.js';
import { getEnemyIntent, resolveCardDefinition } from '../engine/effects.js';
import { eraRemovable } from '../engine/pack-event-plan.js';
import { sandboxCardPools, sandboxSkill } from '../engine/sandbox-policy.js';
import { inspectTowerPlay } from '../engine/tower-combat.js';
import { ENCOUNTER_CATALOG, encounterEndpoint, encounterOrdinaryRelic, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { ACT2_FACTIONS, ACT2_FREIGHT } from '../worlds/tower-act2.js';
import { ACT3_FACTIONS, ACT3_FREIGHT } from '../worlds/tower-act3.js';
import { getTravelerJob } from '../worlds/traveler-jobs.js';
import { towerCardDefinition, towerRelicDefinition } from '../worlds/tower-catalog.js';
import { TOWER_CURSES, TOWER_STATUSES, masterworkRank } from '../worlds/tower-keywords.js';
import { esc } from './components/primitives.js';
import { labBattleCues, labBattleModel, labCombatPreview, labFormatting } from './lab-view.js';
import { endpointTargetName, sandboxName, sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { modernRelicView } from './relic-format.js';
import { towerTranslator } from './tower-copy.js';
import { artSlot, enemyIntentView, formatCardRules } from './viewmodel.js';
import { eraBattleModel, eraCombatPreview, itemView } from './worlds-era-view.js';

export { isSandboxRun };
const freight = { [ACT2_FREIGHT.id]: 'tideFlaskRule', [ACT3_FREIGHT.id]: 'bellClapperRule' };
const factions = { ...ACT2_FACTIONS, ...ACT3_FACTIONS };
const emblems = {
  'leaf-vein': 'M4 20C2 9 9 3 21 3c0 12-6 19-17 17Zm-1 1L16 8M8 16l-1-5m5 1 5 1',
  'broken-ring': 'M19 7a9 9 0 0 0-13-2l2 3M4 9a9 9 0 1 0 17 1l-4 2',
  'stitched-banner': 'M4 3h16M6 3v17l6-3 6 3V3M12 5v2m0 2v2m0 2v2',
  'horned-bell': 'M9 7C5 7 3 5 3 3c0 4 0 7 4 8m8-4c4 0 6-2 6-4 0 4 0 7-4 8M4 18l3-4v-3a5 5 0 0 1 10 0v3l3 4ZM10 20a2 2 0 0 0 4 0',
};
const nativeCurses = new Set(TOWER_CURSES.map(def => def.id));
const aidCards = Object.values(ENCOUNTER_CATALOG.worlds).flatMap(world => world.boundSkills.map(skill => skill.card));
const join = (...parts) => parts.filter(Boolean).join(' · ');
export const sandboxPalette = world => ({ act2: 'marsh', act3: 'previewBoundary' })[world] ?? world;

export function endpointLines(boss, { duel, deliver }, locale) {
  const t = sandboxTranslator(locale), tt = towerTranslator(locale);
  const { targets } = encounterEndpoint(boss);
  const gold = n => locale === 'zh' ? `${n}\u00a0金币` : `${n}G`;
  return [`${t('duel')} · ${endpointTargetName(targets[0], locale)} · ${duel.hp} HP`,
    `${t('deliver')} · ${endpointTargetName(targets[1], locale)} · ${tt(deliver.itemId)} (${gold(deliver.price)}) + ${gold(deliver.gold)}\u00a0${t('tribute')}`];
}
export const endpointPanel = lines => `<div class="sandbox-quote" data-testid="endpoint-quotes">${lines.map(line => `<p>${esc(line)}</p>`).join('')}</div>`;

function sandboxItem(id, locale, defs) {
  const t = towerTranslator(locale), relic = encounterOrdinaryRelic(id) ?? towerRelicDefinition(id);
  if (Object.hasOwn(freight, id)) return { ...artSlot('treasure'), name: t(id), description: t(freight[id]),
    category: 'cargo', type: 'cargo', typeLabel: t('cargo'), definitionId: id, stackKey: `cargo:${id}`, hooks: [] };
  if (!relic || !(factions[relic.faction] || id === 'thin-anvil-plate')) return itemView(id, locale, defs);
  return modernRelicView(relic, locale, {
    floor: { kiln: 21, act2: 24, act3: 27 }[relic.world],
    faction: sandboxName(factions[relic.faction], locale) ?? t(relic.faction),
    origin: factions[relic.faction] && t(relic.world),
    definitions: defs,
  });
}

function statusText(id, amount, t) {
  return id === 'temper-plate' ? t('plate', amount) : t(id, amount);
}
function towerFace(view, def, instance, locale, inCombat = false) {
  const t = towerTranslator(locale);
  if (nativeCurses.has(def.id)) return { ...view, rules: t(`${def.id}Rule`),
    micro: t(({ pain: 'painCost', doubt: 'doubtNext', overheat: 'overheatMicro' })[def.id], 1) };
  const special = def.effects.filter(effect => Object.hasOwn(TOWER_STATUSES, effect.status));
  const mechanics = special.map(effect => statusText(effect.status, effect.amount, t));
  if (def.masterwork) mechanics.push(inCombat ? t('charges', def.effects[0].amount, def.masterworkRemaining) : t('forgeRank', masterworkRank(instance)));
  if (def.temper) mechanics.push(t('temper', def.temper));
  if (def.selfHpCost) mechanics.push(t('selfCost', def.selfHpCost));
  if (sandboxSkill(def.id)) mechanics.push(t('floorBound'));
  if (!mechanics.length && !def.hpLossScale && !def.heavy) return view;
  const name = def.masterwork && !inCombat ? `${view.name} +${masterworkRank(instance)}` : view.name;
  const body = special.length ? formatCardRules({ ...def, effects: def.effects.filter(effect => !special.includes(effect)) }, [], locale) : view.rules;
  return { ...view, name, ...(def.masterwork && view.stackKey && { stackKey: `${view.stackKey}:${masterworkRank(instance)}` }),
    micro: join(...mechanics) || view.micro, rules: join(body, ...mechanics,
      def.masterwork && t('forgeRule'), def.temper && t('temperRule'), def.heavy && t('stanceRule'),
      def.hpLossScale && !inCombat && t('hpScale', def.effects.find(effect => effect.type === 'attack').amount, def.hpLossScale),
      special.some(effect => effect.status === 'morning-rite') && t('riteRule'),
      special.some(effect => effect.status === 'blood-cost') && t('bloodRule')) };
}

export function sandboxFormatting(state, locale) {
  const base = labFormatting(state, locale);
  if (!isSandboxRun(state)) return base;
  const t = towerTranslator(locale);
  const tower = [...sandboxCardPools(state.pool, state.heroId).cards, ...TOWER_CURSES, ...aidCards,
    ...(state.loot ? sandboxJobCards(state.loot) : []),
    ...state.deck.map(card => towerCardDefinition(card.cardId, state.heroId)).filter(Boolean)];
  const extraCards = [...new Map([...tower, ...(base.extraCards ?? [])].map(def => [def.id, def])).values()];
  return { extraCards, getItem: sandboxItem, relicOf: encounterOrdinaryRelic, upgrade: customSandboxUpgrade,
    removable: (s, filter, defs) => eraRemovable(s, filter === 'upgraded' ? 'ordinary' : filter, defs).filter(card =>
      filter !== 'upgraded' || card.upgraded || masterworkRank(card) > 0),
    formatCard(view, def, instance) {
      const formatted = base.formatCard?.(view, def, instance) ?? view;
      if (formatted.labId) return formatted;
      const job = state.loot && def.pool === 'class' && getTravelerJob(def.heroId);
      const face = towerFace(formatted, resolveCardDefinition(def, instance.upgraded), instance, locale);
      if (!job) return face;
      const name = sandboxText(job.name, locale);
      return { ...face, origin: { ...face.origin, short: name, full: name } };
    },
    upgradeText(def, defs, lang, entry) {
      if (entry.forgeRankAfter != null) return `${t('forgeRank', entry.forgeRankBefore)} → ${t('forgeRank', entry.forgeRankAfter)}`;
      return base.upgradeText ? base.upgradeText(def, defs, lang) :
        `${formatCardRules(entry.before, defs, lang)} → ${formatCardRules(entry.after, defs, lang)}`;
    },
    formatEffect(effect, { print, item }) {
      if (effect.type === 'aid' && effect.cardId) return [join(t('floorBound'), print({ id: effect.cardId, cardId: effect.cardId }).name),
        t('duelQuote', effect.after.duel.hp), t('deliverQuote', t(effect.after.deliver.itemId), t('goldShort', effect.after.deliver.gold))];
      if (effect.type === 'relic' && effect.itemId) return t('receive', item(effect.itemId).name);
      if (['give', 'salvage', 'exchange'].includes(effect.type)) return [t('giveExact', item(effect.give).name),
        ...effect.outputs.map(id => t('receive', item(id).name)), ...(effect.gold ? [`+${t('goldShort', effect.gold)}`] : [])];
    },
  };
}

function sandboxIntent(enemy, player, summons, defs, locale) {
  const intent = getEnemyIntent(enemy), t = towerTranslator(locale);
  const isSpecial = effect => Object.hasOwn(TOWER_STATUSES, effect.status) || effect.type === 'add-card' && nativeCurses.has(effect.cardId);
  const special = intent.effects.filter(isSpecial);
  if (!special.length) return enemyIntentView(enemy, player, summons, defs, locale);
  const effects = intent.effects.filter(effect => !isSpecial(effect));
  const vanilla = enemyIntentView({ ...enemy, intentIndex: 0, definition: { ...enemy.definition,
    intents: [{ ...intent, effects }] } }, player, summons, defs, locale);
  const cues = special.map(effect => effect.type === 'add-card' ? t('curseDiscard', t(effect.cardId)) : statusText(effect.status, effect.amount, t));
  return { ...vanilla, compact: join(effects.length && vanilla.compact, ...cues), label: join(effects.length && vanilla.label, ...cues),
    morningRite: special.some(effect => effect.status === 'morning-rite') };
}

export function sandboxBattle(state, vm, options) {
  const { scene, lab } = state, { locale, world, card } = vm, t = towerTranslator(locale);
  const definition = resolveEncounterPrinting(card);
  const model = (lab ? labBattleModel : eraBattleModel)(state, { ...vm, world: vm.palette }, { ...options,
    inspect: inspectTowerPlay, intent: sandboxIntent, battleName: sandboxText(definition.title, locale) ?? sandboxName(definition, locale),
    enemyName: (person, def) => sandboxName(person, locale) ?? sandboxName(def, locale),
    liveCard(view, instance, checked) {
      const { bloodHp, selfHp, painHp, hpBefore, hpAfter, blockedByLethal } = checked.hpCostBreakdown;
      const parts = [bloodHp && t('bloodPart', bloodHp), selfHp && t('selfShort', selfHp), painHp && t('painCost', painHp)].filter(Boolean);
      const hpForecast = parts.length ? blockedByLethal ? t('hpRefusal', hpBefore, parts) : checked.reason ?
        t('hpUnpaid', hpBefore, parts) : t('hpPayment', hpBefore, parts, hpAfter) : '';
      const face = view.labId ? view : towerFace(view, checked.card, instance, locale, true);
      const stance = checked.mode === 'stance';
      return { ...face, hpForecast, cost: lab ? view.cost : checked.cost,
        tidalMode: blockedByLethal ? 'lethal' : stance ? 'stance' : bloodHp ? 'blood' : parts.length ? 'hp' : undefined,
        micro: stance ? t('stanceFace') : hpForecast || face.micro,
        rules: stance ? join(t('stanceFace'), t('stanceRule')) : join(view.labId ? '' : hpForecast, face.rules),
        disabledReason: blockedByLethal ? hpForecast : face.disabledReason };
    },
  });
  const statuses = actor => actor.statuses.map(status => {
    const def = TOWER_STATUSES[status.id];
    const name = def && sandboxName(def, locale);
    return def ? { ...status, label: name, short: name, glyph: def.icon, showAmount: status.id !== 'blood-cost' } : status;
  });
  const player = { ...model.player, statuses: statuses(model.player) };
  const enemies = model.enemies.map(enemy => ({ ...enemy, faction: enemy.definition.faction, statuses: statuses(enemy) }));
  const act3 = world === 'act3';
  const preview = previewCustomEndTurn(state);
  const { nextTurnEnergy, energized, overload, offsetBlock, doubtWeak } = preview;
  const energy = nextTurnEnergy != null && (energized || overload || nextTurnEnergy !== player.maxEnergy) &&
    t('nextEnergy', nextTurnEnergy, energized || overload ? `(${player.maxEnergy}+${energized}−${overload})` : '').trim();
  const line = [act3 && { id: 'hp-lost', text: t('hpLost', scene.tower.hpLossCount) }, energy && { text: energy },
    offsetBlock && { text: t('podBlock', offsetBlock) }, player.statuses.some(s => s.id === 'blood-cost') && { text: t('bloodActive') },
    doubtWeak && { id: 'doubt-next', text: t('doubtNext') }].filter(Boolean);
  const base = lab ? labBattleCues(model) : {};
  const pinned = actor => actor.statuses.filter(s => s.glyph).slice(0, 2);
  const cues = { ...base, cost: ['act2', 'act3'].includes(world) || model.cards.some(c => c.hpForecast),
    playerStatuses: pinned(player), mechanism: line.length ? { line, detail: line.map(entry => entry.text) } : null,
    endTurn: doubtWeak ? t('doubtNext') : '', enemies: new Map(enemies.map(enemy => {
      const faction = factions[enemy.definition.faction];
      return [enemy.id, { ...base.enemies?.get(enemy.id), statuses: pinned(enemy), morningRite: enemy.intent.morningRite,
        faction: faction && { ...faction, name: sandboxName(faction, locale), path: emblems[faction.emblem] } }];
    })) };
  return { ...model, world, player, enemies, act3, cues };
}

export function sandboxCombatPreview(state, vm, card, targetId) {
  const t = towerTranslator(vm.locale);
  const trace = previewCustomPlay(state, card.id, ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId);
  const playerStatusesApplied = { ...trace.playerStatusesApplied }, extra = [];
  for (const [id, amount] of Object.entries(playerStatusesApplied)) if (Object.hasOwn(TOWER_STATUSES, id)) {
    extra.push(statusText(id, amount, t));
    delete playerStatusesApplied[id];
  }
  const clean = { ...trace, playerStatusesApplied };
  const base = state.lab ? labCombatPreview(state, vm, card, targetId, clean) : eraCombatPreview(state, card, targetId, vm.locale, () => clean);
  if (!trace.playable) return base;
  if (trace.mode === 'stance') extra.push(t('stancePlay', trace.blockGain));
  const lineText = join(!state.lab && card.hpForecast, base.lineText, ...extra);
  return { ...base, lineText, costLine: card.hpForecast ? lineText : '', compactText: join(base.compactText || base.lineText, ...extra) };
}
