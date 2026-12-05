import { KILN_CLIMB_EVENTS } from './climb-events-kiln.js';
import { BOX, BLUEPRINT, CLASP, RING } from './era-items.js';
import { bargain, card, event, fixture, gold, hp, line, outcome, person, relic, retain } from './era-event-copy.js';

const F = 'furnace-kin', D = 'dwarven', C = 'common', U = 'uncommon', R = 'rare';
const tiers = [C, U, R];
const op = (type, fields = {}) => ({ type, ...fields });
const heal = amount => op('heal', { amount });
const full = op('full-heal');
const upgrade = (count = 1, random = false) => op('upgrade', { count, random });
const remove = (filter = 'ordinary', max = 1) => op('remove', { filter, max });
const linked = itemId => op('linked', { itemId });
const offer = (tier, pool = 'class', choose = false, upgraded = false) => op('card-offer', { tier, pool, choose, upgraded });
const exchange = (faction, tiers, outputFaction, outputTier, count = 1) => op('exchange', { faction, tiers, outputFaction, ...(outputTier && { outputTier }), count });
const fixed = (faction, tier) => relic(faction, tier, true);
const maxHP = amount => op('max-hp', { amount });
const scene = (id, title, intro, cast, prop, options, pass, victory, edges) => event(id, title, intro, cast, [prop], options,
  { pass: outcome(pass), ...victory }, edges);
const fightEnd = (en, zh) => ({ victory: outcome(line(en, zh)) });
const bardinHistory = line('Bardin remembers you raising a card against his Guard. He slides a tool within reach anyway.',
  '巴林还记得你曾对他的守卫举牌，却还是把工具推到你手边。');
const familyHistory = line('The Guard remembers your quarrel at Torg’s bench. The offer still stands.', '守卫记得你在托格工作台前动过手，但这笔交易照旧。');
const ironHistory = line('Seven remembers your first blow. He sets down the same tray between you.', '七号还记得你打来的第一下。他仍把那只托盘放在你们中间。');
const memorialHistory = line('There is a dent where you once struck Seven. The keeper left it as it was.', '你曾打中七号的地方还凹着。店主没把它敲平。');
const miraHistory = line('Mira remembers which side of the valve you struck. She puts out a bowl all the same.', '米拉记得你当时朝阀门哪一边动了手，但还是摆出一只碗。');
const bardin = (lore, profile) => person('bardin', 'bardin-workshop', line('Bardin', '巴林'), lore, profile, { hostilityLore: bardinHistory });
const torg = lore => person('torg', 'torg-family', line('Torg', '托格'), lore, 'solo', { hostilityLore: familyHistory });
const iron = (lore, rivalry = false) => person('ironback', 'ironback', line('Ironback', '铁背'), lore, 'rival',
  { art: 'furnace-warden', hostilityLore: ironHistory, ...(rivalry && { aidSide: 'order', victory: 'ironback-down' }) });
const mira = (lore, profile, rivalry = false) => person('mira', 'mira', line('Mira', '米拉'), lore, profile,
  { hostilityLore: miraHistory, ...(rivalry && { aidSide: 'order', victory: 'mira-down' }) });
const guard = (id, group, name, lore, profile) => person(id, group, name, lore, profile, { art: 'valve-keeper' });
const rivalEdges = (a, b) => [[a, b], [b, a]];

const researcher = scene('researcher', line('Puzzled Researcher', '困惑的研究员'),
  line('The radio hisses in time when the Guards speak. Torg needs parts to find out why.', '守卫一说话，收音机就按拍子响。托格缺零件，你能帮他拼出仪器吗？'),
  [torg(line('“Noise doesn’t keep time! They call it a loose gear. Has everyone forgotten how to test an idea?”', '「杂音哪会这么准！他们说齿轮松了。都忘了怎么验证想法吗？」'))],
  fixture('radio', line('Radio and Scope Frame', '收音机与示波器架'),
    line('The scope frame is empty. The working instrument is in the central lab behind rebel lines.', '示波器只剩空架子。能用的那台还在叛军防线后的中央研究室。')),
  [...[
    [C, U, 1, line('Trade a Common', '交换普通遗物'), line('Torg screws your contacts to the unfinished frame. The tuner still sits empty.', '托格把触点拧上没完工的架子，调谐器还空着。')],
    [U, R, 1, line('Trade an Uncommon', '交换罕见遗物'), line('Torg seats your coil in the unfinished frame. The needle twitches but draws no trace.', '托格把线圈装进没完工的架子。指针一抖，却没画出波形。')],
    [R, R, 2, line('Trade a Rare', '交换稀有遗物'), line('Torg fits your part to the unfinished frame and clears a shelf for the rest of the instrument.', '托格把零件装上没完工的架子，又清出一层搁板留给仪器的其余部分。')],
  ].map(([from, to, n, label, text]) => bargain(`trade-${from}`, 'torg', label, text, [exchange(F, [from], D, to, n)])),
  bargain('drink', 'torg', line('Share a Drink', '陪他喝一杯'), line('Torg sets a purse on the cot and steadies the unfinished frame with his empty cup.', '托格把钱袋放上小床，用空酒杯顶住没完工的架子。'), [gold(150), op('curse', { cardId: 'hungover' })])],
  line('Two short hisses and a long one follow you out.', '两短一长的沙沙声跟到了门口。'),
  fightEnd('Torg ducks under the bench and pulls the plug. The frame stays unfinished.', '托格钻到桌下拔了插头。架子还没装完。'));

const repairman = scene('patchwork-repairman', line('Patchwork Repairman', '拆东墙的维修工'),
  line('Bardin takes a screw from the Guard’s good leg to mend its bad one. Can you help him save both?', '巴林从一条好腿上拆下螺丝，装进守卫的坏腿。你能帮他保住两条腿吗？'),
  [bardin(line('“Hold the knee steady. I’d rather mend it once than have him learn to limp twice.”', '「扶住膝盖。我宁可一次修好，也不想让他学两种跛法。」'), 'lead'),
    guard('battered-guard', 'bardin-workshop', line('Battered Guard', '破损的守卫'), line('“The left knee lent the screw. I remember every joint that has lent me one.”', '「螺丝是左膝借的。哪个关节借过我螺丝，我都记得。」'), 'support')],
  fixture('workbench', line('Workbench', '工作台'), line('Two outlines circle one screw on the bench.', '台面上两个轮廓圈着同一颗螺丝。')),
  [bargain('lend-a-hand', 'bardin', line('Steady the Knee', '扶稳膝盖'), line('The knee catches your knuckle, then turns smoothly on its pin.', '膝盖夹了你的指节，随后在销轴上顺畅转动。'), [upgrade()], [hp(7)]),
    bargain('refit', 'bardin', line('Refit Your Kit', '整修行装'), line('Bardin files one piece to fit and drops the other in the scrap bin.', '巴林锉好一件，把另一件扔进废料桶。'), [remove(), upgrade()], [gold(-60)]),
    bargain('trade-card', 'bardin', line('Trade a Spare Part', '换一件备件'), line('Your spare fills the empty joint. Bardin tests the leg and passes you his tuned tool.', '你的备件填进空关节。巴林试过腿，把调好的工具递给你。'), [op('give', { faction: F, tiers: [C] }), offer(U, 'local', false, true)])],
  line('Bardin puts the screw back in its original leg.', '巴林把螺丝拧回原来那条腿。'),
  fightEnd('Bardin braces the Guard against the bench. Both legs are still there.', '巴林把守卫扶到工作台边。两条腿都还在。'));

const scavenger = scene('scavenger-in-the-rubble', line('Scavenger in the Rubble', '废墟里的拾荒炉'),
  line('Seven is pinned under a slab, one hand over a tray of parts. Lift the slab or make an offer.', '七号卡在石板下，手还护着一盘零件。帮他抬，还是出价？'),
  [iron(line('“Parts go by weight. Names go in a separate tray.”', '「零件按重量分。名字另放一盘。」'))],
  fixture('tray', line('Nameplate Tray', '铭牌托盘'), line('Seven has brushed the grit off every nameplate; the scrap beside them is still dusty.', '七号刷净了每块铭牌上的砂砾，旁边的废料却还蒙着灰。')),
  [bargain('lift', 'ironback', line('Lift the Slab', '抬起石板'), line('The slab tips clear. Seven rights the tray and counts coins onto the stone.', '石板翻开了。七号扶正托盘，把金币数到石头上。'), [fixed(F, C), gold(30)], [hp(7)]),
    bargain('pay', 'ironback', line('Buy a Spare', '买备件'), line('Seven slides a spare from beneath the tray without disturbing the plates.', '七号从托盘下滑出一件备件，没碰乱铭牌。'), [fixed(F, C)], [gold(-45)]),
    bargain('scrap', 'ironback', line('Sell for Scrap', '卖作废料'), line('He weighs your scrap and balances the pan with coins.', '他称了称你的废料，用金币压平秤盘。'), [remove(), gold(25)])],
  line('Seven edges the tray a little farther from the slab.', '七号把托盘往石板外又挪了一点。'),
  fightEnd('Seven pulls the tray beneath the slab. Nothing comes loose.', '七号把托盘拖到石板底下，什么也没掉出来。'));

const pot = scene('watering-down-the-pot', line('Watering Down the Pot', '越兑越稀的配给锅'),
  line('Mira adds water. The pipe regulator shuts the valve. Buy a bowl or step between them.', '米拉再添一瓢水，管工便拧紧了阀。你要买这锅汤，还是插手？'),
  [mira(line('“When winter comes I cut a new notch. That doesn’t make the scoop hold any more.”', '「每过一个冬天我就刻一道。刻了，勺里也不会多盛一点。」'), 'rival', true),
    person('pipe-regulator', 'regulator', line('Pipe Regulator', '管工'), line('“Open it all the way and the next stove goes dry.”', '「全拧开，下一口灶就没水了。」'), 'rival',
      { aidSide: 'chaos', victory: 'regulator-down', art: 'valve-keeper' })],
  fixture('ladle', line('Notched Ladle', '刻痕长勺'), line('The newest winter notch is pale against the handle.', '最新一道冬刻在勺柄上露着浅色木茬。')),
  [bargain('ration', 'mira', line('Fund a Full Ration', '凑足一份口粮'), line('Mira tips grain into the pot until the ladle stands up.', '米拉倒进粮食，稠得勺子立在锅里。'), [maxHP(6), heal(25)], [gold(-50)]),
    bargain('soup', 'mira', line('Buy Soup', '买汤'), line('Mira dips below the foam and sets the steaming bowl on the counter.', '米拉伸勺撇过浮沫，把冒热气的碗放上柜台。'),
      [op('heal-roll', { outcomes: [{ heal: 15 }, { heal: 28, cardId: 'forge-tonic' }] })], [gold(-35)])],
  line('The pot simmers below its fill line.', '锅里的汤在水线下咕嘟冒泡。'),
  { 'mira-down': outcome(line('The Regulator closes the feed and shows you how to vent the pipe.', '管工关上进水，给你示范怎么泄汽。'), [card('steam-vent')]),
    'regulator-down': outcome(line('Mira catches the rocking pot and sets a sealed tonic beside your bowl.', '米拉扶住晃动的锅，把封好的补剂放到你碗边。'), [card('forge-tonic')]) }, rivalEdges('mira', 'regulator'));

const trader = scene('trader', line('The Trader Who Quit Drinking', '戒酒的收购商'),
  line('Torg has traded his cup for a scale. What Guard parts have you brought to sell?', '托格把酒杯换成了一架秤。他收守卫零件，你带了什么？'),
  [torg(line('“Five years to build that capture drum. I proved they speak in code; I still can’t tell what they say. My girl was born around two years into it. I put my cup down that day.”',
    '「捕捉鼓造了五年。我证明他们在说暗语，可还听不懂。开工约两年时女儿出生，那天我就放下了酒杯。」'))],
  fixture('capture-drum', line('Capture Drum and Cold Wreck', '捕捉鼓与冷却的残骸'),
    line('The drum stores the timing, not the meaning. Only Furnace-kin manufacture Molten Cores: they burn from birth and melt down at death. The wreck has no intact decoder for dwarves to study.', '鼓只存节拍，不存意思。只有熔炉族造得出熔融炉芯：从出生就燃烧，死时熔毁。残骸里没有完好的解码器可供矮人研究。')),
  [bargain('salvage', 'torg', line('Sell Guard Salvage', '卖守卫零件'), line('Torg takes the part off the scale and clips it beside the drum.', '托格从秤上拿走零件，把它夹在捕捉鼓旁。'), [op('salvage', { faction: F, tiers })]),
    bargain('charity', 'torg', line('Take Road Money', '收下路费'), line('Torg slides thirty coins across the empty scale. “Good luck out there. Those machines aren’t running right.”', '托格越过空秤推来三十枚金币。「路上好运。那些机器运转得不对劲。」'), [op('charity')])],
  line('Torg takes the weights off the scale and covers the drum.', '托格撤下砝码，盖住捕捉鼓。'),
  fightEnd('Torg stops the drum with his palm. The spool falls silent.', '托格用手掌按住鼓，卷轴停了声。'));

const chief = scene('chief-tech', line('One-Armed Chief Tech', '断臂的技师长'),
  line('Bardin’s new hand holds the plate steady, but the clasp is out of reach. Lend him a hand and he can teach you.', '巴林的假手夹稳了钢板，却够不到卡扣。搭把手，他就能腾出手教你。'),
  [bardin(line('“I can hold the plate or point to the catch. You can do both; that’s what I’m teaching.”', '「我能夹钢板，或者指卡榫。你两样都能做，我就教这个。」'), 'solo')],
  fixture('jig', line('Prosthetic Jig', '义肢夹具'), line('The prosthetic thumb is worn smooth where it has guided apprentices’ hands.', '假拇指引着学徒练了太多次，磨得发亮。')),
  [bargain('joint-trade', 'bardin', line('Trade a Joint', '换接头'), line('The dwarven joint fits the jig; Bardin hangs the old piece above his scales.', '矮人接头正好装进夹具；巴林把旧件挂到秤上方。'), [exchange(D, [C], F, U), gold(50)]),
    bargain('take-clasp', 'bardin', line('Reach the Clasp', '够到卡扣'), line('The plate springs and pinches, but the catch finally seats. Bardin unclips the spare for you.', '钢板弹起夹了一下，卡榫终于就位。巴林解下一只备用卡扣给你。'), [linked(CLASP)], [hp(12)]),
    bargain('chief-heal', 'bardin', line('Dress Your Wounds', '包扎伤口'), line('Bardin clamps a strip of cloth in his jig and wraps your hand.', '巴林用夹具夹住布条，给你裹好手。'), [heal(15)]),
    bargain('chief-upgrade', 'bardin', line('Tune One Card', '调校一张牌'), line('Bardin pins the work to its plate and files the catch flush.', '巴林把工件夹在钢板上，将卡榫锉平。'), [upgrade()])],
  line('Bardin props the steel plate against the jig.', '巴林把钢板靠在夹具上。'),
  fightEnd('Bardin releases the plate and the jig springs open.', '巴林松开钢板，夹具猛地张开。'));

const toll = scene('ironback-toll', line('Ironback Caught Between', '两面都收的铁背'),
  line('Ironback takes the toll; the scout drops the bar again. Pay, trade, or pick a side.', '铁背刚收下路费，斥候又放下了栏杆。付钱、换件，还是挑一边？'),
  [iron(line('“Both sides pay me. Neither will take the other’s tokens. Try weighing that.”', '「两边都给我钱，谁也不认对方的筹码。你称称看。」'), true),
    person('rebel-scout', 'scout', line('Rebel Scout', '叛军斥候'), line('“Our tokens say who already paid us, not who paid him.”', '「我们的筹码只记谁给我们付过钱，不记谁给他付过。」'), 'rival',
      { aidSide: 'chaos', victory: 'scout-down', art: 'valve-keeper' })],
  fixture('scales', line('Toll Scales', '路费秤'), line('Square Guard tokens will not fit into the round rebel slot.', '方形守卫筹码塞不进叛军的圆投币口。')),
  [bargain('toll', 'ironback', line('Pay for a Spare', '付钱买备件'), line('Ironback lifts the bar with his shoulder and pushes a spare across the scale.', '铁背用肩顶起栏杆，从秤上推来一件备件。'), [fixed(F, U)], [gold(-70)]),
    bargain('trade-upgraded', 'ironback', line('Trade Tuned Gear', '换调好的装备'), line('Your tuned gear props up the bar. Ironback hands you a spare and binds your scrape.', '调好的装备撑住了栏杆。铁背递来备件，又替你包住擦伤。'), [remove('upgraded'), fixed(F, U), heal(15)])],
  line('The bar drops into the same worn notch.', '栏杆又落进那道磨旧的槽。'),
  { 'ironback-down': outcome(line('The Scout raises the bar and taps out a path along the rail.', '斥候抬起栏杆，沿铁轨敲出一条路。'), [card('kiln-tap')]),
    'scout-down': outcome(line('Ironback sets the bar aside and opens his tray of small spares.', '铁背把栏杆放到一旁，打开装小备件的盘。'), [fixed(F, C)]) }, rivalEdges('ironback', 'scout'));

const ticket = scene('ration-ticket', line('Half a Ration Ticket', '半张配给票'),
  line('Mira tears the last meal ticket in two. She needs a sack carried and has kept some soup hot.', '米拉把最后一张饭票撕成两半。她缺人搬粮，也留了口热汤。'),
  [mira(line('“Two halves still have to feed two people. Paper tears easier than bread.”', '「两张半票也得喂饱两个人。纸比面包好撕。」'), 'solo')],
  fixture('ticket-punch', line('Ticket Punch', '饭票孔钳'), line('Each half has a hole just inside the torn edge.', '两张半票的撕口边各打了一个洞。')),
  [bargain('buy-ticket', 'mira', line('Buy a Ticket', '买饭票'), line('Mira punches your ticket and opens the cupboard beneath the counter.', '米拉打好票，打开柜台底下的橱柜。'), [fixed(D, U)], [gold(-80)]),
    bargain('carry-sack', 'mira', line('Carry the Grain', '搬粮袋'), line('The sack splits at your shoulder, but the grain lands in Mira’s bin.', '粮袋在你肩上裂开，粮食却刚好落进米拉的粮箱。'), [gold(110), offer(U)], [hp(10)]),
    bargain('ticket-soup', 'mira', line('Take Hot Soup', '喝口热汤'), line('Mira tips the last hot spoonful into your cup.', '米拉把最后一勺热汤倒进你的杯里。'), [heal(10)])],
  line('Mira clips the half tickets to the counter.', '米拉把两张半票夹在柜台上。'),
  fightEnd('The ticket punch falls shut. Mira pushes the grain bin behind the counter.', '孔钳啪地合上。米拉把粮箱推回柜台后。'));

const wanderers = scene('two-wanderers', line('Two Wanderers', '两位流浪者'),
  line('The girl offers her father’s box for something she can use on the road. Her Guard holds the pack while she waits for your offer.', '姑娘想拿父亲的盒子换件上路用的东西。守卫替她背着包，等你开价。'),
  [person('daughter', 'torg-family', line('Torg’s Daughter', '托格的女儿'), line('“I’m eighteen. I’ve seen enough workbenches. I’d rather see what’s past the next bend.”', '「我十八岁了。工作台看够了，想看看下个弯后面是什么。」'), 'lead', { hostilityLore: familyHistory }),
    guard('family-guard', 'torg-family', line('Family Guard', '家卫'), line('“The rebels destroyed the lab. Torg was dying when he gave me his last order: get his girl, the decoder and his notes somewhere safe.”', '「叛军毁了研究室。托格临终前最后一道命令，是带女儿、解码器和笔记去安全的地方。」'), 'support')],
  fixture('travel-pack', line('Travel Pack', '行囊'), line('A bundle of wartime notes is tied beside a well-used trail map.', '一捆战时笔记绑在翻旧了的路线图旁。')),
  [bargain('take-box', 'daughter', line('Trade for the Cipher Box', '换解密盒'), line('She stows your relic in the pack and puts her father’s decoder in your hand. It hums in time with the Guard.', '她把遗物放进行囊，把父亲的解码器递给你。它和守卫同拍嗡鸣。'), [op('give', { faction: D, tiers }), linked(BOX)]),
    bargain('directions', 'daughter', line('Take Trail Directions', '听取路线指引'), line('She chalks a bend in the trail onto a flat stone and shoulders her pack.', '她在平石上画出小路的转弯，背起行囊。'), [op('pass')])],
  line('The Guard reties the pack and the girl leads on.', '守卫重新扎紧行囊，姑娘走到了前头。'),
  fightEnd('The Guard backs away with the girl and the pack. The box goes with them.', '守卫护着姑娘和行囊退开。盒子也跟着他们走了。'));

const manual = scene('last-manual', line('The Last Manual', '最后一本手册'),
  line('Bardin lays the last manual on your knees. His hand can no longer hold a pen. What will you learn?', '巴林把最后一本手册摊在你膝上。他的手握不住笔了，你要学哪一招？'),
  [bardin(line('“Read the margin too,” says white-haired Bardin. “The apprentices caught things I missed.”', '白发巴林说：「边上的批注也读。学徒看出了我漏掉的东西。」'), 'lead'),
    person('apprentice', 'bardin-workshop', line('Apprentice', '学徒'), line('“The last three corrections aren’t his. We signed each one so you can ask us why.”', '「最后三处不是他改的。我们各自签了名，你尽管问为什么。」'), 'support')],
  fixture('manual', line('Last Manual', '最后一本手册'), line('Corrections crowd the hinge diagram in several different hands.', '铰链图边挤满几种不同笔迹的改注。')),
  [bargain('study', 'bardin', line('Practice Two Moves', '练两招'), line('Bardin keeps the page open while you work both motions until your fingers ache.', '巴林按住书页，你把两个动作练到手指发疼。'), [upgrade(2)], [hp(10)]),
    bargain('manual-trade', 'bardin', line('Strip and Rebuild', '拆件重装'), line('The apprentice puts the stripped piece in a bin and lifts a relic from the finished shelf.', '学徒把拆下的件放进箱里，从成品架上取下一件遗物。'), [fixed(D, R), remove()], [gold(-100)]),
    bargain('clasp-blueprint', 'bardin', line('Trade Clasp for Blueprint', '用卡扣换蓝图'), line('Bardin fits the Clasp to the example joint and unpins his master drawing.', '巴林把卡扣装到示范关节上，取下大师图样。'), [linked(BLUEPRINT)])],
  line('The apprentice marks your page with a thin brass strip.', '学徒用薄黄铜条夹住你读到的那页。'),
  fightEnd('The apprentice closes the manual over Bardin’s shaking hands.', '学徒在巴林颤抖的双手上合起手册。'));

const monument = scene('monument-of-patches', line('Monument of Patches', '满身补丁的纪念碑'),
  line('Ironback’s core gauge reads eleven percent. He unhooks a copper ring and asks if you will carry it.', '铁背胸口只亮着十一格中的一小截，表上写着百分之十一。他解下铜环，问你愿不愿意带走。'),
  [iron(line('“Eleven percent. Enough to say every name in this ring.” Seven recites them without looking down.', '「百分之十一。够念完环里每个名字。」七号没低头，一个个念了出来。'))],
  fixture('core-meter', line('Core Meter', '炉芯表'), line('The needle sits at 11%. The copper ring is scratched on the inside with names, not numbers.', '指针停在百分之十一。铜环内侧刻的是名字，不是编号。')),
  [bargain('buy-bearing', 'ironback', line('Buy a Fine Spare', '买上等备件'), line('Seven opens the last compartment and slides it shut with a single finger.', '七号打开最后一格，再用一根手指轻轻推合。'), [fixed(F, R)], [gold(-120)]),
    bargain('take-ring', 'ironback', line('Carry the Copper Ring', '带走铜环'), line('The ring leaves a pale band on Seven’s wrist. He repeats the names as you pocket it.', '铜环离手，七号腕上露出一圈浅痕。你收好环时，他又念了一遍名字。'), [linked(RING)]),
    bargain('strip-cards', 'ironback', line('Strip One or Two Cards', '拆掉一至两张牌'), line('Seven steadies the vise as the stripped pieces clatter onto the floor.', '七号扶住虎钳，拆下的件叮当落地。'), [remove('ordinary', 2)], [op('lose-hp', { amount: 5, perRemoval: true })])],
  line('Seven loops the ring back onto his wrist.', '七号把环重新套回手腕。'),
  fightEnd('Seven braces himself against the monument. The ring stays in his hand.', '七号撑住纪念碑。铜环还握在他手里。'));

const hearth = scene('orphan-hearth', line('The Orphan Hearth', '地下孤儿灶'),
  line('Mira has built a stove low enough for the children to reach. Feed the fire or learn a move from its Guard.', '米拉把一口灶砌得很低，孩子也够得着。添点柴，还是跟守卫练一招？'),
  [mira(line('“If I don’t come back one day, they can reach the pot without climbing.”', '「哪天我回不来，孩子们不用爬高也能摸到锅。」'), 'lead'),
    guard('veteran-guard', 'mira', line('Veteran Guard', '老守卫'), line('“I watch the coals, not the children. They know when to stir.”', '「我看的是炭火，不是孩子。他们知道什么时候搅锅。」'), 'support')],
  fixture('stove', line('Low Stove', '矮灶'), line('The fire door is at a child’s shoulder; a smaller poker hangs beside it.', '炉门只到孩子肩头，旁边挂着一把小火钩。')),
  [bargain('fund-hearth', 'mira', line('Fund the Hearth', '资助孤儿灶'), line('A child stacks the new fuel by the low stove while Mira fills your bowl.', '孩子把新柴码在矮灶边，米拉给你盛满一碗。'), [maxHP(10), heal(25)], [gold(-100)]),
    bargain('learn-rare', 'mira', line('Practice with the Guard', '跟守卫练习'), line('The Guard pulls the bench aside and chalks your chosen step on the floor.', '守卫挪开长凳，用粉笔把你选的步法画在地上。'), [offer(R, 'class', true)], [hp(8)]),
    bargain('rebuild-hearth', 'mira', line('Refit the Stove', '改装矮灶'), line('The donated part fits the grate; Mira rakes the discarded piece out of the ash.', '捐的零件装进了炉篦，米拉从灰里耙出弃件。'), [exchange(null, [C], null, U), remove()])],
  line('The children take turns stoking the low fire.', '孩子们轮流拨旺矮灶里的火。'),
  fightEnd('The veteran backs up to shield the stove. Mira slides the pot to safety.', '老守卫退到灶前挡住它，米拉把锅推到安全处。'));

const lab = scene('central-lab', line('Central Lab', '中央研究室'),
  line('The tapes turn, but the speaker still hisses. The old researchers need something that can read the signal.', '磁带转起来，喇叭里还是沙沙声。老研究员缺一件读懂它的东西。'),
  [person('old-researcher', 'torg-family', line('Old Researcher', '老研究员'), line('“Another ten years those tapes have waited. Only Torg’s box can make the wartime voices intelligible.”', '「这些带子又等了十年。只有托格的盒子能让战时的声音变得听得懂。」'), null, { hostilityLore: familyHistory })],
  fixture('tapes', line('Tape Shelves', '磁带架'), line('The shelf tags date the reels to the war. Fresh leader tape is spliced onto each one.', '标签写着战时的录制日期。每卷都已接好新的引带。')),
  [bargain('ordinary-lab', 'old-researcher', line('Trade Lab Parts', '交换研究室零件'), line('The researcher shelves your part by its grade and brings down a dwarven piece from the same shelf.', '研究员按等级把零件放上架，从同一层取下一件矮人遗物。'), [exchange(F, tiers, D)]),
    bargain('decode', 'old-researcher', line('Surrender Box and Decode', '交盒破译'), line('The Box clicks into the reader and the hissing gives way to voices. The lab hangs the Cipher Log and sets a permanent Furnace-kin seat in the Senate.', '盒子卡入读带机，沙沙声变成了说话声。研究室挂起破译铜片，为熔炉族在议会设下永久席位。'), [linked('decode')])],
  line('The take-up reel stops and the room goes quiet.', '收带轮停了，屋里安静下来。'));

const anvil = scene('cold-anvil', line('The Cold Anvil', '无火的铁砧'),
  line('The anvil is cold, but the apprentice has laid out the tools. Put down what you want mended.', '铁砧没生火，学徒却摆好了工具。把要修的东西放上来吧。'),
  [person('senior-apprentice', 'bardin-workshop', line('Senior Apprentice', '资深学徒'), line('“Watch the bearing slip in. We can mend that joint now without taking another one apart.”', '「看轴承滑进去。现在修好这处关节，不用再拆另一处了。」'), null, { hostilityLore: bardinHistory }),
    guard('helper-guard', 'bardin-workshop', line('Helper Guard', '帮工守卫'), line('“Both my legs have all their screws.”', '「我两条腿的螺丝都齐全。」'))],
  fixture('anvil', line('Cold Anvil', '冷铁砧'), line('A spare pin lies between two intact joints on the cold face.', '冷铁砧上摆着两个完好的关节，中间搁着一枚备用销。')),
  [bargain('mend', 'senior-apprentice', line('Mend and Tune', '包扎并调校'), line('The apprentice binds your hand and seats a pin in the piece you laid down.', '学徒包住你的手，把销装进你放下的那件装备。'), [heal(25), upgrade()]),
    bargain('reforge', 'senior-apprentice', line('Reforge a Relic', '重铸遗物'), line('The apprentice slides the old part out of the vise and shows you the stronger fitting.', '学徒从虎钳移出旧件，给你看更结实的配件。'), [exchange(null, [C, U], null, 'next')]),
    bargain('anvil-rare', 'senior-apprentice', line('Choose a Masterwork', '挑一件杰作'), line('The apprentice locks your chosen piece into its mount and wraps it for the road.', '学徒给你选的工件锁好底座，包起来便于携带。'), [offer(R, 'class', true, true)], [gold(-70)])],
  line('The helper puts the untouched tools back into their slots.', '帮工把没用过的工具放回原位。'));

const junk = scene('junk-shop', line('Ironback’s Junk Shop', '铁背旧货铺'),
  line('Ironback stands motionless outside the shop. The young keeper points to the empty groove around his wrist.', '店门口的铁背再也不动了。年轻店主指着他手腕上空出来的一圈。'),
  [person('young-shopkeeper', 'ironback', line('Young Shopkeeper', '年轻店主'), line('“Seven taught me every name. He’d say them as he showed me which tray to use.”', '「每个名字都是七号教我的。他一边念，一边教我该放哪只托盘。」'), null, { hostilityLore: memorialHistory })],
  { ...fixture('ironback-statue', line('Deactivated Ironback', '停机的铁背'), line('The core is dark. A clean groove circles the still wrist: a place for remembrance, not a switch.', '炉芯已经熄灭。静止的手腕上留着一道干净的环槽，那是纪念的位置，不是开关。')), group: 'ironback', hostilityLore: memorialHistory },
  [bargain('return-ring', 'young-shopkeeper', line('Hang the Copper Ring', '挂回铜环'), line('The ring settles into the groove. The keeper lays out the bearing and nameplate; Seven does not move.', '铜环落进环槽。店主摆出轴承和铭牌，七号一动没动。'), [linked('memorial'), full]),
    bargain('shop-uncommon', 'young-shopkeeper', line('Buy a Local Spare', '买本地备件'), line('The keeper sorts through Seven’s tray, then the dwarven drawer if needed, and wraps a spare.', '店主先找七号的托盘，必要时再拉开矮人的抽屉，包起一件备件。'), [relic(F, U, false)], [gold(-90)]),
    bargain('clean-up', 'young-shopkeeper', line('Patch Up and Clear Out', '包扎并清理'), line('The keeper takes the worn piece off your hands and rinses the grit from your cuts.', '店主收下磨损的东西，把你伤口里的碎砂洗掉。'), [heal(20), remove('starter-or-curse')])],
  line('The keeper wipes dust off the still wrist.', '店主擦掉静止手腕上的灰。'));

const canteen = scene('smoking-canteen', line('The Smoking Canteen', '重新冒烟的食堂'),
  line('Steam rises from the pot, and this time Mira adds no water. Sit down to eat or help prepare the next pot.', '锅里冒出热气，这次米拉没往里添水。坐下吃，还是帮她备下一锅？'),
  [mira(line('Silver-haired Mira taps the scoop. “This pot is full. That’s what we managed here, not a promise that nobody else runs short.”', '银发米拉敲敲勺子：「这口锅满了。是我们这儿办到的，不是说别处就不缺了。」')),
    guard('helper-guard', 'mira', line('Green-Badged Helper', '绿徽帮工守卫'), line('The helper fills a bowl to its old mark, then sets it carefully on your table.', '帮工把汤盛到碗沿旧刻线，再稳稳端到你桌上。'))],
  fixture('soup-pot', line('Soup Pot', '汤锅'), line('The old winter notches are still on the scoop, but the new grain is thick enough to catch on it.', '勺柄还留着旧年的冬刻。新粮够稠，能挂在勺上。')),
  [bargain('meal', 'mira', line('Sit Down to Eat', '坐下吃饭'), line('Mira sets down a full bowl and the helper pulls out a chair.', '米拉放下一满碗汤，帮工拉开椅子。'), [full]),
    bargain('prep-meal', 'mira', line('Prepare the Next Pot', '备下一锅'), line('The helper hangs two newly tuned pieces to cool as Mira starts the next pot.', '米拉起下一锅时，帮工把两件新调好的装备挂起来晾凉。'), [maxHP(8), upgrade(2, true)], [gold(-60)]),
    bargain('buy-rare', 'mira', line('Buy a Dwarven Relic', '买矮人遗物'), line('Mira lifts a relic off the high shelf and uses the coins to weigh down her flour order.', '米拉从高架取下遗物，把金币压在订面粉的单子上。'), [fixed(D, R)], [gold(-100)])],
  line('Steam follows you to the doorway; the soup stays thick.', '热气跟到门口，锅里的汤仍然浓稠。'));

const supplyIntros = {
  'two-hands': line('A stuck bypass traps steam between two hands. Take the wheel or help one side.', '两只手间的旁通阀卡住了，蒸汽排不出去。搭把手，或帮其中一方。'),
  'last-cart': line('The last cart’s brake rope frays as the passengers gather. Bind the rope or help someone aboard.', '乘客聚到末班矿车旁，刹车绳正在散股。扎紧绳子，或帮人上车。'),
  'two-aprons': line('An apprentice waits beside a dented shield. Take the other handle or buy a lesson.', '学徒守着凹陷的盾等搭档。握住另一侧，或买一课。'),
  hammer: line('An empty hammer strikes bare stone. Catch the next blow or fit a stop pin.', '空蒸汽锤砸在裸石上。接住下一锤，或装上止动销。'),
};
const supply = Object.keys(supplyIntros).map(id => retain(KILN_CLIMB_EVENTS.find(room => room.id === id), supplyIntros[id]));
export const KILN_ERA_EVENTS = {
  0: [lab, anvil, junk, canteen], 1: [wanderers, manual, monument, hearth], 2: [trader, chief, toll, ticket],
  3: [researcher, repairman, scavenger, pot], 4: supply, 5: supply,
};
