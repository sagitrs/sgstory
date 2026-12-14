import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as build from '../../tools/experience/table-packages.mjs';
import { ENTRIES, getSourceInventory, MODES, ROOT, TABLES } from '../../tools/experience/sources.mjs';
import { CINEMA_PACKAGE_KEY, TABLE_PACKAGE_KEYS, TABLE_PACKAGES, optionalTablePackagesForGame,
  sandboxRunPackages, storyRunPackages, tablePackageForGame, tavernTablePackages } from '../../src/ui/table-packages.js';

// Locked C4 entries, independent of either registry and portable to a clean checkout.
const forge = 'table-forge-overheat', dig1 = 'table-dig-v1', dig2 = 'table-dwarven-vein-dig';
const cup1 = 'table-cup-v1', cup2 = 'table-kiln-cup-duel', cinema = 'table-cup-cinema';
const keys = [forge, dig1, dig2, cup1, cup2, cinema];
const hosts = ['story', 'sandbox', 'tavern'];
const expected = {
  [forge]: { gameId: 'forge-overheat/1', hosts, root: 'src/ui/forge-stage.js', optional: [] },
  [dig1]: { gameId: 'dwarven-vein-dig/1', hosts, root: 'src/ui/dwarven-dig-view.js', optional: [] },
  [dig2]: { gameId: 'dwarven-vein-dig/2', hosts, root: 'src/ui/dig-stage.js', optional: [] },
  [cup1]: { gameId: 'kiln-cup-duel/1', hosts, root: 'src/ui/kiln-cup-view.js', optional: [] },
  [cup2]: { gameId: 'kiln-cup-duel/2', hosts, root: 'src/ui/pantheon-cup-view.js', optional: [cinema] },
  [cinema]: { gameId: 'kiln-cup-duel/2', hosts, root: 'src/ui/table-cinema.js', optional: [] },
};

test('C4 has six exact roots, five minimum packages and three current tavern tables', () => {
  const data = getSourceInventory();
  assert.deepEqual(Object.keys(TABLES), [forge, cup2, dig2]);
  assert.equal(MODES.length, 18);
  assert.deepEqual(MODES, [...ENTRIES, ...Object.keys(data.packages)]);
  assert.deepEqual(MODES.filter(key => key.startsWith('table-')), keys);
  assert.deepEqual(build.TABLE_PACKAGE_KEYS, keys);
  assert.deepEqual(TABLE_PACKAGE_KEYS, keys);
  assert.equal(CINEMA_PACKAGE_KEY, cinema);
  for (const catalog of [build.TABLE_PACKAGES, TABLE_PACKAGES, data.tablePackages]) {
    assert.deepEqual(catalog, expected);
  }
  for (const [key, { gameId, root, optional }] of Object.entries(expected)) {
    assert.deepEqual(data.packages[key], optional.length ? { script: root, critical: [], optional } : root);
    assert(data.dynamicImports.includes(root));
    assert.equal(tablePackageForGame(gameId), key === cinema ? cup2 : key);
    assert.deepEqual(optionalTablePackagesForGame(gameId), key === cinema ? [cinema] : optional);
  }
  for (const id of ['constructor', 'table-unknown', cinema, 'kiln-cup-duel/3', null]) {
    assert.throws(() => tablePackageForGame(id), /Unknown table/);
    assert.deepEqual(optionalTablePackagesForGame(id), []);
    assert.throws(() => storyRunPackages({ reachableGameIds: [id] }), /Unknown table/);
  }
});

test('C4 declares direct package boundaries and limits cinema permissions', () => {
  const data = getSourceInventory();
  for (const page of ['index', 'worlds', 'custom', 'tavern']) {
    assert.deepEqual(data.phases[page].filter(key => key.startsWith('table-')), keys);
  }
  for (const page of ['classic', 'kiln']) assert.deepEqual(data.phases[page], []);
  for (const key of ['story-quick', 'story-current', 'sandbox-editor', 'tavern-lobby']) {
    assert.deepEqual(data.packages[key].optional, keys);
  }
  assert.deepEqual(data.packages['story-legacy'].optional, [forge, dig1, dig2, cup1]);
  const art = data.assets.filter(asset => asset.path.startsWith('assets/art/pantheon/'));
  assert.equal(art.length, 22);
  for (const asset of art) assert.deepEqual(asset.modes,
    [cup2, cinema, 'sandbox-editor', 'story-quick', 'story-current', 'story-legacy']);
  for (const name of ['story-cup', 'story-table', 'sandbox-table']) {
    const path = 'src/ui/' + name + '.js';
    assert.equal(data.dynamicImports.includes(path), existsSync(join(ROOT, path)));
  }
  for (const name of ['art', 'fx', 'audio']) assert(!data.dynamicImports.includes('src/ui/pantheon-' + name + '.js'));
});

test('only the literal minigame header can import four nonempty dependency-free styles', t => {
  const root = mkdtempSync(join(tmpdir(), 'e5-css-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['assets', 'src', 'manifest.webmanifest', ...ENTRIES.map(key => key + '.html')]) {
    cpSync(join(ROOT, name), join(root, name), { recursive: true });
  }
  const names = ['forge-stage', 'dig-stage', 'cup-cues', 'deployment'];
  const paths = names.map(name => 'src/ui/styles/' + name + '.css');
  const header = names.map(name => `@import './${name}.css';`).join('\n');
  const data = getSourceInventory(root);
  assert.deepEqual(data.cssImports, paths);
  assert.equal(data.css.length, 13);
  assert(paths.every(path => !data.css.includes(path)));
  const main = 'src/ui/styles/minigame.css';
  assert(readFileSync(join(root, main), 'utf8').startsWith(header));
  function reject(path, contents) {
    const file = join(root, path);
    const original = readFileSync(file);
    if (contents == null) rmSync(file);
    else writeFileSync(file, contents);
    assert.throws(() => getSourceInventory(root), /CSS|ENOENT/);
    writeFileSync(file, original);
  }
  const extra = join(root, 'src/ui/styles/unregistered.css');
  writeFileSync(extra, "@import './forge-stage.css';");
  assert.throws(() => getSourceInventory(root), /unregistered CSS/);
  rmSync(extra);
  reject(main, 'body{}\n' + header);
  reject(main, header.split('\n').reverse().join('\n') + '\nbody{}');
  reject(main, header + "\n@import './other.css';");
  reject('src/ui/styles/main.css', "@import './forge-stage.css';");
  reject('src/ui/styles/main.css', 'body{background:url(./unknown.webp)}');
  for (const path of paths) {
    reject(path, null);
    reject(path, '');
    reject(path, "@IMPORT './deployment.css';");
    reject(path, 'a{background:url("https://example.org/a")}');
    reject(path, String.raw`a{background:u\72 l(./unknown.webp)}`);
  }
});

test('Story combines floor, reachable and active tables through claim', () => {
  const current = { schema: 'worlds/10', rules: 'arc/2', floor: 21, cupGameId: 'kiln-cup-duel/2' };
  assert.deepEqual(storyRunPackages(current), [cup2]);
  assert.deepEqual(storyRunPackages({ ...current, cupGameId: 'kiln-cup-duel/1' }), [cup1]);
  assert.deepEqual(storyRunPackages({ schema: 'worlds/9', rules: 'arc/1', floor: 'tower:21' }), [cup1]);
  assert.throws(() => storyRunPackages({ ...current, cupGameId: null }));
  assert.deepEqual(storyRunPackages({ floor: 22 }), [dig2]);
  assert.deepEqual(storyRunPackages({ floor: 22, activeGameId: 'dwarven-vein-dig/1' }), [dig1]);
  assert.deepEqual(storyRunPackages({ floor: 23 }), [forge]);
  assert.deepEqual(storyRunPackages({ floor: 20 }), []);
  assert.deepEqual(storyRunPackages({ ...current, activeGameId: 'forge-overheat/1',
    reachableGameIds: ['dwarven-vein-dig/2', current.cupGameId] }), [forge, dig2, cup2]);
});

test('Sandbox uses public printing IDs and retains active tables without cinema', () => {
  const run = (schema, event, activeGameId) => sandboxRunPackages({ schema, pool: { event }, activeGameId });
  assert.deepEqual(run('custom/6', ['event/other']), []);
  assert.deepEqual(run('custom/3', ['minigame/kiln-cup-duel/v1', 'minigame/dwarven-vein-dig/v1']), [dig1, cup1]);
  assert.deepEqual(run('custom/5', ['minigame/kiln-cup-duel/v2', 'minigame/dwarven-vein-dig/v2'],
    'forge-overheat/1'), [forge, dig2, cup2]);
  assert.throws(() => run('custom/4', ['minigame/kiln-cup-duel/v2']));
  assert.throws(() => run('custom/6', ['minigame/unknown/v1']));
});

test('Tavern lobby grants no table and cinema requires explicit Cup 2 selection', () => {
  assert.deepEqual(tavernTablePackages(), []);
  const activeGameId = 'kiln-cup-duel/2';
  assert.deepEqual(tavernTablePackages({ activeGameId, requestedGameId: activeGameId }), [cup2]);
  assert.deepEqual(tavernTablePackages({ activeGameId, requestedGameId: 'forge-overheat/1',
    includeCinema: true }), [forge, cup2, cinema]);
  assert.deepEqual(tavernTablePackages({ requestedGameId: 'kiln-cup-duel/1', includeCinema: true }), [cup1]);
  assert.throws(() => tavernTablePackages({ requestedGameId: cinema }));
});
