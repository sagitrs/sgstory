import test from 'node:test';
import assert from 'node:assert/strict';
import { createMountScope } from '../../src/ui/mount-scope.js';
import { createHostRouter } from '../../src/ui/host-router.js';
import { resolveHostRoute, isHostLink } from '../../src/ui/portal-routes.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const base = 'https://example.org/sgstory/';
const camp = 'worlds.html#camp';

class Element extends EventTarget {
  dataset = {};
  style = {};
  children = [];
  append(child) { this.children.push(child); }
  remove() { this.removed = true; }
  setAttribute() {}
  querySelectorAll() { return []; }
  querySelector() { return null; }
  getBoundingClientRect() {}
  focus(options) { this.focused = options; }
}

function fixture(path = camp, options = {}) {
  const win = new EventTarget(), document = win.document = new Element();
  document.documentElement = { lang: 'en' };
  document.body = new Element();
  document.activeElement = new Element();
  let root = new Element();
  document.getElementById = () => root;
  document.createElement = () => new Element();
  const replace = function (next) {
    assert.equal(this, root);
    assert.equal(this.inert, true);
    root = next;
    root.replaceWith = replace;
  };
  root.replaceWith = replace;
  const log = [], moves = [], stack = [{ href: 'https://outside.example/' }, { href: base + path }];
  let index = 1;
  const location = win.location = { href: stack[index].href, assign: url => moves.push(url) };
  const history = win.history = {
    get state() { return stack[index].state; },
    replaceState(state, _, href) { stack[index] = { state, href }; location.href = href; },
    pushState(state, _, href) { stack.length = ++index; this.replaceState(state, _, href); },
    back() { this.go(-1); },
    go(delta) {
      moves.push(delta);
      index += delta;
      location.href = stack[index].href;
      win.dispatchEvent(new Event('popstate'));
      win.dispatchEvent(new Event('hashchange'));
    },
  };
  const settings = { leave: true };
  const prepareHost = async mode => ({
    template: '', styles: [],
    async mount({ scope }) {
      log.push('mount ' + mode);
      scope.own(() => log.push('abort ' + mode));
      return {
        canLeave: () => settings.leave,
        safeForUpdate: () => true,
        snapshotUI: () => ({ focusKey: 'next', expandedKeys: ['bag'], scrollByPanel: { bag: 42 }, private: 1 }),
        refresh: route => log.push('refresh ' + route.hash),
        dispose: () => log.push('dispose ' + mode),
      };
    },
  });
  const router = createHostRouter({ window: win, prepareHost, ...options });
  return { prepare: prepareHost, win, history, location, stack, log, moves, settings, router, get root() { return root; } };
}

test('scope releases events, timers, RAF and disposers once, without cancelling a write', async () => {
  let calls = 0, disposed = 0, written = false;
  const scope = createMountScope(), target = new EventTarget();
  const fn = () => calls++;
  scope.listen(target, 'input', fn);
  target.dispatchEvent(new Event('input'));
  const write = Promise.resolve().then(() => { written = true; });
  scope.timeout(fn, 0);
  globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  try {
    scope.raf(fn);
    scope.own(() => disposed++);
    scope.abort();
    scope.abort();
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
  target.dispatchEvent(new Event('input'));
  await write;
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([scope.signal.aborted, calls, disposed, written], [true, 1, 1, true]);
});

test('only declared paths and fragments are intercepted at either deployment prefix', () => {
  for (const root of [base, new URL('/', base).href]) {
    const valid = path => isHostLink(resolveHostRoute(path, root));
    for (const path of ['worlds.html#portal/chronicle', 'worlds.html#portal/echo', 'custom.html#sandbox',
      'custom.html#portal/custom', 'tavern.html#receipt', 'tavern.html#table', camp + '/return/id/0']) assert.ok(valid(path));
    for (const suffix of ['-1', '01', '9007199254740992', '1/extra']) assert.ok(!valid(camp + '/return/id/' + suffix));
    assert.equal(resolveHostRoute('index.html', root).hash, '#start');
    assert.equal(resolveHostRoute('https://other.org/worlds.html', root), null);
  }
  assert.equal(resolveHostRoute('/worlds.html', base), null);
});

test('a late preparation cannot mount or push after a newer navigation', async () => {
  const slow = Promise.withResolvers();
  let signal;
  const f = fixture(camp, { prepareHost: async (mode, pin, token) => {
    if (mode === 'tavern') { signal = token; await slow.promise; }
    return f.prepare(mode);
  } });
  await f.router.start();
  const first = f.router.navigate('tavern.html');
  const seq = f.router.navSeq;
  await f.router.navigate('custom.html#sandbox');
  assert.ok(signal.aborted && f.router.navSeq > seq);
  slow.resolve();
  assert.equal(await first, false);
  assert.deepEqual(f.log, ['mount worlds', 'abort worlds', 'dispose worlds', 'mount custom']);
  assert.equal(f.stack.length, 3);
  assert.deepEqual(f.stack[1].state.scrollByPanel, { bag: 42 });
  assert.equal(f.stack[1].state.private, undefined);
  assert.notEqual(f.stack[1].state.routeKey, f.stack[2].state.routeKey);
});

test('denied push stays put and denied traversal restores the entry without another refresh', async () => {
  const f = fixture();
  await f.router.start();
  await f.router.navigate('worlds.html#portal/echo');
  f.settings.leave = false;
  assert.equal(await f.router.navigate('tavern.html'), false);
  f.history.back();
  assert.ok(f.root.inert);
  await tick();
  assert.deepEqual(f.moves, [-1, 1]);
  assert.equal(f.location.href, base + 'worlds.html#portal/echo');
  assert.equal(f.root.inert, false);
  assert.deepEqual(f.log, ['mount worlds', 'refresh #portal/echo']);
  f.settings.leave = true;
  f.history.back();
  await tick();
  f.history.go(1);
  await tick();
  assert.deepEqual(f.log.slice(2), ['refresh #camp', 'refresh #portal/echo']);
  assert.equal(f.stack.length, 3);
});

test('explicit Camp return uses only an immediate controlled Camp predecessor', async () => {
  const f = fixture('tavern.html');
  await f.router.start();
  await f.router.navigate(camp, { returnToCamp: true });
  assert.deepEqual(f.moves, []);
  await f.router.navigate('custom.html');
  await f.router.navigate(camp, { returnToCamp: true });
  await tick();
  assert.deepEqual(f.moves, [-1]);
  assert.equal(f.location.href, base + camp);
  await f.router.navigate('tavern.html');
  await f.router.navigate('custom.html');
  await f.router.navigate(camp, { returnToCamp: true });
  assert.deepEqual(f.moves, [-1]);
});

test('persisted pageshow verifies once before refreshing, disposal removes hooks', async () => {
  const f = fixture(camp, { reverify: () => f.log.push('verify') });
  await f.router.start();
  const show = persisted => f.win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  show(false);
  show(true);
  await tick();
  assert.deepEqual(f.log, ['mount worlds', 'verify', 'refresh #camp']);
  await f.router.dispose();
  show(true);
  assert.equal(f.log.at(-1), 'dispose worlds');
});

test('preparation failure keeps old host and focus and offers retry', async () => {
  const f = fixture(camp, { prepareHost: mode => {
    if (mode === 'custom') throw Error('offline');
    return f.prepare(mode);
  } });
  await f.router.start();
  const root = f.root;
  assert.equal(await f.router.navigate('custom.html'), false);
  assert.equal(f.root, root);
  assert.deepEqual(f.win.document.activeElement.focused, { preventScroll: true });
  assert.equal(f.win.document.body.children.at(-1).children[0].textContent, 'Retry');
  assert.deepEqual(f.log, ['mount worlds']);
  assert.equal(f.location.href, base + camp);
});

test('clicks preserve native alternatives and pin same-tab legacy crossings both ways', async () => {
  for (const [from, to] of [[camp, 'classic.html#play'], ['kiln.html', 'tavern.html#table']]) {
    const f = fixture(from, { pin: 'v1' });
    await f.router.start();
    const click = (href, opts) => {
      const e = Object.assign(new Event('click', { cancelable: true }), { button: 0, ...opts });
      f.win.document.closest = () => ({ href, hasAttribute: () => false, target: opts?.targetName });
      f.win.document.dispatchEvent(e);
      return e.defaultPrevented;
    };
    for (const opts of [{ ctrlKey: true }, { button: 1 }, { targetName: '_blank' }]) assert.ok(!click(base + to, opts));
    assert.ok(!click('https://other.org/classic.html'));
    assert.ok(!click(base + 'tavern.html#bad'));
    assert.ok(click(base + to));
    await tick();
    assert.deepEqual(f.moves, [base + 'r/v1/' + to]);
  }
});

test('mount canonicalization replaces once and callbacks from retired hosts are inert', async () => {
  let navigate;
  const f = fixture('worlds.html#start', { prepareHost: async mode => {
    const prepared = await f.prepare(mode);
    if (mode !== 'worlds') return prepared;
    return { ...prepared, mount: async args => {
      navigate = args.navigate;
      await navigate(camp, { replace: true });
      return prepared.mount(args);
    } };
  } });
  await f.router.start();
  assert.equal(f.location.href, base + camp);
  assert.equal(f.stack.length, 2);
  await f.router.navigate('tavern.html');
  assert.equal(await navigate(camp), false);
  assert.deepEqual(f.log, ['mount worlds', 'refresh #camp', 'abort worlds', 'dispose worlds', 'mount tavern']);
});

test('back during asynchronous handoff is applied once after the mount completes', async () => {
  const gate = Promise.withResolvers();
  const f = fixture(camp, { prepareHost: async mode => {
    const prepared = await f.prepare(mode);
    if (mode !== 'custom') return prepared;
    return { ...prepared, mount: async args => {
      await gate.promise;
      return prepared.mount(args);
    } };
  } });
  await f.router.start();
  const mounting = f.router.navigate('custom.html#sandbox');
  await tick();
  assert.equal(f.win.document.body.children.at(-1).textContent, 'Sandbox');
  assert.equal(await f.router.navigate('tavern.html'), false);
  f.history.back();
  gate.resolve();
  await mounting;
  await tick();
  assert.equal(f.router.route.href, base + camp);
  assert.deepEqual(f.log.filter(x => x.startsWith('mount')), ['mount worlds', 'mount custom', 'mount worlds']);
  assert.equal(f.stack.length, 3);
});

test('failed mount has a recoverable shell and return revalidates before remounting', async () => {
  const f = fixture(camp, {
    reverify: () => f.log.push('verify'),
    prepareHost: async mode => mode === 'custom'
      ? { template: '', mount: () => { throw Error('cannot open'); } }
      : f.prepare(mode),
  });
  await f.router.start();
  assert.equal(await f.router.navigate('custom.html'), false);
  const shell = f.win.document.body.children.at(-1);
  assert.deepEqual(shell.children.map(b => b.textContent), ['Retry', 'Return']);
  await shell.children[1].onclick();
  assert.deepEqual(f.log.slice(-2), ['verify', 'mount worlds']);
  assert.equal(f.location.href, base + camp);
});

test('pinned direct boot uses the deployment root and restores public UI on Camp return', async () => {
  const panel = new Element(), disclosure = new Element(), button = new Element();
  panel.dataset.panelKey = disclosure.dataset.expandKey = 'bag';
  button.dataset.control = 'next';
  const f = fixture('r/v1/' + camp, { pin: 'v1', base, prepareHost: async mode => {
    const prepared = await f.prepare(mode);
    const template = new Element();
    if (mode === 'worlds') template.querySelectorAll = selector =>
      selector.startsWith('details') ? [disclosure] : selector.includes('panel') ? [panel] : [button];
    return { ...prepared, template };
  } });
  await f.router.start();
  assert.equal(f.location.href, base + camp);
  assert.equal(f.history.state.pin, 'v1');
  await f.router.navigate('custom.html');
  await f.router.navigate(camp, { returnToCamp: true });
  await tick();
  assert.equal(panel.scrollTop, 42);
  assert.equal(disclosure.open, true);
  assert.deepEqual(button.focused, { preventScroll: true });
});

test('retry after failed traversal revisits the same entry without pushing', async () => {
  let offline = false;
  const f = fixture(camp, { prepareHost: mode => {
    if (offline) throw Error('offline');
    return f.prepare(mode);
  } });
  await f.router.start();
  const key = f.router.route.routeKey;
  await f.router.navigate('tavern.html');
  offline = true;
  f.history.back();
  await tick();
  assert.equal(f.location.href, base + 'tavern.html');
  offline = false;
  f.win.document.body.children.at(-1).children[0].onclick();
  await tick();
  assert.equal(f.router.route.routeKey, key);
  assert.deepEqual(f.moves, [-1, 1, -1]);
  assert.equal(f.stack.length, 3);
});
