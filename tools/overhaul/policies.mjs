import { attackDamage, cardBlock } from '../../src/engine/effects.js';

const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }), confirmed: true });
const special = (op, args) => ({ type: 'ARC', op, ...args });
const best = (list, score) => [...list].sort((a, b) => score(b) - score(a))[0];

function fight({ hand, targets, inspect }, normal) {
  let action = { type: 'END_TURN' }, high = 0;
  for (const { id } of hand) {
    const preview = inspect(id, null);
    const foes = preview.targetMode === 'single-enemy' ? targets.filter(e => e.hp > 0) : [null];
    for (const foe of normal ? foes : foes.slice(0, 1)) {
      const targetId = foe?.id ?? null;
      const plan = foe ? inspect(id, targetId) : preview;
      if (plan.reason) continue;
      const play = { type: 'PLAY_CARD', cardInstanceId: id, targetId };
      if (!normal) return play;
      const score = combatValue(plan, targets, foe);
      if (score > high) { high = score; action = play; }
    }
  }
  return action;
}

// Score only the visible effects. A kill also cancels that enemy's announced attack.
function combatValue(plan, targets, target) {
  const { card, player, hpCostBreakdown: cost } = plan;
  const incoming = foe => foe.hp <= (foe.statuses.poison ?? 0) ? 0 : foe.incoming;
  const threat = Math.max(0, targets.reduce((sum, e) => sum + incoming(e), 0) -
    player.block - (player.statuses.metallicize ?? 0) - (player.statuses['temper-plate'] ?? 0));
  const horizon = Math.min(6, 1 + targets.reduce((sum, e) => sum + e.hp, 0) / 22);
  let score = -2.1 * plan.cost + plan.temperCount * horizon - (cost.bloodHp + cost.selfHp + cost.painHp) *
    (player.hp < 30 ? 2.5 : 1.25);
  let block = plan.claspBlock;
  const effects = plan.mode === 'stance' ? [{ type: 'block', amount: 6 }] : card.effects;
  for (const { type, status, amount } of effects) {
    if (type === 'block') block += cardBlock(amount, player);
    if (type === 'heal') score += Math.min(player.maxHp - player.hp, amount);
    if (type === 'energy') score += amount * 8;
    if (type === 'draw') score += amount * (player.energy > plan.cost ? 2.8 : 1.1);
    if (type === 'retain-block' && !player.retainBlock) score += horizon * 2;
    if (type === 'status') score += amount * horizon * ({
      strength: 2.5, dexterity: 2, metallicize: 1.5, 'temper-plate': 1.5, thorns: 1.2, ritual: 2.2,
      energized: 1.5, overload: -1.5, 'morning-rite': 2, frail: -0.5,
    }[status] ?? 0);
  }
  let kills = 0;
  for (const foe of targets) {
    let damage = 0, poison = 0, weak = 0;
    for (const effect of effects) {
      if (effect.target === 'self' || (target !== foe && effect.target !== 'all-enemies' && plan.targetMode !== 'all-enemies')) continue;
      if (effect.type === 'attack') damage += attackDamage(effect.amount, player, foe) * (effect.hits ?? 1);
      if (effect.status === 'poison') poison += effect.amount;
      if (effect.status === 'weak') weak += effect.amount;
      if (effect.status === 'vulnerable') score += effect.amount * 2.4;
    }
    const dealt = Math.max(0, damage - foe.block);
    const remaining = Math.max(0, foe.hp - (foe.statuses.poison ?? 0));
    score += Math.min(remaining, dealt + poison * Math.min(3.4, horizon)) + Math.min(damage, foe.block) * 0.25;
    if (remaining <= dealt + poison) {
      kills++;
      block += incoming(foe);
    } else if (weak && !foe.statuses.weak) {
      block += incoming(foe) * 0.25;
      score += (weak - 1) * 2;
    }
  }
  score += kills === targets.length ? 500 : kills * 5;
  return score + Math.min(threat, block) * (threat >= player.hp ? 5 : player.hp < 26 ? 1.8 : 1.3);
}

const ratings = {
  'flash-boiler': 12, 'bellows-stance': 11, 'war-drum': 11, 'blade-flurry': 10, 'second-wind': 10,
  'heavy-hand': 9, 'sundering-arc': 9, 'twin-cut': 9, grit: 9, 'iron-skin': 8, cleave: 8,
  'venom-flask': 11, 'venom-blade': 9, 'leg-sweep': 9, 'blade-dance': 10, 'dagger-flurry': 10,
  'viper-strike': 9, 'noxious-cloud': 9, footwork: 9, neutralize: 8, 'smoke-step': 8,
  'dew-reservoir': 10, 'moor-the-skiff': 10, 'spring-release': 10, 'sound-the-shallows': 11,
  'last-stand-spike': 11, 'seam-guard': 10, 'dawn-refrain': 11, 'lamplight-dressing': 10,
  'hold-the-gap': 11, 'last-peal': 10, strike: 4, defend: 5,
};

function value(job, deck, id) {
  const synergy = job === 'warrior' ? ['grit', 'twin-cut'] : ['venom-blade', 'leg-sweep'];
  const bonus = synergy.includes(id) && deck.some(c => c.cardId === synergy.find(other => other !== id));
  return (ratings[id] ?? 6) + (bonus ? 3 : 0);
}

// Score pairs together so a synergy survives only when both cards travel.
function legacyPairs(p, legacy, job) {
  const cards = legacy.cards.filter(c => p.ids.includes(c.id));
  const slots = legacy.slots.filter(c => p.slots.includes(c.id))
    .sort((a, b) => value(job, [], a.cardId) - value(job, [], b.cardId));
  if (!slots.length || !cards.length) return [];
  const options = slots.length === 1 || cards.length === 1 ? cards.map(c => [c]) :
    cards.flatMap((c, i) => cards.slice(i + 1).map(other => [c, other]));
  const chosen = best(options, pair => pair.reduce((score, c) =>
    score + value(job, pair, c.cardId) + (c.upgraded ? 2 : 0) + (c.forgeRank ?? 0), 0));
  return chosen.map(({ id }, i) => ({ id, slotId: slots[i].id }));
}

function pendingAction({ pending: p, legacy, job }, policy, normal, duel) {
  switch (p.kind) {
    case 'contract': return special('contract', { accept: !duel && policy !== 'cash' && !(policy === 'recover' && p.row === 3) });
    case 'legacy': return special('legacy', { pairs: normal ? legacyPairs(p, legacy, job) : [], confirmed: true });
    case 'letter': return special('letter', { act: p.act });
    case 'deploy': return special('deploy', { pick: 'energy' });
    case 'refit': return special('refit', { id: normal ? p.ids[0] ?? null : null });
    default: throw Error(`Unknown pending choice ${p.kind}`);
  }
}

export function choose(policy, observation) {
  const { view, offers = {} } = observation;
  const { scene, depth, doors = [], choices = [], contract, row, job } = view;
  const normal = ['duel', 'escort', 'recover', 'mixed'].includes(policy);
  const duel = policy === 'duel' || policy === 'mixed' && Number(depth?.split(':')[1]) % 2 === 1;
  if (view.pending) return pendingAction(view, policy, normal, duel);
  const available = choices.filter(c => c.enabled);
  const find = id => available.find(c => c.intent?.verbId === id)?.intent;
  const deck = offers.deck ?? [];
  const rate = id => value(job, deck, id) - 2 * deck.filter(c => c.cardId === id).length;
  switch (scene) {
    case 'camp': {
      if (normal && find('infirmary-aid')) return find('infirmary-aid');
      const embark = available.find(c => c.intent?.verbId === 'embark' && c.intent.entityId === depth)?.intent ??
        (depth && verb('embark', depth));
      if (!embark) return;
      const relic = normal && best(offers.relics ?? [], id => ({
        'spare-tongue': 5, 'wake-bead': 5, 'watch-glass': 4, 'cork-bracer': 3, 'bud-rattle': 2, 'ferry-weight': 1,
      }[id] ?? 0));
      return { ...embark, selection: { routeKind: 'chronicle', loadout: {
        upgradedStarterIds: [], vaultCardIds: [], relicIds: relic ? [relic] : [], activeKeepsake: null, principal: 0,
      } } };
    }
    case 'junction': case 'map': {
      const node = doors.find(d => d.type !== 'elite') ?? doors[0];
      return node && verb('select-node', node.id);
    }
    case 'fight': {
      const guard = choices.find(c => c.intent?.op === 'guard' || c.key?.startsWith('guard/'));
      if (!duel && (normal || policy === 'guard-only') && contract?.accepted && [5, 7, 9].includes(row) &&
        (policy !== 'recover' || row !== 5) && contract.stamps.length < 2 && !contract.stamps.includes(row) &&
        !offers.guarded && (!guard || guard.enabled || guard.reasonKey === 'buildRequired')) return special('guard');
      return fight(observation, normal);
    }
    case 'reward': case 'clear': {
      const draft = Array.isArray(offers) ? offers : offers.draft ??
        available.find(c => c.picker?.verbId === 'draft')?.picker.ids ?? [];
      const id = normal && best(draft, rate);
      return verb('draft', null, id && (row === 1 || rate(id) >= (deck.length < 15 ? 7 : 8.5)) ? id : null);
    }
    case 'shop': {
      if (normal && row === 4) {
        const options = available.filter(c => c.intent?.op === 'smith' || c.picker?.verbId === 'smith');
        const ids = options.flatMap(c => c.picker?.ids ?? [c.intent.id]);
        if (ids.length) {
          const id = best(ids, id => value(job, deck, deck.find(c => c.id === id)?.cardId));
          return special('smith', { id, confirmed: true });
        }
        const good = available.find(c => c.intent?.verbId === 'buy' && c.intent.entityId === 'good');
        if (!duel && contract && !contract.material && good) return good.intent;
      }
      return verb('pass');
    }
    case 'event': {
      const aid = normal && available.find(c => c.intent?.verbId && !c.cost?.hp && !c.cost?.gold &&
        /^(aid-|chief-heal$|ticket-soup$|drink$|splint$|drill$)/.test(c.intent.verbId));
      return aid?.intent ?? verb('pass');
    }
    case 'rest':
      if (normal && !duel && row === 10 && contract?.accepted && !contract.material &&
        (offers.gold ?? 0) < [0, 30, 25, 30][view.act]) return special('work', { confirmed: true });
      return (normal && find('stillness')) || verb('rest');
    case 'endpoint': {
      if (duel) return find('duel') ?? find('attack');
      if (contract && !contract.material) return find('freight') ?? verb('freight', contract.itemId);
      // Disabled choices may omit intent. Submit the real target for a fresh denial quote.
      const target = choices.find(c => c.key?.startsWith('deliver/'))?.key.split('/')[1] ?? offers.socket;
      return choices.find(c => c.intent?.verbId === 'deliver')?.intent ?? (target && verb('deliver', target));
    }
    case 'revisit': return verb('return');
    default: throw Error(`Unknown scene ${scene}`);
  }
}
