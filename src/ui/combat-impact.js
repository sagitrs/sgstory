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

// Story consumes the host's reconciled public evidence only. In particular,
// neither an intent nor a card's printed hit count proves that a hit occurred.
function contactTime(index, count, fast) {
  if (count < 3) return fast ? 32 + index * 42 : 135 + index * 100;
  return (fast ? 18 : 105) + index * (fast ? 60 : 190) / (count - 1);
}

function storyFrame(ms, kind, targetId, label = '', zh = label, extra = {}) {
  return { ms, kind, sourceId: null, targetId, ordinal: null, hp: null, block: null,
    label, zh, anchor: targetId, ...extra };
}

function contactFrame(c, ms, index, bell, end) {
  const { kind, ordinal, sourceId, targetId, raw = null, blocked, b0, b1, hp0, hp1 } = c;
  const hpLoss = hp0 == null || c.hpLoss == null ? c.hpLoss : Math.min(hp0, c.hpLoss);
  const broken = blocked > 0 && b0 > 0 && b1 === 0;
  const loss = hpLoss ? '−' + hpLoss : '';
  let label = loss;
  let zh = loss;
  if (kind === 'block' && b0 != null && b1 != null) {
    label = '+' + (b1 - b0) + ' Block';
    zh = '+' + (b1 - b0) + ' 甲';
  } else if (blocked) {
    const full = end && !broken && !hpLoss;
    label = (full ? 'Blocked ' : 'Block ') + blocked;
    zh = (full ? '全挡 ' : '挡 ') + blocked;
    if (!hpLoss && b1 != null) {
      label += broken ? ' · Break' : ' · ' + b1 + ' left';
      zh += broken ? ' · 破盾' : ' · 余 ' + b1;
    }
  } else if (kind === 'poison' || kind === 'thorns') {
    label = (kind === 'poison' ? 'Poison ' : '↩ Thorns ') + loss;
    zh = (kind === 'poison' ? '毒 ' : '↩ 荆棘 ') + loss;
  }
  return storyFrame(ms, kind, targetId, label, zh, { ordinal, sourceId, raw, blocked, hpLoss,
    hp: hp1 == null ? null : Math.max(0, hp1), block: b1, broken, heavy: index % 2 === 1,
    secondary: blocked && hpLoss ? loss + ' HP' : '', bellIndex: bell ? index + 1 : null });
}

function contactSounds(f, sound) {
  const play = id => sound('combat.' + id, f.ms, f.targetId);
  if (f.bellIndex) play('bell');
  else if (f.kind === 'poison') play('poison');
  else if (f.kind === 'attack' || f.kind === 'thorns') play(f.heavy ? 'cut2' : 'cut1');
  if (f.broken) play('break');
  else if (f.blocked || f.kind === 'block') play('block');
  if (f.hpLoss && f.kind !== 'poison' && (f.targetId === 'player' || f.blocked || f.kind === 'thorns')) play('leak');
}

function staticFrames(frames) {
  const result = [];
  const totals = new Map();
  for (const f of frames) {
    if (['play', 'windup', 'smoke', 'land'].includes(f.kind)) continue;
    const copy = { ...f, ms: 0, static: true };
    if (f.kind !== 'attack') {
      result.push(copy);
      continue;
    }
    let total = totals.get(f.targetId);
    if (!total) {
      total = { ...copy, hits: 0, hpLoss: 0, blocked: 0 };
      totals.set(f.targetId, total);
      result.push(total);
    }
    total.hits++;
    total.hp = f.hp;
    total.block = f.block;
    total.hpLoss += f.hpLoss;
    total.blocked += f.blocked;
    if (total.hits > 1) {
      const bell = total.bellIndex && f.bellIndex;
      total.label = (bell ? '5+5 · ' : '') + total.hits + ' hits';
      total.zh = bell ? '5+5 · 两击' : total.hits + ' 击';
      if (total.blocked) {
        total.label += ' · Block ' + total.blocked;
        total.zh += ' · 挡 ' + total.blocked;
      }
      total.secondary = total.hpLoss ? '−' + total.hpLoss + ' HP' : '';
    }
  }
  return result;
}

const cueName = cue => typeof cue === 'string' ? cue : cue.kind ?? cue.id ?? cue.operation ?? cue.type;
const publicSounds = new Map(['map.door', 'shop.pay', 'reward.take', 'combat.draw']
  .flatMap(id => [[id, id], [id.split('.')[1], id]]));

// changes entries carry public before/after pairs, independent of the trace.
// Never use a failed trace to manufacture intermediate values or causes.
function netFrames(changes, rivet) {
  const frames = [];
  for (const { targetId, hp0, hp1, b0, b1 } of changes) {
    const hp = Number.isFinite(hp0) && Number.isFinite(hp1);
    const block = Number.isFinite(b0) && Number.isFinite(b1);
    const delta = hp && hp1 - hp0;
    let gain = block && b1 - b0;
    if (rivet && targetId === 'player' && gain > 0) gain = Math.max(0, gain - rivet.amount);
    if (!targetId || (!delta && !gain)) continue;
    const signed = n => (n > 0 ? '+' : '−') + Math.abs(n);
    const label = delta ? signed(delta) + ' HP' : signed(gain) + ' Block';
    frames.push(storyFrame(0, 'net', targetId, label, delta ? label : signed(gain) + ' 甲',
      { hp: hp ? hp1 : null, block: block ? b1 : null, static: true }));
  }
  return frames;
}

// H supplies source identity as {kind:'bell', sourceId} and Smoke Step as
// {cardId:'smoke-step', intent0, intent1, projectedFull}. A net change uses
// {targetId, hp0, hp1, b0, b1}. Only the committed branch belongs in contacts.
export function deriveStoryImpact({ event = {}, evidence = {}, pace, reduced = false }) {
  const { contacts = [], cues = [], changes = [], summary = null } = evidence;
  const action = event.action;
  const end = action?.type === 'END_TURN';
  const play = action?.type === 'PLAY_CARD';
  const fast = pace === 'fast';
  const windowMs = fast ? 95 : 375;
  const frames = [];
  const sounds = [];
  const targets = [...new Set(contacts.map(c => c.targetId).filter(id => id && id !== 'player'))];
  function sound(id, ms = 0, targetId, act) {
    const i = targets.indexOf(targetId);
    const pan = i < 0 || targets.length < 2 ? 0 : .35 * (2 * i / (targets.length - 1) - 1);
    sounds.push({ ms, id, pan, short: fast, ...(act && { act }) });
  }
  if (event.signal?.aborted || ['SELECT_CARD', 'CANCEL', 'INVALID'].includes(action?.type))
    return { durationMs: 0, frames, sounds, summary };

  const publicIds = new Set(cues.map(c => publicSounds.get(cueName(c))).filter(Boolean));
  if (publicIds.has('shop.pay')) publicIds.delete('reward.take');
  for (const id of publicIds) {
    const door = id === 'map.door' && cues.find(c => publicSounds.get(cueName(c)) === id && [1, 2, 3].includes(c.act));
    sound(id, 0, null, door?.act);
  }
  let lastStart = 0;
  if (play) sound('combat.play');
  // H verifies the committed refit fact independently of the preview trace.
  // The beforePlay hook can itself cause that trace to fail reconciliation.
  const rivet = play && action.cardInstanceId && cues.find(c => c.kind === 'rivet' &&
    c.cardInstanceId === action.cardInstanceId && c.targetId === 'player' && c.amount === 3);
  const initialBlock = rivet && evidence.verified !== false && changes.find(c => c.targetId === 'player')?.b0;
  if (rivet) {
    const frame = storyFrame(0, 'rivet', 'player', 'Rivet +3 Block', '铆钉 +3 甲', {
      ordinal: -1, amount: rivet.amount, cardInstanceId: rivet.cardInstanceId, durationMs: fast ? 80 : 160,
      block: Number.isFinite(initialBlock) ? initialBlock + rivet.amount : null,
    });
    frames.push(frame);
    sound('legacy.rivet', frame.ms);
  }
  if (evidence.verified === false) {
    frames.push(...netFrames(changes, rivet));
  } else {
    const smoke = play && [...cues, action].find(c => c.cardId === 'smoke-step');
    const targetId = action?.targetId ?? smoke?.targetId ?? contacts.find(c => c.kind === 'attack')?.targetId;
    if (play) frames.push(storyFrame(0, 'play', targetId, '', '', { fly: !fast }));
    if (smoke) {
      const { intent0, intent1 } = smoke;
      const delta = Number.isFinite(intent0) && Number.isFinite(intent1) ? ' ' + intent0 + ' → ' + intent1 : '';
      frames.push(storyFrame(fast ? 12 : 55, 'smoke', 'player'),
        storyFrame(fast ? 25 : 100, 'weak', targetId, 'Weak' + delta, '虚弱' + delta));
      sound('combat.evade', fast ? 12 : 55);
    }
    const injection = cues.find(c => c.operation === 'inject' && c.cardId === 'doubt' && c.pile === 'discardPile');
    if (injection) {
      const sourceId = injection.source?.enemyInstanceId ?? injection.sourceId;
      const land = fast ? 76 : 270;
      frames.push(storyFrame(fast ? 12 : 70, 'inject', 'discardPile', 'Doubt → Discard', '疑虑 → 弃牌堆',
        { sourceId, anchor: sourceId, land }), storyFrame(land, 'land', 'discardPile', '', '', { sourceId }));
    }
    for (const c of cues) {
      if (cueName(c) === 'poison' && c.targetId) {
        const ms = fast ? 32 : 135;
        frames.push(storyFrame(ms, 'poison', c.targetId, 'Poison', '毒'));
        sound('combat.poison', ms, c.targetId);
      }
    }

    const observed = [...contacts];
    // A gain measured from the pre-play shield includes the hook. Card-only
    // contacts start after it, even when the card also grants exactly three.
    if (rivet) {
      const i = observed.findIndex(c => c.kind === 'block' && c.targetId === 'player');
      const gain = observed[i];
      if (gain && (gain.sourceId === 'refit' || (gain.source?.kind === 'arc' && gain.source.id === 'refit') ||
          (Number.isFinite(initialBlock) && gain.b0 === initialBlock))) {
        const b0 = gain.b0 + rivet.amount;
        if (gain.b1 === b0) observed.splice(i, 1);
        else if (gain.b1 > b0) observed[i] = { ...gain, b0 };
      }
    }
    // Guard has no card preview. Accept only an actual public block gain.
    if (action?.type === 'ARC' && action.op === 'guard' && !contacts.length) {
      const gain = changes.find(c => c.targetId === 'player' && Number.isFinite(c.b0) && c.b1 > c.b0);
      if (gain) observed.push({ ...gain, kind: 'block', ordinal: 0, sourceId: 'player', hpLoss: 0, blocked: null });
    }
    const dead = new Set();
    const resolved = observed.filter(c => {
      if (dead.has(c.targetId) || (dead.has(c.sourceId) && c.kind !== 'thorns')) return false;
      if (c.hp1 != null && c.hp1 <= 0) dead.add(c.targetId);
      return true;
    });
    const groups = new Map();
    const sources = new Set();
    for (const c of resolved) {
      if (end && c.sourceId && c.sourceId !== 'player' && ['attack', 'block'].includes(c.kind)) sources.add(c.sourceId);
      if (c.kind !== 'attack') continue;
      if (!groups.has(c.sourceId)) groups.set(c.sourceId, new Map());
      const byTarget = groups.get(c.sourceId);
      if (!byTarget.has(c.targetId)) byTarget.set(c.targetId, []);
      byTarget.get(c.targetId).push(c);
    }
    const offsets = new Map([...sources].map((id, i) => [id, fast ? 0 : i * 260]));
    lastStart = Math.max(0, ...offsets.values());
    let previous = 0;
    const lastTarget = new Map();
    const launched = new Set();
    for (const c of resolved) {
      const { sourceId, targetId, kind } = c;
      const start = offsets.get(kind === 'poison' ? targetId : sourceId) ?? 0;
      let ms = start + (fast ? 12 : 55);
      let index = 0;
      let bell = false;
      let dense = false;
      if (kind === 'attack') {
        const group = groups.get(sourceId).get(targetId);
        index = group.indexOf(c);
        dense = group.length >= 3;
        ms = start + contactTime(index, group.length, fast);
        if (!launched.has(sourceId)) {
          frames.push(storyFrame(start + (fast ? 0 : 60), 'windup', targetId, '', '', { sourceId, start }));
          launched.add(sourceId);
        }
        bell = end && c.raw === 5 && cues.some(q => (cueName(q) === 'bell' || cueName(q) === 'combat.bell' ||
          q.source?.id === 'horn-vigil' || q.enemyId === 'horn-vigil') &&
          (q.sourceId ?? q.source?.enemyInstanceId ?? sourceId) === sourceId);
      } else if (kind === 'thorns') ms = previous;
      else if (kind === 'block') ms = smoke ? (fast ? 50 : 185) : start + contactTime(0, 1, fast);
      // Preserve the engine order when simultaneous enemies share one HP bar.
      previous = Math.max(lastTarget.get(targetId) ?? 0, ms);
      lastTarget.set(targetId, previous);
      const f = contactFrame(c, previous, index, bell, end);
      if (dense) f.dense = true;
      if (smoke && kind === 'block' && f.label && smoke.projectedFull !== false) {
        f.label += ' · Projected full block';
        f.zh += ' · 预计全挡';
      }
      frames.push(f);
      contactSounds(f, sound);
    }
  }
  const byTime = (a, b) => a.ms - b.ms;
  frames.sort(byTime);
  sounds.sort(byTime);
  if (reduced) {
    const confirm = sounds.length || frames.length;
    return { durationMs: 0, frames: staticFrames(frames), sounds: confirm ? [{ id: 'confirm', ms: 0, pan: 0, short: fast }] : [], summary };
  }
  const durationMs = frames.length ? windowMs + lastStart : 0;
  return { durationMs, frames, sounds, summary };
}
