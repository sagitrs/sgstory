import { deepFreeze } from '../engine/types.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from './expedition-defs.js';
import { attack, block, enemy, guard, hit } from './builders.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';

const pair = (en, zh) => ({ en, 'zh-CN': zh });
const legacyLore = (world, target) => EXPEDITION_LORE[`lore.${world}.${target}.contested`];
const event = (id, name, character, object, choices, talk, observe) => ({ id, name,
  targets: [{ id: character, entityKind: 'character' }, { id: object, entityKind: 'object' }],
  choices, lore: { [character]: talk, [object]: observe },
});
const aid = (order, chaos) => ({ aid: { hpCost: 4, order, chaos } });
const train = targetId => ({ train: { targetId } });
const relic = targetId => ({ 'buy-relic': { targetId } });
const upgrade = targetId => ({ upgrade: { targetId, cost: 20 } });
const heal = (targetId, requiresItem) => ({ heal: { targetId, cost: 15, amount: 12, ...(requiresItem && { requiresItem }) } });
const supply = (world, id, talk, observe) => {
  const market = world.rooms[1];
  const [character, object] = market.targets.map(target => target.id);
  const { sellerId: targetId, itemId, cost, max } = market;
  return { ...event(id, market.name, character, object, { buy: { targetId, itemId, cost, max }, ...train(targetId) }, talk, observe), supply: true };
};
const specialties = (pack, ids) => ids.map(id => ({ def: pack.pools.cards.find(card => card.id === id), cost: 18 }));
const relics = (pack, entries) => entries.map(([id, cost, clue]) => ({ def: pack.pools.relics.find(relic => relic.id === id), cost, clue }));

export const SEALED_TIN = deepFreeze({ cost: 15, outcomes: [{ amount: 8, probability: 0.5 }, { amount: 16, probability: 0.5 }] });
const { kiln, marsh } = EXPEDITION_WORLDS;
const { itemId: strip, solution } = kiln.rooms[1].research;

// Declaration order is part of the seeded draw/offer protocol.
export const EXPEDITION_EVENT_POOLS = deepFreeze({
  kiln: {
    events: [
      supply(kiln, 'exchange', pair('Grandma could fit that joint. I can only sell you the spare.', '我奶奶会装那个接头。我只能卖你备件。'),
        legacyLore('kiln', 'hearth')),
      event('guard-post', 'Guard Post', 'runner', 'stele', aid('Learn the brace drill', 'Trace the pressure cut'),
        legacyLore('kiln', 'runner'), pair('The carving shows Dwarves and Furnace-kin digging the first tunnels together.', '石碑刻着矮人与熔炉族合挖第一批隧道的情景。')),
      event('pressure-gate', 'Pressure Gate', 'keeper', 'gauge', aid('Bleed pressure to the shelters', 'Feed the pistons'),
        legacyLore('kiln', 'keeper'), legacyLore('kiln', 'gauge')),
      event('cipher-desk', 'Cipher Desk', 'researcher', 'relay', {
        decrypt: { targetId: 'researcher', itemId: strip, solution }, ...heal('researcher', strip),
      }, legacyLore('kiln', 'researcher'), pair('The relay repeats two short taps and one long tap.', '继电器反复敲出两短一长。')),
      event('elder-workshop', 'Elder Workshop', 'repair-bot', 'worktable', { ...relic('repair-bot'), ...upgrade('repair-bot') },
        pair('I was the first repair bot that could think. I still use her tools.', '我是第一台会思考的维修机器人。我还在用她的工具。'),
        pair('The handles of the maker’s tools are worn smooth.', '制作者的工具手柄已经磨得光滑。')),
      event('ration-vault', 'Ration Vault', 'cook', 'ration-tin', { ...heal('cook'), 'sealed-tin': { targetId: 'ration-tin', ...SEALED_TIN } },
        pair('Each year the ration scoop gets a little smaller.', '每年分口粮的勺子都小一点。'),
        pair('Fifty years of height marks line the wall beside the tins.', '罐头旁的墙上刻着五十年来量身高的痕迹。')),
      event('echo-school', 'Echo School', 'guard-tutor', 'cracked-horn', { ...train('guard-tutor'), ...upgrade('guard-tutor') },
        pair('The Dwarven notice calls this horn “broken.”', '矮人的告示说这只号角「坏了」。'),
        pair('The horn plays two different replies, each keeping perfect time.', '号角奏出两种不同的回应，节拍都分毫不差。')),
    ],
    specialty: specialties(floor21Kiln, ['steam-vent', 'brass-buckler', 'kiln-tap']),
    relic: relics(floor21Kiln, [
      ['lodged-rivet', 24, pair("The maker's stamp is clear. No one remembers her hammer stroke.", '制作者的印记还很清晰。没人记得她怎么落锤。')],
      ['safety-valve', 32, pair('The repair bot cut a notch for every burst pipe it stopped.', '维修机器人每拦住一次爆管，就刻一道痕。')],
      ['emberspoon', 28, pair('Three old scoop marks. Each one holds less.', '三道旧勺痕，一道比一道浅。')],
    ]),
  },
  marsh: {
    events: [
      supply(marsh, 'mirror-pool', legacyLore('marsh', 'tinker'), legacyLore('marsh', 'pool')),
      event('reed-beds', 'Reed Beds', 'reedkeeper', 'reed-marker', aid('Follow the knots', 'Follow the glints'),
        legacyLore('marsh', 'reedkeeper'), legacyLore('marsh', 'reed-marker')),
      event('tinkers-toll', "Tinker's Toll", 'ferryman', 'sluice', aid('Steady the ferry', 'Signal a mirror crossing'),
        legacyLore('marsh', 'ferryman'), legacyLore('marsh', 'sluice')),
      event('mirror-cache', 'Mirror Cache', 'lapidary', 'sunken-case', { ...relic('lapidary'), ...upgrade('lapidary') },
        pair('I can cut glass down here without seeing my own face.', '在这下面切玻璃，就看不到自己的脸。'),
        pair('The case is underwater. The felt inside is dry.', '匣子沉在水下，里面的毡却是干的。')),
      event('reed-school', 'Reed School', 'reed-tutor', 'practice-mirror', { ...train('reed-tutor'), ...heal('reed-tutor') },
        pair('Stop there. Let the other one finish the lesson.', '停在这儿。让另一个把这课练完。'),
        pair('The reflection finishes the lesson on its own.', '倒影独自练完了这课。')),
    ],
    specialty: specialties(floor22Marsh, ['glass-darts', 'opal-shell', 'dew-draught']),
    relic: relics(floor22Marsh, [
      ['mirror-bead', 24, pair('Turn it over. The other shore turns first.', '把它翻过来。对岸先转。')],
      ['reed-strainer', 28, pair('The reeds let water through. The bitter green stays behind.', '芦苇让水流过，把苦绿留在后面。')],
      ['opal-spindle', 32, pair('Even underwater, its thread points to the boat.', '即使在水下，丝线也指向船。')],
    ]),
  },
});

// The live v2 pools above are part of the saved deal protocol. V3 shares their
// event order, choices, fixtures, and offers, but declares its own casts.
const profile = (maxHp, ...intents) => ({ maxHp, intents });
const profiles = {
  rival: profile(44, hit('Attack', 10), hit('Attack', 8), guard('Block', 6)),
  alliedLead: profile(26, guard('Block', 4), hit('Attack', 7)),
  alliedSupport: profile(36, hit('Attack', 9), hit('Attack', 7), guard('Block', 5)),
  prizeSolo: profile(52, hit('Attack', 11), guard('Block', 6), hit('Attack', 12)),
  solo: profile(24, guard('Block', 4), hit('Attack', 6)),
};
const portrait = id => `./assets/art/enemies/${id}.webp`;
const person = (id, name, icon, art, lore) => ({ id, name, icon, ...(art && { art: portrait(art) }), lore });
const allied = (prizeKind, first, second) => ({ prizeKind, hostileEdges: [], cast: [
  { ...first, group: 'allies', profile: profiles.alliedLead },
  { ...second, group: 'allies', profile: profiles.alliedSupport },
] });
const rivals = (left, right, rightMove) => ({ prizeKind: null, hostileEdges: [['order', 'chaos'], ['chaos', 'order']], cast: [
  { ...left, group: 'order', aidSide: 'order', profile: profiles.rival, move: pair('Brace', '稳姿援护') },
  { ...right, group: 'chaos', aidSide: 'chaos', profile: profiles.rival, move: rightMove },
] });
const solo = (prizeKind, target) => ({ prizeKind, hostileEdges: [], cast: [
  { ...target, group: 'solo', profile: prizeKind ? profiles.prizeSolo : profiles.solo },
] });
const sceneCasts = {
  kiln: {
    exchange: allied('good', person('merchant', pair('Merchant', '商人'), 'shop'),
      person('hearth-escort', pair('Hearth Escort', '护炉卫士'), 'combat', 'furnace-warden',
        pair('I walk the spare cores home. Nobody should carry that heat alone.', '我护送备用炉芯回去。这份热量不该由一个人扛。'))),
    'guard-post': rivals(person('runner', pair('Slag Runner', '炉渣奔行者'), 'combat', 'slag-runner'),
      person('rebel-scout', pair('Rebel Scout', '叛军斥候'), 'combat', 'valve-keeper',
        pair('The old cut is still open. I checked it while the guards counted shifts.', '旧通道还没封。我趁守卫交班时去看过。')),
      pair('Pressure Cut', '裂压突袭')),
    'pressure-gate': rivals(
      person('shelter-guard', pair('Shelter Guard', '避难所守卫'), 'combat', 'furnace-warden',
        pair('Bleed the line now. The shelters are still full.', '马上泄压。避难所里还有很多人。')),
      person('keeper', pair('Valve Keeper', '阀门看守'), 'combat', 'valve-keeper'), pair('Jet', '蒸汽喷射')),
    'cipher-desk': solo(null, person('researcher', pair('Researcher', '研究员'), 'observe')),
    'elder-workshop': solo('relic', person('repair-bot', pair('Repair Bot', '维修机器人'), 'anvil', 'alchemist-construct')),
    'ration-vault': solo(null, person('cook', pair('Cook', '厨师'), 'rest')),
    'echo-school': allied('specialty', person('guard-tutor', pair('Guard Tutor', '守卫教官'), 'combat', 'slag-runner'),
      person('apprentice', pair('Apprentice', '学徒'), 'player', null,
        pair('I know both replies. My tutor says to wait until I hear which one is needed.', '两种回声我都记得。教官说，要先听清对方需要哪一种。'))),
  },
  marsh: {
    'mirror-pool': allied('good', person('tinker', pair('Tinker', '工匠'), 'shop'),
      person('boat-guard', pair('Boat Guard', '护船卫士'), 'player', null,
        pair('I guard the boat and its reflection. One of them is always on duty.', '船和倒影都归我守。总有一艘在值勤。'))),
    'reed-beds': rivals(person('reedkeeper', pair('Reedkeeper', '守苇人'), 'glass-reeds'),
      person('shard-scout', pair('Shard Scout', '碎晶斥候'), 'combat', 'shard-minion',
        pair('Watch where the light lands, not where it starts.', '看光落在哪里，别看它从哪里来。')), pair('Glint', '碎光一闪')),
    'tinkers-toll': rivals(person('ferryman', pair('Ferryman', '摆渡人'), 'player'),
      person('court-pilot', pair('Court Pilot', '议庭领航员'), 'combat', 'shard-minion',
        pair('I can guide us through the sluice when the mirrors line up.', '水闸的镜面一旦对齐，我就能领船过去。')), pair('Flash', '镜光突袭')),
    'mirror-cache': solo('relic', person('lapidary', pair('Lapidary', '琢晶师'), 'anvil')),
    'reed-school': allied('specialty', person('reed-tutor', pair('Reed Tutor', '苇术教习'), 'glass-reeds'),
      person('pupil', pair('Pupil', '学生'), 'player', null,
        pair('I can finish the lesson without looking now. My reflection still peeks.', '我现在闭着眼也能练完。我的倒影还会偷看。'))),
  },
};

function sceneCharacter(eventId, { id, name, icon, art, group, profile: { maxHp, intents }, aidSide, move }) {
  const character = { id, name, icon, ...(art && { art }), entityKind: 'character', group,
    combatProfile: { ...enemy(id, name.en, maxHp, ...intents), ...(art && { art }) } };
  if (!aidSide) return character;
  const defensive = aidSide === 'order';
  const assistName = pair(`${name.en} · ${move.en}`, `${name['zh-CN']} · ${move['zh-CN']}`);
  return { ...character, aidSide, assistName, assistDef: {
    id: `assist:${eventId}:${id}`, name: assistName.en, ...(art && { art }),
    cost: 0, rarity: 'special', type: defensive ? 'skill' : 'attack', targetMode: defensive ? 'self' : 'single-enemy',
    effects: [defensive ? block(10) : attack(10)], flags: { innate: true, retain: true, exhaust: true },
  } };
}

export const SCENE_EVENT_POOLS = deepFreeze(Object.fromEntries(Object.entries(EXPEDITION_EVENT_POOLS).map(([world, pool]) => [
  world, { ...pool, events: pool.events.map(event => {
    const { cast, hostileEdges, prizeKind } = sceneCasts[world][event.id];
    const fixture = event.targets.find(target => target.entityKind === 'object');
    return { ...event, hostileEdges, prizeKind, targets: [...cast.map(person => sceneCharacter(event.id, person)), fixture],
      lore: { ...event.lore, ...Object.fromEntries(cast.filter(person => person.lore).map(person => [person.id, person.lore])) } };
  }) },
])));

export const KILN_ENDINGS = deepFreeze({
  order: { stars: 0, title: pair('Order Restored', '旧序重建'), senateSeat: false, publicDisclosure: false },
  senate: { stars: 0, title: pair('Order Restored', '旧序重建'), senateSeat: true, publicDisclosure: false },
  chaos: { stars: 6, title: pair('New Order', '新序确立'), senateSeat: false, publicDisclosure: true },
});
