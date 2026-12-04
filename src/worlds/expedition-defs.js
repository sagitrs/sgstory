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
  'lore.kiln.runner.contested': lore('Brace at the hiss, not at the hammer. The Forgehold taught me that.',
    '听见嘶气声就要站稳，别等锤子落下。这是铸炉堡教我的。'),
  'lore.kiln.stele.contested': lore('Someone has scratched the timing of a piston stroke into the old boundary stone.',
    '有人把活塞冲程的节拍刻在了旧界碑上。'),
  'lore.kiln.merchant.contested': lore('One sealed core. I sell the cargo, not safe passage.', '只有一枚密封炉芯。我卖的是货，不是通行权。'),
  'lore.kiln.hearth.contested': lore('The fire is banked. For now the hearth warms crates, not hands.', '炉火被灰压着。眼下暖的是货箱，不是人手。'),
  'lore.kiln.keeper.contested': lore('That needle is not stuck. The pipes are holding their breath.', '指针没有卡住。是管道正憋着一口气。'),
  'lore.kiln.gauge.contested': lore('A second scale marks the pressure at which the pistons strike.', '第二道刻度标着活塞出击时的压力。'),
  'lore.kiln.colossus.contested': lore('The foundry answers force with force. Step into the ring if you mean to test it.',
    '铸造厂以力制力。真想试试，就踏进擂台。'),
  'lore.kiln.crown-anvil.contested': lore('A recess in the anvil fits the seal of a forge core.', '铁砧上的凹槽与炉芯的封印严丝合缝。'),
  'lore.kiln.runesmith.order': lore('The hearth is ours again. Let me reforge one of the skills you carry onward.',
    '炉火又归我们了。让我替你锻炼一门能带走的技艺。'),
  'lore.kiln.hearth.order': lore('Someone has set stools around the fire. The room smells of tea and hot iron.',
    '有人在炉边摆好了凳子。屋里飘着茶香和热铁的气味。'),
  'lore.kiln.keeper.chaos': lore('Your tribute was entered in the ledger. Sit if you need your burns dressed.',
    '贡品已记入账册。烫伤需要包扎的话，就坐下吧。'),
  'lore.kiln.gauge.chaos': lore('The needle holds steady. The occupation has locked the relief valve.', '指针纹丝不动。占领军锁住了泄压阀。'),
  'lore.marsh.reedkeeper.contested': lore('Bend with the current like a reed. You will feel the cut coming before you see it.',
    '像芦苇一样顺水弯身。未见刀光，你便能先察觉锋刃将至。'),
  'lore.marsh.reed-marker.contested': lore('A shard set in the marker throws a glint onto a hidden foothold.', '路标里嵌着一片碎晶，反光照出一处藏起来的落脚点。'),
  'lore.marsh.tinker.contested': lore('One cut prism, polished on both faces. Mind the edge when you wrap it.',
    '一枚切面棱晶，两面都磨亮了。包起来时当心锋边。'),
  'lore.marsh.pool.contested': lore('The pool shows the underside of every reed, though the water is still.',
    '池水明明一动不动，却映出了每根芦苇的背面。'),
  'lore.marsh.ferryman.contested': lore('Help brace the ferry and I will show you how to stand when the shoal shifts.',
    '帮我稳住渡船，我就教你在浅滩移动时怎么站稳。'),
  'lore.marsh.sluice.contested': lore('The sluice mirrors can flash a false crossing into the eyes of a pursuer.',
    '水闸上的镜子一闪，能让追兵看见一条假的渡路。'),
  'lore.marsh.sovereign.contested': lore('Strike at the crown if you dare. Every fragment still reflects it.',
    '有胆就向王冠出手。每片碎晶都还映着它。'),
  'lore.marsh.prism-socket.contested': lore('A cut prism would complete the pattern in the empty socket.',
    '空槽里若嵌入一枚切面棱晶，纹路便能合拢。'),
  'lore.marsh.reedkeeper.order': lore('The shoal is quiet. Let me tend those cuts before you cross again.',
    '浅滩安静了。你再动身之前，让我替你处理伤口。'),
  'lore.marsh.reed-marker.order': lore('Fresh reed knots mark a safe crossing where the court once stood guard.',
    '新扎的芦苇结标出了安全渡路，碎晶宫廷曾在此把守。'),
  'lore.marsh.lapidary.chaos': lore('The court has accepted the prism. I can hone a skill that will travel with you.',
    '宫廷收下了棱晶。我能替你打磨一门随身的技艺。'),
  'lore.marsh.prism-socket.chaos': lore('Light runs through the filled socket, carrying the court’s seal across the water.',
    '光穿过嵌满的晶槽，把宫廷的印记投在水面上。'),
});
