import assert from 'node:assert/strict';
import { TABLE_PACKAGES as runtime, TABLE_PACKAGE_KEYS as runtimeKeys } from '../../src/ui/table-packages.js';

const hosts = ['story', 'sandbox', 'tavern'];
export const TABLE_PACKAGES = {
  'table-forge-overheat': { gameId: 'forge-overheat/1', hosts, root: 'src/ui/forge-stage.js', optional: [] },
  'table-dig-v1': { gameId: 'dwarven-vein-dig/1', hosts, root: 'src/ui/dwarven-dig-view.js', optional: [] },
  'table-dwarven-vein-dig': { gameId: 'dwarven-vein-dig/2', hosts, root: 'src/ui/dig-stage.js', optional: [] },
  'table-cup-v1': { gameId: 'kiln-cup-duel/1', hosts, root: 'src/ui/kiln-cup-view.js', optional: [] },
  'table-kiln-cup-duel': { gameId: 'kiln-cup-duel/2', hosts, root: 'src/ui/pantheon-cup-view.js',
    optional: ['table-cup-cinema'] },
  'table-cup-cinema': { gameId: 'kiln-cup-duel/2', hosts, root: 'src/ui/table-cinema.js', optional: [] },
};
export const TABLE_PACKAGE_KEYS = Object.keys(TABLE_PACKAGES);
assert.deepEqual(runtimeKeys, TABLE_PACKAGE_KEYS);
assert.deepEqual(runtime, TABLE_PACKAGES);
