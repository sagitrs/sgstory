import { deepFreeze } from '../engine/types.js';
import { attack, block, card, draw, energy, status } from './builders.js';
import { event, fixture, gold, line, outcome, relic as grantRelic } from './era-event-copy.js';
import { TOWER_RELICS } from './tower-keywords.js';

const humans = 'humans', demons = 'demons', world = 'act3';
const art = (kind, id) => `./assets/art/${kind}/${id}.webp`;
export const ACT3_FACTIONS = deepFreeze({
  [humans]: { id: humans, faction: humans, aidSide: 'order', name: line('Humans', '人族'), emblem: 'stitched-banner' },
  [demons]: { id: demons, faction: demons, aidSide: 'chaos', name: line('Demons', '魔族'), emblem: 'horned-bell' },
});
export const ACT3_FREIGHT = deepFreeze({ id: 'bell-clapper', price: 30, name: line('Bell Clapper', '钟舌') });

const local = (id, en, zh, portrait, rarity, type, cost, target, effects, upgraded, keywords) => ({
  ...card(id, en, rarity, type, cost, target, effects, { effects: upgraded }),
  'zh-CN': zh, art: art('cards', portrait), ...keywords,
});
export const ACT3_LOCAL_CARDS = deepFreeze([
  local('seam-guard', 'Seam Guard', '护缝', 'brass-buckler', 'common', 'attack', 1, 'single-enemy',
    [attack(6), block(5)], [attack(8), block(7)]),
  local('relay-step', 'Relay Step', '交接步', 'smoke-step', 'uncommon', 'skill', 1, 'self',
    [block(8), draw(1)], [block(10), draw(1)]),
  local('dawn-refrain', 'Dawn Refrain', '晨调复唱', 'twin-cut', 'rare', 'attack', 2, 'single-enemy',
    [attack(8, 2), block(5)], [attack(10, 2), block(7)]),
  local('lamplight-dressing', 'Lamplight Dressing', '灯下包扎', 'second-wind', 'rare', 'skill', 1, 'self',
    [block(9), { type: 'heal', amount: 4 }], [block(12), { type: 'heal', amount: 6 }], { flags: { exhaust: true } }),
  local('split-palisade', 'Split the Palisade', '破栅', 'breaching-blow', 'common', 'attack', 1, 'single-enemy',
    [attack(13)], [attack(16)], { selfHpCost: 2 }),
  local('hold-the-gap', 'Hold the Gap', '堵缺口', 'hold-fast', 'uncommon', 'attack', 1, 'single-enemy',
    [attack(4), block(6)], [attack(6), block(8)], { hpLossScale: 2 }),
  local('last-peal', 'Last Peal', '终响', 'sundering-arc', 'rare', 'attack', 2, 'all-enemies',
    [attack(15)], [attack(19)], { selfHpCost: 3, hpLossScale: 2 }),
  local('muffle-the-rope', 'Muffle the Rope', '裹钟绳', 'shadow-cloak', 'common', 'skill', 1, 'self',
    [block(8), status('weak', 1, 'all-enemies')], [block(11), status('weak', 1, 'all-enemies')]),
]);

const bound = (faction, id, en, zh, portrait, effect) => ({ scope: 'floor', ownerWorld: world,
  aid: ACT3_FACTIONS[faction].aidSide, card: { id, name: en, 'zh-CN': zh, faction, art: art('cards', portrait),
    rarity: 'special', type: 'skill', cost: 0, targetMode: 'self', effects: [draw(1), effect], flags: { exhaust: true } } });
export const ACT3_BOUND_SKILLS = deepFreeze([
  bound(humans, 'shift-toll', 'Shift Toll', '交班钟', 'brace', block(6)),
  bound(demons, 'vigil-bell', 'Vigil Bell', '守夜钟', 'first-spark', energy(1)),
]);

const relic = (id, en, zh, faction, rarity, portrait, hooks, detail) => ({ id, name: line(en, zh), faction, world,
  rarity, art: art('relics', portrait), hooks, description: detail });
const open = (...onCombatStart) => ({ onCombatStart });
export const ACT3_RELICS = deepFreeze([
  { ...TOWER_RELICS.find(def => def.id === 'cork-bracer'), name: line('Cork Bracer', '软木护腕'),
    world, faction: humans, art: art('relics', 'reed-strainer'),
    description: line('After the first enemy hit that takes HP, gain 4 Block.', '每场战斗首次被敌人击中并掉血后，获得4点格挡。') },
  relic('watch-glass', 'Watch Glass', '值守镜', humans, 'common', 'morning-lens', open(block(3), draw(1)),
    line('Open: gain 3 Block and draw 1.', '开场获得3点格挡并抽1张牌。')),
  relic('spare-tongue', 'Spare Tongue', '备用簧舌', demons, 'common', 'falling-pin', open(energy(1)),
    line('Open: gain 1 Energy.', '开场获得1点能量。')),
  relic('stitch-counter', 'Stitch Counter', '计针轮', humans, 'uncommon', 'brass-ephemeris', open(status('dexterity', 1)),
    line('Open: gain 1 Dexterity.', '开场获得1点敏捷。')),
  relic('dusk-wick', 'Dusk Wick', '暮灯芯', demons, 'uncommon', 'emberspoon', open(status('strength', 1)),
    line('Open: gain 1 Strength.', '开场获得1点力量。')),
  relic('watchwheel', 'Watchwheel', '轮值轮', humans, 'rare', 'safety-valve', { onTurnStart: [block(3)] },
    line('Start of turn: gain 3 Block.', '回合开始时获得3点格挡。')),
  relic('names-in-brass', 'Names in Brass', '铜刻名册', demons, 'rare', 'lodged-rivet', open(status('morning-rite', 1)),
    line('Open: gain Morning Rite 1.', '开场获得1层晨仪。')),
]);
// Cork Bracer is already supplied by the combat kernel.
export const act3Modifiers = items => ACT3_RELICS.filter(def => items.includes(def.id) && !def.trigger);

const move = (type, name, nameZh, ...effects) => ({ type, name, nameZh, effects });
const hit = (en, zh, amount, hits) => move('attack', en, zh, attack(amount, hits));
const guard = (en, zh, amount) => move('block', en, zh, block(amount));
const wait = (en, zh) => move('wait', en, zh);
const rite = (en, zh) => move('mixed', `${en} · Morning Rite 1`, `${zh} · 晨仪1`, status('morning-rite', 1));
const curse = (en, zh, cardId) => move('mixed', `${en} · Add ${cardId === 'pain' ? 'Pain' : 'Doubt'} to discard`,
  `${zh} · 弃牌堆加入${cardId === 'pain' ? '疼痛' : '疑虑'}`, { type: 'add-card', cardId, amount: 1, pile: 'discardPile' });
const enemy = (id, name, nameZh, faction, portrait, maxHp, ...intents) => ({ id, name, nameZh, faction,
  art: art('enemies', portrait), maxHp, intents });
const encounter = (id, name, nameZh, ...enemies) => ({ id, name, nameZh, enemies });
const watch = (hp, ...intents) => enemy('stitch-watch', 'Stitch Watch', '缝旗岗卫', humans, 'furnace-warden', hp, ...intents);
const vigil = (hp, ...intents) => enemy('horn-vigil', 'Horn Vigil', '角铃夜守', demons, 'void-sentinel', hp, ...intents);
const f27 = {
  repeatIntent: wait('Clear the Shift Lane', '清出换班道'),
  normal: [
    encounter('seam-walk', 'Seam Walk', '旗缝栈道', watch(28, rite('First Count', '初点'), hit('Crossbar', '横杆', 8), guard('Tuck the Hem', '掖旗边', 4))),
    encounter('wick-steps', 'Wick Steps', '灯芯阶', vigil(28, hit('Wick Snap', '甩灯芯', 7), rite('Call the Names', '点名'), hit('Twin Knocks', '双叩', 4, 2))),
    encounter('footbridge-pair', 'Footbridge Pair', '窄桥双岗', watch(17, guard('Brace the Plank', '稳桥板', 3), hit('Pole Check', '横杆试挡', 7)),
      vigil(16, hit('Tap the Rail', '敲桥栏', 5), wait('Leave a Beat', '空一拍'))),
  ],
  elite: encounter('dawn-counter', 'Dawn Counter', '晨点台', enemy('counting-frame', 'Counting Frame', '计更铁架', humans, 'alchemist-construct', 55,
    rite('Raise the Tally', '举起更牌'), hit('Tally Drop', '落牌', 11), wait('Reset the Pins', '复位销钉'), hit('Double Count', '连点', 5, 2))),
  boss: encounter('stitch-line', 'The Stitch Line', '旗缝界线', enemy('dawn-capstan', 'Dawn Capstan', '晨更绞盘', humans, 'piston-colossus', 120,
    rite('Sound the Change', '鸣钟换班'), hit('Swing the Bar', '摆杆', 10), wait('Trade Places', '互换岗位'), hit('Check Both Ends', '分击两端', 4, 2), guard('Dog the Spool', '锁住绳盘', 5))),
};
const f28 = {
  repeatIntent: guard('Slide the Bolt Home', '推栓入槽', 3),
  normal: [
    encounter('shutter-stair', 'Shutter Stair', '闸窗阶', watch(34, hit('Two Shutters', '双窗合', 4, 2), wait('Reach for the Latch', '伸手够闩'), hit('Latch Sweep', '扫闩', 10))),
    encounter('lamp-passage', 'Lamp Passage', '灯廊', vigil(35, guard('Shade the Lamp', '拢灯罩', 4), hit('Two at the Door', '门前两叩', 4, 2), hit('Shoulder the Door', '抵门', 9))),
    encounter('narrow-yard', 'Narrow Yard', '窄院', vigil(23, hit('Corner Tap', '轻叩墙角', 3, 2), wait('Clear the Yard', '让出院心')),
      enemy('courtyard-frame', 'Courtyard Frame', '院中铁架', humans, 'alchemist-construct', 19, wait('Unfold the Struts', '展开撑杆'), hit('Knee Bar', '扫膝杆', 8))),
  ],
  elite: encounter('handover-gate', 'Handover Gate', '交岗门', enemy('counting-frame', 'Counting Frame', '计更铁架', humans, 'alchemist-construct', 64,
    hit('Clip the Hinges', '连敲门轴', 4, 2), guard('Set the Lintel', '架门梁', 5), hit('Drop the Lintel', '落门梁', 13), wait('Take the Weight', '接住重量'))),
  boss: encounter('relief-portcullis', 'Relief Portcullis', '换岗铁闸', enemy('takeover-sentinel', 'Takeover Sentinel', '接岗哨机', demons, 'valve-keeper', 134,
    hit('Double Knock', '两声门响', 4, 2), guard('Lower the Grate', '降铁栅', 5), hit('Open the Sally Port', '猛开侧门', 19), wait('Count the Relief', '清点接班人'))),
};
const f29 = {
  repeatIntent: wait('Set the Bell Rope', '理顺钟绳'),
  normal: [
    encounter('frayed-landing', 'Frayed Landing', '磨绳平台', watch(37, curse('Pull the Fray', '拽开毛边', 'pain'), hit('Burnished Ring', '亮环击', 13), guard('Ward the Fray', '护住磨痕', 4))),
    encounter('echo-hatch', 'Echo Hatch', '回声舱口', vigil(38, curse('Question the Roll', '复问名册', 'doubt'), hit('Hatch Rattle', '震舱盖', 5, 2), wait('Let the Echo Die', '静候回声止息'))),
    encounter('last-landing', 'Last Landing', '顶梯台', watch(22, hit('Cross the Steps', '横切梯阶', 7), wait('Look Over the Rail', '探身望栏外')),
      vigil(22, guard('Cup the Chime', '拢住铃口', 3), curse('Unanswered Name', '名字无人应', 'doubt'), hit('Crack the Spar', '击横桅', 7))),
  ],
  elite: encounter('beam-keeper', 'Beam Keeper', '守梁台', enemy('counting-frame', 'Counting Frame', '计更铁架', humans, 'alchemist-construct', 70,
    curse('Split the Grain', '劈开木纹', 'pain'), hit('Ring Both Pins', '击双销', 5, 2), curse('Missed Count', '漏数一更', 'doubt'), hit('Rafter Fall', '坠椽', 17))),
  boss: encounter('bell-yoke', 'The Bell Yoke', '钟轭', enemy('bell-arbiter', 'Bell Arbiter', '司钟衡机', humans, 'celestial-arbiter', 148,
    curse('Rope Burn', '钟绳擦伤', 'pain'), hit('Heel and Toe', '前后连击', 7, 2), curse('Silence Between Names', '名与名之间的沉默', 'doubt'),
    hit('The Full Swing', '全钟摆击', 22), guard('Hold at the Crown', '稳住钟顶', 7))),
};

const person = (id, en, zh, faction, lore, profile) => ({ id, name: line(en, zh), faction, lore, group: faction,
  aidSide: ACT3_FACTIONS[faction].aidSide, ...(profile && { art: profile.art, combatProfile: profile, victoryOutcomeKey: `${id}-yield` }) });
const choice = (id, target, label, text, effects, cost = []) => ({ choice: { id, target: target.id, label, effects, cost, outcomeKey: id }, text });
const scene = (id, title, intro, cast, prop, choices, pass, yields = []) => event(id, title, intro, cast, [prop], choices,
  { pass: outcome(pass), ...Object.fromEntries(yields.map((text, i) => [cast[i].victoryOutcomeKey, outcome(text)])) },
  cast.some(person => person.group === humans) && cast.some(person => person.group === demons) ? [[humans, demons], [demons, humans]] : []);
const aid = { type: 'aid' };
const heal = amount => ({ type: 'heal', amount });
const learn = cardId => ({ type: 'card', cardId });
const offer = (faction, tier) => grantRelic(faction, tier, true);
const bargain = (id, target, label, text, effect, price) => choice(id, target, label, text, [effect], [gold(-price)]);
const help = (id, target, label, text, amount) => choice(id, target, label, text, [aid, heal(amount)]);

const esa = person('esa', 'Esa', '埃萨', humans, line('“We sew the new shift’s color across the tear. The old color stays underneath, so the next crew knows which seam will give.”', '「换班旗的新颜色缝在裂口上，旧线留在底下。下一班摸一摸，就知道哪道缝会开。」'));
const nar = person('nar', 'Nar', '纳尔', demons, line('“The missing still have their places at the table. When someone comes home, we let them take their own peg down.”', '「失踪的人在桌边还有位置。谁回来了，就让谁亲手摘下自己的木牌。」'));
const jus = person('jus', 'Jus', '尤斯', humans, line('“In the fog you can’t see the next post. If I miss my beat, the last watch might stand out there all morning.”', '「雾里看不见下一岗。我若错一拍，上一班也许会站上整个早晨。」'),
  enemy('rope-post-shield', 'Rope-Post Shield', '绳桩盾卫', humans, 'furnace-warden', 30, hit('Palm the Rail', '推栏', 7), guard('Hold the Post', '把住绳桩', 4)));
const kel = person('kel', 'Kel', '凯尔', demons, line('“A name takes only a breath. Give me the gap between two shift rings and I can keep their faces straight.”', '「念一个名字只要一口气。两次换班钟之间给我留一点空，我就不会记混他们的面孔。」'),
  enemy('rope-post-vigil', 'Rope-Post Vigil', '绳桩夜卫', demons, 'void-sentinel', 30, wait('Brace the Heel', '站稳脚跟'), hit('Twin Taps', '双拍', 4, 2)));
const oma = person('oma', 'Oma', '奥玛', humans, line('“My relief is on the far bank. Until I hear them answer, I stand with Jus.”', '「接我班的人在对岸。没听见回声之前，我就跟尤斯一起守在这儿。」'),
  watch(15, wait('Mind the Rear', '顾后方'), hit('Walk the Rail', '沿栏突进', 5)));
const ilo = person('ilo', 'Ilo', '伊洛', demons, line('“We leave the first lantern unlit. Its shadow tells the families when to turn back toward the village.”', '「头一盏灯不点。望见那段暗处，家属便知道该转身回村了。」'));
const bridgeEvents = [
  scene('seam-under-seam', line('Seam Under Seam', '缝下有缝'), line('A torn banner hangs at elbow height. Esa feels for the join without taking her eyes off the bridge.', '裂旗垂到肘边。埃萨眼睛盯着桥，手沿着旗布摸索接缝。'), [esa],
    fixture('layered-hem', line('Layered Hem', '叠层旗边'), line('Four colors show where the fabric has pulled apart; none of the white thread has broken.', '旗布撕开的地方露出四重颜色，白线却一根没断。')),
    [bargain('learn-seam-guard', esa, line('Learn Seam Guard · 26G', '学习护缝 · 26金币'), line('Esa shows you how to catch the pole against the reinforced side.', '埃萨教你用加固的一侧接住旗杆。'), learn('seam-guard'), 26),
      help('lace-the-hem', esa, line('Lace the Loose Hem', '系紧松开的旗边'), line('You finish the last stitch just as the relief rounds the corner.', '你缝完最后一针，接班人恰好转过拐角。'), 6)], line('Esa pins the loose edge under her elbow.', '埃萨用胳膊肘压住松开的旗边。')),
  scene('empty-peg', line('The Empty Peg', '空钉'), line('Nar is carving a peg shorter than the rest. Beside him, the supper bench has one untouched bowl.', '纳尔削着一枚比别的都短的木钉。他旁边的饭凳上，有只碗没人动过。'), [nar],
    fixture('peg-rack', line('Supper Peg Rack', '饭厅木钉架'), line('Late arrivals hang their coats low, where their children can reach them.', '迟归的人把外套挂在低处，好让孩子们够着。')),
    [bargain('buy-spare-tongue', nar, line('Buy a Demon Fitting · 28G', '买魔族配件 · 28金币'), line('Nar unwraps a fitting from an old supper cloth.', '纳尔从旧餐布里解出一件配件。'), offer(demons, 'common'), 28),
      help('set-a-place', nar, line('Set Another Place', '再摆一个座位'), line('You set the bowl closer to the stove, where the soup will stay warm.', '你把碗挪近炉子，让汤多温一会儿。'), 7)], line('Nar tests the new peg with his own coat.', '纳尔把自己的外套挂上去试了试。')),
  scene('two-hands-one-rope', line('Two Hands, One Rope', '双手一绳'), line('Jus and Kel both hold the rope below the knot. Oma stands behind Jus, listening for the far bank to answer.', '尤斯和凯尔都握着绳结下方。奥玛站在尤斯身后，听对岸有没有回声。'), [jus, kel, oma],
    fixture('bridge-knot', line('Bridge Knot', '桥头绳结'), line('The upper loop is dyed for the change of watch; the lower loop has one black stitch for every missing walker.', '上环染着换班旗的颜色；下环每添一针黑线，就多记一个失踪的行人。')),
    [bargain('buy-cork-fitting', jus, line('Buy a Human Fitting · 30G', '买人族配件 · 30金币'), line('Jus pays the rope tender out of your coins and hands you the spare fitting.', '尤斯用你的钱付给理绳工，把备用配件交给你。'), offer(humans, 'common'), 30),
      help('count-a-gap', kel, line('Count Out a Gap', '数出一个空拍'), line('You count three silent beats; Kel fits one name into the last.', '你默数三拍，凯尔趁最后一拍念出一个名字。'), 5)], line('Neither lets go until a boat passes beneath the bridge.', '桥下小船过去之前，两人谁都没有撒手。'),
    [line('Kel answers the bell once for the people who never crossed.', '凯尔替没能过桥的人敲了一声。'), line('Jus rings twice, and the watch coming off duty lowers its poles.', '尤斯敲了两声，卸岗的卫兵放下长杆。'),
      line('Kel takes the slack while Oma helps Jus back to the rail.', '奥玛扶尤斯回到栏边时，凯尔收住了松绳。')]),
  scene('the-unlit-lamp', line('The Unlit Lamp', '不点的灯'), line('Ilo polishes a cold lantern. She moves it one hook toward the village as the fog thickens.', '伊洛擦着一盏冰冷的灯。雾越来越厚，她把灯往村子那头挪了一钩。'), [ilo],
    fixture('lamphooks', line('Lantern Hooks', '挂灯钩'), line('The hooks closest to home are worn smooth by hands feeling their way in the dark.', '最靠近村子的钩子被夜里摸索的手磨得光滑。')),
    [bargain('learn-relay-step', ilo, line('Learn Relay Step · 29G', '学习交接步 · 29金币'), line('Ilo teaches you to pass a lamp without lighting the next walker’s eyes.', '伊洛教你递灯时别让灯光晃到接灯人的眼。'), learn('relay-step'), 29),
      help('wipe-the-glass', ilo, line('Wipe the Harbor Glass', '擦净望港玻璃'), line('The harbor light comes through again without the road growing brighter.', '道路没有变亮，港口的灯光却又透了过来。'), 8)], line('Ilo cups an unlit match in her hand.', '伊洛手里拢着一根没划燃的火柴。')),
];

const vara = person('vara', 'Vara', '瓦拉', humans, line('“A dent outside means the blow stopped at the shield. Inside, we mark only the times the bearer had to sit down.”', '「盾外有凹痕，是盾接住了。盾里只记那些让持盾人不得不坐下的重击。」'));
const mel = person('mel', 'Mel', '梅尔', demons, line('“Names go on the back because weather is hard on the ink. Turning the board over is how we count a shift out.”', '「名字写在背面，免得风雨洗掉墨。翻过木板，才好点清下岗的人。」'));
const ren = person('ren', 'Ren', '任恩', humans, line('“The watch can’t end before there’s someone at the other end of the bar. Last winter a post stood empty for seven breaths.”', '「接班人没握上横杆，这一班就不能算完。去年冬天，有个岗空了整整七息。」'),
  enemy('gate-bar-watch', 'Gate-Bar Watch', '门杠岗卫', humans, 'furnace-warden', 37, hit('Double Brace', '连推门杠', 4, 2), wait('Check Both Hands', '察看双手')));
const sor = person('sor', 'Sor', '索尔', demons, line('“Everyone heard the bar hit stone. No one saw who caught its weight. That is whose name I want this gate to keep.”', '「大家都听见横杆撞上石头，却没人看见最后是谁托住了它。我想让这道门记住的，就是那个人。」'),
  enemy('gate-bar-vigil', 'Gate-Bar Vigil', '门杠夜卫', demons, 'void-sentinel', 37, guard('Cushion the Bar', '垫住门杠', 4), hit('Lever the Weight', '撬起重量', 10)));
const kir = person('kir', 'Kir', '基尔', demons, line('“Sor can write the name, but somebody has to hold the lantern so the next watch can read it.”', '「索尔会写下名字，但还得有人提灯，下一班才看得清。」'),
  vigil(18, guard('Hold the Lantern High', '高举灯笼', 2), hit('Cut Across the Gate', '横穿城门', 6)));
const dan = person('dan', 'Dan', '丹恩', humans, line('“A fresh guard leaves a bright thumbprint on the pin. If the print has gone dull, I come back up to check the stairs.”', '「新一班会在销上留下亮指印。要是印子暗了，我就回来再巡一遍台阶。」'));
const keepEvents = [
  scene('inside-the-shield', line('Inside the Shield', '盾里'), line('Vara lays a shield belly-up on the bench. Two neat marks lie beneath a single broad dent.', '瓦拉把盾翻过来搁在凳上。一大块凹痕下，有两道齐整的记号。'), [vara],
    fixture('blackened-boss', line('Blackened Shield Boss', '乌黑盾脐'), line('The cork lining is new; the two marks were cut into the wood before anyone thought to pad it.', '软木衬垫是新的。还没人想到加垫时，这两道记号就刻进了木头。')),
    [bargain('learn-hold-the-gap', vara, line('Learn Hold the Gap · 32G', '学习堵缺口 · 32金币'), line('Vara knocks twice against the rim so you can learn the difference.', '瓦拉在盾缘连敲两下，让你感受其中的分别。'), learn('hold-the-gap'), 32),
      help('line-the-shield', vara, line('Pad the Inside', '给盾内加垫'), line('You tuck the pad under the last rivet so it cannot slip.', '你把衬垫塞进最后一枚铆钉底下，免得它滑脱。'), 8)], line('Vara flips the shield over before rain can pool in it.', '雨水还没积起来，瓦拉就翻回了盾。')),
  scene('board-turned-in', line('Board Turned In', '翻向内的牌'), line('A watch board stands with its face to the wall. Mel props it clear so the fresh ink will dry.', '一块值守牌正对着墙。梅尔在下面垫了东西，好让新墨晾干。'), [mel],
    fixture('borrowed-footstool', line('Borrowed Footstool', '借来的脚凳'), line('A child scratched a house on the underside; tonight somebody added smoke above the chimney.', '孩子给凳底刻了座小屋。今夜又有人在烟囱上添了几缕烟。')),
    [bargain('buy-dusk-fitting', mel, line('Buy a Vigil Fitting · 42G', '买夜守配件 · 42金币'), line('Mel puts your payment beside the ink jar for a new lid.', '梅尔把钱压在墨罐旁，好换个新盖。'), offer(demons, 'uncommon'), 42),
      help('hold-the-board', mel, line('Hold the Board Clear', '扶牌离墙'), line('Mel adds the last name without smearing the one above it.', '梅尔补上最后一个名字，没蹭花上一行。'), 7)], line('The board dries facing the wall.', '牌子朝着墙，慢慢晾干。')),
  scene('seven-breaths', line('Seven Breaths', '七息'), line('Ren wedges a boot beneath the gate bar. Kir lifts the lantern so Sor can see where to write.', '任恩用靴子顶住门杠。基尔举灯，让索尔看清该在哪儿写。'), [ren, sor, kir],
    fixture('cradle-notch', line('Bar Cradle', '门杠托槽'), line('The cradle has a hand-width notch on either side so nobody has to take the full weight alone.', '托槽两边各留一掌宽的豁口，让两个人可以合力抬杠。')),
    [bargain('buy-stitch-fitting', ren, line('Buy a Relief Fitting · 44G', '买换岗配件 · 44金币'), line('Ren sells the spare but leaves the one on the bar where Sor can reach it.', '任恩卖掉备件，把门杠上那件留在索尔够得着的地方。'), offer(humans, 'uncommon'), 44),
      help('take-the-weight', ren, line('Take the Other End', '抬住另一头'), line('Ren counts out all seven breaths with nobody straining under the bar.', '任恩数足七息，这回没人被门杠压得咬牙。'), 6)], line('Sor puts the charcoal down but does not leave.', '索尔放下炭笔，却没有离开。'),
    [line('Sor writes the relieved guard’s name in the notch where the rain won’t reach.', '索尔把卸岗者的名字写在雨淋不到的豁口。'), line('Ren shoulders the bar and marks the post filled.', '任恩扛起门杠，在岗牌上标记有人接班。'),
      line('Ren takes the lantern before it tips over the steps.', '灯快从台阶上翻下去时，任恩把它接了过去。')]),
  scene('bright-thumbprint', line('The Bright Thumbprint', '亮指印'), line('Dan rubs a dull pin on a sleeve. Beyond the wall, a boot sounds on every third stair.', '丹恩用袖口擦一枚发暗的销。墙那边，靴子每隔三级响一次。'), [dan],
    fixture('relief-pin', line('Relief Pin', '换岗销'), line('When the pin is pulled from below, a gloved hand can catch it from the stair above.', '有人在下方拔销，上一级的手便能戴着手套接住。')),
    [bargain('learn-split-palisade', dan, line('Learn Split the Palisade · 28G', '学习破栅 · 28金币'), line('Dan teaches you how to pull a jammed pin without waiting for help.', '丹恩教你不等援手，独自拔出卡死的销。'), learn('split-palisade'), 28),
      help('pass-the-pin', dan, line('Pass the Pin Up', '把销往上传'), line('A hand catches the pin before its point can strike the stair.', '销尖还没碰到台阶，就被一只手接住。'), 9)], line('Dan pockets the pin until the footsteps come closer.', '丹恩先把销收进口袋，等脚步走近。')),
];

const yue = person('yue', 'Yue', '阿越', demons, line('“We whisper the long names. A long stroke rocks the beam twice, and then the next name comes out wrong.”', '「长名字得轻声念。钟敲长了，梁会晃两下，下个名字就要念错。」'));
const bea = person('bea', 'Bea', '贝娅', humans, line('“The tower leans just enough for the morning watch to see the bridge through that crack. We left it open when we rebuilt.”', '「塔斜得刚好，晨岗能从那条缝里看见桥。重修时，我们特意没把缝堵上。」'));
const tav = person('tav', 'Tav', '塔夫', humans, line('“Ask them to ring as long as they need, but give the next crew one stroke they’ll know to answer.”', '「他们想敲多久都行，但要给下一班留一声，让人听了知道该回应。」'),
  enemy('belfry-signal-watch', 'Belfry Signal Watch', '钟楼报更卫', humans, 'furnace-warden', 40, hit('Mark the Beat', '点拍', 5, 2), guard('Grip the Brace', '扣撑梁', 4)));
const lim = person('lim', 'Lim', '林姆', demons, line('“I heard a father answer the relief bell because it sounded like his son’s name. I want a beat he doesn’t have to guess at.”', '「有个父亲听见换班钟就答应了，因为那一声像他儿子的名字。我想给他一个不用猜的拍子。」'),
  enemy('belfry-name-vigil', 'Belfry Name Vigil', '钟楼念名卫', demons, 'void-sentinel', 40, curse('Unfinished Roll', '未念完的名单', 'doubt'), hit('Batten the Ladder', '拍紧梯板', 10)));
const mao = person('mao', 'Mao', '毛恩', humans, line('“Up here you can hear the rope strain before the bronze moves. That’s when I tell Tav there’s still time to stop.”', '「在这儿，铜钟没动就能听见绳子吃力。那时候我就提醒塔夫，还来得及停手。」'),
  watch(20, wait('Listen for the Strands', '听绳索绷紧'), hit('Yoke Shove', '推钟轭', 4, 2)));
const wen = person('wen', 'Wen', '温恩', demons, line('“At F20 they’ll copy the names if we send a rubbing. I brought two sheets: one for them and one to leave in the tower.”', '「送拓片下去，二十层就有人抄名字。我带了两张纸：一张给他们，一张留在塔里。」'));
const belfryEvents = [
  scene('wool-at-the-yoke', line('Wool at the Yoke', '钟轭绒垫'), line('Yue tucks wool around the yoke. From inside the bell you can still hear every footfall on the steps.', '阿越把羊毛塞进钟轭四周。从钟腔里听，台阶上的脚步依然声声分明。'), [yue],
    fixture('wool-pocket', line('Wool Pocket', '绒囊'), line('The wool came from a coat no one has claimed, but its name label is still stitched to the pocket.', '羊毛来自一件无人认领的大衣，袖珍名签还缝在口袋上。')),
    [bargain('learn-muffle', yue, line('Learn Muffle the Rope · 28G', '学习裹钟绳 · 28金币'), line('Yue shows you the wrap that quiets the rope without swallowing the bell.', '阿越教你一种缠法，能消掉绳响，又不会吞掉钟声。'), learn('muffle-the-rope'), 28),
      help('pad-the-yoke', yue, line('Pad the Far Side', '垫好另一侧'), line('The next time the beam rocks, the footfalls are still easy to count.', '梁再摇起来时，脚步仍旧数得清楚。'), 9)], line('Yue presses a loose tuft under the yoke with two fingers.', '阿越用两根手指把松散的一团羊毛按进钟轭。')),
  scene('crack-at-sunrise', line('A Crack at Sunrise', '日出时的缝'), line('A stripe of light cuts through the stairwell. Bea has traced its reach with the edge of a broom.', '一道光划过梯井。贝娅用扫帚边沿标出了它照到的地方。'), [bea],
    fixture('light-track', line('Track in the Dust', '尘里的光路'), line('The track stops precisely where a standing watch can see both banks without leaving the wall.', '痕迹正好停在一处岗位：背不离墙，也能望见两岸。')),
    [bargain('buy-watchwheel-fitting', bea, line('Buy a Tower Fitting · 60G', '买钟楼配件 · 60金币'), line('Bea takes the unworn fitting off a shelf, not from the working clock.', '贝娅从架上取下未用过的配件，没有去拆还走着的钟。'), offer(humans, 'rare'), 60),
      help('sweep-the-sightline', bea, line('Clear the Sightline', '清出瞭望线'), line('You set the broom aside when the far bridge flag comes into view.', '望见对岸的桥旗后，你才把扫帚靠到一边。'), 7)], line('The light crawls beyond Bea’s mark.', '光慢慢爬过贝娅画下的线。')),
  scene('a-stroke-to-answer', line('A Stroke to Answer', '可应的一声'), line('Tav tests the cord with a gloved thumb. Lim keeps a hand on the bronze while Mao listens to the rope.', '塔夫戴着手套，用拇指试绳。林姆把手贴在青铜上，毛恩侧耳听着绳子。'), [tav, lim, mao],
    fixture('two-tally-cord', line('Two-Tally Cord', '双记钟绳'), line('Flat knots count watches. Round knots keep the order of the names, even when the writing fades.', '扁结记班次，圆结记念名的次序，字迹褪了也不会乱。')),
    [bargain('buy-name-fitting', lim, line('Buy a Roll-Call Fitting · 62G', '买点名配件 · 62金币'), line('Lim prices the spare against the work of recutting the faded letters.', '林姆照重刻那些褪色字母的工钱，给备件开了价。'), offer(demons, 'rare'), 62),
      help('practice-the-answer', lim, line('Practice the Reply', '练一遍回应'), line('You answer with your palm on the rail, leaving the bronze untouched.', '你用手掌拍栏回应，没有碰那口青铜钟。'), 8)], line('The bronze stays still as long as Lim’s palm is on it.', '只要林姆的手还贴着，铜钟便一动不动。'),
    [line('Lim says the final name into the quiet before the bell answers.', '钟应声之前，林姆先在寂静中念出最后一个名字。'), line('Tav sounds the call, then waits for the bridge to ring back.', '塔夫敲出报更声，等桥头回钟。'),
      line('Lim slackens the cord until the strands stop creaking.', '林姆松开钟绳，直到绳股不再吱呀作响。')]),
  scene('two-rubbings', line('Two Rubbings', '两张拓片'), line('Wen unfolds two sheets on the landing. Both lift at the corners when the bell sways.', '温恩在平台摊开两张纸。钟一摇，两张纸的角都翘起来。'), [wen],
    fixture('charcoal-envelope', line('Charcoal Envelope', '炭粉纸封'), line('One envelope already bears the F20 delivery address; the other is labeled “leave by the rope.”', '一个纸封已写好二十层的地址；另一个上面写着「留在钟绳边」。')),
    [bargain('learn-last-peal', wen, line('Learn Last Peal · 38G', '学习终响 · 38金币'), line('Wen teaches the stroke used when there is only time to toll once.', '温恩教你在只够敲一声时，怎样挥下最后一击。'), learn('last-peal'), 38),
      help('hold-the-paper', wen, line('Hold the Corners', '按住纸角'), line('Both copies come away with the smallest letters intact.', '两张拓片揭下来时，最小的字也清清楚楚。'), 10)], line('Wen slides both blank sheets back into the envelope.', '温恩把两张白纸都滑回了纸封。')),
];

const floor = (n, title, backdrop, fights, events, socket, bossLore, cardIds) => {
  const id = `act3:f${n}`, depthId = `tower:${n}`;
  const boss = fights.boss.enemies[0];
  return { id, routeId: id, sourcePackId: id, depthId, title, art: art('worlds', backdrop), world, layout: 'climb11',
    fights, events, cardIds, freight: ACT3_FREIGHT, endpoint: {
      targets: [{ id: boss.id, entityKind: 'character', name: line(boss.name, boss.nameZh), faction: boss.faction, art: boss.art, lore: bossLore },
        { ...socket, entityKind: 'object' }],
      order: { kind: 'duel', base: boss.maxHp, step: 6 }, chaos: { kind: 'deliver', itemId: ACT3_FREIGHT.id, base: 45, step: 5 },
    } };
};
const bridgeCards = ['watchmans-clapper', 'relief-guard-shield', 'seam-guard', 'relay-step', 'dawn-refrain', 'lamplight-dressing'];
const keepCards = [...bridgeCards, 'banner-rend', 'last-stand-spike', 'split-palisade', 'hold-the-gap'];
export const ACT3_FLOORS = deepFreeze([
  floor(27, line('Stitched-Banner Bridge', '缝旗桥'), 'f21-kiln', f27, bridgeEvents,
    fixture('bridge-bell-seat', line('Bridge Bell Seat', '桥钟座'), line('The new clapper fits the old bell. The tribute pays both sides to keep the rope manned through the next fog.', '新钟舌配得上旧钟。贡金会付给双方，让下一场雾里也有人守绳。')),
    line('On the capstan drum, the slots for the shifts and the names share the same rim.', '绞盘鼓上，换班与念名的刻槽共用一道边沿。'), bridgeCards),
  floor(28, line('Relief-Guard Keep', '换岗城'), 'f21-kiln', f28, keepEvents,
    fixture('keep-bell-seat', line('Keep Bell Seat', '城钟座'), line('The clapper releases the relief latch. The tribute buys one more pair of hands through every change of watch.', '钟舌能松开换岗闩。贡金为每次换班多雇一双手。')),
    line('The sentinel counts no change of watch complete until the new hands take the weight.', '接班的手还没托住重量，哨机就不算这班换完。'), keepCards),
  floor(29, line('Final Belfry', '末钟楼'), 'f23-spire', f29, belfryEvents,
    fixture('final-bell-seat', line('Final Bell Seat', '末钟座'), line('The clapper will sound both calls on the same bronze. Tribute keeps two crews on the rope, and they will send word of the agreement down to F20.', '一枚钟舌会在同一口钟上敲出两种声音。贡金留下两班守绳人，他们会把约定传到二十层。')),
    line('The arbiter was built to keep the rope motionless when the calls overlap. Stop its pendulum and both crews can hear the space between the strokes.', '两种钟声撞在一起时，衡机会锁住绳子。让摆锤停下，两班人就都能听见钟声之间的空拍。'),
    [...keepCards, 'last-peal', 'muffle-the-rope']),
]);
