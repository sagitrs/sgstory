import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRun, createRunReceipt, dispatch } from '../../src/engine/run.js';
import { serializeState } from '../../src/engine/serialize.js';
import { emptyFeedback } from '../../src/ui/feedback.js';
import { replacementPrompt, settingsRoot } from '../../src/ui/components/settings.js';
import { LOCALE_KEY, translator } from '../../src/ui/i18n.js';
import { parseSeedDraft, resetRunSession, runActions } from '../../src/ui/session.js';
import { HISTORY_LIMIT, loadRun, SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { embark, eventFeedback, settingsFixtures } from '../fixtures/settings.js';

function harness(state, history = [], feedback = emptyFeedback()) {
  let current = { state, history, feedback };
  const data = new Map([[LOCALE_KEY, 'en'], [SAVE_KEY, JSON.stringify({ snapshot: serializeState(state), history })]]);
  const writes = [];
  const published = [];
  const storage = { getItem: key => data.get(key), setItem(key, value) {
    writes.push([key, value]);
    if (storage.fail) throw Error('quota');
    storage.reenter?.();
    data.set(key, value);
  } };
  const reset = resetRunSession({ read: () => current, save: (...args) => saveRun(storage, ...args),
    publish(state, history, feedback) {
      assert.equal(JSON.parse(storage.getItem(SAVE_KEY)).snapshot, serializeState(state), 'save before publish');
      current = { state, history, feedback };
      published.push(current);
    } });
  return { data, writes, published, reset, storage, read: () => current };
}

test('seed entry accepts only canonical safe integers as numbers, with a blank random sentinel', () => {
  for (const [input, result] of [['', null], [' \t ', null], ['0', 0], [' 7 ', 7], ['-7', -7], ['007', '007'],
    ['-0', '-0'], ['+1', '+1'], ['1e3', '1e3'], ['1.0', '1.0'], ['0xA', '0xA'], ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ['9007199254740992', '9007199254740992'], ['火印', '火印'], ['a'.repeat(65), 'a'.repeat(64)]]) {
    assert.equal(parseSeedDraft(input), result);
  }
});

for (const heroId of ['warrior', 'rogue']) for (const seed of [7, '7']) {
  test(`lifecycle across every phase: ${heroId}, ${typeof seed} ${seed}`, async () => {
    for (const [scene, state] of Object.entries(settingsFixtures(seed, heroId))) {
      const fromBase = scene === 'base';
      const terminal = ['defeat', 'victory'].includes(scene);
      const actions = fromBase ? ['new'] : terminal ? ['retry', 'return', 'new'] : ['retry', 'abandon', 'new'];
      assert.deepEqual(runActions(state.phase), actions);
      const freshBase = createRun({ seed, registry: state.registry });
      for (const action of ['new', 'retry', 'abandon', 'return', 'unknown']) {
        const h = harness(state);
        let seedReads = 0;
        const apply = () => h.reset(state, action, () => { seedReads++; return '007'; });
        if (!actions.includes(action)) {
          assert.equal(await apply(), 'blocked');
          assert.equal(h.writes.length, 0);
          assert.equal(seedReads, 0);
          continue;
        }
        assert.equal(await apply(), 'saved');
        assert.equal(await apply(), 'blocked', 'stale opener must not reset or file again');
        assert.equal(seedReads, action === 'new' ? 1 : 0);
        assert.equal(h.writes.length, 1);
        assert.equal(h.published.length, 1);
        const expected = { retry: () => embark(freshBase, heroId), abandon: () => freshBase,
          return: () => dispatch(state, { type: 'RETURN_TO_BASE' }), new: () => createRun({ seed: '007', registry: state.registry }) }[action]();
        assert.deepEqual(h.read(), { state: expected, history: terminal ? [createRunReceipt(state)] : [], feedback: emptyFeedback() });
        assert.equal(serializeState(loadRun(h.storage).state), serializeState(expected));
        assert.equal(h.data.get(LOCALE_KEY), 'en');
      }
    }
  });
}

test('terminal filing is re-entry-safe and capped, without deduplicating separate identical attempts', async () => {
  const { victory } = settingsFixtures(7, 'rogue');
  const receipt = createRunReceipt(victory);
  const oldHistory = Array.from({ length: HISTORY_LIMIT }, (_, seed) => ({ ...receipt, seed: `old-${seed}` }));
  const h = harness(victory, oldHistory);
  let reentry;
  h.storage.reenter = () => { reentry = h.reset(victory, 'return'); };
  assert.equal(await h.reset(victory, 'retry'), 'saved');
  assert.equal(await reentry, 'blocked');
  assert.equal(await h.reset(victory, 'return'), 'blocked');
  assert.deepEqual(h.read().history, [receipt, ...oldHistory.slice(0, 49)]);
  const separate = settingsFixtures(7, 'rogue').victory;
  assert.notEqual(separate, victory);
  assert.deepEqual(createRunReceipt(separate), receipt);
  const second = harness(separate, h.read().history);
  assert.equal(await second.reset(separate, 'return'), 'saved');
  assert.deepEqual(second.read().history, [receipt, receipt, ...oldHistory.slice(0, 48)]);
});

test('unread outcomes block all resets, failed writes leave the previous attempt intact, same-seed success clears feedback', async () => {
  const { event } = settingsFixtures('7', 'warrior');
  const { state, feedback } = eventFeedback(event);
  assert.notEqual(feedback.pendingId, null);
  const unread = harness(state, [], feedback);
  for (const action of ['retry', 'abandon', 'new']) {
    assert.equal(await unread.reset(state, action, () => assert.fail('cannot generate a seed before acknowledgement')), 'blocked');
  }
  assert.equal(unread.writes.length, 0);

  const acknowledged = { ...feedback, pendingId: null };
  const h = harness(state, [], acknowledged);
  assert.ok(saveRun(h.storage, state, [], acknowledged));
  const old = h.data.get(SAVE_KEY);
  const before = h.read();
  h.storage.fail = true;
  assert.equal(await h.reset(state, 'retry'), 'failed');
  assert.equal(h.read(), before);
  assert.equal(h.data.get(SAVE_KEY), old);
  assert.deepEqual(loadRun(h.storage).feedback, acknowledged);
  h.storage.fail = false;
  assert.equal(await h.reset(state, 'retry'), 'saved');
  const { snapshot, history, feedbackV1 } = JSON.parse(h.data.get(SAVE_KEY));
  assert.equal(JSON.parse(snapshot).seed, state.seed);
  assert.notEqual(feedbackV1.snapshotKey, JSON.parse(old).feedbackV1.snapshotKey);
  assert.deepEqual({ ...feedbackV1, snapshotKey: undefined }, { ...emptyFeedback(), snapshotKey: undefined });
  assert.deepEqual(history, []);
  assert.equal(loadRun(h.storage).feedback, undefined);
  assert.equal(h.writes.length, 3); // fixture, failed reset, successful retry; no intermediate Base write
});

test('settings render locked bilingual labels, exact escaped seeds, and no default Base hero or fake controls', () => {
  const { base, combat } = settingsFixtures('<seal>&', 'rogue');
  for (const locale of ['zh', 'en']) {
    const t = translator(locale);
    const html = settingsRoot(base, locale);
    assert.ok(html.includes(t('chooseClass')));
    assert.match(html, /&lt;seal&gt;&amp;<\/code>/);
    assert.doesNotMatch(html, /data-setting="(?:retry|abandon|return)"|Rogue|游侠|Audio|Graphics|Account/);
    assert.ok(html.includes('简体中文') && html.includes('English') && html.includes(t('runHistory')));
    for (const action of ['retry', 'abandon', 'new']) {
      const prompt = replacementPrompt(combat, locale, action, '007', false);
      assert.match(prompt.content, /21/);
      assert.ok(prompt.content.includes(t('unfinishedHistory')));
      assert.match(prompt.footer, /data-setting="keep".*data-setting="confirm"/s);
    }
  }
});
