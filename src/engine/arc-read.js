import { FORGE_OVERHEAT } from './forge-overheat.js';
import { DWARVEN_VEIN_DIG_V2 } from './dwarven-vein-dig.js';
import { KILN_CUP_DUEL } from './kiln-cup-duel.js';
import { arcTower, quoteArc } from './arc-run.js';
import { joinHeld, legacyView } from './arc-custody.js';
import { escortView } from './arc-escort.js';
import { storyRelics } from './arc-story.js';
import { currentTowerEvent, quoteReturn, towerDraft, towerMinigameEntry, towerQuotes, towerReachable,
  towerStock, towerDestinations, towerCommissionPacks, withoutArcPorts, commitReturn } from './tower-run.js';
import { deepFreeze } from './types.js';
import { ARC_STORY_COPY } from '../worlds/arc-story-content.js';
import { ARC_ECONOMY } from '../worlds/arc-economy.js';
import { towerFloorPack, isTowerCardUpgradable } from '../worlds/tower-catalog.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { HAMLET_TRACKS } from '../worlds/hamlet-rules.js';
import { DISTRICT_ADDRESSES, ERA_ROW_FIXTURES, eraPeacefulSite } from '../worlds/era-rules.js';

export function storyCopy(key, locale) {
  return ARC_STORY_COPY[key]?.[locale === 'en' ? 'en' : 'zh-CN'] ?? '';
}

const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }) });
const special = (op, fields) => ({ type: 'ARC', op, ...fields });

function recallPreview(s, tower) {
  const leg = tower.activeLeg;
  if (!leg || ['refit', 'legacy', 'letter'].includes(s.meta.pending?.kind)) return null;
  const joined = { ...tower, base: joinHeld(s).base };
  const q = quoteReturn(joined);
  let next = [];
  if (leg.scene.kind === 'clear') {
    const floor = Number(leg.depthId.split(':')[1]);
    if (leg.routeKind === 'chronicle' && floor < 29) next = [{ depth: 'tower:' + (floor + 1), row: 1, col: 0 }];
  } else if (!leg.peaceful && !leg.transit) {
    // Only a pending draft or a forfeit changes the row on recall.
    const settled = ['minigame', 'reward'].includes(leg.scene.kind) ?
      commitReturn(joined, { legId: leg.legId, revision: s.revision, reason: q.reason }) : joined;
    const map = { ...withoutArcPorts(settled), activeLeg: { ...leg, scene: { kind: 'map' } } };
    next = towerReachable(map).map(({ r, col }) => ({ depth: leg.depthId, row: r, col }));
  }
  const earned = q.earnedReturned - q.firstKilnPay;
  return { legId: q.legId, reason: q.reason, principal: q.principalReturned, earned, lostGold: leg.earnedLeft - earned,
    keepCap: q.keepCap, eligibleIds: q.eligibleSpoils.map(x => x.id), autoIds: q.autoVaultedStoryRares, hp: q.hpAfterAid, next };
}

// Project the reachable event coordinates against Tower's existing route.
// The game door uses Tower's own deterministic entry check, never a new deal.
function visibleDoors(tower, hints) {
  const leg = tower.activeLeg;
  const nodes = towerReachable(tower);
  let game, gameCol;
  if (nodes[0]?.r === 6 && leg.world === 'kiln' && leg.routeKind === 'chronicle') {
    const ledger = tower.chronicleLedger, route = ledger.routes[leg.routeKey];
    const row = route.rows.at(-1);
    const projected = row?.r === 6 ? route : { ...route, rows: [...route.rows, { r: 6, done: false }] };
    const at = col => towerMinigameEntry({ ...tower, activeLeg: { ...leg, scene: { kind: 'event', r: 6, col } },
      chronicleLedger: { ...ledger, routes: { ...ledger.routes, [leg.routeKey]: projected } } });
    // Both doors share one door salt. Query the first coordinate once.
    game = at(nodes[0].col);
    if (game) gameCol = nodes[0].col;
    else if (nodes.length === 2) {
      gameCol = nodes[1].col;
      game = { 'tower:21': KILN_CUP_DUEL, 'tower:22': DWARVEN_VEIN_DIG_V2, 'tower:23': FORGE_OVERHEAT }[leg.depthId];
    }
  }
  return nodes.map(({ id, type, r, col }) => {
    const event = type === 'event' && [3, 6].includes(r) ?
      currentTowerEvent({ ...tower, activeLeg: { ...leg, scene: { kind: 'event', r, col } } }) : null;
    if (event) hints.set(id, { eventId: event.id, ...(col === gameCol && { gameId: game }) });
    if (col === gameCol && game) return { id, type: 'minigame', riskKey: 'minigame', gainKey: 'minigame' };
    const gainKey = { normal: 'gold', elite: 'gold', endpoint: 'gold', rest: 'safe', shop: 'material', event: 'card' }[type];
    return { id, type: type === 'normal' ? 'fight' : type, riskKey: type, gainKey };
  });
}

function minigame(view, add) {
  for (const id of view.legal) {
    if (['mg-place', 'mg-survey', 'mg-blast', 'mg-discard'].includes(id)) {
      view.targets.forEach((rots, slot) => {
        const card = view.hand[slot];
        if (id === 'mg-discard') add(verb(id, String(slot)));
        else if (id === (['blast', 'survey'].includes(card) ? 'mg-' + card : 'mg-place')) {
          rots.forEach((cells, rot) => cells.forEach(cell =>
            add(verb(id, String(slot), id === 'mg-place' ? { cell, rot } : { cell }), { option: cell + '-' + rot })));
        }
      });
    } else {
      const choices = view.choices?.[id] ?? (id === 'mg-claim' ? ['skip', ...view.upgrades.map(x => x.instanceId)] : [null]);
      for (const target of choices) add(verb(id, target));
    }
  }
}

// Keep the presentation vocabulary finite. quoteArc retains the exact native reason.
function stageReason(key) {
  if (!key || ['wrongScene', 'staleRevision', 'pendingChoice', 'contractRequired', 'buildRequired', 'missingMaterial',
    'invalidLegacy', 'alreadyUsed', 'insufficientEnergy', 'notEnoughGold', 'alreadyOwned', 'noUnownedRelic',
    'unavailableAid', 'no-target', 'stumble'].includes(key)) return key;
  if (['unavailableStock', 'spentAddress', 'spentService', 'stillnessUsed'].includes(key)) return 'alreadyUsed';
  if (['invalidUpgrade', 'invalidRemoval', 'invalidOrdinaryRelic', 'wrongTarget'].includes(key)) return 'no-target';
  return 'wrongScene';
}

export function readArc(s, { tower, quote, recall }) {
  const { campaignId, revision, meta } = s;
  const { pending, act, notice, letters } = meta;
  const { activeLeg: leg, heroId: job, base } = tower;
  const scene = leg?.scene.kind ?? 'camp';
  const hints = new Map();
  const doors = pending ? [] : visibleDoors(tower, hints);
  const depth = leg?.depthId ?? meta.nextDepth;
  const row = leg?.scene.r ?? (leg && ['map', 'junction'].includes(scene) ?
    towerReachable(withoutArcPorts(tower))[0]?.r ?? null : null);
  const choices = [];
  const legacy = legacyView(s);
  function add(intent, { option, picker = null, args = {}, gold, hp, title, preview } = {}) {
    const q = preview ?? quote(intent);
    const { params } = q;
    const op = intent.op ?? intent.verbId ?? intent.type;
    const entity = intent.entityId ?? (picker ? null : intent.id) ?? intent.jobId ?? '-';
    const key = [op, entity, option ?? intent.pick ?? intent.accept ?? '-'].map(x => String(x).replaceAll('/', '%2F')).join('/');
    const forecast = params.bargain?.forecast ?? [];
    const payment = type => forecast.filter(e => e.type === type).reduce((n, e) =>
      n + Math.max(0, e.amount * (type === 'gold' ? -1 : 1)), 0);
    const cost = { gold: gold ?? params.offer?.price ?? params.camp?.cost ?? params.service?.cost ?? params.quote?.total ??
      params.loadout?.principal ?? payment('gold'), hp: hp ?? payment('lose-hp'), energy: params.energy ?? (op === 'guard' ? ARC_ECONOMY.energy : 0) };
    const copy = title ?? (intent.op || op === 'lend-a-hand' ? op : '');
    if (params.heal != null) args.heal = params.heal;
    const { campaignId: _, revision: __, ...action } = q.command ?? intent;
    if (q.reasonKey === 'notEnoughGold' && leg) args.shortfall = Math.max(0, cost.gold - leg.principalLeft - leg.earnedLeft);
    const reasonKey = stageReason(q.reasonKey);
    choices.push({ key, titleKey: ARC_STORY_COPY[copy] ? copy : '', bodyKey: ARC_STORY_COPY[copy + '-body'] ? copy + '-body' : '',
      args, cost, enabled: q.allowed, reasonKey, confirm: q.requiresConfirm,
      intent: !picker && q.allowed ? action : null, picker });
  }
  function pick(verbId, entityId, ids, make, options = {}) {
    const candidates = ids.map(id => ({ id, q: quote(make(id)) }));
    const valid = candidates.filter(c => c.q.allowed);
    const first = valid[0] ?? candidates[0];
    if (first) add(make(first.id), { ...options, preview: first.q,
      picker: { kind: options.native ? 'native' : 'card', verbId, entityId, ids: valid.map(c => c.id) } });
  }
  const upgrades = () => leg.deck.filter(c => isTowerCardUpgradable(c, job)).map(c => c.id);
  if (pending) {
    switch (pending.kind) {
      case 'contract': for (const accept of [true, false]) add(special('contract', { accept })); break;
      case 'legacy': add(special('legacy', { pairs: legacy.pairs })); break;
      case 'letter': add(special('letter', { act: pending.act })); break;
      case 'deploy': for (const pick of ['block', 'energy']) add(special('deploy', { pick }), { title: 'deploy-' + pick }); break;
      case 'refit':
        for (const id of pending.ids) add(special('refit', { id }), { args: { id } });
        add(special('refit', { id: null }), { title: 'refit-skip' });
        break;
    }
  } else switch (scene) {
    case 'camp':
      add(verb('infirmary-aid'));
      for (const id of towerDestinations(tower)) add(verb('embark', id, { routeKind: 'chronicle' }));
      for (const id of towerCommissionPacks(tower)) add(verb('embark', id, { routeKind: 'commission' }), { option: 'commission' });
      for (const jobId of tower.unlockedJobIds) if (job !== jobId) add({ type: 'SWITCH_JOB', jobId });
      for (const id of Object.keys(HAMLET_TRACKS)) add(verb('upgrade-track', id));
      for (const { id } of base.vaultCards) add(verb('salvage-card', id));
      for (const id of base.vaultRelics) add(verb('salvage-relic', id));
      break;
    case 'junction': case 'map':
      for (const { id } of doors) add(verb('select-node', id), { args: hints.get(id) });
      break;
    case 'fight':
      if (ARC_ECONOMY.rows.includes(row)) add(special('guard'), { args: { block: ARC_ECONOMY.block } });
      add({ type: 'END_TURN' });
      break;
    case 'reward': case 'clear':
      for (const id of towerDraft(tower)) add(verb('draft', null, id), { option: id, args: { cardId: id } });
      add(verb('draft', null, null));
      break;
    case 'shop':
      for (const { slot, id, price, kind } of towerStock(tower)) {
        if (kind === 'smith') pick('smith', null, upgrades(), id => special('smith', { id }), { gold: price });
        else add(verb('buy', slot), { args: { id: id ?? '', kind }, gold: price });
      }
      add(verb('pass'));
      break;
    case 'rest':
      add(verb('rest'));
      pick('rest', null, upgrades(), id => verb('rest', null, id), { option: 'upgrade' });
      if (leg.world === 'act3') {
        add(verb('stillness'));
        pick('smith', null, upgrades(), id => verb('smith', null, id), { native: true });
      }
      if (row === 10) add(special('work'));
      add(verb('pass'));
      break;
    case 'district': case 'event': {
      if (scene === 'district') for (const id of [...DISTRICT_ADDRESSES, null]) add(verb('address', id));
      const event = currentTowerEvent(tower);
      if (event) {
        for (const { id } of event.cast) { add(verb('talk', id)); add(verb('attack', id)); }
        for (const { id } of event.fixtures) add(verb('observe', id));
        for (const { id, target = null, cost = [], effects = [] } of event.choices) {
          if (id === 'pass' && !target) continue;
          const steps = [...cost, ...effects].flatMap(e => {
            if (e.type === 'card-offer' && e.choose) return ['pick'];
            if (['exchange', 'give', 'salvage'].includes(e.type)) return ['give'];
            if (e.type === 'remove') return Array(e.min ?? 1).fill('remove');
            if (e.type === 'upgrade' && !e.random) return Array(e.count ?? 1).fill('upgrade');
            return [];
          });
          if (!steps.length) { add(verb(id, target)); continue; }
          // A native picker may need several distinct cards. Expose only
          // first choices for which the complete bargain can be quoted.
          function options(partial, index) {
            const key = steps[index];
            const ids = key === 'pick' ? quote(verb(id, target, partial)).params.offers ?? [] :
              key === 'give' ? leg.combatItems : key === 'upgrade' ? upgrades() : leg.deck.map(c => c.id);
            const valid = [];
            let preview;
            for (const value of ids) {
              if (partial.remove?.includes(value) || partial.upgrade?.includes(value)) continue;
              const selection = { ...partial, [key]: ['give', 'pick'].includes(key) ? value : [...(partial[key] ?? []), value] };
              const q = index + 1 === steps.length ? quote(verb(id, target, selection)) : options(selection, index + 1).preview;
              if (q?.allowed) {
                valid.push(value);
                preview = q;
                if (index) break;
              } else preview ??= q;
              if (['notEnoughGold', 'notEnoughHp'].includes(q?.reasonKey)) break;
            }
            return { valid, preview };
          }
          const { valid, preview } = options({}, 0);
          add(verb(id, target), { preview, picker: { kind: 'native', verbId: id, entityId: target, ids: valid } });
        }
      }
      const game = towerMinigameEntry(tower);
      if (game) add(verb('mg-start', game));
      if (scene === 'event') add(verb('pass'));
      break;
    }
    case 'minigame': minigame(leg.scene.view, add); break;
    case 'endpoint': {
      const q = towerQuotes(tower);
      const [champion, socket] = (towerFloorPack(leg.packId).endpoint ?? EXPEDITION_WORLDS[leg.world].endpoint).targets;
      add(verb('talk', champion.id));
      add(verb('observe', socket.id));
      add(verb('attack', champion.id));
      add(verb('duel', champion.id), { args: { hp: q.duel.hp } });
      if (q.deliver.freight) add(verb('freight', q.deliver.itemId), { gold: q.deliver.freight });
      add(verb('deliver', socket.id), { gold: q.deliver.total });
      break;
    }
    case 'revisit': add(verb('return')); break;
  }
  if (!pending && leg?.peaceful) {
    const pack = towerFloorPack(leg.packId);
    const site = eraPeacefulSite(pack.world, pack.star);
    for (const { id, entityKind } of site?.targets ?? []) {
      add(verb(entityKind === 'character' ? 'talk' : 'observe', id));
      if (entityKind === 'character') add(verb('heal', id));
    }
    if (['junction', 'district'].includes(scene)) add(verb('next-floor'));
  }
  if (!pending && ERA_ROW_FIXTURES[scene]) add(verb('observe', ERA_ROW_FIXTURES[scene].id));
  return deepFreeze({ campaignId, revision, job, act, depth, row, scene, pending, choices, doors,
    contract: escortView(s, tower), legacy, relics: storyRelics(s), recall,
    letter: pending?.kind === 'letter' ? letters.at(-1) : null, changes: letters.map(l => l.changeId), notice });
}

export function arcPublic(s) {
  const tower = arcTower(s);
  return readArc(s, { tower, quote: intent => quoteArc(s, intent), recall: recallPreview(s, tower) });
}
