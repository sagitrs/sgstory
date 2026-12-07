import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewJobSwitch, resolveTravelerVerb, travelerVault } from '../../src/engine/traveler-run.js';
import { getTravelerJob } from '../../src/worlds/traveler-jobs.js';
import { CARD_SALVAGE_PRICES } from '../../src/worlds/hamlet-rules.js';
import { act, embark, scene, start, step, swap, until } from '../fixtures/traveler-policy.js';

test('4,350 HP roundtrips have zero gain, damage records, emergency aid or paid treatment', t => {
  let count = 0, totalGain = 0, records = 0;
  const record = () => records++;
  // Warrior-first contributes 2,300 states; Rogue-first contributes 2,050.
  for (const [from, to] of [['warrior', 'rogue'], ['rogue', 'warrior']]) {
    const fresh = start(0, from);
    for (let bonus = 0; bonus <= 24; bonus++) {
      const oldMax = fresh.base.maxHP + bonus, newMax = getTravelerJob(to).maxHp + bonus;
      for (let hp = 1; hp <= oldMax; hp++) {
        const s = { ...fresh, maxHPBonus: bonus, base: { ...fresh.base, hp, maxHP: oldMax } };
        const preview = previewJobSwitch(s, to);
        assert.equal(preview.newMax, newMax);
        assert.equal(preview.excessHP, Math.max(0, hp - newMax));
        const switched = swap(s, to, record);
        const returned = swap(switched, from, record);
        assert.equal(switched.base.hp, Math.min(hp, newMax));
        assert.equal(returned.base.hp, switched.base.hp);
        assert.equal(returned.base.maxHP, oldMax);
        assert.equal(returned.maxHPBonus, bonus);
        totalGain += Math.max(0, returned.base.hp - hp);
        assert.equal(returned.base.treasury, s.base.treasury);
        assert.equal(returned.lastReturn, s.lastReturn);
        assert.equal(returned.activeLeg, null);
        assert.deepEqual(returned.ledgerHead.pendingEntries.flatMap(e => e.receipts), []);
        count++;
      }
    }
  }
  assert.equal(count, 4350);
  assert.equal(totalGain, 0);
  assert.equal(records, 0);
  t.diagnostic(`${count} roundtrips: +${totalGain} HP, ${records} callbacks, 0 receipts`);
});

test('switch is confirmed, revision-stamped and only valid at a registered, safe F20 camp', () => {
  const camp = start();
  assert.equal(previewJobSwitch(null, 'rogue').reasonKey, 'notRegistered');
  for (const [context, why] of [[{ registered: false }, 'notRegistered'], [{ atCamp: false }, 'notAtCamp'],
    [{ recovery: true }, 'recovery']]) {
    assert.equal(previewJobSwitch(camp, 'rogue', context).reasonKey, why);
  }
  assert.equal(previewJobSwitch({ ...camp, unlockedJobIds: ['warrior'] }, 'rogue').reasonKey, 'lockedJob');
  assert.equal(previewJobSwitch(camp, 'constructor').reasonKey, 'lockedJob');
  assert.equal(previewJobSwitch(camp, 'warrior').reasonKey, 'alreadyEquipped');
  const before = JSON.stringify(camp), preview = previewJobSwitch(camp, 'rogue');
  assert.deepEqual(preview, previewJobSwitch(camp, 'rogue'));
  assert.equal(JSON.stringify(camp), before); // comparison and cancel do not allocate a core
  assert.throws(() => step(camp, { ...preview.command, confirmed: false }), /confirmation required/);
  const rogue = swap(camp, 'rogue');
  assert.equal(rogue.initialJobId, 'warrior');
  assert.equal(rogue.protagonistId, 'traveler');
  assert.equal(rogue.campaignId, camp.campaignId);
  assert.equal(rogue.base.core, rogue.coreByJob.rogue);
  assert.equal(rogue.base.core.length, 12);
  assert.equal(rogue.base.core[0].id, 'card-11');
  assert.equal(rogue.base.nextId, 23);
  const leg = embark(rogue);
  assert.equal(leg.activeLeg.jobId, 'rogue');
  assert.throws(() => swap(leg, 'warrior'), /notAtCamp/);
  assert.equal(previewJobSwitch(leg, 'warrior').command, null);
  assert.throws(() => swap({ ...camp, recovery: true }, 'rogue'), /recovery/);
  const echo = act(embark(rogue, {}, 'f21-3', 'commission'), 'recall');
  assert.equal(echo.activeLeg, null);
  assert.ok(echo.openCommission);
  assert.throws(() => swap(echo, 'warrior'), /openCommission/);
  assert.throws(() => step(rogue, { type: 'SWITCH_JOB', jobId: 'warrior', confirmed: true, extra: 1 }), /unknown field/);
});

test('removed core instances are never reissued and another job starts at the latest nextId', () => {
  let away, choice;
  // Use an actual Story removal, not a patch to the core.
  for (let seed = 0; seed < 50 && !choice; seed++) {
    away = until(embark(start(seed), { principal: 80 }), s => scene(s) === 'event' || !s.activeLeg);
    if (!away.activeLeg) continue;
    choice = ['scrap', 'refit'].flatMap(id => ['ironback', 'bardin'].map(target => [id, target])).find(([id, target]) =>
      resolveTravelerVerb(away, id, target, { remove: ['card-1'], ...(id === 'refit' && { upgrade: ['card-2'] }) }).allowed);
  }
  assert.ok(choice, 'deterministic cohort must encounter a removal');
  const [id, target] = choice;
  const camp = act(act(away, id, target, { remove: ['card-1'], ...(id === 'refit' && { upgrade: ['card-2'] }) }), 'recall');
  assert.equal(camp.coreByJob.warrior.length, 9);
  const rogue = swap(camp, 'rogue'), warrior = swap(rogue, 'warrior');
  assert.equal(rogue.base.core[0].id, `card-${camp.base.nextId}`);
  assert.equal(warrior.base.nextId, rogue.base.nextId);
  assert.deepEqual(warrior.base.core, camp.base.core);
  assert.ok(!warrior.base.core.some(card => card.id === 'card-1'));
  assert.deepEqual(swap(warrior, 'rogue').base.core, rogue.base.core);
});

test('other-job vault cards are inspectable and salvageable but are filtered before loan viability', () => {
  const s = start();
  const rogue = getTravelerJob('rogue');
  const common = rogue.jobCards.find(card => card.rarity === 'common' && card.type === 'attack');
  const rare = rogue.jobCards.find(card => card.rarity === 'rare');
  const vaultCards = [common, rare].map((def, i) => ({ id: `card-${11+i}`, cardId: def.id, upgraded: false }));
  const core = s.base.core.filter(card => card.cardId === 'defend'); // four playable, no direct damage
  const camp = { ...s, base: { ...s.base, core, vaultCards, nextId: 13 }, coreByJob: { warrior: core } };
  assert.deepEqual(travelerVault(camp)[0].jobLock, { jobId: 'rogue', label: { en: 'Requires Rogue', 'zh-CN': '需要盗贼' } });
  assert.deepEqual(previewJobSwitch(camp, 'rogue').lockedVaultIds, []);
  assert.throws(() => embark(camp, { vaultCardIds: ['card-11'] }), /invalidVaultCard/);
  const leg = embark(camp).activeLeg;
  assert.ok(leg.deck.some(card => card.temporary && card.cardId === 'strike'));
  assert.ok(leg.deck.every(card => !vaultCards.some(other => other.id === card.id)));
  const upgraded = act(camp, 'salvage-card', 'card-12');
  assert.equal(upgraded.base.treasury, camp.base.treasury + CARD_SALVAGE_PRICES.rare);
  assert.deepEqual(upgraded.base.vaultCards, [vaultCards[0]]);
  assert.throws(() => act(embark(camp), 'salvage-card', 'card-12'), /unavailableVerb|wrongScene/);
});
