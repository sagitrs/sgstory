import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function configure(p, sample) {
  const { width, height } = sample;
  const { windowId } = await p.command('Browser.getWindowForTarget');
  // Keep wheel events inside the backing surface even after desktop rotation.
  await p.command('Browser.setWindowBounds', { windowId,
    bounds: { width: Math.max(width, 1280) + 120, height: Math.max(height, 844) + 120 } });
  await p.command('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  p.sample = sample;
  return p;
}

export async function withHidden(p, peer, action) {
  await p.command('Page.bringToFront');
  await p.until(() => !document.hidden);
  const { windowId } = await p.command('Browser.getWindowForTarget');
  const other = await peer.command('Browser.getWindowForTarget');
  const state = windowState => p.command('Browser.setWindowBounds', { windowId, bounds: { windowState } });
  await peer.command('Page.bringToFront');
  try {
    if (other.windowId !== windowId) await state('minimized');
    await p.until(() => document.hidden);
    return await action();
  } finally {
    if (other.windowId !== windowId) await state('normal');
    await p.command('Page.bringToFront');
    await p.until(() => !document.hidden);
  }
}

export const slowNetwork = p => p.command('Network.emulateNetworkConditions', {
  offline: false, latency: 80, downloadThroughput: 625000, uploadThroughput: 180000,
});

export function stats(samples) {
  assert.ok(samples.length && samples.every(Number.isFinite), 'expected finite cold samples');
  const values = [...samples].sort((a, b) => a - b);
  const n = values.length;
  return { p50: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    p95: values[Math.ceil(n * .95) - 1], max: values.at(-1) };
}

export async function geometry(p, selector, { allowScroll = false } = {}) {
  const data = await p.evaluate((selector, allowScroll) => {
    const rects = [], hits = [], clip = [], scroll = [], errors = [], seen = new Set();
    for (const e of document.querySelectorAll(selector)) {
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = e.getBoundingClientRect();
      const id = e.id || e.dataset.control || e.dataset.arcAction || e.innerText;
      rects.push({ id, ...r.toJSON() });
      let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
      for (let n = e.parentElement; n; n = n.parentElement) {
        const s = getComputedStyle(n), b = n.getBoundingClientRect();
        if (!seen.has(n)) {
          seen.add(n);
          const item = [n.id || n.tagName, n.scrollLeft, n.scrollTop, n.clientWidth, n.scrollWidth];
          scroll.push(item);
          if ((!allowScroll && (n.scrollTop || n.scrollLeft)) || (n.clientWidth && n.scrollWidth > n.clientWidth))
            errors.push(['scroll', item]);
        }
        if (s.overflowX !== 'visible') {
          left = Math.max(left, b.left + n.clientLeft);
          right = Math.min(right, b.left + n.clientLeft + n.clientWidth);
        }
        if (s.overflowY !== 'visible') {
          top = Math.max(top, b.top + n.clientTop);
          bottom = Math.min(bottom, b.top + n.clientTop + n.clientHeight);
        }
      }
      clip.push({ id, left, top, right, bottom });
      if (r.left < left || r.right > right || r.top < top || r.bottom > bottom)
        errors.push(['clip', id, r.toJSON(), clip.at(-1)]);
      const points = [r.left + r.width / 2, r.left + 3, r.right - 3].flatMap(x =>
        [r.top + r.height / 2, r.top + 3, r.bottom - 3].map(y =>
          ({ x, y, hit: e.contains(document.elementFromPoint(x, y)) })));
      hits.push({ id, points });
      if (r.width < 44 || r.height < 44 || points.some(pt => !pt.hit)) errors.push(['target', id, points]);
    }
    return { rects, hits, clip, scroll, errors, focus: document.activeElement.outerHTML.split('>')[0] };
  }, selector, allowScroll);
  assert.ok(data.rects.length, 'No visible target ' + selector);
  assert.deepEqual(data.errors, []);
  return data;
}

export async function press(p, selector, { desktop = p.sample.width >= 600, cancel = false,
  group = selector, index = 0, hold, allowScroll = false } = {}) {
  const { hits } = await geometry(p, selector, { allowScroll });
  const { x, y } = hits[index].points[0];
  const mouse = (type, buttons, point = { x, y }) => p.command('Input.dispatchMouseEvent',
    { type, ...point, button: 'left', buttons, clickCount: 1 });
  const touch = (type, touchPoints = []) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  if (desktop) await mouse('mouseMoved', 0);
  const boxes = frames => p.evaluate(async (group, frames) => {
    const read = () => Array.from(document.querySelectorAll(group), e => {
      const { x, y, width, height } = e.getBoundingClientRect();
      return [x, y, width, height];
    });
    const samples = [read()];
    while (frames--) {
      await new Promise(requestAnimationFrame);
      samples.push(read());
    }
    return samples;
  }, group === selector ? selector : selector + ', ' + group, frames);
  const [before] = await boxes(0);
  assert.ok(before.length);
  await (desktop ? mouse('mousePressed', 1) : touch('touchStart', [{ x, y }]));
  let passed = false;
  try {
    const frames = await boxes(2);
    if (hold) await hold();
    frames.push(...await boxes(0));
    for (const frame of frames) assert.deepEqual(frame, before, 'pressed control moved ' + selector);
    passed = true;
    return { x, y, before, frames };
  } finally {
    const abort = cancel || !passed;
    if (desktop) {
      const end = abort ? { x: -1, y: p.sample.height + 1 } : { x, y };
      if (abort) await mouse('mouseMoved', 1, end);
      await mouse('mouseReleased', 0, end);
    } else await touch(abort ? 'touchCancel' : 'touchEnd');
  }
}

export const V6 = ['zh-CN', 'en'].flatMap(locale => [[360, 640], [390, 844], [1280, 800]]
  .map(([width, height]) => ({ locale, width, height })));
const ids = ['01-camp-empty', '02-camp-resume', '03-camp-return', '04-sandbox-lanes', '05-classic-entry',
  '06-kiln-first', '07-fight-context', '08-update-ready', '09-offline-ready', '10-offline-missing'];
const owners = ['E4.1/5', 'E4.1', 'E4.1', 'E4.2', 'E4.3', 'E4.3', 'E4.4', 'E4.7', 'E4.8', 'E4.8'];
export const frames = V6.flatMap(v => ids.map((id, i) => ({ ...v, id, owner: owners[i] })));
const size = v => v.width + 'x' + v.height;
export const imagePath = (sha, v) => join(sha, 'E4', v.locale, size(v), v.id + '.png');
export const candidatePNGs = frames.map(v => imagePath('<sha>', v));
export const indexFields = `id owner sha256 candidateSha tree buildId nextBuildId chrome font dpr prefix locale size
  seed seedType fixture steps pace frameMs text clip rects hits scroll focus before after reads writes network audio revision`.split(/\s+/);

// Called serially. Keep completed rows on disk even when a later case fails.
export function evidence({ out, candidateSha, tree, buildId, nextBuildId }) {
  assert.match(candidateSha, /^[0-9a-f]{40}$/);
  const records = [];
  async function capture(p, v, meta) {
    const file = imagePath(candidateSha, v);
    assert.ok(candidatePNGs.includes(imagePath('<sha>', v)), file);
    assert.equal(v.owner, owners[ids.indexOf(v.id)]);
    const update = v.id === ids[7];
    assert.ok(buildId && (!update || (nextBuildId && nextBuildId !== buildId)));
    assert.equal(meta.buildId, buildId, 'observed document pin');
    if (update) assert.equal(meta.nextBuildId, nextBuildId, 'observed ready target');
    const { product } = await p.command('Browser.getVersion');
    assert.match(product, /Chrome\/144\./);
    const viewport = await p.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.documentElement.lang]);
    assert.deepEqual(viewport, [v.width, v.height, 1, v.locale]);
    const { data } = await p.command('Page.captureScreenshot', { format: 'png' });
    const png = Buffer.from(data, 'base64');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [v.width, v.height]);
    const sha256 = createHash('sha256').update(png).digest('hex');
    assert.ok(!records.some(r => r.sha256 === sha256), 'duplicate PNG ' + file);
    const fields = { ...meta, id: v.id, owner: v.owner, sha256, candidateSha, tree, buildId,
      nextBuildId: update ? nextBuildId : null, chrome: product, dpr: 1, locale: v.locale, size: size(v) };
    // Snapshot mutable network/storage ledgers at this frame.
    const row = JSON.parse(JSON.stringify(Object.fromEntries(indexFields.map(key => [key, fields[key]]))));
    for (const key of indexFields) assert.notEqual(row[key], undefined, 'Missing evidence: ' + key);
    assert.ok(['/', '/sgstory/'].includes(row.prefix));
    const dir = dirname(join(out, file));
    await mkdir(dir, { recursive: true });
    await writeFile(join(out, file), png, { flag: 'wx' });
    records.push(row);
    const local = records.filter(r => r.locale === row.locale && r.size === row.size);
    await writeFile(join(dir, 'index.json'), JSON.stringify(local, null, 2) + '\n');
    return row;
  }
  return { records, capture };
}
