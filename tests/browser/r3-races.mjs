import assert from 'node:assert/strict';
import { createRun, dispatch, createRunReceipt } from '../../src/engine/run.js';
import { serializeState, deserializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY, translator } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { historicalCombat, historicSaves, rulesDigest } from '../fixtures/compat.js';
import { card, control, setting, target } from './rc-input.mjs';

export const rawSlot = page => page.evaluate(key => localStorage.getItem(key), SAVE_KEY);
const phase = page => page.evaluate(() => document.querySelector('.bands')?.dataset.phase);
export async function ready(page, expected) {
  await page.until(expected => !window.reloading && document.querySelector('.bands')?.dataset.phase === expected &&
    !document.querySelector('#game[data-save-pending]'), expected);
}
export async function reload(page, expected, viaPrompt = false) {
  await page.evaluate(() => { window.reloading = true; });
  if (viaPrompt) await page.tap('[data-reload-save]');
  else await page.command('Page.reload');
  await ready(page, expected);
}
export async function installFixture(page, raw, locale) {
  await page.evaluate((key, raw, langKey, lang) => {
    localStorage.setItem(key, raw);
    localStorage.setItem(langKey, lang);
  }, SAVE_KEY, raw, LOCALE_KEY, locale);
}

// Hold a real readwrite transaction on the production store. Both UI commands
// queue their own native transactions behind it. A single release admits both;
// the requested queue order chooses the first writer, not elapsed wall time.
export async function holdAdmission(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('sgstory.save-coordinator', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('slots', 'readwrite');
      const slots = tx.objectStore('slots');
      window.releaseAdmission = false;
      tx.oncomplete = () => db.close();
      const keep = () => {
        slots.get('test-admission').onsuccess = () => {
          if (!window.releaseAdmission) keep();
          resolve(); // A request actually ran, so we hold the exclusive turn.
        };
      };
      keep();
    };
  }));
}

export async function observeTurns(page, pauseAfterWrite, slotKey = SAVE_KEY) {
  await page.evaluate((key, pauseAfterWrite) => {
    const transaction = IDBDatabase.prototype.transaction;
    const get = IDBObjectStore.prototype.get;
    const put = IDBObjectStore.prototype.put;
    const setItem = Storage.prototype.setItem;
    const race = window.race = { queued: 0, writes: [] };
    IDBDatabase.prototype.transaction = function (store, mode, ...args) {
      const tx = transaction.call(this, store, mode, ...args);
      if (this.name === 'sgstory.save-coordinator' && store === 'slots' && mode === 'readwrite') race.tx = tx;
      return tx;
    };
    IDBObjectStore.prototype.get = function (id) {
      const request = get.call(this, id);
      if (this.transaction === race.tx && id === key) {
        race.queued++;
        request.addEventListener('success', () => { race.beforeMeta = request.result; });
      }
      return request;
    };
    IDBObjectStore.prototype.put = function (value, id) {
      if (this.transaction === race.tx && id === key) race.afterMeta = value;
      return put.call(this, value, id);
    };
    Storage.prototype.setItem = function (id, raw) {
      const result = setItem.call(this, id, raw);
      if (this === localStorage && id === key) {
        race.writes.push(raw);
        if (pauseAfterWrite) {
          const slots = race.tx.objectStore('slots');
          const keep = () => { get.call(slots, 'test-after-write').onsuccess = () => {
            if (!window.releasePublication) keep();
          }; };
          keep(); // setItem already ran; prevent IDB completion until explicit abort.
        }
      }
      return result;
    };
  }, slotKey, pauseAfterWrite);
}

const locales = ['zh', 'en'];
const terminal = historicSaves.find(entry => entry.file.includes('terminal'));
const unpack = raw => deserializeState(JSON.parse(raw).snapshot);
const queue = (page, act) => act(page).then(() => page.until(() => window.race.queued === 1 &&
  document.querySelector('#game[data-save-pending]')));
const end = p => p.tap(control('end-turn'));
const defend = async p => { await p.tap(card('card-7')); await p.tap(target('player')); };
const reset = action => async p => { await p.tap(control('settings')); await p.tap(setting(action)); };
const ordinary = [{ type: 'END_TURN' }, { type: 'PLAY_CARD', cardInstanceId: 'card-7', targetId: 'player' }];

async function verifyPrompt(page, locale) {
  const t = translator(locale);
  assert.deepEqual(await page.evaluate(() => ['.save-conflict[open] h2', '#save-conflict-body', '[data-reload-save]']
    .map(sel => document.querySelector(sel)?.textContent)), [t('saveConflictTitle'), t('saveConflictBody'), t('reloadSave')]);
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-reload-save')), true);
  await page.key('Escape');
  assert.equal(await page.evaluate(() => document.querySelector('.save-conflict').open), true);
}
const view = p => p.evaluate(() => ({ bands: document.querySelector('.bands').innerHTML,
  announcement: document.querySelector('.outcome-status').textContent }));

export async function verifyRaces(browser, watchNetwork, shot) {
  let cases = 0, resumed = 0;
  for (const kind of ['ordinary', 'terminal', 'stale-terminal', 'abort']) for (const winner of [0, 1]) {
    const pages = [];
    try {
      for (let i = 0; i < 2; i++) {
        const page = await browser.newPage();
        watchNetwork(page);
        pages.push(page);
        await page.command('Page.navigate', { url: page.url });
        // A previous scenario may have left a durable slot on this origin.
        await page.until(() => !!document.querySelector('.bands') && !document.querySelector('#game[data-save-pending]'));
      }
      const loser = 1 - winner;
      const [win, lose] = [pages[winner], pages[loser]];
      const start = kind === 'ordinary' ? historicalCombat : terminal;
      for (let i = 0; i < 2; i++) {
        await installFixture(pages[i], i === 0 ? start.raw : await rawSlot(pages[0]), locales[i]);
        await reload(pages[i], start.phase);
      }
      let act, next, history;
      const baselineState = unpack(await rawSlot(win));
      if (kind === 'ordinary') {
        act = [end, defend];
        next = dispatch(baselineState, ordinary[winner]);
        history = [];
      } else if (kind === 'stale-terminal') {
        // File the terminal receipt with real UI input, then start a new run
        // in the writer; the other tab is still rendering the older defeat.
        await reset('retry')(win);
        await ready(win, 'blessing');
        const blessing = unpack(await rawSlot(win));
        const blessingId = blessing.scene.optionIds[0];
        act = [];
        act[winner] = async page => { await page.tap(card(blessingId)); await page.tap(target('altar')); };
        act[loser] = reset('return');
        next = dispatch(blessing, { type: 'CHOOSE_BLESSING', blessingId });
        history = [createRunReceipt(baselineState)];
      } else {
        act = [reset('return'), reset('retry')];
        const returned = dispatch(baselineState, { type: 'RETURN_TO_BASE' });
        next = winner === 0 ? returned : dispatch(createRun({ seed: baselineState.seed, registry: baselineState.registry }),
          { type: 'EMBARK', heroId: baselineState.heroId, nodeId: 'portal-f21' });
        history = [returned.lastReceipt];
      }
      const baseline = await rawSlot(win);
      assert.equal(await rawSlot(lose), baseline);
      const oldPhases = await Promise.all(pages.map(phase));
      await holdAdmission(lose);
      await Promise.all(pages.map((page, i) => observeTurns(page, kind === 'abort' && i === winner)));
      // Stale terminal can be first in the queue and still cannot write.
      const first = kind === 'stale-terminal' ? loser : winner;
      await queue(pages[first], act[first]);
      await queue(pages[1 - first], act[1 - first]);
      const before = await Promise.all(pages.map(view));
      assert.equal(await rawSlot(win), baseline, 'both contestants queued before any write');
      // A repeated activation while pending must not enqueue a second turn.
      const repeat = kind === 'ordinary' ? control('end-turn') : kind === 'stale-terminal' ? null : setting(winner === 0 ? 'return' : 'retry');
      if (repeat) await win.tap(repeat);
      assert.deepEqual(await Promise.all(pages.map(p => p.evaluate(() => window.race.queued))), [1, 1]);
      await lose.evaluate(() => { window.releaseAdmission = true; });
      if (kind === 'abort') {
        await win.until(() => window.race.writes.length === 1);
        assert.notEqual(await rawSlot(win), baseline);
        assert.deepEqual(await Promise.all(pages.map(view)), before, 'setItem alone may not publish either command');
        assert.deepEqual(await Promise.all(pages.map(p => p.evaluate(() => document.querySelector('#game').hasAttribute('data-save-pending')))), [true, true]);
        await win.evaluate(() => window.race.tx.abort());
      }
      await Promise.all(pages.map(page => page.settled()));
      await verifyPrompt(lose, locales[loser]);
      assert.equal(await phase(lose), oldPhases[loser]);
      assert.deepEqual(await view(lose), before[loser], 'stale command never published in memory');
      if (kind === 'abort') {
        await verifyPrompt(win, locales[winner]);
        assert.deepEqual(await view(win), before[winner]);
        const aborted = await win.evaluate(() => ({ before: race.beforeMeta, staged: race.afterMeta }));
        const reconciled = await lose.evaluate(() => ({ before: race.beforeMeta, staged: race.afterMeta }));
        assert.deepEqual(reconciled.before, aborted.before, 'IDB rolled back its metadata but not setItem');
        assert.deepEqual(reconciled.staged, aborted.staged, 'the next exclusive turn reconciled the actual durable revision');
      } else assert.equal(await phase(win), next.phase);
      const written = await rawSlot(win);
      assert.notEqual(JSON.parse(written).revision, JSON.parse(baseline).revision);
      assert.deepEqual(await lose.evaluate(() => window.race.writes), []);
      assert.deepEqual(await win.evaluate(() => window.race.writes), [written]);
      assert.equal(rulesDigest(JSON.parse(JSON.parse(written).snapshot)), rulesDigest(JSON.parse(serializeState(next))));
      assert.deepEqual(JSON.parse(written).history, history);
      if (kind === 'ordinary') await shot(`stale-tab-${locales[loser]}`, lose);
      if (kind === 'ordinary') {
        assert.deepEqual(win.errors, []);
        await win.closePage();
      }
      await reload(lose, next.phase, true);
      assert.equal(await rawSlot(lose), written);
      if (kind === 'abort') {
        await reload(win, next.phase, true);
        assert.equal(await rawSlot(win), written);
      }
      if (kind === 'ordinary' || kind === 'abort') {
        if (next.phase === 'combat') await end(lose);
        else if (next.phase === 'base') { await lose.tap(card('embark-warrior')); await lose.tap(target('portal-f21')); }
        else { await lose.tap(card(next.scene.optionIds[0])); await lose.tap(target('altar')); }
        await lose.settled();
        const after = await rawSlot(lose);
        assert.notEqual(JSON.parse(after).revision, JSON.parse(written).revision);
        assert.deepEqual(JSON.parse(after).history, history);
        if (kind === 'ordinary') resumed++;
      }
      cases++;
    } finally {
      for (const page of pages) {
        assert.deepEqual(page.errors, []);
        await page.closePage();
      }
    }
  }
  return { cases, resumedAfterWinnerClose: resumed };
}
