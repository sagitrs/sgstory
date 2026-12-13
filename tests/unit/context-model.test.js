import test from 'node:test';
import assert from 'node:assert/strict';
import { contextModel } from '../../src/ui/context-model.js';
import { bindReleasePanel, releasePanelModel, renderReleasePanel } from '../../src/ui/release-panel.js';

const line = (kind, text) => ({ public: true, kind, text });
const card = name => ({ public: true, kind: 'card', name, key: 'opaque-card', cost: 0, forge: 2, loaned: true });
const base = { host: 'worlds', scene: { ...line('scene', 'Camp'), runId: 'opaque-run' }, revision: 8 };
const change = n => ({ ...line('change', 'Change ' + n), runId: base.scene.runId, eventId: 'opaque-' + n,
  revision: n, verified: true, committed: true });
const buildId = 'a'.repeat(40) + '-' + 'b'.repeat(64);
const candidateId = 'c'.repeat(40) + '-' + 'd'.repeat(64);
const ready = { buildId, candidateId, state: 'ready', safe: true };
const html = input => renderReleasePanel(releasePanelModel(input));

for (const locale of ['zh-CN', 'en']) {
  const zh = locale === 'zh-CN';
  for (const [host, title] of Object.entries({
    index: ['启程目标', 'Set out'], worlds: ['旅程与目标', 'Journey and objective'],
    custom: ['沙盘进度', 'Sandbox progress'], tavern: ['练习桌', 'Practice table'],
    classic: ['地图与目标', 'Map and objective'], kiln: ['到访与目标', 'Visits and objective'],
  })) {
    test(`${host} ${locale} read-only rails and settings`, () => {
      const model = contextModel({ ...base, host, locale, objective: line('objective', 'Goal'),
        publicRoute: [line('route', 'Gate')], hints: line('hint', 'Hint') });
      assert.equal(model.left.title, title[zh ? 0 : 1]);
      assert.deepEqual(model.left.lines.slice(0, 3), ['Camp', 'Goal', 'Gate']);
      assert.equal(model.right.source, 'static');
      assert.equal(model.right.lines[0], 'Hint');
      if (host === 'index') assert.match(model.right.lines.at(-1), /Tab.*Enter/);
      assert.equal(model.revision, 8);
      assert.throws(() => model.right.lines.push('extra'), TypeError);
      assert.doesNotMatch(JSON.stringify(model), /button|live|opaque/);
      const panel = html({ host, buildId, locale });
      assert.ok(panel.includes(zh ? '检查更新' : 'Check for updates'));
      assert.equal(panel.match(/role="status"/g).length, 1);
      assert.match(panel, /<details>.*<summary>aaaaaaaa…bbbbbbbb/);
      assert.ok(panel.includes('>' + buildId + '</code>'));
      assert.match(panel, /overflow-wrap:anywhere/);
    });
  }

  test(locale + ' release states and run qualification are independent', () => {
    const model = options => releasePanelModel({ buildId, locale, ...options });
    const dev = model({ state: 'dev', offline: 'ready', tables: [{ key: 'table-a', name: 'A' }] });
    assert.equal(dev.status, zh ? '开发版 · 不提供更新/离线' : 'Dev build · Updates & offline disabled');
    assert.doesNotMatch(renderReleasePanel(dev), /button|progress|<code/);
    assert.equal(model({ buildId: undefined }).state, 'dev');
    for (const [state, actions] of Object.entries({
      idle: ['check'], checking: ['cancel'], current: ['check'], offline: ['retry'],
      invalid: ['retry'], quota: ['retry'], 'blocked-unsafe': [], ready: ['later', 'review'],
    })) {
      const view = model({ ...ready, state });
      assert.equal(view.state, state);
      assert.deepEqual(view.actions.map(item => item.action), actions);
      if (state !== 'idle') assert.ok(view.status);
      assert.equal(view.run, zh ? '需联网' : 'Internet required');
    }
    assert.equal(model(ready).status, zh ? '新版已就绪' : 'Update ready');
    assert.equal(model({ ...ready, safe: false, confirming: true }).state, 'blocked-unsafe');
    assert.equal(model({ ...ready, candidateId: buildId }).state, 'invalid');
    assert.equal(model({ offline: 'ready' }).run, zh ? '此程可离线' : 'This run is available offline');
    assert.equal(model({ offline: 'pending' }).run, zh ? '下次安全进入后验证' : 'Verify on the next safe entry');
    assert.equal(model({ offline: 'missing' }).run, model({}).run);
    const confirm = renderReleasePanel(model({ ...ready, confirming: true }));
    for (const label of zh ? ['稍后', '立即切换', '保存已完成'] : ['Later', 'Switch now', 'Save complete']) {
      assert.ok(confirm.includes(label));
    }
  });
}

test('selection, keyboard focus, hover and guidance in order, with matching preview only', () => {
  const input = { ...base, selected: card('Aim'), focus: card('Focus'), hover: card('Hover'),
    forecast: { ...line('forecast', 'Block 3'), key: 'opaque-card', revision: 8 } };
  assert.deepEqual(contextModel(input).right.lines, ['Aim', 'Cost 0', 'Forge 2', 'On loan', 'Block 3']);
  assert.deepEqual(contextModel({ ...input, locale: 'zh' }).right.lines, ['Aim', '费用 0', '锻级 2', '已借出', 'Block 3']);
  for (const [source, name] of [['selected', 'Aim'], ['focus', 'Focus'], ['hover', 'Hover']]) {
    const right = contextModel(input).right;
    assert.equal(right.source, source);
    assert.equal(right.lines[0], name);
    delete input[source];
  }
  assert.equal(contextModel(input).right.source, 'static');
  for (const patch of [{ revision: 7 }, { key: 'other' }]) {
    const model = contextModel({ ...input, selected: card('Aim'), forecast: { ...input.forecast, ...patch } });
    assert.ok(!model.right.lines.includes('Block 3'));
  }
});

test('no hidden payloads or engine keys reach titles, lines or change history', () => {
  for (const kind of ['drawOrder', 'cupSlot', 'veinTile', 'futureDrop']) {
    const secret = { ...change(1), kind, name: 'SECRET', text: 'SECRET' };
    const model = contextModel({ ...base, objective: secret, publicRoute: [secret, { ...line('route', 'SECRET'), hidden: true }],
      selected: secret, focus: { ...card('SECRET'), revealed: false }, hover: { ...card('OK'), [kind]: 'SECRET',
        id: 'SECRET', detail: secret, target: ['SECRET'], title: 'SECRET' }, hints: [secret, 'SECRET'],
      forecast: { ...secret, key: 'opaque-card', revision: 8 }, committedLog: [secret, { ...change(2), [kind]: 'SECRET' }] });
    assert.equal(model.right.source, 'hover');
    assert.doesNotMatch(JSON.stringify(model), /opaque|SECRET/);
  }
  assert.equal(contextModel({ ...base, selected: { ...card('Hidden'), kind: 'result' } }).right.source, 'static');
});

test('current run, verified commits only, stable replay identity and latest five in revision order', () => {
  const log = [3, 2, 1, 4, 5, 7, 6, 1, 7, 9].map(change);
  for (const patch of [{ committed: false }, { verified: false }, { public: false }, { hidden: true },
    { future: true }, { runId: 'other' }, { eventId: undefined }]) log.push({ ...change(8), ...patch });
  const input = { ...base, committedLog: log };
  assert.deepEqual(contextModel(input).right.log, [3, 4, 5, 6, 7].map(n => change(n).text));
  assert.deepEqual(contextModel({ ...input, scene: { runId: 'new' } }).right.log, []);
  assert.deepEqual(contextModel({ ...input, scene: null }).right.log, []);
});

test('byte authorization, accessible progress and optional tables', () => {
  assert.match(html({ buildId, state: 'verify', unverifiedBytes: 1025 }), /without installing.*1025 B/);
  assert.doesNotMatch(html({ buildId, state: 'verify' }), /data-release-action="verify"/);
  assert.match(html({ buildId, state: 'checking' }), /<progress aria-label="[^"]+"><\/progress>/);
  assert.match(html({ buildId, state: 'checking', totalBytes: 12, completedBytes: 0 }), /value="0" max="12"/);
  const tables = ['missing', 'failed', 'unavailable', 'ready', 'downloading'].map((state, i) =>
    ({ key: 'table-' + i, state, name: '<Cup>', bytes: 32 }));
  const markup = html({ buildId, tables });
  assert.equal(markup.match(/data-release-action="download"/g).length, 2);
  assert.doesNotMatch(markup, /<Cup>/);
  for (const label of ['32 B', 'Download &lt;Cup&gt;', 'Retry', 'Unavailable', 'Downloaded', 'Downloading']) {
    assert.ok(markup.includes(label));
  }
});

function fixture(input, options = {}) {
  const listeners = new Map();
  const calls = [];
  const status = { textContent: releasePanelModel(input).status };
  const panel = { dataset: { releasePanel: input.state }, querySelector: () => status };
  const root = { addEventListener: (key, fn) => listeners.set(key, fn), contains: () => true,
    removeEventListener: key => listeners.delete(key) };
  const binding = bindReleasePanel(root, { read: () => input, opener: { focus: () => calls.push('focus') },
    onAction: (...args) => calls.push(args), ...options });
  function control(releaseAction, releaseValue = '') {
    const node = { dataset: { releaseAction, releaseValue }, closest: () => panel };
    return () => listeners.get('click')?.({ target: { closest: () => node } });
  }
  return { ...binding, calls, control, status, listeners };
}

test('activation needs a fresh, safe, explicitly confirmed candidate and is single use', () => {
  const input = { ...ready };
  const f = fixture(input);
  const activate = f.control('switch', candidateId);
  activate();
  input.confirming = true;
  input.safe = false;
  activate();
  input.safe = true;
  input.candidateId = candidateId.replace('c', '0');
  activate();
  assert.deepEqual(f.calls, []);
  input.candidateId = candidateId;
  activate();
  activate();
  assert.deepEqual(f.calls, [['switch', candidateId]]);
  f.listeners.get('close')();
  f.close();
  assert.deepEqual(f.calls, [['switch', candidateId], 'focus']);
  assert.equal(f.listeners.size, 0);
});

test('later, check, cancel, retry, byte consent and table downloads only dispatch explicit actions', () => {
  for (const [state, action, value = ''] of [['ready', 'later', candidateId], ['ready', 'review', candidateId],
    ['idle', 'check'], ['checking', 'cancel'], ['invalid', 'retry'], ['verify', 'verify', '123'],
    ['idle', 'download', 'table-cup']]) {
    const f = fixture({ ...ready, state, unverifiedBytes: 123,
      tables: [{ key: 'table-cup', state: 'missing', bytes: 1, name: 'Cup' }] });
    f.control(action, 'wrong')();
    f.control(action, value)();
    assert.deepEqual(f.calls, [[action, value]]);
  }
});

test('clipboard success or denial and abort disposal require no storage', async () => {
  for (const denied of [true, false]) {
    const controller = new AbortController();
    let copied;
    const f = fixture({ state: 'idle', buildId }, { signal: controller.signal,
      copy: id => { if (denied) throw Error('denied'); copied = id; } });
    await f.control('copy', buildId)();
    assert.equal(copied, denied ? undefined : buildId);
    assert.match(f.status.textContent, denied ? /manually/ : /Copied/);
    controller.abort();
    assert.equal(f.listeners.size, 0);
    assert.deepEqual(f.calls, []);
  }
});

test('Later invalidates the whole confirmation, even before the host redraws', () => {
  const f = fixture({ ...ready, confirming: true });
  f.control('later', candidateId)();
  f.control('switch', candidateId)();
  assert.deepEqual(f.calls, [['later', candidateId]]);
});

test('copy feedback preserves verification details and ignores late clipboard completion', async () => {
  const input = { buildId, state: 'verify', unverifiedBytes: 47 };
  const f = fixture(input, { copy: async () => {} });
  const copy = f.control('copy', buildId);
  await copy();
  assert.match(f.status.textContent, /47 B.*Copied/);
  const pending = copy();
  f.status.textContent = 'New status';
  await pending;
  assert.equal(f.status.textContent, 'New status');
});
