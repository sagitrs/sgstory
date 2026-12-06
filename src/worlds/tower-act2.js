import { deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, energy, status } from './builders.js';
import { event, fixture, gold, hp, line, outcome, relic as grantRelic } from './era-event-copy.js';
import { TOWER_RELICS } from './tower-keywords.js';

const elves = 'elves', gods = 'old-gods';
const world = 'act2';
const art = (kind, id) => `./assets/art/${kind}/${id}.webp`;
export const ACT2_FACTIONS = deepFreeze({
  [elves]: { id: elves, faction: elves, aidSide: 'order', name: line('Elves', '精灵族'), emblem: 'leaf-vein' },
  [gods]: { id: gods, faction: gods, aidSide: 'chaos', name: line('Old Gods', '古神族'), emblem: 'broken-ring' },
});
export const ACT2_FREIGHT = deepFreeze({ id: 'tide-flask', price: 25, name: line('Tide Flask', '潮汐瓶') });

const localCard = (id, en, zh, portrait, rarity, type, cost, target, effects, upgraded, flags) => ({
  ...card(id, en, rarity, type, cost, target, effects, { effects: upgraded }, flags),
  'zh-CN': zh, art: art('cards', portrait),
});
const reserve = (n = 1) => status('energized', n);
export const ACT2_LOCAL_CARDS = deepFreeze([
  localCard('shoal-cut', 'Shoal Cut', '浅滩斩', 'glass-darts', 'common', 'attack', 1, 'single-enemy', [attack(9)], [attack(12)]),
  localCard('silt-screen', 'Silt Screen', '泥幕', 'opal-shell', 'common', 'skill', 1, 'self', [block(7)], [block(10)]),
  localCard('spring-release', 'Spring Release', '放泉', 'steam-vent', 'uncommon', 'attack', 2, 'single-enemy',
    [attack(14), reserve()], [attack(18), reserve()]),
  localCard('turning-pole', 'Turning Pole', '回舟篙', 'iron-shackle', 'uncommon', 'attack', 1, 'single-enemy',
    [attack(8), status('weak', 1, 'target')], [attack(10), status('weak', 2, 'target')]),
  localCard('sound-the-shallows', 'Sound the Shallows', '探浅', 'orbit-guard', 'rare', 'attack', 2, 'single-enemy',
    [attack(13), block(7)], [attack(17), block(9)]),
  localCard('pulse-stitch', 'Pulse Stitch', '缝脉', 'dew-draught', 'uncommon', 'skill', 2, 'self',
    [block(9), { type: 'heal', amount: 4 }], [block(12), { type: 'heal', amount: 6 }], { exhaust: true }),
]);
const bound = (faction, id, en, zh, portrait, effect) => ({ scope: 'floor', ownerWorld: world,
  aid: ACT2_FACTIONS[faction].aidSide, card: { id, name: en, 'zh-CN': zh, faction, art: art('cards', portrait),
    rarity: 'special', type: 'skill', cost: 0, targetMode: 'self', effects: [draw(1), effect], flags: { exhaust: true } } });
export const ACT2_BOUND_SKILLS = deepFreeze([
  bound(elves, 'root-tether', 'Root Tether', '根缆', 'clear-reflux', reserve()),
  bound(gods, 'tide-surge', 'Tide Surge', '涌潮', 'first-spark', energy(1)),
]);

const relic = (id, en, zh, faction, rarity, portrait, hooks, detail) => ({ id, name: line(en, zh), faction, world,
  rarity, art: art('relics', portrait), hooks, description: detail });
const open = (...onCombatStart) => ({ onCombatStart });
const perTurn = (...onTurnStart) => ({ onTurnStart });
export const ACT2_RELICS = deepFreeze([
  relic('root-caliper', 'Root Caliper', '量根尺', elves, 'common', 'brass-ephemeris', open(block(4)), line('Open: gain 4 Block.', '开场获得4点格挡。')),
  relic('ferry-weight', 'Ferry Weight', '渡船镇石', gods, 'common', 'falling-pin', open(block(2), draw(1)), line('Open: gain 2 Block and draw 1.', '开场获得2点格挡并抽1张牌。')),
  relic('bud-rattle', 'Bud Rattle', '芽铃', elves, 'common', 'opal-spindle', open(reserve()), line('Open: Energized 1.', '开场获得1层储能。')),
  relic('wake-bead', 'Wake Bead', '尾波珠', gods, 'common', 'mirror-bead', open(energy(1)), line('Open: gain 1 Energy.', '开场获得1点能量。')),
  { ...TOWER_RELICS.find(def => def.id === 'twin-chamber-pod'), name: line('Twin-Chamber Pod', '双腔种荚'),
    world, faction: elves, art: art('relics', 'reed-strainer'),
    description: line('First Energized–Overload offset each fight: gain 4 Block.', '每场战斗首次以储能抵消过载时，获得4点格挡。') },
  relic('ebb-compass', 'Ebb Compass', '退潮罗盘', gods, 'uncommon', 'morning-lens', open(status('strength', 1)), line('Open: gain 1 Strength.', '开场获得1点力量。')),
  relic('winter-graft', 'Winter Graft', '越冬接枝', elves, 'rare', 'lodged-rivet', perTurn(block(3)), line('Start: gain 3 Block.', '回合开始时获得3点格挡。')),
  relic('ring-of-soundings', 'Ring of Soundings', '测深环', gods, 'rare', 'safety-valve', open(status('strength', 2), block(4)),
    line('Open: gain 2 Strength and 4 Block.', '开场获得2点力量和4点格挡。')),
]);
// Twin-Chamber Pod's trigger is already provided by the kernel.
export const act2Modifiers = items => ACT2_RELICS.filter(def => items.includes(def.id) && !def.trigger);

const move = (type, name, nameZh, ...effects) => ({ type, name, nameZh, effects });
const hit = (en, zh, amount, hits) => move('attack', en, zh, attack(amount, hits));
const guard = (en, zh, amount) => move('block', en, zh, block(amount));
const wait = (en, zh) => move('wait', en, zh);
const gift = (en, zh) => move('mixed', en, zh, status('energized', 1, 'target'));
const debt = (en, zh, amount = 1) => move('mixed', `${en} · Overload ${amount}`, `${zh} · 过载${amount}`, status('overload', amount, 'target'));
const enemy = (id, name, nameZh, faction, portrait, maxHp, ...intents) => ({ id, name, nameZh, faction,
  art: art('enemies', portrait), maxHp, intents });
const encounter = (id, name, nameZh, ...enemies) => ({ id, name, nameZh, enemies });

// Each portrait stands for a local archetype. Recurrences alter patterns or partners.
const f24 = {
  repeatIntent: gift('Overflow Pool · Energized 1', '溢流潭 · 储能1'),
  normal: [
    encounter('root-lane', 'Root Lane', '根隙道', enemy('root-patrol', 'Root Patrol', '巡根者', elves, 'jade-glasswing', 26,
      hit('Prune', '剪枝', 7), gift('Spill Store · Energized 1', '漫出储备 · 储能1'), hit('Sweep Clear', '清扫', 9))),
    encounter('wake-lane', 'Wake Lane', '尾波道', enemy('wake-courier', 'Wake Courier', '传潮者', gods, 'amber-glasswing', 28,
      wait('Signal the Ferry', '向渡船打灯'), hit('Rush the Pier', '冲过栈桥', 5, 2))),
    encounter('shared-piles', 'Shared Piles', '共用桥桩', enemy('root-patrol', 'Root Patrol', '巡根者', elves, 'jade-glasswing', 17,
      guard('Knot the Piles', '系紧桥桩', 3), hit('Lash', '抽打', 7)), enemy('wake-courier', 'Wake Courier', '传潮者', gods, 'amber-glasswing', 16,
      hit('Harbor Jolt', '震港', 5), gift('Loose Current · Energized 1', '走漏的潮流 · 储能1'))),
  ],
  elite: encounter('flood-ward', 'Flood Ward', '拦潮岗', enemy('sluice-warden', 'Sluice Warden', '守闸者', elves, 'prism-toad', 57,
    guard('Close the Gate', '闭闸', 6), hit('Gate Drop', '落闸', 12), gift('Safe Overflow · Energized 1', '引流泄洪 · 储能1'), hit('Piling Strike', '撞桩', 14))),
  boss: encounter('root-weir', 'Root Weir', '根系堰', enemy('varna', 'Varna of the Weir', '守堰人瓦尔娜', elves, 'piston-colossus', 108,
    guard('Bind the Weir', '束堰', 6), hit('Sluice Hammer', '闸锤', 13), gift('Weir Release · Energized 1', '开堰放流 · 储能1'), hit('Crosscurrent', '横流', 7, 2))),
};
const f25 = {
  repeatIntent: guard('Catch on the Safety Rope', '扣住安全索', 4),
  normal: [
    encounter('hanging-road', 'Hanging Road', '悬空道', enemy('root-patrol', 'Root Patrol', '巡根者', elves, 'jade-glasswing', 33,
      move('mixed', 'Tag the Load', '标记吊重', block(5), status('vulnerable', 1, 'target')), hit('Ladder Kick', '踢梯', 10))),
    encounter('upward-ferry', 'Upward Ferry', '上行渡船', enemy('wake-courier', 'Wake Courier', '传潮者', gods, 'amber-glasswing', 34,
      debt('Draw Against the Tide', '逆潮支取'), hit('Snap Towline', '猛扯拖索', 12), wait('Reset the Pulley', '复位滑轮'))),
    encounter('winchwalk', 'Winchwalk', '绞盘栈道', enemy('canopy-rigger', 'Canopy Rigger', '林冠索工', gods, 'near-parallax', 24,
      hit('Swing the Hook', '甩钩', 7), guard('Brace Aloft', '凌空稳架', 4)), enemy('root-patrol', 'Root Patrol', '巡根者', elves, 'jade-glasswing', 19,
      gift('Bleed the Reservoir · Energized 1', '泄出蓄流 · 储能1'), hit('Check the Knot', '试结', 6))),
  ],
  elite: encounter('hanging-sluice', 'Hanging Sluice', '悬闸', enemy('sluice-warden', 'Sluice Warden', '守闸者', elves, 'prism-toad', 68,
    hit('Clack Twice', '两声闸响', 5, 2), debt('Pinch the Feed', '掐住进流'), hit('Drop the Counterweight', '落下配重', 16), wait('Rewind', '倒绞'))),
  boss: encounter('inverted-lock', 'Inverted Lock', '倒悬船闸', enemy('orrun', 'Orrun of the Counterweight', '执重人奥伦', gods, 'void-sentinel', 120,
    debt('Tomorrow’s Draw', '预支明潮'), hit('Swing Below', '下摆', 14), gift('Return the Slack · Energized 1', '回放余潮 · 储能1'), hit('Canopy Fall', '林冠坠击', 8, 2))),
};
const f26 = {
  repeatIntent: wait('Wait for the Return Sound', '静候回响'),
  normal: [
    encounter('deep-steps', 'Deep Steps', '井深阶', enemy('well-listener', 'Well Listener', '听井人', gods, 'mire-leech', 37,
      move('mixed', 'Read the Pulse · Blood Cost', '听脉 · 血契', status('blood-cost', 1, 'target')), hit('Dead Water', '止水', 13), wait('Listen Below', '向下聆听'))),
    encounter('slack-vault', 'Slack Vault', '静潮窟', enemy('canopy-rigger', 'Canopy Rigger', '林冠索工', gods, 'near-parallax', 39,
      debt('Haul in Advance', '提前起吊'), hit('Heel Strike', '踏击', 11), hit('Clear the Line', '清索', 9))),
    encounter('double-echo', 'Double Echo', '双回声', enemy('well-listener', 'Well Listener', '听井人', gods, 'mire-leech', 22,
      wait('Mark the Depth', '标出水深'), hit('Lead Bob', '铅坠', 9)), enemy('root-patrol', 'Root Patrol', '巡根者', elves, 'jade-glasswing', 23,
      hit('Send Down the Hook', '放钩', 7), guard('Close Around the Rope', '缠护井绳', 5))),
  ],
  elite: encounter('winter-sluice', 'Winter Sluice', '越冬水闸', enemy('sluice-warden', 'Sluice Warden', '守闸者', elves, 'prism-toad', 75,
    guard('Wedge the Threshold', '楔住闸槛', 7), hit('Low Sill', '扫闸底', 16), gift('Root Seep · Energized 1', '根系渗流 · 储能1'), hit('Split Rail', '裂栏', 7, 2))),
  boss: encounter('tide-ledger', 'Tide Ledger', '潮汐账', enemy('neris', 'Neris, Keeper of the Two Ledgers', '双账守人涅里斯', elves, 'celestial-arbiter', 132,
    debt('Balance Carried Forward', '转记下期'), hit('Collect the Shortfall', '追补欠潮', 16),
    move('mixed', 'Take the Pulse · Blood Cost', '取脉 · 血契', status('blood-cost', 1, 'target')), hit('Seal Both Books', '封两册账', 9, 2))),
};

const person = (id, en, zh, faction, lore, profile) => ({ id, name: line(en, zh), faction, lore,
  group: faction, aidSide: ACT2_FACTIONS[faction].aidSide, ...(profile && { art: profile.art, combatProfile: profile, victoryOutcomeKey: `${id}-yield` }) });
const choice = (id, target, label, text, effects, cost = []) => ({ choice: { id, target: target.id, label, effects, cost, outcomeKey: id }, text });
const scene = (id, title, intro, cast, prop, choices, pass, yieldCopy) => event(id, title, intro, cast, [prop], choices,
  { pass: outcome(pass), ...Object.fromEntries((yieldCopy ?? []).map((text, i) => [cast[i].victoryOutcomeKey, outcome(text)])) },
  cast.length === 2 ? [[cast[0].group, cast[1].group], [cast[1].group, cast[0].group]] : []);
const aid = { type: 'aid' };
const heal = amount => ({ type: 'heal', amount });
const learn = cardId => ({ type: 'card', cardId });
const upgrade = { type: 'upgrade' }, remove = { type: 'remove', filter: 'ordinary' };
const sell = { type: 'salvage' }, give = { type: 'give' };
const trade = (outputFaction, outputTier) => ({ type: 'exchange', outputFaction, outputTier });
const offer = (faction, tier) => grantRelic(faction, tier, true);

const ilen = person('ilen', 'Ilen', '伊伦', elves, line('“The lower villages plant to the tide marks. We store just enough for their seedlings to drink.”', '「下游村庄照潮线播种。我们存下的潮，刚够幼苗喝。」'));
const ves = person('ves', 'Ves', '维斯', gods, line('“At low tide the channel is mud to the knee. What good is tomorrow’s crossing to a hull cracking tonight?”', '「退潮时河道的泥深到膝盖。船今晚就要裂，明天能过河有什么用？」'));
const sela = person('sela', 'Sela', '塞拉', elves, line('“Only the live wood holds a charge. The dry curls go to the ferry crews for kindling.”', '「只有活木蓄得住潮。干刨花都留给船工引火。」'));
const tar = person('tar', 'Tar', '塔尔', gods, line('“At each rescue I write down which orchard lent the current. When we pay it back, I want the fruit growers to know.”', '「每次救船，我都写下是哪片果园借的潮。还潮时，我想让种果的人知道。」'));
const crossingEvents = [
  scene('silt-promissory', line('The Silt Note', '泥滩欠条'), line('A stranded ferry scrapes the bank. Ilen measures a root against the new waterline.', '搁浅的渡船刮着岸。伊伦正比着新水线量一截树根。'), [ilen],
    fixture('promissory-stake', line('Dated Stakes', '刻日木桩'), line('The stakes carry dates rather than depths. The villages agreed to a full tide on planting day.', '木桩刻的是日期，不是水深。各村约定播种日要有一整潮。')),
    [choice('pay-for-cut', ilen, line('Buy a Shoal Cut · 28G', '买浅滩斩 · 28金币'), line('Ilen cuts you a blade from the uncharged tip.', '伊伦从没蓄潮的梢头削出一把刀。'), [learn('shoal-cut')], [gold(-28)]),
      choice('tie-silt-line', ilen, line('Tie a Line to the Live Root', '在活根上系缆'), line('You tie high enough to leave the root’s intake clear.', '你把绳系在高处，给树根的进水口留出空隙。'), [aid])], line('The stakes hold as the bank crumbles under the bow.', '船头下的河岸塌了，木桩还立着。')),
  scene('tilted-berth', line('The Tilted Berth', '斜泊位'), line('Ves wedges a capstan under a listing gangplank. The next ferry has already launched.', '维斯把绞盘楔进歪斜的跳板下。下一班船已经离岸。'), [ves],
    fixture('capstan-wedge', line('Painted Wedge', '漆楔'), line('The painted stripe is where the plank was level before the last emergency draw.', '漆线是上回应急取潮前跳板齐平的位置。')),
    [choice('buy-wake-fitting', ves, line('Buy an Old-God Fitting · 32G', '买古神族配件 · 32金币'), line('Ves takes a spare off the capstan housing.', '维斯从绞盘外壳摘下一件备件。'), [offer(gods, 'common')], [gold(-32)]),
      choice('turn-capstan', ves, line('Turn the Capstan · 4 HP', '转动绞盘 · 4点生命'), line('The capstan bites your palm. The plank comes level.', '绞盘咬疼了你的手掌，跳板抬平了。'), [aid], [hp(4)])], line('Ves braces a boot under the plank and waits for crew.', '维斯用靴子顶住跳板，等船工前来。')),
  scene('living-plane', line('The Living Plane', '活木刨'), line('Sela’s shaving curls tighten as the tide rises. She sets a second handle out for you.', '水一涨，塞拉刨下的木卷就缩紧。她给你摆出第二个把手。'), [sela],
    fixture('shavings-dish', line('Shavings Dish', '刨花盘'), line('A dry cedar curl lies beside green bark that still ticks like a watch.', '一片干雪松木卷挨着像钟一样滴答作响的青树皮。')),
    [choice('plane-card', sela, line('Pay to True an Edge · 24G', '修直刃口 · 24金币'), line('The second pass leaves a straight, green edge.', '第二遍刨过，留下一道笔直的青刃。'), [upgrade], [gold(-24)]),
      choice('tend-shavings', sela, line('Sort the Live Shavings', '拣出活刨花'), line('Sela shows you how to feel the pull without snapping a fiber.', '塞拉教你手摸潮力，不扯断一缕木丝。'), [aid, heal(5)])], line('Sela hangs the spare handle back on the wall.', '塞拉把备用把手挂回墙上。')),
  scene('orchard-receipts', line('Orchard Receipts', '果园收据'), line('Tar dries the rescue receipts on a string. One has washed blank except for a thumbprint.', '塔尔把救援收据挂在绳上晾干。有一张被水冲得只剩指印。'), [tar],
    fixture('receipt-string', line('Receipt String', '收据绳'), line('Each slip is paired with the name of a farm; the empty clip belongs to a boat that did not make it.', '每张纸条都配着一户农家的名字；空夹子留给没回来的船。')),
    [choice('sell-counterweight', tar, line('Sell a Tidal Relic', '出售潮汐遗物'), line('Tar puts the piece on the receipts to keep them from blowing away.', '塔尔把遗物压在收据上，免得被风吹走。'), [sell]),
      choice('replace-slip', tar, line('Pay for Waterproof Slips · 30G', '买防水收据纸 · 30金币'), line('The new tally goes up under the thumbprint.', '新的账条挂在指印下面。'), [offer(gods, 'common')], [gold(-30)]),
      choice('read-prints', tar, line('Match the Thumbprints', '核对指印'), line('You find the grower’s duplicate in a jacket pocket.', '你在外衣口袋里找到果农留的副本。'), [aid])], line('Tar folds the washed slip into his coat.', '塔尔叠好洗白的纸条，塞进大衣。')),
];

const lethi = person('lethi', 'Lethi', '莱缇', elves, line('“Those cages mark root reserves. Empty one now and it will hang empty for a whole season.”', '「那些笼子标的是根里的蓄潮。现在倒空一笼，就得空上一季。」'),
  enemy('lethi', 'Lethi', '莱缇', elves, 'far-parallax', 31, guard('Lock the Cradle', '扣紧吊篮', 5), hit('Taut Vine', '绷藤', 10)));
const rook = person('rook-of-the-lift', 'Rook', '鲁克', gods, line('“The ferry hung here all night. You can tell which side the passengers climbed by the fresh finger marks.”', '「船吊了一整夜。看新留下的指痕，就知道乘客从哪边往上爬。」'),
  enemy('rook-of-the-lift', 'Rook', '鲁克', gods, 'orrery-hound', 33, hit('Kick the Hoist', '踹绞机', 9), debt('Race the Hoist', '催绞机')));
const noam = person('noam', 'Noam', '诺安', elves, line('“One chamber holds a reserve; the other catches mistakes. The trick is not to leave the second chamber full.”', '「一腔存储备，另一腔接失手漏出的潮。诀窍是别让第二腔满着。」'));
const aster = person('aster', 'Aster', '阿斯特', gods, line('“A good hoist answers a pull with a pause. A bad one takes all your weight in one breath.”', '「好绞机拉一下就停一拍。坏的会一口气扯走你全身的重量。」'));
const rill = person('rill', 'Rill', '里尔', elves, line('“We put back every unused ballast. A light crate still has to bear someone’s name.”', '「没用上的配重都归还。箱子再轻，也得写上名字。」'));
const canopyEvents = [
  scene('double-hoist', line('The Double Hoist', '双索吊机'), line('Two hoists pull a cradle in opposite directions. Another tug will tip it.', '两架吊机朝相反方向拉同一只吊篮。再拉一下就会翻。'), [lethi, rook],
    fixture('cradle-pins', line('Matched Pins', '成对销钉'), line('Either pin slides freely on its own. With both ropes taut, they jam against each other.', '单根销钉都能滑动；两绳一绷紧，它们便互相卡死。')),
    [choice('fund-spare-sling', rook, line('Fund a Spare Sling · 35G', '出钱添吊带 · 35金币'), line('Rook fits a sling that can lower the ferry without touching the cages.', '鲁克装好吊带，不碰潮笼也能放下渡船。'), [offer(gods, 'uncommon')], [gold(-35)]),
      choice('ease-both-ropes', lethi, line('Ease Both Ropes', '松开两边绳索'), line('Lethi counts the beats while you ease each side in turn.', '莱缇数拍，你轮流放松两边的绳。'), [aid])], line('Both crews let their cranks settle back a notch.', '两队人各把摇柄退了一格。'),
    [line('Lethi yields the brake. Rook has a narrow gap to lower the cradle.', '莱缇松了制动。鲁克得了一点空隙，可以放下吊篮。'),
      line('Rook unhooks the line. Lethi props it away from the live branch.', '鲁克摘下索钩。莱缇把绳支开，不让它碰活枝。')]),
  scene('pod-gauge', line('The Pod Gauge', '种荚表'), line('Two glass needles cross over a hanging seed pod. Noam asks you to watch which moves first.', '两根玻璃针在一枚悬挂的种荚上方交叉。诺安请你看哪根先动。'), [noam],
    fixture('crossing-needles', line('Crossing Needles', '交叉双针'), line('The needles meet only when one chamber catches a shortfall from the other.', '一腔替另一腔补足欠潮时，两根针才相碰。')),
    [choice('buy-calibrated-pod', noam, line('Buy the Calibrated Pod · 55G', '买校准种荚 · 55金币'), line('Noam wraps a calibrated pod in wet bark.', '诺安用湿树皮包好一枚校准过的种荚。'), [offer(elves, 'uncommon')], [gold(-55)]),
      choice('exchange-pod', noam, line('Exchange a Relic for a Pod', '用遗物换种荚'), line('Noam clips your trade beside the spare needles.', '诺安把你换出的遗物夹在备用指针旁边。'), [trade(elves, 'uncommon')]),
      choice('read-gauge', noam, line('Read the Needles Together', '一起读双针'), line('On the third rise you call the meeting point before Noam does.', '第三次涨潮时，你比诺安先报出双针交会的位置。'), [aid])], line('One needle quivers after you step away.', '你走开后，还有一根指针在颤。')),
  scene('hand-over-hand', line('Hand Over Hand', '交手攀索'), line('Aster hangs a practice weight over the open shaft. The live rope is marked with two handprints.', '阿斯特把练习配重吊在竖井上。那根正吃力的绳上印着两个手印。'), [aster],
    fixture('tarred-handprints', line('Tarred Handprints', '焦油手印'), line('The lower print is for bracing. The upper print is for dropping the weight when the lift stalls.', '下方手印是稳架的位置；吊机卡住时，从上方手印处卸重。')),
    [choice('learn-canopy', aster, line('Practice Canopy Ebb · 35G', '练习林冠落潮 · 35金币'), line('You brace first, then let the weight fall on Aster’s count.', '你先稳住架势，再按阿斯特的拍子卸下配重。'), [learn('canopy-ebb')], [gold(-35)]),
      choice('spot-lift', aster, line('Spot the Lift · 4 HP', '守护起吊 · 4点生命'), line('Aster catches the weight just before it catches your sleeve.', '配重差一点卷住你的袖口，阿斯特及时接住了它。'), [aid], [hp(4)])], line('The practice weight swings above the shaft.', '练习配重还在井口上方摇晃。')),
  scene('ballast-crate', line('The Named Ballast', '署名配重'), line('Rill checks a crate against a return manifest. One name was scratched out, then put back in a different hand.', '里尔拿着退货清单核对木箱。有个名字被划掉，又有人用不同的笔迹补了回去。'), [rill],
    fixture('return-manifest', line('Return Manifest', '退货清单'), line('The tally lists a hundred pounds for the ferries and a single pouch to be sent back to its lender.', '账上记着渡船用的一百磅配重，还有一个必须送回物主手里的小袋。')),
    [choice('cut-ballast', rill, line('Pay to Strip a Card · 22G', '拆掉一张牌 · 22金币'), line('Rill files the discarded piece under its new weight.', '里尔按卸下那件装备的新重量入账。'), [remove], [gold(-22)]),
      choice('donate-ballast', rill, line('Donate a Relic and Mend Gear', '捐遗物，修装备'), line('Rill finds room in the crate and smooths the burr off your gear.', '里尔在箱里腾出空位，又磨平你装备的毛刺。'), [give, upgrade]),
      choice('carry-pouch', rill, line('Carry the Returned Pouch', '送回小袋'), line('The lender offers you a quick lesson before taking back the pouch.', '物主先教了你一招，才收回小袋。'), [aid])], line('Rill folds the manifest with the restored name on top.', '里尔把清单叠好，补回的名字露在最上面。')),
];

const mael = person('mael', 'Mael', '梅尔', gods, line('“A pulse is a short pledge. If you can’t make the payment safely, leave the well quiet.”', '「一搏脉息只担保片刻。还不起，就别叫醒井水。」'));
const iri = person('iri', 'Iri', '伊里', elves, line('“These casts are of future shores, not old ones. Each has a line the water must reach again.”', '「这些模子印的是未来的岸，不是过去的。每一块都有水必须重新涨到的线。」'));
const thess = person('thess', 'Thess', '忒斯', gods, line('“Two ferries, two books. I write the borrowers’ names in both; the debt belongs to a person, not a column.”', '「两条船，两本账。借潮的人两本都要记，欠潮的是人，不是一栏账。」'));
const siv = person('siv', 'Siv', '希芙', elves, line('“We could save the root by filling the well with stone. Then every boat on the water would have nowhere to turn.”', '「用石头填井就能保住根。可那样水上每条船都没了掉头的地方。」'));
const wellEvents = [
  scene('pulse-at-the-lip', line('Pulse at the Lip', '井沿脉息'), line('Mael holds a wick above the well. Its reflection beats a little faster than your pulse.', '梅尔把一根灯芯举在井上。倒影跳得比你的脉搏略快。'), [mael],
    fixture('suspended-wick', line('Suspended Wick', '悬灯芯'), line('The flame on the wick is still. Only its reflection races ahead.', '灯芯上的火纹丝不动，只有倒影抢着往前跑。')),
    [choice('study-vein', mael, line('Learn Borrow the Vein · 26G', '学习借脉 · 26金币'), line('Mael teaches you to break the reflection before you make the pledge.', '梅尔教你立契前先划破倒影。'), [learn('borrow-the-vein')], [gold(-26)]),
      choice('steady-wick', mael, line('Steady the Wick', '稳住灯芯'), line('The light helps a ferryman find the turning mark.', '这点光让船工看清了掉头线。'), [aid, heal(8)])], line('Mael lowers the wick when the reflection slows.', '倒影慢下来时，梅尔放低了灯芯。')),
  scene('shores-to-come', line('Shores to Come', '未来的岸'), line('Iri sets three clay shores on the coping. One cracks as the well takes a breath.', '伊里把三个陶岸摆在井沿。井一呼吸，其中一个就裂了。'), [iri],
    fixture('clay-shores', line('Clay Shore Casts', '陶岸模'), line('The deepest cut marks next spring’s nursery bed. The small print beside it belongs to a child.', '最深的刻线是来年春天的苗床，旁边有个孩子的小手印。')),
    [choice('buy-winter-graft', iri, line('Buy a Winter Graft · 64G', '买越冬接枝 · 64金币'), line('Iri wraps a living shoot in damp clay from the broken cast.', '伊里用裂模上剥下的湿泥裹好活枝。'), [offer(elves, 'rare')], [gold(-64)]),
      choice('patch-shore', iri, line('Patch the Broken Shore', '补好裂开的岸'), line('Iri holds the mold while you press the two banks together.', '伊里托着模子，你把两半河岸按回一起。'), [aid, heal(6)])], line('Iri turns the broken mold so the crack faces the well.', '伊里把裂模转了个向，让裂口对着井。')),
  scene('twin-reckoning', line('The Twin Reckoning', '双账清算'), line('Thess has chained two books to the same desk. One is dry, and the other keeps dripping.', '忒斯把两本账锁在同一张桌上。一本干着，另一本滴水不停。'), [thess],
    fixture('chained-books', line('Chained Books', '锁链账册'), line('The dry book tallies who was brought home; the wet one tallies whose bank will be left dry.', '干册记谁被送回了家，湿册记谁家的岸要少一潮。')),
    [choice('pay-for-sounding', thess, line('Learn Wellbottom Echo · 42G', '学习井底回声 · 42金币'), line('Thess drops a weight and teaches you to count back from the return strike.', '忒斯投下铅坠，教你从回声开始倒数。'), [learn('wellbottom-echo')], [gold(-42)]),
      choice('swap-pledge', thess, line('Exchange a Relic for an Ebb Compass', '用遗物换退潮罗盘'), line('A compass takes your relic’s place on the wet page.', '湿页上，你的遗物换成了一枚罗盘。'), [trade(gods, 'uncommon')]),
      choice('sign-both-books', thess, line('Witness Both Tallies', '见证两本账'), line('Thess gives you the page cord to tie in your own knot.', '忒斯把系页绳交给你，让你打自己的结。'), [aid])], line('Thess dries the margin before closing the cover.', '忒斯擦干页边，合上封面。')),
  scene('turning-basin', line('A Basin Left Open', '留一处回船湾'), line('Siv rolls the last stone up to the well. A ferry below turns in the space where the stone would land.', '希芙把最后一块石头滚到井旁。下面一条渡船正借石头将落下的位置掉头。'), [siv],
    fixture('last-stone', line('Last Stone', '最后一块石头'), line('The stone has two fresh levers under it: one points into the well, the other back to the bank.', '石下垫着两根新撬杆：一根指向井里，另一根指回岸边。')),
    [choice('shore-the-bank', siv, line('Reinforce the Bank · 30G', '加固河岸 · 30金币'), line('Siv uses a spare brace to set your chosen piece true.', '希芙拿一根备用撑杆，把你选的装备校正。'), [upgrade, heal(12)], [gold(-30)]),
      choice('keep-basin-open', siv, line('Lever the Stone Back · 5 HP', '撬回石头 · 5点生命'), line('You roll the stone to the bank. Below, an oar dips into clear water.', '你把石头滚回岸上。井下，一柄船桨探进了清水。'), [aid], [hp(5)])], line('Siv chocks the stone before the ferry comes round again.', '希芙在渡船再转回来前把石头楔稳了。')),
];

const floor = (n, title, backdrop, fights, events, socket, bossLore, cardIds) => {
  const id = `act2:f${n}`, depthId = `tower:${n}`;
  const boss = fights.boss.enemies[0];
  return { id, routeId: id, sourcePackId: id, depthId, title, art: art('worlds', backdrop), world, layout: 'climb11',
    fights, events, cardIds, freight: ACT2_FREIGHT, endpoint: {
      targets: [{ id: boss.id, entityKind: 'character', name: line(boss.name, boss.nameZh), faction: boss.faction, art: boss.art, lore: bossLore },
        { ...socket, entityKind: 'object' }],
      order: { kind: 'duel', base: boss.maxHp, step: 6 }, chaos: { kind: 'deliver', itemId: ACT2_FREIGHT.id, base: 40, step: 5 },
    } };
};
const crossingCards = ['dew-reservoir', 'moor-the-skiff', 'shoal-cut', 'silt-screen', 'spring-release', 'turning-pole', 'sound-the-shallows'];
const canopyCards = [...crossingCards, 'snatch-the-tide', 'canopy-ebb', 'wellbottom-echo'];
export const ACT2_FLOORS = deepFreeze([
  floor(24, line('Tide-Root Crossing', '潮根渡'), 'f22-marsh', f24, crossingEvents,
    fixture('weir-intake', line('Weir Intake', '堰口'), line('The flask fits the intake. The tribute pays crew to haul the stranded ferry clear without opening the weir.', '潮汐瓶正好嵌入堰口。贡金用来雇船工，不开堰也能拖出搁浅的渡船。')),
    line('“I have the names of the people on that boat. I also have the names of the villages below this weir.”', '「那条船上的人我都记着。堰下的村庄，我也一个没忘。」'), crossingCards),
  floor(25, line('Inverted Canopy', '倒悬林'), 'f23-spire', f25, canopyEvents,
    fixture('canopy-cradle', line('Canopy Cradle', '林冠吊篮'), line('A full flask will lower the cradle once. The tribute buys the rope to lift it again.', '一满瓶潮能放下吊篮一次。贡金买得起再拉它上来的绳。')),
    line('“Borrowing got those people home. Tell me who should haul the empty lift next spring.”', '「借潮让那些人回了家。告诉我，明春该由谁拉动空吊篮？」'), canopyCards),
  floor(26, line('Dreamtide Well', '梦潮井'), 'f23-spire', f26, wellEvents,
    fixture('ledger-basin', line('Ledger Basin', '合账池'), line('Two channels leave the basin: a night crossing and a dawn reserve. The flask primes both; the tribute hires a crew for each.', '池中分出两路：夜渡与晨储。潮汐瓶引动两路水，贡金为每路都雇一队人。')),
    line('“Put the true cost in both books. I won’t clear the passage by tearing out the page for tomorrow.”', '「两本账都写实价。我不会撕掉明天那页来开路。」'), [...canopyCards, 'borrow-the-vein', 'pulse-stitch']),
]);
