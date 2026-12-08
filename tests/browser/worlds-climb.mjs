// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-climb.mjs [external screenshots]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { climbReward, climbStock, resolveClimbVerb } from '../../src/engine/world-climb.js';
import { dispatchWorldsV5 } from '../../src/engine/world-era.js';
import { newLoadout } from '../../src/ui/hamlet-view.js';
import { dispatchTower, resolveTowerVerb } from '../../src/engine/tower-run.js';
import { embark, recall } from '../fixtures/tower-policy.js';
import { fightAction } from '../fixtures/world-climb-policy.js';
import { openChromium } from './chromium.mjs';
import { assetCount, assertOtherSlots, card, carried, closeModal, control, embarkUI, encode, install, modal, monitor, navigate,
  playFightAction, press, raw, ready, reload, saved, shots, target, text, waitModal, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now();
const shot = await shots('climb');
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
const count = watch(p);
const wire = async page => JSON.parse(JSON.parse(await raw(page)).snapshot);
const confirm = page => press(page, `${modal} ${control('confirm-verb')}`);
const phases = { bridge: 'combat', 'mid-fight': 'combat', 'extracted-route': 'base', shop: 'node',
  'pending-draft': 'reward', 'order-stop': 'base', preview: 'base' };
try {
  await monitor(p); await navigate(p); await ready(p, 'base');
  for (const [i, [name, phase]] of Object.entries(phases).entries()) {
    const snapshot = (await readFile(new URL(`../fixtures/worlds-v4/${name}.json`, import.meta.url), 'utf8')).trim();
    const bytes = encode(snapshot, `11-22-33-${i}`);
    await install(p, bytes, i % 2 ? 'zh' : 'en'); await reload(p, phase);
    assert.deepEqual(await writes(p), [], `${name}: passive decode must not open the slot`);
    assert.equal(await raw(p), bytes);
    const checkpoint = await saved(p), old = checkpoint.v4;
    assert.equal(old ? old.rules : checkpoint.rules, old?.mode === 'bridge' ? undefined : old ? 'w4.0' : 'w5.0');
    assert.equal(await p.evaluate(() => document.querySelector('#game').hasAttribute('data-era')), !old);
    let expected;
    if (phase === 'combat') {
      const active = old.v3 ?? old;
      assert.deepEqual(await p.evaluate(() => Array.from(document.querySelectorAll('.hand [data-card-id]'), e => e.dataset.cardId)),
        active.scene.combat.hand.map(instance => instance.id));
      const action = fightAction(active);
      expected = dispatchWorldsV5(checkpoint, { ...action, campaignId: active.campaignId, revision: active.revision });
      await playFightAction(p, active, action);
      assert.equal((await wire(p)).schema, 'worlds/4');
      assert.equal((await wire(p)).rules, old.rules);
      assert.equal((await wire(p)).mode, old.mode);
    } else if (name === 'extracted-route') {
      expected = dispatchWorldsV5(checkpoint, resolveClimbVerb(old, 'enter').command);
      await press(p, control('enter')); await ready(p, 'map');
      assert.equal((await wire(p)).rules, 'w4.0');
    } else if (name === 'shop') {
      await press(p, control('goods'));
      assert.ok(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled') === 'true', control('buy-good')));
      await press(p, control('back')); await press(p, control('cards'));
      const offer = climbStock(old).find(entry => entry.slot === 'class-card');
      assert.match(await text(p, `${control('buy-class-card')} .price`), new RegExp(String(offer.price)));
      const command = resolveClimbVerb(old, 'buy', offer.slot).command;
      assert.ok(command);
      await press(p, control('buy-class-card')); await waitModal(p); await closeModal(p);
      assert.deepEqual(await writes(p), []);
      await press(p, control('buy-class-card')); await waitModal(p); await confirm(p); await p.settled();
      expected = dispatchWorldsV5(checkpoint, { ...command, confirmed: true });
      assert.equal((await wire(p)).rules, 'w4.0');
    } else if (name === 'pending-draft') {
      const options = climbReward(old);
      assert.equal(options.length, 3);
      const choice = options[0];
      assert.ok(await text(p, `${control(choice)} .climb-card-origin`));
      expected = dispatchWorldsV5(checkpoint, resolveClimbVerb(old, 'draft', null, choice).command);
      await press(p, control(choice)); await waitModal(p); await confirm(p); await p.settled();
      assert.equal((await wire(p)).rules, 'w4.0', 'the boundary-producing draft still uses the historical writer');
      assert.equal(expected.mode, 'eras');
    } else {
      assert.equal(checkpoint.origin.kind, 'carry4');
      assert.deepEqual(checkpoint.visits, []);
      const camp = carried(checkpoint);
      assert.equal(camp.origin.kind, 'carry6');
      assert.equal(camp.origin.boundary.origin.kind, 'carry5');
      assert.deepEqual(camp.origin.boundary.origin.boundary, checkpoint);
      assert.equal(camp.base.treasury, checkpoint.gold);
      const destination = camp.epilogueRouteId;
      assert.equal(destination, 'kiln:epilogue0');
      if (name === 'preview') {
        await openPortal(p);
        assert.equal(await p.evaluate(() => !!document.querySelector('[data-destination="preview"], [data-destination="tower:27"]')), false);
        assert.match(await text(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'), /F24.*(?:Tide-Root Crossing|潮根渡)/);
        await closePortal(p);
      }
      await embarkUI(p, destination);
      let expectedVisit = embark(camp, destination, newLoadout());
      assert.deepEqual(await saved(p), expectedVisit);
      if (name === 'order-stop') {
        assert.match(await text(p, '.era-seat'), /Senate|永久席位/);
        await press(p, control('address-central-lab')); await p.settled();
        expectedVisit = dispatchTower(expectedVisit, resolveTowerVerb(expectedVisit, 'address', 'central-lab').command);
        await reload(p, 'district');
        assert.deepEqual(await saved(p), expectedVisit);
        await press(p, card('observe')); await press(p, target('tapes')); await waitModal(p); await closeModal(p);
        assert.deepEqual(await writes(p), []);
        assert.deepEqual((await saved(p)).origin.boundary.origin.boundary.visits, []);
      } else assert.match(await text(p, 'h1'), /Reconstruction District|重建区/);
      expected = recall(expectedVisit);
      await press(p, control('hamlet-recall')); await press(p, control('hamlet-confirm-return')); await ready(p, 'base');
      assert.equal((await wire(p)).rules, 'tower/1');
    }
    assert.deepEqual(await saved(p), expected, name);
    await assertOtherSlots(p);
    await shot.capture(p, name);
  }
  await assetCount(); await shot.finish(); assert.deepEqual(p.errors, []);
  console.log(`Worlds climb: 7 real w4 captures, pinned continuation and safe w5→w6→w7 carry, ${count()} allowed requests, zero Chromium errors (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); }
