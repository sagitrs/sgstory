import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import * as api from '../../src/engine/arc-run.js';
import { holdAdmission } from './r3-races.mjs';
import { action, control, end, key, project, ready } from '../fixtures/arc-journeys.mjs';
import { custodyVectors, embark, legacy, nextFight, ownership, pair, verifyEndings, verifyEvidence }
  from '../fixtures/arc-flow-endings.mjs';

const panel = '[data-arc="legacy"]', letter = '[data-arc="letter"]', refit = '[data-arc="refit"]';
const confirm = control('confirm-verb'), submit = action('legacy-submit'), skip = action('legacy-skip');
const open = '[data-arc-local="memory-open"]', close = '[data-arc-local="memory-close"]';
const review = 'dialog[open][data-sheet="memory"]', brief = '[data-arc-memory-brief]';
const archive = letter + ' :is([data-arc-action="letter-close"],[data-arc-action="camp"])';
const edit = (kind, name, desired) => '[data-arc-local="legacy-edit"][data-legacy-kind="' + kind + '"]' +
  (name ? '[data-legacy-key="' + name + '"]' : '') + (desired == null ? '' : '[data-legacy-desired="' + desired + '"]');
const keep = id => edit('keep', 'group:card-' + id);
const page = n => edit('page', null, n) + ':enabled';
const add = name => edit('add-slot', name);
const count = (p, selector) => p.evaluate(s => document.querySelectorAll(s).length, selector);
const text = (p, selector) => p.evaluate(s => document.querySelector(s).innerText, selector);
const en = p => p.sample.locale === 'en';
const pairs = [pair(11, 1), pair(12, 6)];
const stateOf = p => project(api, p.before).state;

async function click(h, selector, p = h.p) {
  await ready(p, selector);
  // The destination catalogue can contain all previously cleared floors.
  // Walk the scrollable list before taking the hitbox for a secondary row.
  if (selector.startsWith('[data-hamlet-destination')) {
    for (let i = 0; i < 10; i++) {
      const wheel = await p.evaluate(s => {
        const node = document.querySelector(s);
        const r = node.getBoundingClientRect();
        let parent = node.parentElement;
        while (parent && !(parent.scrollHeight > parent.clientHeight &&
            /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
        if (!parent) return null;
        const { x, y, width, height } = parent.getBoundingClientRect();
        if (r.top >= y && r.bottom <= y + height) return null;
        return { x: x + width / 2, y: y + height / 2, deltaY: r.top + r.height / 2 - y - height / 2 };
      }, selector);
      if (!wheel) break;
      await p.command('Input.dispatchMouseEvent', { type: 'mouseWheel', deltaX: 0, ...wheel });
      await h.settle(p);
    }
  }
  if (p.sample.mode === 'keyboard') {
    await p.evaluate(s => document.querySelector(s).focus({ preventScroll: true }), selector);
    await h.keyboard(p, 'Enter');
  } else await h.press(p, selector);
}

async function submitState(p, enabled) {
  assert.equal(await count(p, submit + ':enabled'), Number(enabled));
  if (!enabled) assert.equal(await count(p, panel + ' footer .arc-primary:disabled'), 1);
  assert.equal(await count(p, skip + ':enabled'), 1);
}

async function cancel(h, selector) {
  const { p } = h;
  const before = await text(p, panel);
  const location = await h.point(p, page(1));
  await click(h, selector);
  await ready(p, confirm);
  if (selector === skip) assert.match(await text(p, 'dialog[open]'), /Skipping discards your selection|跳过将放弃已选原件/);
  // A press over the previous page control cannot edit through a modal.
  const outside = await p.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('button'), location);
  if (outside) await h.press(p, location);
  if (await count(p, 'dialog[open]')) await h.keyboard(p, 'Escape');
  await p.until(() => !document.querySelector('dialog[open]'));
  assert.equal(await text(p, panel), before);
  assert.deepEqual(await h.point(p, page(1)), location);
  await h.unchanged(p);
}

async function canonical(h, fixture, measure) {
  const { p } = h;
  const f = await h.load(p, await fixture('S'), { selector: panel });
  assert.deepEqual([f.seed, p.revision], ['0', 47]);
  assert.equal(await count(p, edit('keep')), 2, 'E3 legacy must show two grouped Keep controls on page zero');
  const floor = stateOf(p), originals = [...floor.actor.base.vaultCards, ...floor.meta.held];
  custodyVectors(floor, f.init.loadout, (await import('../../src/ui/arc-legacy.js')).legacyModel);
  ownership(floor, originals, []);
  assert.equal(await count(p, panel + ' .card-face[data-surface="legacy"]'), 2);
  await submitState(p, false);
  assert.equal(await count(p, keep(13)), 1);
  await click(h, keep(12));
  await submitState(p, false);
  assert.match(await text(p, panel), /Replace 1 more|还需替换 1 张/);
  await click(h, add('strike'));
  await submitState(p, true);
  await click(h, page(1));
  await click(h, page(2));
  await click(h, keep(11));
  await submitState(p, false);
  await click(h, add('defend'));
  await submitState(p, true);
  assert.equal(await count(p, keep(16) + ':disabled'), 1);
  assert.match(await text(p, panel), /Selection full|已选满两张/);
  await click(h, edit('drop', 'group:card-12'));
  await submitState(p, true);
  assert.match(await text(p, panel), /(?:Strike|打击) ×0[\s\S]*(?:Defend|防御) ×1/);
  await click(h, edit('remove-slot', 'defend'));
  await submitState(p, false);
  await click(h, add('strike'));
  await click(h, page(1));
  await click(h, page(0));
  await click(h, keep(12));
  await click(h, add('defend'));
  await submitState(p, true);
  const copy = await text(p, panel);
  assert.match(copy, /(?:Atk|攻) 6→6.*(?:Def|防) 4→3.*(?:Total|共) 10/);
  assert.match(copy, /(?:Strike|打击) ×1[\s\S]*(?:Defend|防御) ×1/);
  assert.match(copy, /(?:Twin Cut|双斩)\s*\+/i);
  assert.match(copy, /Grit|斗志/);
  await measure(p, 'legacy-pairs', { scope: panel, hold: false });
  await cancel(h, skip);
  await cancel(h, submit);
  await click(h, page(1));
  await click(h, page(0));
  await click(h, submit);
  await click(h, confirm);
  const camp = await h.committed(p, legacy(pairs));
  ownership(camp, originals, pairs);
  assert.deepEqual(camp.meta.held.map(c => c.id).sort(), ['card-11', 'card-12']);
  assert.deepEqual(camp.actor.base.vaultCards.map(c => c.id), ['card-13', 'card-14', 'card-15', 'card-16']);
  assert.equal(api.quoteArc(camp, legacy(pairs)).allowed, false);
  assert.throws(() => api.stepArc(camp, p.steps.at(-1)), /staleRevision/);
  assert.equal(api.quoteArc(camp, embark({ ...f.init.loadout, vaultCardIds: ['card-12'] })).allowed, false);
  await h.reload(p, control('camp-portal'));
  assert.deepEqual(stateOf(p), camp);
  assert.equal(await count(p, open), 0);
  await click(h, control('camp-portal'));
  await click(h, '[data-hamlet-destination="chronicle"][data-destination="tower:22"]');
  await click(h, control('hamlet-review'));
  await click(h, control('hamlet-depart'));
  const fight = await h.committed(p, embark(f.init.loadout));
  ownership(fight, originals, pairs);
  const leg = fight.actor.activeLeg;
  assert.equal(leg.depthId, 'tower:22');
  assert.deepEqual(leg.deck, floor.actor.base.core.with(0, { id: 'card-11', cardId: 'twin-cut', upgraded: true })
    .with(5, { id: 'card-12', cardId: 'grit', upgraded: false }));
  assert.deepEqual(leg.ownedLoans.cardIds, leg.deck.map(c => c.id));
  await h.reload(p, end);
  assert.deepEqual(stateOf(p), fight);
}

async function copies(h, fixture) {
  const { p } = h;
  const f = await fixture('legacy');
  await h.load(p, f, { selector: panel });
  await click(h, skip);
  await click(h, confirm);
  const skipped = await h.committed(p, legacy([]));
  assert.deepEqual(skipped.meta.pairs, []);
  await h.load(p, f, { selector: panel });
  await click(h, keep(12));
  await click(h, add('defend'));
  await click(h, submit);
  await click(h, confirm);
  const single = await h.committed(p, legacy([pair(12, 6)]));
  assert.deepEqual(single.meta.pairs, [pair(12, 6)]);
  for (const name of ['strike', 'defend', null]) {
    await h.load(p, f, { selector: panel });
    const before = stateOf(p);
    await click(h, keep(12));
    await click(h, keep(12));
    assert.equal(await count(p, edit('drop', 'group:card-12', 1)), 1);
    assert.equal(await count(p, keep(11) + ':disabled'), 1);
    if (name) {
      await click(h, add(name));
      await click(h, add(name));
      await submitState(p, true);
    } else {
      await click(h, edit('reset'));
      await submitState(p, false);
      await click(h, keep(12));
    }
    await click(h, name ? submit : skip);
    await ready(p, confirm);
    await h.unchanged(p);
    const first = name === 'strike' ? 1 : 6;
    const expected = name ? [pair(12, first), pair(13, first + 1)] : [];
    if (name === 'strike') await doubleConfirm(h);
    else await click(h, confirm);
    const camp = await h.committed(p, legacy(expected));
    ownership(camp, [...before.actor.base.vaultCards, ...before.meta.held], expected);
    if (!name) assert.deepEqual(camp.meta.held, before.meta.held);
    await h.unchanged(p);
  }
}

async function doubleConfirm(h) {
  const { p } = h;
  const point = await h.point(p, confirm);
  await holdAdmission(p);
  try {
    await h.press(p, confirm, { desktop: true });
    await p.until(() => !!document.querySelector('[data-save-pending]'));
    for (const type of ['mousePressed', 'mouseReleased'])
      await p.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 2 });
    assert.deepEqual(await h.read(p), p.before);
  } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
}

async function rejectWrite(h, f, isLetter) {
  const { p } = h;
  await h.load(p, f, { selector: isLetter ? letter : panel });
  const before = stateOf(p);
  if (!isLetter) {
    await click(h, keep(12));
    await click(h, add('defend'));
    await click(h, submit);
  }
  await p.evaluate(key => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === key) {
        window.rejectedWrite = true;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return save.call(this, id, value);
    };
  }, key);
  await click(h, isLetter ? archive : confirm);
  await p.until(() => window.rejectedWrite);
  await h.unchanged(p);
  await h.reload(p, isLetter ? letter : panel);
  assert.deepEqual(stateOf(p), before);
}

async function race(h, f, isLetter) {
  const { p } = h, selector = isLetter ? letter : panel;
  await h.load(p, f, { selector });
  const before = stateOf(p);
  const peer = await h.peer();
  try {
    await peer.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')()' });
    await h.load(peer, f, { peer: true, selector });
    const tabs = [p, peer];
    for (const tab of tabs) {
      await tab.command('Emulation.setFocusEmulationEnabled', { enabled: true });
      if (!isLetter) {
        await click(h, keep(12), tab);
        await click(h, add(tab === p ? 'strike' : 'defend'), tab);
        await click(h, submit, tab);
      }
    }
    await holdAdmission(p);
    try {
      for (const tab of tabs) {
        await click(h, isLetter ? archive : confirm, tab);
        await tab.until(() => !!document.querySelector('[data-save-pending]'));
      }
    } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all(tabs.map(tab => tab.settled()));
    const writes = await Promise.all(tabs.map(tab => tab.evaluate(k => arcWrites.filter(([, id]) => id === k).length, key)));
    assert.deepEqual(writes.toSorted(), [0, 1]);
    const winner = tabs[writes.indexOf(1)], loser = tabs[writes.indexOf(0)];
    const expected = [pair(12, winner === p ? 1 : 6)];
    const state = await h.committed(winner, isLetter ? { type: 'ARC', op: 'letter', act: f.letter.act } : legacy(expected));
    await ready(loser, '.save-conflict[open]');
    assert.deepEqual(await h.read(loser), winner.before);
    if (isLetter) {
      assert.deepEqual(state.meta.letters, before.meta.letters);
      assert.equal(state.meta.pending, null);
      await silent(loser);
    } else ownership(state, [...before.actor.base.vaultCards, ...before.meta.held], expected);
    await h.unchanged(winner);
  } finally {
    await peer.closePage();
    await p.command('Page.bringToFront');
    await p.command('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
}

// Observe the transient impact before waiting for persistence. Count distinct
// nodes so a DOM update on the same flash cannot masquerade as another cue.
function observe() {
  const flashes = new Set(), pills = new Set(), frequencies = new WeakMap();
  const trace = window.legacyTrace = { flashes: 0, labels: [], voices: 0, rivets: 0 };
  new MutationObserver(() => {
    for (const node of document.querySelectorAll('[data-rivet-flash][data-impact-kind="rivet"]')) {
      if (node.getBoundingClientRect().width) flashes.add(node);
    }
    trace.flashes = flashes.size;
    for (const node of document.querySelectorAll('.impact-pill[data-impact-kind="rivet"]')) {
      if (!pills.has(node) && node.getBoundingClientRect().width && node.textContent) {
        pills.add(node);
        trace.labels.push(node.textContent.trim());
      }
    }
  }).observe(document, { childList: true, subtree: true });
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (value, ...args) {
    frequencies.set(this, value);
    return set.call(this, value, ...args);
  };
  for (const proto of [OscillatorNode.prototype, AudioBufferSourceNode.prototype]) {
    const start = proto.start;
    proto.start = function (...args) {
      trace.voices++;
      if (this.type === 'triangle' && frequencies.get(this.frequency) === 1320) trace.rivets++;
      return start.apply(this, args);
    };
  }
}

async function silent(p) {
  assert.deepEqual(await p.evaluate(() => legacyTrace), { flashes: 0, labels: [], voices: 0, rivets: 0 });
}

const hand = id => '.hand [data-card-id="card-' + id + '"]';
const rivet = status => '[data-rivet="' + status + '"]';
const install = id => ({ type: 'ARC', op: 'refit', id: id && 'card-' + id });
const turn = { type: 'END_TURN' };
const play = n => n ? { type: 'PLAY_CARD', cardInstanceId: 'card-' + n, targetId: n === 12 ? 'player' : 'enemy-1' } : turn;

async function impact(h, id, expected) {
  const { p } = h;
  const before = stateOf(p), intent = play(id);
  const facts = [];
  const { command } = api.quoteArc(before, intent);
  api.stepArc(before, command, fact => facts.push(fact));
  const hits = facts.filter(f => f.operation === 'block' && f.source?.kind === 'arc' && f.source.id === 'refit');
  assert.deepEqual(hits.map(f => f.after - f.before), expected ? [3] : []);
  await click(h, hand(id));
  await h.unchanged(p);
  assert.equal(await p.evaluate(() => legacyTrace.rivets + legacyTrace.flashes), 0);
  await click(h, '[data-target-id="' + intent.targetId + '"]');
  const after = await h.committed(p, intent);
  if (expected) await p.until(() => legacyTrace.labels.length);
  await delay(500);
  const trace = await p.evaluate(() => legacyTrace);
  assert.equal(trace.flashes, Number(expected));
  assert.deepEqual(trace.labels, expected ? [en(p) ? 'Rivet +3 Block' : '铆钉 +3 甲'] : []);
  assert.equal(trace.rivets, Number(expected && !['mute', 'reduced'].includes(p.sample.mode)));
  return after;
}

async function guardedEnd(h) {
  const { p } = h;
  await click(h, end);
  await ready(p, end + '[data-end-armed]');
  await h.unchanged(p);
  await delay(360);
  await click(h, end);
  await h.committed(p, turn);
  await delay(550);
}

async function rivets(h, fixture, measure) {
  const { p } = h, f = await fixture('refit');
  await h.load(p, f, { selector: refit });
  assert.equal(p.revision, 54);
  await click(h, action('refit-decline'));
  const declined = await h.committed(p, install(null));
  assert.equal(declined.actor.activeLeg.scene.origin.opening.refitId, null);
  await guardedEnd(h);
  await ready(p, hand(12));
  assert.equal(await count(p, rivet('ready')), 0);
  await impact(h, 12, false);
  await h.load(p, f, { selector: refit });
  assert.equal(await count(p, refit + ' .card-face[data-surface="legacy"]'), 2);
  assert.match(await text(p, refit), en(p) ? /First play each fight this floor \+3 Block/ : /本层每战首次打出 \+3 甲/);
  await click(h, action('refit-card-12'));
  assert.equal(await count(p, rivet('ready')), 0);
  await h.unchanged(p);
  await measure(p, 'refit', { scope: refit, hold: false });
  await click(h, action('refit-accept'));
  const installed = await h.committed(p, install(12));
  assert.equal(installed.actor.activeLeg.scene.origin.opening.refitId, 'card-12');
  assert.equal(await p.evaluate(() => legacyTrace.rivets + legacyTrace.flashes), 0);
  await guardedEnd(h);
  await ready(p, hand(12) + ' ' + rivet('ready'));
  assert.equal(await count(p, '.hand ' + rivet('ready')), 1);
  const spent = await impact(h, 12, true);
  assert.equal(p.revision, 57);
  assert.ok(spent.actor.activeLeg.scene.tower.refitUsed);
  assert.ok(spent.actor.activeLeg.scene.combat.exhaustPile.some(c => c.id === 'card-12'));
  await h.reload(p, end);
  await silent(p);
  await click(h, control('deck'));
  await ready(p, '.inspector[open] ' + rivet('spent'));
  assert.equal(await count(p, '.inspector[open] ' + rivet('spent')), 1);
  await h.keyboard(p, 'Escape');
  await h.unchanged(p);

  const next = await fixture('refit', { revision: 57, intents: nextFight(spent) });
  await h.load(p, next, { selector: hand(12) + ' ' + rivet('ready') });
  assert.equal(await count(p, hand(17)), 1);
  assert.equal(await count(p, hand(17) + ' [data-rivet]'), 0);
  assert.equal(await count(p, '.hand ' + rivet('ready')), 1);
  await silent(p);
  // Grit exhausts. Install the reusable Twin Cut+ for the second play
  // and the killing blow, both from legal F22 combat prefixes.
  for (const [sequence, lethal] of [[[0, 11, 0, 0], false], [[3, 4, 0, 10, 5, 0, 3, 0], true]]) {
    const combat = await fixture('refit', { intents: [install(11), ...sequence.map(play)] });
    await h.load(p, combat, { selector: hand(11) + ' ' + rivet(lethal ? 'ready' : 'spent') });
    await silent(p);
    const state = await impact(h, 11, lethal);
    assert.equal(api.arcPublic(state).scene, lethal ? 'reward' : 'fight');
  }
}

const change = (p, record) => api.storyCopy(record.changeId, p.sample.locale).trim().split(/(?<=[.。])\s*/).at(-1);

async function checkLetters(p, scope, letters, reviewing) {
  const articles = await p.evaluate(selector => [...document.querySelector(selector).querySelectorAll('[data-arc="keepsake"]')]
    .map(node => ({
      text: node.innerText, review: node.dataset.review, signature: node.querySelector('.arc-letter-sign')?.innerText,
      change: node.querySelector('.arc-change')?.innerText,
      cards: [...node.querySelectorAll('.card-face[data-surface="keepsake"]')].map(card => ({
        name: card.querySelector('.card-name').innerText, cost: card.querySelector('.cost').innerText,
        static: !card.closest('button,a,[role=button]') && !card.querySelector('button,a,[tabindex]'),
      })),
    })), scope);
  assert.equal(articles.length, letters.length);
  for (const [i, record] of letters.entries()) {
    const item = articles[i], english = en(p);
    const name = (english ? ['Bardin', 'Ilen', 'Lim'] : ['巴林', '伊伦', '林姆'])[record.act - 1];
    assert.equal(item.review, String(reviewing));
    assert.equal(item.signature, '— ' + name);
    const choice = record.outcome === 'deliver' ? (english ? 'You delivered the supplies' : '你把物资送到了终点')
      : english ? 'You chose the duel and won' : record.act === 1 ? '你选择决斗，赢下炉城一战' : '你选择决斗，赢得胜利';
    assert.ok(item.text.includes(choice), item.text);
    assert.ok(item.text.includes(english ? 'You played' : '你打出过'));
    assert.equal(item.cards.length, 1);
    assert.ok(item.cards[0].static);
    assert.match(item.cards[0].name, english ? /^Strike\+?$/ : /^打击\+?$/);
    assert.match(item.cards[0].cost, /1/);
    assert.ok(item.change.includes(change(p, record)));
    assert.doesNotMatch(item.change, /[\r\n]/);
    assert.doesNotMatch(item.text, /card-\d|tower:|duel-win|(?:kiln|tide|bell)-|\b(?:strike|bardin|ilen|lim)\b/);
  }
}

async function backForward(h) {
  const { p } = h;
  await p.evaluate(() => addEventListener('pageshow', e => { window.restoredCamp = e.persisted; }));
  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.evaluate(s => { document.querySelector(s).__preBfcache = true; }, open);
  await p.command('Page.navigate', { url: new URL(p.sample.prefix + 'tavern.html', p.url).href });
  await ready(p, '.tavern-lobby');
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex].id });
  // BFCache restores the old opener before journal verification redraws camp.
  await p.until(s => window.restoredCamp === true && !!document.querySelector(s) && !document.querySelector(s).__preBfcache, open);
  await ready(p, open);
  await h.settle(p);
  assert.equal(await p.evaluate(() => window.restoredCamp), true);
  await h.unchanged(p);
  await silent(p);
}

async function fileLetter(h, f) {
  const { p } = h;
  const before = stateOf(p);
  await click(h, archive);
  const state = await h.committed(p, { type: 'ARC', op: 'letter', act: f.letter.act });
  assert.equal(state.meta.pending, null);
  assert.deepEqual(state.meta.letters, before.meta.letters);
  assert.deepEqual(state.actor.base, before.actor.base);
  assert.equal(api.arcPublic(state).depth, f.floor === 29 ? null : 'tower:' + (f.floor + 1));
  assert.equal(await count(p, archive), 0);
  return state;
}

async function keepsake(h, f, measure) {
  const { p } = h;
  await h.load(p, f, { selector: letter });
  assert.equal(p.revision, f.revision);
  assert.equal(await count(p, panel), 0);
  await checkLetters(p, letter, [f.letter], false);
  await measure(p, f.letter.changeId, { scope: letter, hold: false });
  await silent(p);
  const state = await fileLetter(h, f);
  await ready(p, open);
  await silent(p);
  const latest = change(p, f.letter);
  assert.equal(await text(p, brief), latest);
  await h.reload(p, open);
  await silent(p);
  for (const escape of [false, true]) {
    await click(h, open);
    await ready(p, review);
    assert.equal(await count(p, review + ' [data-arc-action], ' + review + ' button:not(' + close + ')'), 0);
    await checkLetters(p, review, state.meta.letters, true);
    if (escape) await h.keyboard(p, 'Escape');
    else await click(h, close);
    await p.until(s => document.activeElement.matches(s) && !document.querySelector('dialog[open]'), open);
    await h.unchanged(p);
  }
  await silent(p);
  if (f.revision === 492) await backForward(h);
  await click(h, control('camp-portal'));
  await p.until(() => location.hash === '#portal/chronicle' && !!document.querySelector('[data-arc-memory-brief]'));
  assert.equal(await text(p, brief), latest);
  if (f.floor < 29) {
    await click(h, '[data-hamlet-destination="chronicle"][data-destination="tower:' + (f.floor + 1) + '"]');
    await ready(p, 'dialog[open] ' + brief);
    assert.equal(await text(p, 'dialog[open] ' + brief), latest);
  }
  await h.unchanged(p);
  await silent(p);
}

// Fault only the derived WeakMap lookup. Chrome still restores the entire
// authenticated campaign, renders the real panel and commits via the host.
function omitEvidence(noCard) {
  const get = WeakMap.prototype.get;
  WeakMap.prototype.get = function (state) {
    const index = get.call(this, state);
    if (!index?.keepsakes?.length || state?.meta?.pending?.kind !== 'letter') return index;
    window.evidenceFault = true;
    return { ...index, keepsakes: noCard ? index.keepsakes.map(r => ({ ...r, played: null })) : [] };
  };
}

async function fallback(h, f) {
  const { p } = h;
  for (const noCard of [false, true]) {
    const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument',
      { source: '(' + omitEvidence + ')(' + noCard + ')' });
    try {
      await h.load(p, f, { selector: letter });
      assert.equal(await p.evaluate(() => window.evidenceFault), true);
      const copy = await text(p, letter);
      assert.equal(await count(p, letter + ' .card-face'), 0);
      assert.doesNotMatch(copy, /You played|你打出过|card-\d|breaching-blow|neutralize/);
      if (noCard) assert.match(copy, /You chose the duel and won|你选择决斗/);
      else {
        assert.match(copy, /Safe travels\. See you at F20\.|一路平安，愿在 20 层再见。/);
        assert.doesNotMatch(copy, /Bardin|巴林|You chose|你选择/);
      }
      await fileLetter(h, f);
    } finally { await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    await h.reload(p, open);
    assert.equal(await text(p, brief), change(p, f.letter));
    await silent(p);
  }
}

let endings;
export async function run(h, { caseId, fixture, measure, capture }) {
  assert.equal(caseId, 'legacy');
  assert.equal(typeof capture, 'function'); // Formal images belong to audit.
  await canonical(h, fixture, measure);
  await copies(h, fixture);
  const { p } = h;
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')()' });
  try {
    await rivets(h, fixture, measure);
    if (!endings) {
      const memory = await import('../../src/ui/arc-memory.js');
      verifyEvidence(memory);
      endings = verifyEndings(memory);
      console.log('Legacy first open (ms)', endings.filter(f => f.floor === 29)
        .map(({ policy, rawOpenMs, wrappedOpenMs }) => ({ policy, rawOpenMs, wrappedOpenMs })));
    }
    for (const f of endings) await keepsake(h, f, measure);
    await fallback(h, endings[0]);
    for (const f of [await fixture('S'), endings[0]]) {
      await rejectWrite(h, f, !!f.letter);
      await race(h, f, !!f.letter);
    }
  } finally { await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
}
