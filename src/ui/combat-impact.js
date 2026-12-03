import { getEnemyIntent, previewCardPlay } from '../engine/effects.js';

const hpPill = (amount, cause) => ({ kind: amount > 0 ? 'heal' : cause ?? 'damage', amount });
const playerAttack = effect => effect.type === 'attack' && effect.target !== 'self';
const selfHpEffect = effect => ['heal', 'lose-hp'].includes(effect.type) ||
  (effect.type === 'attack' && effect.target === 'self');
const victory = after => ['reward', 'victory'].includes(after.phase);

function cardImpact(before, after, { cardInstanceId, targetId }, pills, lunges, pulses, fallen) {
  const trace = previewCardPlay(before, cardInstanceId, targetId);
  if (!trace.playable) return;
  const player = after.combat?.player ?? after.player;
  const hero = trace.player;
  // Run resolution drops combat at victory/defeat, but always preserves hero HP.
  if (player?.hp !== hero.hpAfter || (after.combat && player.block !== hero.blockAfter)) return;
  if (!after.combat) {
    const cleared = !hero.lethal && before.enemies.every(enemy => enemy.hp === 0 ||
      trace.targets.some(hit => hit.id === enemy.id && hit.lethal));
    if (!(after.phase === 'defeat' ? hero.lethal : victory(after) && cleared)) return;
  }

  const strikes = [];
  for (const hit of trace.targets) {
    if (hit.id === before.player.id) continue;
    const committed = after.combat?.enemies.find(enemy => enemy.id === hit.id);
    if (after.combat && (!committed || committed.hp !== hit.hpAfter || committed.block !== hit.blockAfter)) continue;
    if (hit.hits > 0 && hit.totalDamage > 0) {
      strikes.push(hit);
      if (hit.hpLoss > 0) pills.set(hit.id, hpPill(-hit.hpLoss));
      else if (hit.blocked === hit.totalDamage) pills.set(hit.id, { kind: 'blocked' });
      if (hit.lethal) fallen.push(hit.id);
    }
  }
  if (strikes.length) {
    const up = trace.targetMode === 'all-enemies' || strikes.length > 1 || strikes.some(hit => hit.hits > 1);
    lunges.push({ id: before.player.id, targets: strikes.map(hit => hit.id), direction: up ? 'up' : 'toward',
      distance: 8, delay: 0 });
  }
  const delta = hero.hpAfter - hero.hpBefore;
  const recoil = trace.recoil;
  if (delta) pills.set(before.player.id, hpPill(delta,
    !hero.heal && recoil.hpLoss === hero.hpLoss ? 'thorns' : undefined));
  else if (hero.blockGain > 0) pills.set(before.player.id, { kind: 'block', amount: hero.blockGain });
  else if (!hero.hpLoss && recoil.blocked > 0) pills.set(before.player.id, { kind: 'blocked' });
  if (recoil.hpLoss || recoil.blocked) pulses.push({ id: before.player.id, kind: 'thorns', delay: 60 });
  if (hero.lethal) fallen.push(before.player.id);
}

function factCause(fact) {
  if (fact.cause === 'poison' || fact.cause === 'thorns') return fact.cause;
  if (fact.source?.kind === 'hand' && fact.source.id === 'cinder-burn' &&
      fact.source.timing === 'endTurnInHand') return 'burn';
}

// A tick label is safe only when the ordered HP facts account for the entire
// change and all point to that cause. Ordinary enemy damage can be unrecorded.
function tracedCause(facts, before, after) {
  let hp = before;
  const changed = facts.filter(fact => fact.before !== fact.after);
  const cause = changed.length && factCause(changed[0]);
  if (!cause) return;
  for (const fact of changed) {
    if (fact.before !== hp || fact.after >= hp || factCause(fact) !== cause) return;
    hp = fact.after;
  }
  if (hp === after) return cause;
}

function turnImpact(before, after, facts, pills, lunges, pulses, fallen) {
  const hero = before.player;
  const nextHero = after.combat?.player ?? after.player;
  const heroFacts = facts.filter(fact => ['lose-hp', 'heal'].includes(fact.operation));
  const enemies = before.enemies.filter(enemy => enemy.hp > 0).map(enemy => ({
    enemy,
    next: after.combat?.enemies.find(actor => actor.id === enemy.id),
    effects: getEnemyIntent(enemy).effects,
    hpFacts: facts.filter(fact => fact.operation === 'enemy-hp' && fact.targetId === enemy.id),
  }));
  for (const { enemy, next, effects, hpFacts } of enemies) {
    const attacks = effects.some(playerAttack);
    const fatal = heroFacts.some(fact => fact.operation === 'lose-hp' && fact.after === 0 && !fact.cause &&
      fact.source?.kind === 'enemy' && fact.source.enemyInstanceId === enemy.id);
    // Survivors of a completed phase definitely acted, but don't infer attack
    // motion for mixed intents or from a terminal phase's missing actors.
    if (attacks && (fatal || (next?.hp > 0 && effects.every(playerAttack))) && lunges.length < 3) {
      lunges.push({ id: enemy.id, targets: [hero.id], direction: 'toward', distance: 7, delay: 100 * lunges.length });
    }

    const hp = next?.hp ?? (victory(after) || hpFacts.at(-1)?.after === 0 ? 0 : enemy.hp);
    const delta = hp - enemy.hp;
    if (delta) {
      let cause = delta < 0 ? tracedCause(hpFacts, enemy.hp, hp) : undefined;
      if (delta < 0 && !hpFacts.length && !effects.some(selfHpEffect)) {
        // Poison only increases outside its tick. A decremented counter proves
        // it fired, but not that it accounts for HP also lost to retaliation.
        const thorns = attacks && ((hero.statuses.thorns ?? 0) > 0 || facts.some(fact =>
          fact.operation === 'status' && fact.targetId === hero.id && fact.status === 'thorns' &&
          fact.source?.timing !== 'onTurnStart' && fact.after > 0));
        const poison = (enemy.statuses.poison ?? 0) > 0 || facts.some(fact =>
          fact.operation === 'status' && fact.targetId === enemy.id && fact.status === 'poison' && fact.after > 0);
        if (thorns && !poison) cause = 'thorns';
        else if (!thorns && poison && (!next || (next.statuses.poison ?? 0) < (enemy.statuses.poison ?? 0))) cause = 'poison';
      }
      pills.set(enemy.id, hpPill(delta, cause));
      if (hp === 0) fallen.push(enemy.id);
      if (cause === 'thorns') {
        const lunge = lunges.find(cue => cue.id === enemy.id);
        pulses.push({ id: enemy.id, kind: 'thorns', delay: lunge ? lunge.delay + 60 : 0 });
      }
    } else if (next?.hp > 0 && next.block > 0 && effects.every(effect => !['attack', 'lose-hp'].includes(effect.type))) {
      // Living foes start their turn with zero block. With no possible
      // spending, this is the new block, not the difference from last turn.
      pills.set(enemy.id, { kind: 'block', amount: next.block });
    }
  }
  const delta = nextHero.hp - hero.hp;
  if (delta) {
    let cause = delta < 0 ? tracedCause(heroFacts, hero.hp, nextHero.hp) : undefined;
    if (delta < 0 && !heroFacts.some(fact => fact.before !== fact.after) &&
        (nextHero.statuses?.poison ?? 0) < (hero.statuses.poison ?? 0) && after.combat &&
        !enemies.some(({ effects }) => effects.some(playerAttack))) cause = 'poison';
    pills.set(hero.id, hpPill(delta, cause));
    if (nextHero.hp === 0) fallen.push(hero.id);
  } else if (after.combat) {
    const gains = facts.filter(fact => fact.operation === 'block' && fact.source?.timing === 'onTurnStart');
    if (gains.length && gains.at(-1).after === nextHero.block) {
      const amount = gains.reduce((total, fact) => total + fact.after - fact.before, 0);
      if (amount > 0) pills.set(hero.id, { kind: 'block', amount });
    }
  }
}

/** Decorate a published combat transition. No DOM, RNG advancement or input mutation. */
export function deriveCombatImpact(before, after, outcome) {
  const pills = new Map();
  const lunges = [];
  const pulses = [];
  const fallen = [];
  const action = outcome?.action;
  if (before?.phase === 'combat' && before.combat && after && before !== after) {
    if (action?.type === 'PLAY_CARD') cardImpact(before.combat, after, action, pills, lunges, pulses, fallen);
    else if (action?.type === 'END_TURN') turnImpact(before.combat, after, outcome.facts ?? [], pills, lunges, pulses, fallen);
  }
  return { pills: [...pills].map(([id, cue]) => ({ id, ...cue })), lunges, pulses, fallen };
}
