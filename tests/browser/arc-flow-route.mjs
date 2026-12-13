import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as api from '../../src/engine/arc-run.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { gold, leg } from '../fixtures/arc-decision-trust.mjs';
import { action, control, end, floorInput, key, project, ready, rootOf, unpack, verifyFloorStep, visible }
  from '../fixtures/arc-journeys.mjs';

const choice = id => `[data-arc-choice-key="${id}"]`;
const rowOf = id => `[data-arc-choice="${id}"]`;
const more = action('more'), confirm = control('confirm-verb'), close = control('close-sheet');
const smith = choice('smith/-/-'), core = choice('buy/good/-'), rest = choice('rest/-/-');
const upgrade = choice('rest/-/upgrade'), first = control('arc-card-0');
const shopLeave = action('shop-leave'), eventLeave = action('event-leave');
const text = (p, sel = 'body') => p.evaluate(s => document.querySelector(s).innerText.replace(/\s+/g, ' '), sel);
const rect = (p, sel) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return [x, y, width, height];
}, sel);
const hp = state => leg(state).scene.combat?.player.hp ?? leg(state).hp;
const autoRows = new Map([[17,4], [19,5], [37,8], [38,9], [44,10], [45,11]]);
const guardPref = 'sgstory.endTurnGuard.v1';
const play = (id, enemy = 1) => ({ type: 'PLAY_CARD', cardInstanceId: 'card-' + id,
  targetId: enemy ? 'enemy-' + enemy : 'player' });
const turn = { type: 'END_TURN' };

// Follow visible position changes, including intermediate renders within a
// commit. Selecting a door at the current junction must not advance again.
async function watchRows(p) {
  await p.evaluate(() => {
    window.routeRows = [];
    function observe() {
      const row = document.body.innerText.match(/R(\d+)\s*\/\s*11/);
      if (row && routeRows.at(-1) !== +row[1]) routeRows.push(+row[1]);
    }
    observe();
    new MutationObserver(observe).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}
const rows = p => p.evaluate(() => window.routeRows);

async function strip(p, view) {
  const copy = await text(p), { row, contract, doors } = view;
  assert.match(copy, new RegExp('F21\\s*R' + row + '\\s*/\\s*11'));
  if (!contract.accepted) assert.match(copy, /未签|unsigned/i);
  else assert.match(copy, new RegExp(contract.stamps.length + '\\s*/\\s*2'));
  if (view.scene === 'event' && row === 3 && contract.accepted) {
    assert.match(copy, /缺.*炉芯|no core/i);
    assert.match(copy, /店\s*→\s*战|Shop\s*→\s*Fight/i);
  }
  if (doors.length) {
    const facts = await p.evaluate(() => [...document.querySelectorAll('[data-arc-door]')].map(e => {
      const risk = e.querySelector('[data-arc-door-risk]'), gain = e.querySelector('[data-arc-door-gain]');
      if (!risk.innerText.trim() || !gain.innerText.trim()) throw Error('empty door cue');
      return [e.dataset.arcDoor, risk.dataset.arcDoorRisk, gain.dataset.arcDoorGain];
    }));
    assert.deepEqual(facts, doors.map(d => [d.id, d.riskKey, d.gainKey]));
    if (doors.some(d => d.type === 'elite')) {
      assert.match(copy, /14\s*[-–~至]\s*18/);
      assert.match(copy, /38\s*[-–~至]\s*50/);
      assert.match(copy, /遗物|relic/i);
    }
  }
}

async function checkpoint(h, state, index) {
  const { p } = h, view = api.arcPublic(state);
  await strip(p, view);
  assert.deepEqual(view.contract.stamps, index < 27 ? [] : index < 36 ? [5] : [5, 7]);
  assert.equal(view.contract.accepted, index >= 16);
  if (index === 17 || index === 18) {
    assert.equal(gold(state), index === 17 ? 31 : 6);
    assert.match(await text(p), /24\s*G\s*short|(?:差|short)\s*24\s*G/i);
  }
  if (index === 37 || index === 44) {
    assert.equal(hp(state), index === 37 ? 69 : 80);
    await h.point(p, rest);
    const copy = await text(p);
    if (index === 37) {
      assert.match(copy, /\+11\s*HP/i);
      assert.match(copy, /69\s*→\s*80/);
    } else {
      assert.match(copy, /满|full/i);
      assert.match(copy, /80\s*→\s*80/);
      assert.ok(view.choices.some(c => c.key === 'work/-/-'));
    }
  }
  if ([38,45].includes(index)) assert.equal(hp(state), 80);
  if ([45,46].includes(index)) {
    const paid = index === 46;
    assert.deepEqual([view.scene, gold(state), view.contract.material, view.contract.canDeliver],
      ['endpoint', paid ? 20 : 50, paid, paid]);
    await h.point(p, action('endpoint-duel'));
    if (!paid) {
      await h.point(p, action('endpoint-freight'));
      assert.ok(await visible(p, '[data-arc-endpoint-action="deliver"][aria-disabled=true]'));
      assert.match(await text(p, action('endpoint-freight')), /50\s*→\s*20/);
    } else {
      await h.point(p, action('endpoint-deliver'));
      assert.equal(await visible(p, action('endpoint-freight')), false);
    }
  }
}

// Frozen §3 E1 log (prototypes/e3/e1.json). Keep this independent of policy
// regeneration. Only the random campaign ID is omitted from the actual log.
function verifyHistory(steps) {
  const history = steps.map(({ row, scene, command: { campaignId, ...cmd } }) =>
    [row, scene, Object.keys(cmd).sort().map(k => [k, cmd[k]])]);
  assert.equal(createHash('sha256').update(JSON.stringify(history)).digest('hex'),
    'a27f6f18c3641b9f46d198baadbfe9038907f0d9af65c3ac67c42ee1775ecbc9');
  const counts = {};
  for (const { op, physicalTaps } of steps) counts[op] = (counts[op] ?? 0) + physicalTaps;
  assert.deepEqual(counts, { PLAY_CARD: 42, END_TURN: 6, draft: 10, 'select-node': 4, contract: 1,
    pass: 3, smith: 3, guard: 2, rest: 2, freight: 2, deliver: 2 });
}

async function benchmark(h, fixture, desktop) {
  const { p, sample } = h;
  const plan = campaignCase('legacy', { job: 'warrior', seed: '0' });
  const entries = unpack(await fixture('S'));
  assert.equal(plan.commands.length, 47);
  assert.deepEqual(entries.map(e => e.command), plan.commands);
  await h.load(p, null, { path: 'worlds.html', selector: action('advanced') });
  const tap = async s => (await h.press(p, s, { desktop, group: s })).pt;
  const setup = [], steps = [], input = desktop ? 'mouse' : 'touch';
  const file = ['route', h.matrix.indexOf(sample), sample.locale, sample.width, sample.mode, input].join('-');
  const record = { sample, input, setup, steps, physicalTaps: 0 };
  try {
    const advanced = action('advanced'), seed = action('seed'), warrior = action('job-warrior');
    setup.push({ s: advanced, ...await tap(advanced) });
    await p.evaluate(s => document.querySelector(s).focus({ preventScroll: true }), seed);
    await p.command('Input.insertText', { text: '0' });
    assert.equal(await p.evaluate(s => document.querySelector(s).value, seed), '0');
    await h.unchanged(p);
    setup.push({ s: warrior, ...await tap(warrior) });
    let state = await h.committed(p);
    await ready(p, end);
    const { init, revision } = rootOf(p.before);
    assert.deepEqual(init, { ...plan.init, campaignId: init.campaignId });
    assert.equal(revision, 0);
    assert.equal(await p.evaluate(k => localStorage.getItem(k), guardPref), null);
    record.init = init;
    await watchRows(p);
    const expectedRows = [1];
    for (const cmd of plan.commands) {
      const view = api.arcPublic(state);
      await checkpoint(h, state, p.revision);
      const step = await floorInput(p, view, cmd, tap);
      steps.push(step);
      state = await h.committed(p);
      verifyFloorStep(step, p.before, cmd, init.campaignId);
      assert.equal(step.index, steps.length);
      const entry = unpack(p.before).at(-1);
      assert.deepEqual(entry, { ...entries[step.index - 1], command: step.command });
      record.physicalTaps += step.physicalTaps;
      assert.equal(record.physicalTaps, step.cumulative);
      const next = api.arcPublic(state);
      if (autoRows.has(step.index)) {
        assert.equal(next.row, autoRows.get(step.index));
        assert.equal(next.row, view.row + 1);
      }
      if (step.op === 'select-node') assert.equal(next.row, view.row);
      if (next.row != null && next.row !== view.row) {
        assert.equal(next.row, view.row + 1);
        expectedRows.push(next.row);
      }
      record.rows = await rows(p);
      assert.deepEqual(record.rows, expectedRows, 'route movement at ' + step.index);
    }
    assert.equal(steps.length, 47);
    verifyHistory(steps);
    assert.equal(record.physicalTaps, 77);
    assert.equal(await p.evaluate(k => localStorage.getItem(k), guardPref), null);
    for (const [field, expected] of [['more', 0], ['take', 5], ['confirm', 3]])
      assert.equal(steps.reduce((n, s) => n + s[field], 0), expected);
    assert.deepEqual(record.rows, [1,2,3,4,5,6,7,8,9,10,11]);
    await ready(p, '[data-arc="legacy"]');
    assert.doesNotMatch(await text(p), /R11\s*\/\s*11/);
    const view = api.arcPublic(state);
    assert.deepEqual([view.revision, state.actor.kilnBranch, view.depth, view.pending.kind],
      [47, 'deliver', 'tower:22', 'legacy']);
    await h.unchanged(p);
  } finally {
    await writeFile(join(h.out, file + '.json'), JSON.stringify(record, null, 2) + '\n');
  }
}

async function dismiss(h, opener) {
  const { p } = h;
  await h.press(p, close);
  await p.until(() => !document.querySelector('dialog[open]'));
  if (opener) await p.until(s => document.activeElement.matches(s), opener);
  await h.unchanged(p);
}

async function accept(h, op) {
  const { p } = h;
  await ready(p, 'dialog[open] ' + confirm);
  await h.unchanged(p);
  await h.press(p, confirm);
  const state = await h.committed(p);
  const command = p.steps.at(-1);
  assert.equal(command.op ?? command.verbId, op);
  assert.equal(command.confirmed, true);
  return state;
}

// Secondary lists only. Send a real wheel event to the list, never to a
// primary action, and verify the control at the resulting hit point.
async function secondary(h, selector) {
  const { p } = h;
  if (!await visible(p, selector)) await h.press(p, more);
  await ready(p, selector);
  const wheel = await p.evaluate(s => {
    const item = document.querySelector(s);
    const r = item.getBoundingClientRect();
    if (item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return null;
    for (let a = item.parentElement; a; a = a.parentElement) {
      if (a.scrollHeight <= a.clientHeight || !/auto|scroll/.test(getComputedStyle(a).overflowY)) continue;
      const b = a.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
      return { x, y, deltaY: r.y + r.height / 2 - y };
    }
    throw Error('No scrollport for ' + s);
  }, selector);
  if (wheel) {
    await p.command('Input.dispatchMouseEvent', { type: 'mouseWheel', deltaX: 0, ...wheel });
    await p.until(s => {
      const e = document.querySelector(s), r = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }, selector);
    await h.settle(p);
  }
  await h.point(p, selector);
}

async function picker(h, measure, opener) {
  const { p } = h;
  await h.press(p, opener);
  await ready(p, first);
  for (const s of [first, close]) {
    const [x, y, w, height] = await rect(p, s);
    assert.ok(x >= 0 && y >= 0 && x + w <= p.sample.width && y + height <= p.sample.height, s);
    await measure(p, 'picker ' + s, { scope: 'dialog[open] ' + s, hold: false, numbers: '[data-number]' });
  }
  await dismiss(h, opener);
  await h.press(p, opener);
  await h.press(p, first);
  await ready(p, confirm);
  await h.unchanged(p);
}

async function shops(h, measure) {
  const { p } = h;
  const f = await h.load(p, 'S0');
  assert.deepEqual([f.seed, p.revision, f.summary.gold], [0, 22, 30]);
  const gap = /锻造后余\s*5\s*G.*差\s*25\s*G|Smithing leaves 5\s*G.*25\s*G short/i;
  assert.match(await text(p), gap);
  assert.match(await text(p, more), /5/);
  const before = await rect(p, shopLeave);
  await h.press(p, more);
  assert.deepEqual(await rect(p, shopLeave), before);
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-arc-more="open"] [data-arc-choice]').length), 5);
  const last = rowOf('buy/relic-b/-');
  await secondary(h, choice('observe/shop-counter/-'));
  await h.point(p, last);
  assert.match(await text(p, last), /200/);
  assert.equal(await visible(p, last + ' [data-arc-action]'), false);
  assert.deepEqual(await rect(p, shopLeave), before);
  await h.press(p, more);
  assert.deepEqual(await rect(p, shopLeave), before);
  await h.unchanged(p);

  await picker(h, measure, smith);
  assert.match(await text(p, 'dialog[open]'), gap);
  await dismiss(h, smith);
  assert.equal(gold(project(api, p.before).state), 30);
  assert.match(await text(p, '.hud .gold'), /30/);
  assert.match(await text(p), gap);
  await h.press(p, smith);
  await h.press(p, first);
  const forged = await accept(h, 'smith');
  assert.equal(p.steps.at(-1).id, 'card-11');
  assert.equal(gold(forged), 5);
  assert.match(await text(p, '.hud .gold'), /(?:^|\D)5(?!\d)/);
  assert.match(await text(p, rowOf('buy/good/-')), /(?:差|short)\s*25\s*G/i);
  assert.ok(await visible(p, '[data-arc-reason="alreadyUsed"]'));
  assert.equal(await visible(p, core), false);
  await h.point(p, shopLeave);

  await h.load(p, f);
  await h.press(p, core);
  assert.match(await text(p, 'dialog[open]'), /30/);
  const bought = await accept(h, 'buy');
  assert.deepEqual([gold(bought), api.arcPublic(bought).contract.material], [0, true]);
  assert.match(await text(p, '.hud .gold'), /(?:^|\D)0(?!\d)/);
  assert.equal(await visible(p, core), false);
  assert.doesNotMatch(await text(p), gap);
  await h.press(p, shopLeave);
  const next = await h.committed(p);
  assert.equal(api.arcPublic(next).row, 5);
  assert.equal(p.steps.at(-1).verbId, 'pass');
}

async function campfires(h, measure) {
  const { p } = h;
  await h.load(p, 'S', { revision: 37 });
  await picker(h, measure, upgrade);
  const state = await accept(h, 'rest');
  assert.equal(p.steps.at(-1).selection, 'card-2');
  assert.equal(leg(state).deck.find(c => c.id === 'card-2').upgraded, true);
  assert.equal(hp(state), 69);

  await h.load(p, 'S', { revision: 44 });
  const work = choice('work/-/-');
  await secondary(h, work);
  await h.press(p, work);
  await ready(p, confirm);
  await dismiss(h, work);
  const f = await h.load(p, 'letter3', { revision: 446 });
  assert.equal(f.summary.depth, 'tower:27');
  const still = choice('stillness/-/-');
  await secondary(h, still);
  await h.press(p, still);
  await ready(p, confirm);
  await dismiss(h, still);
  await h.press(p, still);
  const healed = await accept(h, 'stillness');
  assert.equal(hp(healed), f.summary.hp + 6);
}

async function escort(h) {
  const { p } = h;
  for (const late of [false, true]) {
    const f = await h.load(p, late ? 'rescue' : 'S', late ? {} : { revision: 15 });
    assert.deepEqual([f.summary.row, f.summary.pending.kind, f.summary.contract.accepted],
      [late ? 6 : 3, 'contract', false]);
    assert.equal(await visible(p, eventLeave), false);
    await h.press(p, choice('contract/-/' + late));
    const view = api.arcPublic(await h.committed(p));
    assert.deepEqual([view.row, view.contract.accepted, view.contract.stamps], [f.summary.row, late, []]);
    await strip(p, view);
    await h.point(p, eventLeave);
  }

  // The benchmark already has two seals by R8. Exercise the third guard
  // separately, including the changed energy budget and winning target.
  await h.load(p, 'S', { revision: 38 });
  const moves = [{ type: 'ARC', op: 'guard' }, play(14), turn, play(12, 0), play(13, 2), play(5, 2)];
  let state = project(api, p.before).state;
  for (const move of moves) {
    await floorInput(p, api.arcPublic(state), move, async s => (await h.press(p, s)).pt);
    state = await h.committed(p, move);
    const view = api.arcPublic(state);
    const won = move === moves.at(-1);
    assert.equal(view.scene, won ? 'reward' : 'fight');
    assert.deepEqual(view.contract.stamps, won ? [5,7,9] : [5,7]);
  }
}

async function stationary(h) {
  const { p, sample } = h;
  await h.load(p, 'S', { revision: 37 });
  await watchRows(p);
  for (const opener of [control('deck'), control('items')]) {
    await h.press(p, opener);
    const exit = '.inspector[open] [data-testid="close-drawer"]';
    await ready(p, exit);
    await h.press(p, exit);
    await p.until(s => !document.querySelector('.inspector[open]') && document.activeElement.matches(s), opener);
    assert.deepEqual(await rows(p), [8]);
    await h.unchanged(p);
  }
  await h.press(p, upgrade);
  if (sample.mode === 'keyboard') {
    await h.keyboard(p, 'Escape');
    await p.until(s => document.activeElement.matches(s), upgrade);
  } else await dismiss(h, upgrade);
  for (const locale of [sample.locale === 'en' ? 'zh-CN' : 'en', sample.locale]) {
    await h.press(p, control('settings'));
    await h.press(p, control(locale === 'en' ? 'lang-en' : 'lang-zh'));
    await p.until(lang => document.documentElement.lang === lang, locale);
    await dismiss(h);
    assert.deepEqual(await rows(p), [8]);
  }
  await p.evaluate(k => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === k && this === localStorage) {
        window.rejectedRoot = true;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return set.call(this, id, value);
    };
  }, key);
  await h.press(p, rest);
  await p.until(() => window.rejectedRoot && !document.querySelector('#game[data-save-pending]'));
  await h.unchanged(p);
  assert.deepEqual(await rows(p), [8]);
  await h.point(p, rest);
}

// Delay the killing blows in two real battles. Reuse the policy's draft,
// junction and contract inputs, without patching HP, inventory or the save.
function injured(bardin) {
  const route = campaignCase('legacy', { seed: '0', job: 'warrior' });
  const tail = (start, stop) => route.commands.slice(start, stop).map(({ revision, campaignId, ...intent }) => intent);
  return bardin ? { revision: 7, intents: [
    ...Array(10).fill(turn), play(3), play(11), play(4), turn, play(5), play(10), turn, play(11), ...tail(13,16),
  ] } : { revision: 20, intents: [
    turn, play(9, 0), ...Array(11).fill(turn), play(5), play(3), play(12, 0), turn,
    play(4), play(11), play(13, 2), turn, play(2, 2), ...tail(27,29),
  ] };
}

async function eventPicker(h, bardin, card) {
  const { p } = h;
  const verbId = bardin ? 'lend-a-hand' : 'scrap', entityId = bardin ? 'bardin' : 'ironback';
  const { state, view } = project(api, p.before);
  const pick = view.choices.find(c => c.picker?.verbId === verbId);
  const selection = { [bardin ? 'upgrade' : 'remove']: ['card-1'] };
  assert.equal(api.quoteArc(state, { type: 'VERB', verbId, entityId, selection }).allowed, false);
  await h.press(p, choice(pick.key));
  const target = control('era-pick-' + card);
  await ready(p, target);
  const ids = await p.evaluate(() => [...document.querySelectorAll('dialog[open] [data-control^="era-pick-card-"]')]
    .map(e => e.dataset.control.slice('era-pick-'.length)));
  assert.deepEqual(ids, pick.picker.ids);
  assert.ok(!ids.includes('card-1') && ids.includes(card));
  await h.press(p, target);
  if (await visible(p, control('era-pick-done'))) await h.press(p, control('era-pick-done'));
  await ready(p, confirm);
  await h.unchanged(p);
}

async function events(h, bardin) {
  const { p } = h;
  const id = bardin ? 'lend-a-hand/bardin/-' : 'lift/ironback/-';
  const paid = bardin ? 'refit/bardin/-' : 'pay/ironback/-';
  const f = await h.load(p, 'S', { revision: bardin ? 16 : 29 });
  await h.point(p, eventLeave);
  assert.equal(await visible(p, shopLeave), false);
  const before = await rect(p, eventLeave);
  assert.match(await text(p), bardin ? /护膝|knee brace/i : /石板|slab/i);
  assert.match(await text(p, rowOf(id)), /7\s*HP/i);
  const unaffordable = project(api, p.before).view.choices.find(c => c.key === paid);
  assert.deepEqual([unaffordable.reasonKey, unaffordable.cost.gold, unaffordable.args.shortfall], ['notEnoughGold', 0, 0]);
  assert.match(await text(p, rowOf(paid)), bardin ? /60\s*G/i : /45\s*G/i);
  assert.doesNotMatch(await text(p, rowOf(paid)), /免费|free|(?:差|short)\s*0\s*G/i);
  assert.equal(await visible(p, choice(paid)), false);
  assert.ok(await visible(p, rowOf(paid) + ' [data-arc-reason="notEnoughGold"]'));
  // T watches the Story root and pages. Also catch attempts to publish
  // coordinator metadata when merely reading dialogue or inspecting scenery.
  await p.evaluate(k => {
    const put = IDBObjectStore.prototype.put;
    window.readerWrites = 0;
    IDBObjectStore.prototype.put = function (value, id) {
      if (id === k) window.readerWrites++;
      return put.call(this, value, id);
    };
  }, key);
  for (const key of bardin ? ['talk/bardin/-', 'observe/workbench/-'] : ['talk/ironback/-', 'observe/tray/-']) {
    const reader = choice(key);
    await secondary(h, reader);
    assert.deepEqual(await rect(p, eventLeave), before);
    await h.press(p, reader);
    await ready(p, '.climb-reader');
    assert.ok((await text(p, '.climb-reader')).trim());
    await dismiss(h, reader);
    assert.equal(await p.evaluate(() => window.readerWrites), 0);
  }
  if (await visible(p, '[data-arc-more="open"]')) await h.press(p, more);
  assert.deepEqual(await rect(p, eventLeave), before);
  await h.unchanged(p);

  if (bardin) {
    const trade = choice('trade-card/bardin/-');
    await h.press(p, trade);
    await h.press(p, control('era-pick-slag-apron'));
    await ready(p, confirm);
    assert.match(await text(p, 'dialog[open]'), /炉裙|Slag Apron/i);
    await dismiss(h, trade);
  } else assert.match(await text(p, rowOf('scrap/ironback/-')), /25\s*G/i);

  // Discard the first target at confirmation, then choose a different one.
  const picker = choice(bardin ? id : 'scrap/ironback/-');
  await eventPicker(h, bardin, 'card-11');
  await dismiss(h, picker);
  await eventPicker(h, bardin, 'card-2');
  if (!bardin) {
    const scrap = await accept(h, 'scrap');
    assert.deepEqual(p.steps.at(-1).selection, { remove: ['card-2'] });
    assert.equal(gold(scrap), f.summary.gold + 25);
    assert.ok(!leg(scrap).deck.some(c => c.id === 'card-2'));
    await h.load(p, f);
    await h.press(p, choice(id));
    await ready(p, confirm);
    await dismiss(h, choice(id));
    await h.press(p, choice(id));
  }
  const state = await accept(h, bardin ? 'lend-a-hand' : 'lift');
  assert.equal(hp(state), f.summary.hp - 7);
  if (bardin) {
    assert.deepEqual(p.steps.at(-1).selection, { upgrade: ['card-2'] });
    assert.ok(leg(state).deck.find(c => c.id === 'card-2').upgraded);
    assert.equal(leg(state).deck.find(c => c.id === 'card-11').upgraded, false);
  }
  const low = await h.load(p, 'S', injured(bardin));
  assert.equal(low.summary.hp, bardin ? 5 : 3);
  const disabled = project(api, p.before).view.choices.find(c => c.key === id);
  assert.equal(disabled.enabled, false);
  assert.ok(await visible(p, rowOf(id) + ' [data-arc-reason]'));
  assert.equal(await visible(p, rowOf(id) + ' [data-arc-action]'), false);
  await h.press(p, rowOf(id));
  assert.equal(await visible(p, confirm), false);
  await h.unchanged(p);
  await h.point(p, eventLeave);
}

export async function run(h, { caseId, fixture, measure, capture }) {
  assert.equal(caseId, 'route');
  const { width, mode, prefix } = h.sample;
  await benchmark(h, fixture, true);
  if (width === 360 && mode === 'standard' && prefix === '/') await benchmark(h, fixture, false);
  await escort(h);
  await shops(h, measure);
  await events(h, true);
  await events(h, false);
  await campfires(h, measure);
  await stationary(h);
}
