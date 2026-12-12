import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';

const init = { campaignId: 'arc-fixture', seed: 0, initialJobId: 'warrior', start: 'quick',
  loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } };

export async function smoke({ browser, baseURL, outDir, api }) {
  const url = new URL('assets/icon.svg', baseURL).href;
  const command = api ? api.quoteArc(api.createArc(init), { type: 'END_TURN' }).command :
    { type: 'END_TURN', revision: 0, campaignId: init.campaignId };
  assert.ok(command);
  const pages = [await browser.newPage(), await browser.newPage()];
  try {
    for (const [index, page] of pages.entries()) {
      // Use a passive same-origin document so no Story controller also opens the slot.
      await page.command('Fetch.enable', { patterns: [{ urlPattern: '*/favicon.ico' }] });
      page.on('Fetch.requestPaused', ({ requestId }) => page.command('Fetch.fulfillRequest', { requestId, responseCode: 204 }));
      await page.command('Page.navigate', { url });
      await page.until(href => location.href === href && document.readyState === 'complete', url);
      const revision = await page.evaluate(async (first, init, real) => {
        const { createArcStore } = await import('../src/ui/arc-storage.js');
        const { WORLDS_SAVE_KEY: key } = await import('../src/ui/worlds-storage.js');
        const { waitForSaveTurn } = await import('../src/ui/storage.js');
        const engine = real ? await import('../src/engine/arc-run.js') : {
          createArc: init => ({ ...init, revision: 0 }),
          stepArc(state, cmd, record) {
            if (cmd.revision !== state.revision || cmd.type !== 'END_TURN') throw new Error('wrong turn');
            record?.({ kind: 'turn' });
            return { state: { ...state, revision: state.revision + 1 },
              receipts: [{ source: 'tower', kind: 'turn', data: {} }] };
          },
        };
        const store = createArcStore(localStorage, engine);
        const { generation } = await waitForSaveTurn(key, { requireCoordinator: true });
        const session = await store.open({ raw: localStorage.getItem(key), generation });
        if (first && (await session.start(init, { replace: false })).status !== 'saved') throw new Error('start failed');
        window.fixture = { session, read: () => store.inspect(localStorage.getItem(key)).state.revision };
        addEventListener('pageshow', event => { window.fixture.restored = event.persisted; });
        return session.state.revision;
      }, index === 0, init, !!api);
      assert.equal(revision, 0);
    }

    const race = await Promise.all(pages.map(page => page.evaluate(async cmd => {
      const { status, receipts, facts } = await window.fixture.session.commit(cmd);
      return { status, receipts: receipts.length, facts: facts.length };
    }, command)));
    assert.deepEqual(race.map(r => r.status).sort(), ['saved', 'stale']);
    assert.deepEqual(race.find(r => r.status === 'stale'), { status: 'stale', receipts: 0, facts: 0 });
    if (!api) assert.deepEqual(race.find(r => r.status === 'saved'), { status: 'saved', receipts: 1, facts: 1 });
    const winner = pages[race.findIndex(r => r.status === 'saved')];
    for (const page of pages) assert.equal(await page.evaluate(() => window.fixture.read()), 1);

    await winner.command('Page.bringToFront');
    await winner.command('Page.navigate', { url: new URL('icon.svg?away', url).href });
    await winner.until(() => location.search === '?away' && document.readyState === 'complete');
    await winner.evaluate(() => history.back());
    await winner.until(() => window.fixture?.restored === true);
    const restored = await winner.evaluate(async cmd => {
      const { session, read } = window.fixture;
      const { status, receipts, facts } = await session.commit({ ...cmd, revision: 1 });
      return { status, receipts, facts, revision: read() };
    }, command);
    assert.deepEqual(restored, { status: 'stale', receipts: [], facts: [], revision: 1 });
    for (const page of pages) assert.deepEqual(page.errors, []);
    const report = { race, bfcache: restored };
    if (outDir) {
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'arc-slot.json'), JSON.stringify(report, null, 2));
    }
    return report;
  } finally { await Promise.all(pages.map(p => p.closePage())); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = await portalOrigin({ cacheControl: 'public, max-age=60' });
  let browser;
  try {
    browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
    console.log(await smoke({ browser, baseURL: origin.url, outDir: process.env.OUT }));
  } finally {
    await browser?.close();
    await origin.close();
  }
}
