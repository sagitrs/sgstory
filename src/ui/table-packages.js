// Table keys only. The host adds its own entry chain to the same transaction.
export const CINEMA_PACKAGE_KEY = 'table-cup-cinema';
const hosts = Object.freeze(['story', 'sandbox', 'tavern']);
const entry = (gameId, root, optional = []) => Object.freeze({
  gameId, hosts, root, optional: Object.freeze(optional),
});
export const TABLE_PACKAGES = Object.freeze({
  'table-forge-overheat': entry('forge-overheat/1', 'src/ui/forge-stage.js'),
  'table-dig-v1': entry('dwarven-vein-dig/1', 'src/ui/dwarven-dig-view.js'),
  'table-dwarven-vein-dig': entry('dwarven-vein-dig/2', 'src/ui/dig-stage.js'),
  'table-cup-v1': entry('kiln-cup-duel/1', 'src/ui/kiln-cup-view.js'),
  'table-kiln-cup-duel': entry('kiln-cup-duel/2', 'src/ui/pantheon-cup-view.js', [CINEMA_PACKAGE_KEY]),
  [CINEMA_PACKAGE_KEY]: entry('kiln-cup-duel/2', 'src/ui/table-cinema.js'),
});
export const TABLE_PACKAGE_KEYS = Object.freeze(Object.keys(TABLE_PACKAGES));
const baseKeys = TABLE_PACKAGE_KEYS.filter(key => key !== CINEMA_PACKAGE_KEY);

export function tablePackageForGame(gameId) {
  const key = baseKeys.find(key => TABLE_PACKAGES[key].gameId === gameId);
  if (!key) throw new TypeError('Unknown table game');
  return key;
}

export function optionalTablePackagesForGame(gameId) {
  return gameId === TABLE_PACKAGES[CINEMA_PACKAGE_KEY].gameId ? [CINEMA_PACKAGE_KEY] : [];
}

function minimum(gameIds) {
  const keys = new Set(gameIds.map(tablePackageForGame));
  return baseKeys.filter(key => keys.has(key));
}

// Hosts supply verified public projections, including any additional reachable
// branches and an active game through claim. A resumed Dig 1 keeps its old UI.
export function storyRunPackages({ schema, rules, cupGameId, floor, activeGameId, reachableGameIds = [] }) {
  const games = [...reachableGameIds];
  if (activeGameId != null) games.push(activeGameId);
  if (floor === 21 || floor === 'tower:21') {
    const current = schema === 'worlds/10' && rules === 'arc/2';
    const legacy = (schema === 'worlds/9' && rules === 'arc/1') ||
      (schema === 'worlds/8' && rules === 'traveler-jobs/1');
    const cup = legacy && cupGameId == null ? 'kiln-cup-duel/1' : current && cupGameId;
    if (!['kiln-cup-duel/1', 'kiln-cup-duel/2'].includes(cup)) throw new TypeError('Invalid story cup');
    games.push(cup);
  }
  if (floor === 22 || floor === 'tower:22') {
    if (!games.includes('dwarven-vein-dig/1')) games.push('dwarven-vein-dig/2');
  }
  if (floor === 23 || floor === 'tower:23') games.push('forge-overheat/1');
  return minimum(games);
}

const printingGames = new Map(baseKeys.map(key => {
  const { gameId } = TABLE_PACKAGES[key];
  return ['minigame/' + gameId.replace('/', '/v'), gameId];
}));

export function sandboxRunPackages({ schema, pool, activeGameId }) {
  const games = [];
  if (activeGameId != null) games.push(activeGameId);
  for (const id of pool.event) {
    if (!id.startsWith('minigame/')) continue;
    const gameId = printingGames.get(id);
    if (!gameId || (gameId === 'kiln-cup-duel/2' && !['custom/5', 'custom/6'].includes(schema))) {
      throw new TypeError('Invalid sandbox table printing');
    }
    games.push(gameId);
  }
  return minimum(games);
}

export function tavernTablePackages({ activeGameId, requestedGameId, includeCinema = false } = {}) {
  const keys = minimum([activeGameId, requestedGameId].filter(id => id != null));
  if (includeCinema === true && keys.includes('table-kiln-cup-duel')) keys.push(CINEMA_PACKAGE_KEY);
  return keys;
}
