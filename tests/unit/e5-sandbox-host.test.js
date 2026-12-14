import test from 'node:test';
import assert from 'node:assert/strict';
import { G2c, P2 } from '../../src/engine/cup-version.js';
import { mountHost } from '../../src/ui/custom-app.js';
import { createMountScope } from '../../src/ui/mount-scope.js';
import { mountSandboxTable } from '../../src/ui/sandbox-table.js';

class Element extends EventTarget {
  dataset = {};
  style = {};
  classList = { add() {} };
  nodes = new Map();
  querySelector(key) { return this.nodes.get(key) ?? null; }
  querySelectorAll() { return []; }
  append() {}
  remove() {}
  setAttribute() {}
  removeAttribute() {}
  toggleAttribute() {}
  getAttribute() { return null; }
  focus() {}
  close() { this.open = false; }
}

test('empty Sandbox discovery skips the coordinator, persisted refresh still opens it', async t => {
  const opens = [];
  const win = Object.assign(new Element(), {
    matchMedia: () => new Element(), localStorage: { getItem: () => null },
  });
  const doc = win.document = Object.assign(new Element(), { defaultView: win, documentElement: {},
    createElement: () => new Element(), createElementNS: () => new Element() });
  const indexedDB = { open(name) { opens.push(name); throw new Error('Coordinator unavailable'); } };
  for (const [name, value] of Object.entries({ window: win, document: doc, indexedDB })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  const scope = createMountScope();
  t.after(scope.abort);
  const root = Object.assign(new Element(), { ownerDocument: doc });
  for (const key of ['.bands', '.notice', '.inspector', '.save-conflict', '.worlds-sheet', '[data-testid="story-live"]']) {
    root.nodes.set(key, Object.assign(new Element(), { ownerDocument: doc }));
  }
  for (const id of ['try-deck', 'practice-encounter', 'build-route']) {
    root.querySelector('.bands').nodes.set('[data-control="play-' + id + '"]', new Element());
  }
  const route = { hash: '#sandbox', routeKey: 'custom#sandbox' };
  const host = await mountHost({ root, scope, route, navigate() {} });
  assert.deepEqual(opens, []);
  await host.refresh(route, { persisted: true });
  assert.deepEqual(opens, ['sgstory.save-coordinator']);
});

test('Pantheon table context follows the current Sandbox pool and locale', t => {
  const scope = createMountScope();
  t.after(scope.abort);
  let lang = 'en';
  const root = { ownerDocument: { defaultView: new EventTarget() } };
  const table = mountSandboxTable({ root, signal: scope.signal, locale: () => lang,
    mount: () => ({ cancel() {}, dispose() {} }) });
  scope.own(table.dispose);
  const state = { scene: { gameId: G2c }, pool: { normal: [], elite: [], event: [P2], boss: [] } };
  assert.equal(table.context(state).poolLine, 'Current pool · Normal 0 · Elite 0 · Event 1 · Boss 0');
  lang = 'zh';
  assert.equal(table.context(state).poolLine, '当前池 · 普通 0 · 精英 0 · 事件 1 · 首领 0');
});
