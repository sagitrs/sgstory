// Independent of the catalog and UI. Target pairs are in duel, delivery order.
const pair = (en, zh) => ({ en, 'zh-CN': zh });
const kiln = pair(['Piston Colossus', 'Crown Anvil'], ['活塞巨像', '王冠铁砧']);
const marsh = pair(['Sovereign of Shards', 'Prism Socket'], ['碎晶君主', '棱晶槽']);
export const cinder = pair('Cinder Kiln', '灰烬熔炉');
const glass = pair('Glass Marsh', '碎晶沼泽');
const mouth = pair('Kiln Mouth', '炉口');
const belly = pair('Kiln Belly', '炉腹');
const crown = pair('Kiln Crown', '炉冠');

function original(pack, title, targets = kiln) {
  const boss = targets === kiln ? 'piston-colossus-fight' : 'sovereign-of-shards-fight';
  return { id: `era/${pack}/boss/${boss}`, preset: pack, pack, depth: null, title, targets,
    variant: 'original', packCodes: [pack.toUpperCase()], site: targets === kiln ? cinder : glass };
}
function tower(route, pack, depth, site) {
  const preset = `kiln:${route}`;
  return { id: `tower/${preset}/boss/piston-colossus-fight/depth`, preset, pack, depth, site,
    variant: 'depth', targets: kiln,
    packCodes: { 21: ['F21-3'], 22: ['F21-2', 'F21-4'], 23: ['F21-1', 'F21-5'] }[depth] };
}
function late(pack, boss, depth, site, targets) {
  return { id: `tower/${pack}/boss/${boss}/base`, preset: pack, pack, depth, site, targets,
    variant: 'base', packCodes: [`F${depth}`] };
}

export const profiles = [
  original('f21-1', pair('Year 20', '第20年')),
  original('f21-2', pair('Year 10', '第10年')),
  original('f21-3', pair('Year 0', '第0年')),
  original('f21-4', pair('Rebel Supply Route I', '叛军补给线 I')),
  original('f21-5', pair('Rebel Supply Route II', '叛军补给线 II')),
  ...['f22-1', 'f22-2', 'f22-3', 'f22-4', 'f22-5'].map(pack =>
    original(pack, pair('Contested', '争夺中'), marsh)),
  tower('year0', 'f21-3', 21, mouth),
  tower('year10', 'f21-2', 22, belly),
  tower('year20', 'f21-1', 23, crown),
  tower('rebel1', 'f21-4', 22, belly),
  tower('rebel2', 'f21-5', 23, crown),
  late('act2:f24', 'root-weir', 24, pair('Tide-Root Crossing', '潮根渡'),
    pair(['Varna of the Weir', 'Weir Intake'], ['守堰人瓦尔娜', '堰口'])),
  late('act2:f25', 'inverted-lock', 25, pair('Inverted Canopy', '倒悬林'),
    pair(['Orrun of the Counterweight', 'Canopy Cradle'], ['执重人奥伦', '林冠吊篮'])),
  late('act2:f26', 'tide-ledger', 26, pair('Dreamtide Well', '梦潮井'),
    pair(['Neris, Keeper of the Two Ledgers', 'Ledger Basin'], ['双账守人涅里斯', '合账池'])),
  late('act3:f27', 'stitch-line', 27, pair('Stitched-Banner Bridge', '缝旗桥'),
    pair(['Dawn Capstan', 'Bridge Bell Seat'], ['晨更绞盘', '桥钟座'])),
  late('act3:f28', 'relief-portcullis', 28, pair('Relief-Guard Keep', '换岗城'),
    pair(['Takeover Sentinel', 'Keep Bell Seat'], ['接岗哨机', '城钟座'])),
  late('act3:f29', 'bell-yoke', 29, pair('Final Belfry', '末钟楼'),
    pair(['Bell Arbiter', 'Final Bell Seat'], ['司钟衡机', '末钟座'])),
];

function game(id, depth, site, packCodes, active) {
  return { id: `minigame/${id}`, depth, site, packCodes, pack: packCodes[0].toLowerCase(),
    variant: 'minigame', active };
}
export const games = [
  game('forge-overheat/v1', 23, crown, ['F21-1', 'F21-5'], true),
  game('kiln-cup-duel/v1', 21, mouth, ['F21-3'], true),
  game('kiln-cup-duel/v2', 21, mouth, ['F21-3'], false),
  game('dwarven-vein-dig/v1', 22, belly, ['F21-2', 'F21-4'], false),
  game('dwarven-vein-dig/v2', 22, belly, ['F21-2', 'F21-4'], true),
];

export const noDepth = {
  id: 'unknown', variant: 'original', source: { worldId: 'kiln', depthId: null, sourcePackId: 'f21-1', routeId: null },
  sourceTitle: pair('F99 Decoy · F98-4', 'F99 诱饵 · F98-4'),
};
export const unnamed = [
  [{ entityKind: 'character' }, pair('Guardian', '守关者')],
  [{ entityKind: 'object' }, pair('Delivery point', '交付处')],
  [null, pair('Destination', '目的地')],
];

// The reconstruction district has printings but no endpoint.
export const reconstruction = {
  preset: 'f21-0', pack: 'f21-0', depth: null, packCodes: ['F21-0'],
  site: cinder,
};
