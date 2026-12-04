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
const market = (name, roomTargets, sellerId, itemId, cost) => ({ kind: 'market', name, targets: roomTargets, sellerId, itemId, cost, max: 1 });
const duel = (pack, base) => ({ kind: 'duel', encounter: pack.pools.enemies.boss[0], base, step: 6 });
const delivery = (itemId, base) => ({ kind: 'deliver', itemId, base, step: 5 });
const upgrade = roomTargets => ({ targets: roomTargets, service: { kind: 'upgrade', cost: 20 } });
const heal = roomTargets => ({ targets: roomTargets, service: { kind: 'heal', cost: 15, amount: 12 } });

// Registries are keyed by WorldDef.id and form a single route via nextId.
export const EXPEDITION_WORLDS = deepFreeze({
  kiln: {
    id: 'kiln', nextId: 'marsh', factions: { order: 'Dwarves and Guards', chaos: 'Furnace Rebels' },
    rooms: [
      aidRoom('Refuge', targets('runner', 'stele'), 'Learn the brace drill', 'Trace the pressure cut'),
      {
        ...market('Exchange', [...targets('merchant', 'hearth'), { id: 'researcher', entityKind: 'character' }],
          'merchant', 'sealed-forge-core', 30),
        research: { targetId: 'researcher', itemId: 'furnace-cipher-log', solution: 'short-short-long' },
      },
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
      market('Mirror Pool', targets('tinker', 'pool'), 'tinker', 'cut-prism', 20),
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
  'lore.kiln.runner.contested': lore("If they stay, I stay. Someone has to light the way home. That's what a Furnace Guard does.",
    '「他们不走，我就不走。总得有人照亮回家的路。」熔炉守卫说。'),
  'lore.kiln.stele.contested': lore('Dwarves and Furnace-kin dig the first tunnels together in the carving. Beneath it: two short taps, one long.',
    '石碑刻着矮人与熔炉族合挖第一批隧道的情景。刻画下面传来两短一长的敲击声。'),
  'lore.kiln.merchant.contested': lore("Grandma could fix that joint. I can sell you a spare. I can't fit it.",
    '我奶奶会修那个接头。我只能卖你备件，自己装不上。'),
  'lore.kiln.hearth.contested': lore('Fifty years of family height marks crowd the same warm pipe.',
    '五十年来，一家人量身高的刻痕挤满了同一根暖管。'),
  'lore.kiln.researcher.contested': lore("If they're broken, why do they always knock in the same order?",
    '要是真坏了，怎么每次都敲得一模一样？'),
  'lore.kiln.keeper.contested': lore("I built the rebels' valves. I sent the warning. The needle kept climbing.",
    '我是叛军的阀门工程师。警告我发过了。指针还在往上爬。'),
  'lore.kiln.gauge.contested': lore('The needle has climbed past a red line labeled “Safe supply limit.”',
    '指针越过了标着「资源安全上限」的红线。'),
  'lore.kiln.colossus.contested': lore("I lead the rebels now. I won't stand here and watch their last lamp go out.",
    '叛军现在由我指挥。我不能站在这里，眼睁睁看着他们最后一盏灯熄灭。'),
  'lore.kiln.crown-anvil.contested': lore('Cables run from the core socket to the control room. The rebels have their hands on the switches.',
    '线缆从炉芯插槽一路伸进控制室。叛军的手已搭上开关。'),
  'lore.kiln.runesmith.order': lore('Thank the Furnace Guards who stayed. We could not have rebuilt the gate without them.',
    '多亏熔炉守卫留了下来。没有他们，我们就重建不了大门。'),
  'lore.kiln.hearth.order': lore('A dwarf notice still calls the rebels “broken.”',
    '炉火旁的矮人告示仍把叛军叫作「出了故障的熔炉族」。'),
  'lore.kiln.runesmith.order.seat': lore('The Dwarven Senate set aside a permanent seat for the Furnace-kin. The Guards helped set it up.',
    '矮人元老院给熔炉族永久留了一席。熔炉守卫也帮忙安好了座位。'),
  'lore.kiln.hearth.order.seat': lore('A brass nameplate for the Senate seat cools by the hearth: “Furnace-kin”.',
    '炉火旁，一块给元老院席位做的铜牌正在冷却，上面刻着「熔炉族」。'),
  'lore.kiln.keeper.chaos': lore('Even if the towns shrank, supplies would run out first. The Furnace-kin now run the whole underground administration, not just the furnaces.',
    '就算城镇慢慢变小，物资也会先耗光。现在，整个地下的事务都由熔炉族管理，不只是熔炉。'),
  'lore.kiln.gauge.chaos': lore('The gauge displays the original warning sent to the Dwarves: the towns have outgrown their supplies.',
    '表盘显示着当初发给矮人的警告：城镇太大，物资撑不住了。'),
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
