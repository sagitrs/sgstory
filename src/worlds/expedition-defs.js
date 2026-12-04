import { deepFreeze } from '../engine/types.js';
import { attack, block, draw } from './builders.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';

const targets = (character, object) => [
  { id: character, entityKind: 'character' }, { id: object, entityKind: 'object' },
];
const bound = (ownerWorld, aid, id, name) => {
  const order = aid === 'order';
  return { scope: 'floor', ownerWorld, aid, card: { id, name, rarity: 'special', cost: 0,
    type: order ? 'skill' : 'attack', targetMode: order ? 'self' : 'single-enemy',
    effects: [order ? block(3) : attack(3), draw(1)], flags: { exhaust: true } } };
};
const aidRoom = (name, roomTargets, order, chaos) => ({ kind: 'aid', name, targets: roomTargets, aid: { order, chaos } });
const market = (name, roomTargets, itemId, cost) => ({ kind: 'market', name, targets: roomTargets, itemId, cost, max: 1 });
const duel = (pack, base) => ({ kind: 'duel', encounter: pack.pools.enemies.boss[0], base, step: 6 });
const delivery = (itemId, base) => ({ kind: 'deliver', itemId, base, step: 5 });
const upgrade = roomTargets => ({ targets: roomTargets, service: { kind: 'upgrade', cost: 20 } });
const heal = roomTargets => ({ targets: roomTargets, service: { kind: 'heal', cost: 15, amount: 12 } });

// Registries are keyed by WorldDef.id and form a single route via nextId.
export const EXPEDITION_WORLDS = deepFreeze({
  kiln: {
    id: 'kiln', nextId: 'marsh', factions: { order: 'Forgehold', chaos: 'Occupation' },
    rooms: [
      aidRoom('Refuge', targets('runner', 'stele'), 'Learn the brace drill', 'Trace the pressure cut'),
      market('Exchange', targets('merchant', 'hearth'), 'sealed-forge-core', 30),
      aidRoom('Gate', targets('keeper', 'gauge'), 'Bleed the pressure', 'Feed the pistons'),
    ],
    boundSkills: [bound('kiln', 'order', 'kiln-brace-drill', 'Brace Drill'),
      bound('kiln', 'chaos', 'kiln-pressure-cut', 'Pressure Cut')],
    endpoint: { name: 'Crown Foundry', targets: targets('colossus', 'crown-anvil'),
      order: duel(floor21Kiln, 78), chaos: delivery('sealed-forge-core', 50) },
    settled: { order: upgrade(targets('runesmith', 'hearth')), chaos: heal(targets('keeper', 'gauge')) },
  },
  marsh: {
    id: 'marsh', nextId: null, factions: { order: 'Reedkeepers', chaos: 'Shard Court' },
    rooms: [
      aidRoom('Reed Beds', targets('reedkeeper', 'reed-marker'), 'Practice the reed stance', 'Follow the shard glint'),
      market('Mirror Pool', targets('tinker', 'pool'), 'cut-prism', 20),
      aidRoom("Tinker's Toll", targets('ferryman', 'sluice'), 'Brace the ferry', 'Flash the sluice mirrors'),
    ],
    boundSkills: [bound('marsh', 'order', 'marsh-reed-stance', 'Reed Stance'),
      bound('marsh', 'chaos', 'marsh-shard-feint', 'Shard Feint')],
    endpoint: { name: 'Shard Shoal', targets: targets('sovereign', 'prism-socket'),
      order: duel(floor22Marsh, 107), chaos: delivery('cut-prism', 30) },
    settled: { order: heal(targets('reedkeeper', 'reed-marker')), chaos: upgrade(targets('lapidary', 'prism-socket')) },
  },
});

const lore = (en, zh) => ({ en, 'zh-CN': zh });
export const EXPEDITION_LORE = deepFreeze({
  'lore.kiln.runner.contested': lore('Forgehold taught me to count by the bell. I counted one stroke after it went quiet.',
    '铸炉堡教我跟着钟声数。钟停以后，我又数了一拍。'),
  'lore.kiln.stele.contested': lore('Beside the bell tally, a fresh notch marks one extra piston stroke.',
    '钟声的计数刻痕旁，多了一道新痕，记着活塞多打的一拍。'),
  'lore.kiln.merchant.contested': lore('The Boiler Crews pooled their wages to buy this core. If you pay for it, their pay packet fills again.',
    '这枚炉芯是炉班凑工钱买的。你付的钱，会补回他们的工钱袋。'),
  'lore.kiln.hearth.contested': lore('The pipe to the core rack is warm. The one marked for the ward bunks is cold.',
    '通往炉芯货架的管子发烫，标着街坊铺位的那根却是凉的。'),
  'lore.kiln.keeper.contested': lore('I send steam to the ward bunks when I can. The crews tell me that drops the pressure below their mark.',
    '有余力我就给街坊的铺位送汽。炉班说，这会让管压低过他们的刻线。'),
  'lore.kiln.gauge.contested': lore('The crews’ calibration line sits above the pressure that opens the bunk valve.',
    '炉班的校准刻线高过铺位阀门的开启压力。'),
  'lore.kiln.colossus.contested': lore('Forgehold’s notice calls the crews an Occupation. I stand for the bell charter: heat on schedule, every pump on duty.',
    '铸炉堡的告示称炉班为占领军。我守的是旧钟章程：按时供暖，每台水泵都得值班。'),
  'lore.kiln.crown-anvil.contested': lore('Bolted beside the core recess: the Boiler Crews’ charter, with self-set shifts and a slot for heat petitions.',
    '炉芯凹槽旁钉着炉班章程：轮值自排，下方留了个投递用暖申请的口子。'),
  'lore.kiln.runesmith.order': lore('My hands are warm enough to work again. I can reforge a skill for the road.',
    '手总算暖得能干活了。我可以替你重锻一门带上路的技艺。'),
  'lore.kiln.hearth.order': lore('A pump’s request for shift relief hangs unsigned above the warm hearth.',
    '暖炉上方挂着一台水泵的换班申请，还没人签字。'),
  'lore.kiln.keeper.chaos': lore('Hold still till the piston strikes. That’s when I change the burn dressing.',
    '别动，等活塞响。我踩着那一拍给烫伤换药。'),
  'lore.kiln.gauge.chaos': lore('The gauge bears the crews’ calibration seal and a heat-petition number.',
    '压力表上盖着炉班的校准章，还写着一个用暖申请编号。'),
  'lore.marsh.reedkeeper.contested': lore('I count the passengers as they board. The Reedkeepers taught me to count the feet on the planks.',
    '乘客一上船我就点数。守苇人教我只数踏上木板的脚。'),
  'lore.marsh.reed-marker.contested': lore('The marker has one knot per body. No second knot is tied for a reflection.',
    '路标上一个身子只系一个结，没有另给倒影打结。'),
  'lore.marsh.tinker.contested': lore('I took one fare from the traveler, but two faces watched me count it.',
    '我只收了旅人一份船钱，却有两张脸盯着我数钱。'),
  'lore.marsh.pool.contested': lore('Two faces look up at the same fare coin. One turns after the other has gone still.',
    '两张脸望着同一枚船钱，一张不动了，另一张还在转。'),
  'lore.marsh.ferryman.contested': lore('I run the paper timetable. The mirrors call a different berth, but their ferry keeps time too.',
    '我跑纸班表。水闸镜报的是另一个泊位，那条船也准点。'),
  'lore.marsh.sluice.contested': lore('Two flashes name the next berth. The ferry there casts off on the third, as posted in the beacon code.',
    '两闪报出下一处泊位。第三闪时那里的船解缆，正合贴出的灯号规则。'),
  'lore.marsh.sovereign.contested': lore('Under the Reedkeepers’ charter the paper ferry runs on time, but my reflection can only board with me.',
    '照守苇人的章程，纸班表上的渡船准点开，可我的倒影只能跟我一起登船。'),
  'lore.marsh.prism-socket.contested': lore('The Shard Court’s charter beside the socket lists berths for reflections and light-signs for flesh passengers.',
    '晶槽旁的碎晶议庭章程列着倒影的泊位，以及血肉乘客要用的光纹。'),
  'lore.marsh.reedkeeper.order': lore('I got the families across on time. Let me bind your cuts before the next crossing.',
    '我领着一家家人准时过了水。下一班前，让我替你包扎伤口。'),
  'lore.marsh.reed-marker.order': lore('Fresh knots tally the families aboard. There is no knot for the second passenger in the water.',
    '新结记着上船的一家家人，水里的第二位乘客却没有结。'),
  'lore.marsh.lapidary.chaos': lore('I just issued a reflection its first berth under the Shard Court’s charter. It signed with light.',
    '我照碎晶议庭的章程，刚给一个倒影发了它的第一个泊位。它用光签了名。'),
  'lore.marsh.prism-socket.chaos': lore('The filled socket flashes the ferry’s berth right on time. A fresh light-sign shines by the boarding list.',
    '嵌好的棱晶槽准时闪出渡船的泊位，登船名单旁亮着一道新光纹。'),
});
