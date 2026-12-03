import assert from 'node:assert/strict';
import { SAVE_KEY } from '../../src/ui/storage.js';

export const control = id => `[data-control="${id}"]`;
export const setting = id => `[data-setting="${id}"]`;
export const card = id => `.hand [data-card-id="${id}"]`;
export const target = id => `.stage [data-target-id="${id}"]`;
export const terminal = state => ['victory', 'defeat'].includes(state.phase);
export const dimensions = (browser, width, height) => browser.command('Emulation.setDeviceMetricsOverride', {
  width, height, deviceScaleFactor: 1, mobile: true,
});

export async function rcInput(browser, { record = () => {} } = {}) {
  const { command, evaluate, until, on } = browser;
  let commits = 0;
  // Passive observation. In the organic suite even this counter is external
  // to the page; there is no monkeypatch of storage, app code or RNG.
  for (const method of ['domStorageItemAdded', 'domStorageItemUpdated']) {
    on(`DOMStorage.${method}`, ({ key, storageId }) => { if (key === SAVE_KEY && storageId.isLocalStorage) commits++; });
  }
  await command('DOMStorage.enable');
  const read = async () => {
    const { raw, phase } = await evaluate(key => ({ raw: localStorage.getItem(key), phase: document.querySelector('.bands')?.dataset.phase }), SAVE_KEY);
    assert.ok(raw, 'no durable run');
    const envelope = JSON.parse(raw);
    const state = JSON.parse(envelope.snapshot);
    assert.equal(phase, state.phase, 'rendered and saved phase disagree');
    return { raw, envelope, state };
  };
  const phase = expected => until(phase => document.querySelector('.bands')?.dataset.phase === phase &&
    !document.querySelector('#game[data-save-pending]'), expected);
  const present = selector => evaluate(selector => !!document.querySelector(selector), selector);
  const point = async (selector, { hit = true } = {}) => evaluate((selector, hit) => {
    const el = document.querySelector(selector);
    if (!el || el.closest('[hidden]')) throw new Error(`Missing/hidden control: ${selector}`);
    const r = el.getBoundingClientRect(), x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
    if (hit && !el.contains(document.elementFromPoint(x, y))) {
      throw new Error(`Covered/offscreen control: ${selector} (${x}, ${y}) by ${document.elementFromPoint(x, y)?.outerHTML.slice(0, 160)}`);
    }
    return { x, y };
  }, selector, hit);
  const pointer = async (device, type, point, extra = {}) => {
    record({ device, type, point, ...extra });
    if (device === 'touch') {
      const touchPoints = ['up', 'cancel'].includes(type) ? [] : [{ ...point, id: 1 }, ...(extra.contacts ?? [])];
      return command('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd', cancel: 'touchCancel' }[type], touchPoints });
    }
    const move = type === 'move';
    return command('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type],
      ...point, button: 'left', buttons: type === 'up' ? 0 : 1, ...(move ? {} : { clickCount: extra.clickCount ?? 1 }) });
  };
  const tapAt = async (p, device = 'touch', extra) => {
    await pointer(device, 'down', p, extra);
    await pointer(device, 'up', p, extra);
  };
  const tap = async (selector, device) => tapAt(await point(selector), device);
  const checked = async (count, fn, label) => {
    const before = commits;
    await fn();
    await browser.settled(); // Includes the asynchronous IDB commit and UI publication.
    const { notice, conflicts } = await evaluate(() => ({ notice: document.querySelector('.notice')?.textContent,
      conflicts: !!document.querySelector('.save-conflict[open]') }));
    const observed = commits - before;
    assert.equal(observed, count, `${label}: durable command count`);
    assert.equal(notice, '', `${label}: in-app notice`);
    assert.equal(conflicts, false, `${label}: save conflict`);
    return observed;
  };
  const reboot = async expected => {
    const before = await read();
    const { frameTree } = await command('Page.getFrameTree');
    const { frame } = frameTree;
    await command('Page.reload');
    for (let i = 0; ; i++) {
      const next = (await command('Page.getFrameTree')).frameTree.frame;
      if (next.loaderId !== frame.loaderId) break;
      assert.ok(i < 120, 'CDP did not observe a real reload');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await phase(expected ?? before.state.phase);
    const after = await read();
    assert.equal(after.raw, before.raw, 'reload changed the durable run/feedback envelope');
    return after;
  };
  return { read, phase, present, point, pointer, tapAt, tap, checked, reboot };
}
