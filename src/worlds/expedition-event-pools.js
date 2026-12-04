import { deepFreeze } from '../engine/types.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from './expedition-defs.js';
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

export const KILN_ENDINGS = deepFreeze({
  order: { stars: 0, title: pair('Order Restored', '旧序重建'), senateSeat: false, publicDisclosure: false },
  senate: { stars: 0, title: pair('Order Restored', '旧序重建'), senateSeat: true, publicDisclosure: false },
  chaos: { stars: 6, title: pair('New Order', '新序确立'), senateSeat: false, publicDisclosure: true },
});
