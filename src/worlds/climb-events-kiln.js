import { aidChoices, card, choice, fixture, gold, hp, line, outcome, person, relic, rivalEdges,
  RESEARCH_REACTIONS, SCOPE_CODA, upgrade } from './climb-event-copy.js';

const kiln = (...args) => person('kiln', ...args);
const researcher = {
  id: 'researcher', title: line('The Puzzled Researcher', '困惑的研究员'),
  paragraphs: [
    line('When the Furnace Guards speak, Torg sometimes hears a hiss on his radio. Everyone tells him it’s a loose gear and he should let it go. He pulls you closer. Hiss, hiss—hiss. A moment later, the same gaps. “What kind of noise keeps time like that? Those idiots! Has everyone forgotten how to test an idea? Don’t you listen to them!”',
      '熔炉守卫一开口，托格的收音机偶尔就会沙沙响。别人说是齿轮坏了，劝他别再折腾。他把你拉到桌边。沙、沙——沙。过了一会儿，又是一样的间隔。「杂音哪会这么准？那群白痴！现在的人真是一点科研精神都没有了。你可千万别听他们的！」'),
    line('“Trouble is, the signal’s too fast. Grandpa’s high-frequency scope could draw it for me, but it’s in the central lab. The Furnace-kin hold the door.” He pushes aside a coil of wire. All he’s built so far is the frame. “I’ll have to make my own. Got anything electronic? Anything at all?”',
      '「可我也有麻烦。这信号太快，得用我爷爷那台高频示波器，才能把它画出来。机器在中央实验室，门现在归熔炉族守。」他把一团铜线往旁边推了推，桌上只剩个空架子。「只好自己造一台了。你手里有电子设备吗？什么都行，我都要。」'),
  ],
  cast: [kiln('cipher-desk', 'researcher', 'torg', line('Torg', '托格'),
    line('A loose gear can hiss, he tells you, but it cannot keep time.', '他说，松掉的齿轮会响，却不会打拍子。'))],
  fixtures: [fixture('radio', line('Workbench Radio', '工作台收音机'),
    line('The dial stays still. Two short bursts and a long one come through the grille.', '旋钮一动不动，格栅里传出两短一长三声杂音。'))],
  hostileEdges: [],
  choices: [
    ...[['common', line('Give Common', '交普通遗物')], ['uncommon', line('Give Uncommon', '交罕见遗物')],
      ['rare', line('Give Rare', '交稀有遗物')]].map(([inputTier, label]) =>
      choice(`trade-${inputTier}`, 'torg', label, [{ type: 'exchange', inputTier }], { selection: 'relic' })),
    choice('share-a-drink', 'torg', line('Share a Drink', '陪他喝一杯'), [gold(150), { type: 'curse', cardId: 'hungover' }]),
  ],
  outcomes: {
    ...Object.fromEntries(['common', 'uncommon', 'rare'].map(tier => [`trade-${tier}`, outcome(line(
      `${RESEARCH_REACTIONS[tier].en}\n\n${SCOPE_CODA.en}`, `${RESEARCH_REACTIONS[tier]['zh-CN']}\n\n${SCOPE_CODA['zh-CN']}`))])),
    'share-a-drink': outcome(RESEARCH_REACTIONS.drink),
    victory: outcome(line('Torg crawls under the bench and pulls out the radio’s plug. The frame stays empty.',
      '托格钻到桌下拔掉了收音机插头。桌上的仪器仍是个空架子。')),
    pass: outcome(line('Torg turns back to the radio. Through the door you hear two short hisses and a long one.',
      '托格转回收音机前。隔着门，你听到两短一长的沙沙声。')),
  },
};

const valveCast = [
  kiln('pressure-gate', 'shelter-guard', 'shelter-guard', line('Shelter Guard', '避难所守卫'),
    line('The families are still coming up the steps. I can feel their feet through the wheel.', '还有人正沿台阶往上走。握着轮子，我能感觉到他们的脚步。'), 'guard-wins'),
  kiln('pressure-gate', 'keeper', 'valve-keeper', line('Valve Keeper', '阀门看守'),
    line('Once the needle bends, it cannot warn the next shift.', '指针一旦弯了，就没法警告下一班人了。'), 'keeper-wins'),
];
const twoHands = {
  id: 'two-hands', title: line('Two Hands, One Valve', '两只手，一只阀'),
  paragraphs: [line('A Shelter Guard holds a wheel open for the families below. Across it, a rebel Valve Keeper points at a needle already past the last red mark.',
    '避难所守卫扳住阀轮，好让下面的家家户户撤出来。对面，叛军的阀门看守指着早已越过最后一道红线的指针。'),
  line('Steam leaks out between their knuckles. Neither will let go first.', '蒸汽从两人指节间漏出。谁也不肯先松手。')],
  cast: valveCast,
  fixtures: [fixture('valve', line('Bypass Valve', '旁通阀'), line('The bypass rocks on one loose foot.', '旁通阀的一只支脚松了，阀身摇晃。'))],
  hostileEdges: rivalEdges,
  choices: [...aidChoices(valveCast, [line('Aid the Guard', '帮守卫'), line('Aid the Keeper', '帮看守')]),
    choice('brace-bypass', 'valve', line('Brace the Bypass', '撑住旁通阀'), [upgrade], { cost: [hp(6)], selection: 'upgrade' })],
  outcomes: {
    'aid-shelter-guard': outcome(line('You take the wheel’s weight. The Guard shows you how to brace as the last family climbs out.', '你接过轮子的重量。最后一家人爬出来时，守卫教你如何稳住身形。')),
    'aid-valve-keeper': outcome(line('You hold the line while the Keeper vents it and shows you how to cut pressure.', '你扶住管线。看守放出蒸汽，教你如何泄压。')),
    'guard-wins': outcome(line('The Guard drops to one knee. With no one holding it open, the Keeper vents the line and shows you the cut.', '守卫单膝跪倒，阀轮无人把持。看守泄了压，把裂压的手法教给你。')),
    'keeper-wins': outcome(line('The Keeper backs away. The Guard braces the wheel and waves the families up, then shows you the stance.', '看守退开。守卫撑住阀轮，招呼大家上来，又把稳姿的动作教给你。')),
    'brace-bypass': outcome(line('The bypass takes the load. The wheel turns without either hand slipping.', '旁通阀接住了压力。阀轮转了起来，两只手都没打滑。')),
    pass: outcome(line('You leave the wheel to them; the stairs still ring with footsteps.', '你把阀轮留给他们，脚步声仍在楼梯上回荡。')),
  },
};

const cartCast = [
  kiln('guard-post', 'runner', 'guard-runner', line('Guard Runner', '守卫信使'),
    line('I counted the seats twice. Count them yourself if you like.', '我数了两遍座位。不信你自己数。'), 'runner-down'),
  kiln('guard-post', 'rebel-scout', 'rebel-scout', line('Rebel Scout', '叛军斥候'),
    line('I won’t ask which lamp should stay behind. I know who carries each one.', '我不会问该把哪盏灯留在这儿。每盏灯是谁拿的，我都认识。'), 'scout-down'),
];
const lastCart = {
  id: 'last-cart', title: line('The Last Ore Cart', '末班矿车'),
  paragraphs: [line('The Guard Runner has counted six seats. The Rebel Scout has counted seven lamps on the platform.',
    '守卫信使数出六个座位。叛军斥候数出站台上七盏灯。'),
  line('While they argue, another strand of the brake rope snaps. The last lamp is already at the edge of the platform.',
    '两人争执间，刹车绳又断了一股。最后一盏灯已经到了站台边缘。')],
  cast: cartCast,
  fixtures: [fixture('ore-cart', line('Ore Cart', '矿车'), line('One footplate is wide enough for a single boot.', '有块踏板刚好能踩下一只靴子。'))],
  hostileEdges: rivalEdges,
  choices: [...aidChoices(cartCast, [line('Aid the Runner', '帮信使'), line('Aid the Scout', '帮斥候')]),
    choice('bind-brake', 'ore-cart', line('Bind the Brake', '扎紧刹车绳'), [card('brass-buckler')], { cost: [gold(-25)] })],
  outcomes: {
    'aid-guard-runner': outcome(line('You wedge the wheels. The Runner seats six and teaches you the drill that keeps the cart steady.', '你楔住车轮。信使安顿了六人，把稳车的动作教给你。')),
    'aid-rebel-scout': outcome(line('You shoulder the rail long enough for the Scout to lift the seventh lamp aboard and show you her pressure cut.', '你扛住车栏，斥候把第七盏灯托上车，又向你示范裂压突袭。')),
    'runner-down': outcome(line('The Runner drops the roster. The Scout calls all seven to the cart and shows you the cut she used.', '信使掉了名册。斥候招呼七人上车，又教你刚用过的裂压招式。')),
    'scout-down': outcome(line('The Scout backs away. The Runner stops the cart from rolling and shows you where to plant your feet.', '斥候退开。信使抵住矿车，教你双脚该踩在哪里。')),
    'bind-brake': outcome(line('The new wire holds. The seventh passenger rides the footplate; the Runner hands you a Brass Buckler.', '新铁丝扎住了刹车绳。第七位乘客踩着踏板上路；信使递给你一面黄铜圆盾。')),
    pass: outcome(line('The lamps stay lined up beside the cart as you leave.', '你走时，那些灯还在矿车旁排成一列。')),
  },
};

const aprons = {
  id: 'two-aprons', title: line('Two Aprons', '两副围裙'),
  paragraphs: [line('A Guard Tutor and an Apprentice take turns striking one shield. The Apprentice can copy every dent, but cannot explain why the middle one matters.',
    '守卫教官和学徒轮流敲击一面盾。学徒能打出一模一样的凹痕，却说不出中间那道为什么重要。'),
  line('The next blow makes the shield sing. Both turn toward you, shoulder to shoulder.', '下一击让盾牌嗡嗡作响。两人并肩转向你。')],
  cast: [kiln('echo-school', 'guard-tutor', 'guard-tutor', line('Guard Tutor', '守卫教官'), line('Listen past the first ring.', '别只听第一声响。')),
    kiln('echo-school', 'apprentice', 'apprentice', line('Apprentice', '学徒'), line('I can make the mark, just not the sound.', '痕迹能打出来，声音却不对。'))],
  fixtures: [fixture('shield', line('Practice Shield', '练习盾'), line('The middle dent is shallow but rings longest.', '中间的凹痕最浅，响声却拖得最长。'))],
  hostileEdges: [],
  choices: [choice('buy-lesson', 'guard-tutor', line('Buy the Slag Bomb Lesson', '买炉渣炸弹课程'), [card('slag-bomb')], { cost: [gold(-45)] }),
    choice('hold-shield', 'apprentice', line('Hold the Shield', '举盾'), [upgrade], { cost: [hp(5)], selection: 'upgrade' })],
  outcomes: {
    'buy-lesson': outcome(line('The Tutor puts a Slag Bomb in your palm; the Apprentice finally hears the ring it answers.', '教官把炉渣炸弹放在你掌心。学徒终于听出它该应和哪一声。')),
    'hold-shield': outcome(line('Your arm takes the shock; the Apprentice strikes the middle dent and hears it ring true.', '你的手臂挨了一震，学徒敲中中间的凹痕，终于听对了声音。')),
    victory: outcome(line('Both aprons lie crumpled against the wall. You take the Slag Bomb from behind the shield, and nothing else.', '两副围裙皱巴巴地靠在墙边。你只取走了盾后的炉渣炸弹。'), [card('slag-bomb')]),
    pass: outcome(line('Their blows alternate again before you reach the door.', '你还没走到门口，两人已经又轮流敲起盾来。')),
  },
};

const commonJoint = relic('furnace-kin', 'common', true);
const drawer = {
  id: 'parts-drawer', title: line('Grandma’s Parts Drawer', '奶奶的零件抽屉'),
  paragraphs: [line('The first thinking repair bot still sorts a dwarf maker’s drawers. One is labeled “the noise before it breaks.”',
    '最早学会思考的维修机器人还在整理一位矮人工匠的抽屉。其中一格写着「坏掉之前的声音」。'),
  line('Nobody alive remembers that noise. The bot fits a joint, listens, then pulls it apart again.', '活着的人里没人记得那声音。机器人装上一个接头，听了听，又把它拆开。')],
  cast: [kiln('elder-workshop', 'repair-bot', 'repair-bot', line('Thinking Repair Bot', '会思考的维修机器人'),
    line('She said to file until it stopped squeaking. That instruction is incomplete.', '她说锉到不吱声为止。这条指令不完整。'))],
  fixtures: [fixture('drawer', line('Parts Drawer', '零件抽屉'), line('A measuring stick rests across the drawer’s runners.', '一根量尺横搁在抽屉滑轨上。'))],
  hostileEdges: [],
  choices: [choice('rebuild-joint', 'repair-bot', line('Rebuild a Joint', '重装接头'), [commonJoint], { cost: [hp(7)] }),
    choice('buy-joint', 'repair-bot', line('Buy a Filed Joint', '买锉好的接头'), [relic('dwarven', 'uncommon', true)], { cost: [gold(-55)] }),
    choice('return-stick', 'drawer', line('Return the Measuring Stick', '归还量尺'), [card('brass-brace')])],
  outcomes: {
    'rebuild-joint': outcome(line('The wrench bites your hand, but the new joint goes in without a squeak. The bot gives you a Furnace-kin spare.', '扳手夹疼了你的手，但新接头装进去时一点没响。机器人给了你一件熔炉族备件。')),
    'buy-joint': outcome(line('The bot wraps the filed dwarven joint in cloth and closes the drawer on the old rattle.', '机器人用布包起锉好的矮人接头，关上抽屉，把旧零件的碰撞声隔在里面。')),
    'return-stick': outcome(line('The stick slides neatly back into its groove. The bot sets a Brass Brace beside your hand.', '量尺正好滑回原来的槽里。机器人把黄铜撑架放到你手旁。')),
    victory: outcome(line('The bot stops sorting. The Common Furnace-kin offer is yours if a spare remains; the other drawers stay shut.', '机器人不再分拣。若还有普通熔炉族备件，你只拿走那件；其余抽屉仍关着。'), [commonJoint]),
    pass: outcome(line('Behind you, the same joint comes apart again.', '你身后，那个接头又被拆开了。')),
  },
};

const ladle = {
  id: 'ladle', title: line('A Notch off the Ladle', '矮了一格的勺'),
  paragraphs: [line('Fifty years of children’s heights run up the pantry wall. The marks on the ladle run the other way.',
    '五十年来孩子们量身高的刻痕沿着储藏室的墙往上爬。勺子上的刻痕却朝反方向走。'),
  line('The Cook shows you where its lip used to be. Then he holds it over a pot that smells better than it looks.', '厨师指给你看原来的勺沿。接着他把勺子举到锅上，锅里的东西闻起来比看起来好。')],
  cast: [kiln('ration-vault', 'cook', 'cook', line('Cook', '厨师'), line('The wall remembers what grew. The ladle remembers what wore away.', '墙记得什么长高了。勺子记得什么磨没了。'))],
  fixtures: [fixture('ladle', line('Pantry Wall and Ladle', '储藏室的墙和勺'), line('The lowest wall mark sits level with the oldest mark on the handle.', '墙上最低的一道刻痕，正对着勺柄上最旧的一道。'))],
  hostileEdges: [],
  choices: [choice('eat', 'cook', line('Eat Now', '趁热吃'), [{ type: 'heal', amount: 8 }]),
    choice('buy-tin', 'ladle', line('Buy a Full Tin', '买一满罐'), [{ type: 'heal-roll', amounts: [12, 22] }], { cost: [gold(-25)] }),
    choice('carry-ration', 'cook', line('Carry a Ration', '带份口粮'), [card('forge-tonic')])],
  outcomes: {
    eat: outcome(line('The ladle touches the bottom of your bowl. For a moment the pantry feels warm again.', '勺子碰到了碗底。片刻之间，储藏室似乎又暖了起来。')),
    'buy-tin': outcome(line('The Cook scrapes the bottom for the full tin. Only after you open it can you tell how thick the stew turned out.', '厨师刮着锅底装满一罐。打开后，你才知道炖汤有多稠。')),
    'carry-ration': outcome(line('The Cook corks a Forge Tonic and leaves your bowl ready for the next child.', '厨师塞好一瓶铸炉补剂，把你的碗留给下一个孩子。')),
    victory: outcome(line('The Cook pulls the pot out of reach. A single drop ticks off the ladle; there is nothing to take.', '厨师把锅拖开。勺沿滴下一滴汤，没什么可以拿走。')),
    pass: outcome(line('The Cook hangs the ladle back against the marks.', '厨师把勺子挂回刻痕旁。')),
  },
};

const hammer = {
  id: 'hammer', title: line('The Hammer Misses a Beat', '停了一拍的锤'),
  paragraphs: [line('An empty steam hammer taps the rhythm of its old operator. Every ninth blow comes down on bare stone.',
    '无人操作的蒸汽锤敲着老工匠的节拍。每第九下都落在光秃秃的石头上。'),
  line('You wait through a whole cycle. Nobody comes to feed another blank into the jaws.', '你等完了一整轮。没有人来往锤口里续料。')],
  cast: [],
  fixtures: [fixture('steam-hammer', line('Steam Hammer', '蒸汽锤'), line('The guide is scored where a stop pin used to sit.', '导轨上有一道划痕，原先那里装着止动销。'))],
  hostileEdges: [],
  choices: [choice('hot-blank', 'steam-hammer', line('Catch the Hot Blank', '接住热坯'), [upgrade], { cost: [hp(6)], selection: 'upgrade' }),
    choice('fit-pin', 'steam-hammer', line('Fit a Stop Pin', '装上止动销'), [relic('furnace-kin', 'uncommon', true)], { cost: [gold(-35)] }),
    choice('learn-rhythm', 'steam-hammer', line('Learn Its Rhythm', '学它的节拍'), [card('kiln-tap')])],
  outcomes: {
    'hot-blank': outcome(line('The blank burns your grip, then catches the ninth stroke with a bright ring instead of a crack.', '热坯烫了手，却接住了第九锤；裂响变成了清亮的鸣声。')),
    'fit-pin': outcome(line('The stop pin clicks into place. The ninth crash becomes a hiss, and a Furnace-kin spare shakes loose.', '止动销咔哒一声卡紧。第九下的巨响变成漏气声，一件熔炉族备件震了下来。')),
    'learn-rhythm': outcome(line('You answer with a Kiln Tap. In the gap before the next blow, you hear the tap come back from the stone.', '你敲出一记炉击。下一锤落下前，石头把你的敲击声送了回来。')),
    pass: outcome(line('As you go, the ninth blow sounds farther away than the first eight.', '你走远时，第九锤听起来比前八下更远。')),
  },
};

export const KILN_CLIMB_EVENTS = [researcher, twoHands, lastCart, aprons, drawer, ladle, hammer];
