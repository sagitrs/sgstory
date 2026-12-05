import { aidChoices, card, choice, fixture, gold, hp, line, outcome, person, relic, rivalEdges, upgrade } from './climb-event-copy.js';

const marsh = (...args) => person('marsh', ...args);
const passengers = [
  marsh('reed-beds', 'reedkeeper', 'reedkeeper', line('Reedkeeper', '守苇人'), line('Give me a count of boots, not faces.', '数靴子，别数脸。'), 'keeper-down'),
  marsh('reed-beds', 'shard-scout', 'shard-scout', line('Shard Scout', '碎晶斥候'), line('Watch where the light lands. The other passenger is waiting there.', '看光落在何处。另一位乘客就在那儿等。'), 'scout-down'),
];
const secondPassenger = {
  id: 'second-passenger', title: line('The Second Passenger', '水下的第二位乘客'),
  paragraphs: [line('A Reedkeeper counts one pair of boots on the landing. A Shard Scout points to a second pair beneath the glassy water.',
    '守苇人数到码头上只有一双靴子。碎晶斥候指着玻璃般平静的水面，水下还有一双。'),
  line('When the first passenger steps forward, the second lifts a hand of its own. The skiff tilts toward the reflection.',
    '第一位乘客往前一步，第二位却自己抬起了手。小船朝倒影那边倾去。')],
  cast: passengers,
  fixtures: [fixture('planks', line('Boarding Planks', '登船跳板'), line('One plank serves the landing, the other dips into the reflection.', '一块板搭在码头上，另一块伸进倒影里。'))],
  hostileEdges: rivalEdges,
  choices: [...aidChoices(passengers, [line('Aid the Reedkeeper', '帮守苇人'), line('Aid the Scout', '帮斥候')]),
    choice('buy-shell', 'planks', line('Buy an Opal Shell', '买蛋白石甲'), [card('opal-shell')], { cost: [gold(-25)] })],
  outcomes: {
    'aid-reedkeeper': outcome(line('You steady the planks. The Reedkeeper shows you the stance as the first pair of boots comes aboard.', '你稳住跳板。第一双靴子踏上船时，守苇人给你示范站姿。')),
    'aid-shard-scout': outcome(line('You lean over the rail. The Scout mirrors your weight and teaches you the same feint; the second passenger reaches the plank.', '你探身越过栏杆。斥候用倒影抵住你的重量，把招式教给你；第二位乘客够到了跳板。')),
    'keeper-down': outcome(line('The Reedkeeper drops the rope. The Scout guides the reflection aboard with the feint she showed you.', '守苇人掉了缆绳。斥候用刚给你演示过的虚招把倒影引上船。')),
    'scout-down': outcome(line('The Scout steps off the plank. The Reedkeeper sets both feet wide and lets you copy the stance as the skiff rights itself.', '斥候从跳板上退开。守苇人分开双脚稳住小船，让你跟着学。')),
    'buy-shell': outcome(line('Wedged under the planks, the Opal Shell levels the two gangways. Both passengers step aboard.', '蛋白石甲楔进板底，两块跳板齐平。两位乘客一同登船。')),
    pass: outcome(line('You leave two sets of footprints facing the water.', '你把两串朝向水面的脚印留在身后。')),
  },
};

const pilots = [
  marsh('tinkers-toll', 'ferryman', 'ferryman', line('Ferryman', '摆渡人'), line('The first bell is for the people who can hear it.', '第一声铃是给听得见的人敲的。'), 'ferryman-down'),
  marsh('tinkers-toll', 'court-pilot', 'court-pilot', line('Court Pilot', '议庭领航员'), line('The sun sets twice here. The second ferry is not late.', '这里太阳落两次。第二班船没有晚点。'), 'pilot-down'),
];
const timetables = {
  id: 'two-timetables', title: line('Two Timetables', '两张时刻表'),
  paragraphs: [line('The Ferryman’s timetable is chalked on the sluice wall. The Court Pilot reads a different one in its reflection.',
    '摆渡人的时刻表用粉笔写在水闸墙上。议庭领航员却从倒影里读着另一张。'),
  line('Two ferries wait for the same beacon. Its cracked lens can only show one signal at a time.', '两艘渡船都在等同一盏信号灯。裂开的透镜一次只能打出一种信号。')],
  cast: pilots,
  fixtures: [fixture('beacon', line('Sluice Beacon', '水闸信号灯'), line('A loose contact spits sparks against the lens.', '松动的触点正朝透镜迸火星。'))],
  hostileEdges: rivalEdges,
  choices: [...aidChoices(pilots, [line('Aid the Ferryman', '帮摆渡人'), line('Aid the Court Pilot', '帮领航员')]),
    choice('splice-signal', 'beacon', line('Splice the Light Signal', '接通信号灯'), [upgrade], { cost: [hp(5)], selection: 'upgrade' })],
  outcomes: {
    'aid-ferryman': outcome(line('You hold the line past the first bell. The Ferryman shows you how to brace on a wet deck.', '你把缆绳拉到第一声铃过后。摆渡人教你怎么在湿甲板上站稳。')),
    'aid-court-pilot': outcome(line('You turn the mirror into the sparks. The Pilot catches the second light and shows you its feint.', '你把镜面转向火星。领航员接住第二束光，给你示范幻影虚招。')),
    'ferryman-down': outcome(line('The Ferryman lets the bell go quiet. The Pilot puts her signal up and shows you how it slips past the first.', '摆渡人任铃声停下。领航员升起信号，教你如何让它掠过第一束光。')),
    'pilot-down': outcome(line('The Pilot lowers her mirror. The Ferryman strikes the bell and braces his deck beside you.', '领航员放低镜子。摆渡人敲响铃，和你一起在甲板上站稳。')),
    'splice-signal': outcome(line('The splice bites your fingers, then the lens splits the light cleanly. Both ferries leave on time.', '接线夹疼了手指，透镜终于把光平整地分成两束。两班渡船都准时出发。')),
    pass: outcome(line('The ferries wait under a beacon that still flickers.', '信号灯仍在闪，两艘渡船继续等着。')),
  },
};

const practice = {
  id: 'mirror-practice', title: line('Practice in the Glass', '镜面练习'),
  paragraphs: [line('A Reed Tutor shows a Pupil a step that leaves the reflection behind. The Pupil keeps turning to see whether it worked.',
    '苇术教习给学生示范一种能甩开倒影的步法。学生总要回头看自己做成没有。'),
  line('In the practice mirror, the two reflections face you before either person moves.', '两人还没动，练习镜里的两个倒影已经面向了你。')],
  cast: [marsh('reed-school', 'reed-tutor', 'reed-tutor', line('Reed Tutor', '苇术教习'), line('Look at where you are going, not at what follows.', '看你要去的地方，别看跟在身后的东西。')),
    marsh('reed-school', 'pupil', 'pupil', line('Pupil', '学生'), line('I can do it with my eyes shut. My reflection still peeks.', '我闭眼也能做，我的倒影还会偷看。'))],
  fixtures: [fixture('mirror', line('Practice Mirror', '练习镜'), line('The glass is worn smooth at the height of two sets of fingertips.', '镜面在两人指尖的高度磨得溜光。'))],
  hostileEdges: [],
  choices: [choice('buy-practice', 'reed-tutor', line('Buy the Mirror Veil Lesson', '买镜幕课程'), [card('mirror-veil')], { cost: [gold(-45)] }),
    choice('substitute', 'pupil', line('Take the Pupil’s Place', '替学生练习'), [upgrade], { cost: [hp(5)], selection: 'upgrade' })],
  outcomes: {
    'buy-practice': outcome(line('The Tutor unhooks a Mirror Veil and shows you how to leave the reflected step behind.', '教习摘下一张镜幕，教你怎么把那一步留在倒影里。')),
    substitute: outcome(line('Your reflection takes the wrong step and wrenches your shoulder. The Pupil sees the correction in the glass.', '倒影迈错一步，扭疼了你的肩。学生从镜里看清了该怎么改。')),
    victory: outcome(line('Teacher and Pupil step out of the cracked reflection. Only the Mirror Veil comes away from the frame.', '教习和学生从裂开的倒影中走出。你只从镜框上取下镜幕。'), [card('mirror-veil')]),
    pass: outcome(line('The Pupil’s reflection turns to watch you leave.', '学生的倒影转过身，看着你离开。')),
  },
};

const dryCase = {
  id: 'sunken-case', title: line('The Dry Sunken Case', '干燥的沉箱'),
  paragraphs: [line('A case lies open beneath a sheet of marsh water. There is no ripple inside, and the paper lining is dry.',
    '一只箱子敞在沼泽水下。箱内不见涟漪，衬纸还是干的。'),
  line('A knotted compartment is wedged beneath the lid. A second sits behind a fee slot; beside it, a little bottle rolls free.',
    '打结的暗格卡在箱盖底下。另一个藏在投币口后面；旁边有只小瓶滚了出来。')],
  cast: [],
  fixtures: [fixture('case', line('Sunken Case', '沉箱'), line('The fee slot takes gold, but the knot will only yield to a hard pull.', '投币口收金币，那道结却只能使劲拉开。'))],
  hostileEdges: [],
  choices: [choice('recover-knot', 'case', line('Pull the Knot Free', '拔出绳结'), [relic('reedkeeper', 'common', false)], { cost: [hp(7)] }),
    choice('buy-glass', 'case', line('Feed the Fee Slot', '往投币口付钱'), [relic('shard-court', 'uncommon', false)], { cost: [gold(-55)] }),
    choice('take-dew', 'case', line('Take the Dew Draught', '拿走露水药剂'), [card('dew-draught')])],
  outcomes: {
    'recover-knot': outcome(line('The cord burns your palm, then the dry tray slides out with a local keepsake inside.', '绳子磨痛了手心，干燥的托盘终于滑出来，里面有一件本地的遗物。')),
    'buy-glass': outcome(line('Coins clink down a dry chute. A hidden glass drawer opens without stirring the water.', '硬币叮当滑过干燥的槽。暗藏的玻璃抽屉打开，水纹丝不动。')),
    'take-dew': outcome(line('You lift the Dew Draught. Its little round hollow in the paper lining stays dry.', '你拿起露水药剂。衬纸上瓶子压出的小圆坑仍然干着。')),
    pass: outcome(line('You leave the case open. Not a drop falls in.', '你让箱子敞着，一滴水也没落进去。')),
  },
};

export const MARSH_CLIMB_EVENTS = [secondPassenger, timetables, practice, dryCase];
