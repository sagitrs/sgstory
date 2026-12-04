import { hasKilnSenateSeat } from '../engine/world-expedition.js';

const pair = (en, zh) => Object.freeze({ en, 'zh-CN': zh });
const rebuiltGate = pair('Dwarves and Guards rebuild the gate.', '矮人与守卫一起重建大门。');
const senateSeat = pair('The Senate saves one seat for the Furnace-kin. For good.', '元老院给熔炉族留了一席。以后也是。');
const openChannel = pair('The rebels open the channel. Everyone hears why.', '叛乱熔炉公开了频道。大家终于听见了原因。');

export const STORY_COPY = Object.freeze({
  'arrival.base': pair('The transit desk has a map of the upper passage.', '通行办事桌上摊着一张上层通道图。'),
  'arrival.kiln.room.0': pair('“More than half went wild,” a dwarf whispers.', '一个矮人低声说：「一大半熔炉族出了故障暴走。」'),
  'arrival.kiln.room.1': pair('Warm pipes run behind a stall piled with spares.', '堆满备件的摊位后面，暖管贴墙穿过。'),
  'arrival.kiln.room.2': pair('The gauge trembles in the red.', '表针在红线外发抖。'),
  'arrival.kiln.endpoint': pair('The colossus stands between you and the controls.', '巨像挡在你和控制台之间。'),
  'arrival.kiln.stop.order': rebuiltGate,
  'arrival.kiln.stop.order.seat': senateSeat,
  'arrival.kiln.stop.chaos': openChannel,
  'arrival.marsh.room.0': pair('At the crystal lake, a reflection waves first.', '晶湖边，水里的倒影先挥了挥手。'),
  'arrival.marsh.room.1': pair('One fare lies beside two faces in the pool.', '池边摆着一份船钱，水里却有两张脸。'),
  'arrival.marsh.room.2': pair('The ferryman checks his sheet. The sluice flashes.', '摆渡人核对纸班表，水闸闪了两下。'),
  'arrival.marsh.endpoint': pair('Paper berths and light-signs line the shoal.', '浅滩两边列着纸面泊位与光纹。'),
  'arrival.marsh.stop.order': pair('Families cross on time. Their reflections go uncounted.', '一家家准时渡水，倒影没被点数。'),
  'arrival.marsh.stop.chaos': pair('A reflection boards. The socket flashes the berth on time.', '一个倒影登船，棱晶槽准时闪出泊位。'),
  'arrival.previewBoundary': pair('A ledger waits beyond the sill. Floor 23 is not playable.', '门槛那边摆着账簿。第廿三层尚不可游玩。'),

  'frame.talk': pair('Hear what the witness chooses to tell you.', '听听当事人愿意说什么。'),
  'frame.observe': pair('Look for what the fixture records.', '看看这件物件留下了什么。'),
  'frame.kiln.room.0.aid.order': pair('Train with the Furnace Guard.', '跟熔炉守卫练习。'),
  'frame.kiln.room.0.aid.chaos': pair('Trace the rebels’ trick for cutting pressure.', '描摹叛军截断管压的诀窍。'),
  'frame.kiln.room.2.aid.order': pair('Bleed pressure to warm the shelters.', '泄放管压，把热送往避难所。'),
  'frame.kiln.room.2.aid.chaos': pair('Feed the pistons to help the rebels.', '给活塞加压，助叛军一臂之力。'),
  'frame.marsh.room.0.aid.order': pair('Learn the Reedkeepers’ footing.', '学守苇人的落脚法。'),
  'frame.marsh.room.0.aid.chaos': pair('Follow the Shard Court’s glint.', '跟着碎晶议庭的闪光走。'),
  'frame.marsh.room.2.aid.order': pair('Brace the ferry for the paper schedule.', '为纸班表上的渡船稳住船身。'),
  'frame.marsh.room.2.aid.chaos': pair('Signal the next crossing with mirrors.', '用水闸镜打出下一班的信号。'),
  'frame.kiln.buy': pair('The Merchant has a sealed core for sale.', '商人有一枚封印炉芯出售。'),
  'frame.kiln.decrypt': pair('Help the Researcher read the taps.', '帮研究员读懂敲击声。'),
  'frame.marsh.buy': pair('The tinker wraps both faces of the prism.', '工匠把棱晶的两面都包好。'),
  'frame.kiln.duel.order': pair('Duel the colossus to restore Dwarven rule.', '挑战巨像，恢复矮人的统治。'),
  'frame.kiln.deliver.chaos': pair('Power the Furnace rebels’ takeover.', '为熔炉叛军接管地下提供动力。'),
  'frame.marsh.duel.order': pair('Challenge the sovereign for the paper schedule.', '为纸班表挑战碎晶君主。'),
  'frame.marsh.deliver.chaos': pair('Light the Shard Court’s route.', '点亮碎晶议庭的航线。'),
  'frame.kiln.upgrade.order': pair('Bring a permanent skill to the warm hearth.', '到暖炉边打磨一门长留的技艺。'),
  'frame.kiln.heal.chaos': pair('Let the Valve Keeper dress your wounds.', '请阀门看守给你包扎伤口。'),
  'frame.marsh.heal.order': pair('Have the Reedkeeper tend your cuts.', '请守苇人处理伤口。'),
  'frame.marsh.upgrade.chaos': pair('Let the lapidary hone a lasting skill.', '让琢晶师打磨一门长留的技艺。'),

  'echo.kiln.room.0.aid.order': pair('The scout shows you where to plant your feet.', '斥候指给你看双脚该踩在哪里。'),
  'echo.kiln.room.0.aid.chaos': pair('You trace the pressure cut with a finger.', '你用手指描过截断管压的画线。'),
  'echo.kiln.room.0.pass': pair('The scout keeps a lamp lit behind you.', '你走后，斥候仍为你留着一盏灯。'),
  'echo.kiln.room.1.buy': pair('The Merchant wraps the core in a rag.', '商人用布包好炉芯。'),
  'echo.kiln.room.1.decrypt': pair('Two voices. Neither one is broken.', '两个声音。谁也没坏。'),
  'echo.kiln.room.1.pass': pair('A warm pipe hums as you leave.', '你离开时，暖管嗡嗡作响。'),
  'echo.kiln.room.2.aid.order': pair('The bunk pipe warms as pressure falls.', '管压落下，铺位的管子暖了起来。'),
  'echo.kiln.room.2.aid.chaos': pair('The rebels’ pistons pick up speed.', '叛军的活塞越打越快。'),
  'echo.kiln.room.2.pass': pair('The needle holds as you pass the gate.', '你越过闸门时，指针纹丝未动。'),
  'echo.marsh.room.0.aid.order': pair('The reeds bend under your practiced step.', '你踏出练过的步子，芦苇随之弯下。'),
  'echo.marsh.room.0.aid.chaos': pair('A glint catches on your next foothold.', '下一处落脚点闪了一下。'),
  'echo.marsh.room.0.pass': pair('The Reedkeeper ties another knot.', '守苇人又系了一个结。'),
  'echo.marsh.room.1.buy': pair('The tinker wraps the prism and pockets your fare.', '工匠包好棱晶，收起你付的钱。'),
  'echo.marsh.room.1.pass': pair('Both faces fade from the pool.', '两张脸都从池中淡去。'),
  'echo.marsh.room.2.aid.order': pair('The ferry steadies against the landing.', '渡船稳稳靠住了码头。'),
  'echo.marsh.room.2.aid.chaos': pair('The sluice mirrors flash back in sequence.', '水闸镜依次闪光回应。'),
  'echo.marsh.room.2.pass': pair('Both schedules post another crossing.', '两套班表各报出下一班渡船。'),
  'echo.kiln.victory.order': rebuiltGate,
  'echo.kiln.victory.order.seat': senateSeat,
  'echo.marsh.victory.order': pair('The ferry leaves on the paper timetable.', '渡船按纸班表开航了。'),
  'echo.kiln.deliver.chaos': openChannel,
  'echo.marsh.deliver.chaos': pair('The first light-sign goes into the berth book.', '第一道光纹记入了泊位簿。'),
  'echo.kiln.heal.chaos': pair('The keeper ties off a fresh bandage.', '看守扎好了新绷带。'),
  'echo.kiln.upgrade.order': pair('The smith quenches your work in a warm room.', '铁匠在暖屋里为你的技艺淬火。'),
  'echo.marsh.heal.order': pair('The Reedkeeper binds your cuts before the ferry.', '开船前，守苇人为你包扎了伤口。'),
  'echo.marsh.upgrade.chaos': pair('The lapidary holds your work up to the beacon.', '琢晶师举起打磨好的技艺，对准信标。'),
  'echo.advance.marsh.room.0': pair('Two ferries wait: one on paper, one in light.', '两条渡船等着开航：一条看纸班表，一条看光纹。'),
  'echo.advance.marsh.stop.order': pair('The paper timetable is still posted when you return.', '你折返时，纸班表仍贴在原处。'),
  'echo.advance.marsh.stop.chaos': pair('The light-signs still call the berths on your return.', '你折返时，光纹仍在报出泊位。'),
  'echo.advance.previewBoundary': pair('The ferry drops you at the Spire’s threshold.', '渡船把你送到星光尖塔门前。'),
  'echo.defeat': pair('The transit clerk helps you back to your feet.', '通行书记扶你重新站了起来。'),
  'echo.extract': pair('You report back at the transit desk.', '你回到通行办事桌前报到。'),

  'confirm.kiln.order': pair('Win to restore Dwarven rule. The Furnace Guards who stayed will help rebuild.', '取胜就能恢复矮人的统治。留下的熔炉守卫会帮忙重建。'),
  'confirm.kiln.chaos': pair('Power the rebels’ takeover. The Furnace-kin will run the entire underground, not just the furnaces.',
    '为叛军接管地下提供动力。到时熔炉族将管理整个地下，不只是熔炉。'),
  'confirm.marsh.order': pair('Win, and the paper ferry schedule stands. A reflection still cannot book its own berth.', '若你取胜，渡船仍按纸班表开航。倒影仍不能单独订位。'),
  'confirm.marsh.chaos': pair("Light the Court's route. Reflections gain standing; flesh passengers must register a light-sign.", '点亮议庭航线，倒影便有了席位；血肉乘客也须登记光纹。'),
});

const knownKey = key => Object.hasOwn(STORY_COPY, key) ? key : null;
export const storyText = (key, locale) => knownKey(key) && Object.hasOwn(STORY_COPY[key], locale) ? STORY_COPY[key][locale] : '';
export const endpointConfirm = (world, side) => knownKey(`confirm.${world}.${side}`);

// Read the settled label; the engine has already chosen the rating.
const settledSide = ({ scene, chaosByWorld }) => ({ 0: 'order', 6: 'chaos' })[chaosByWorld[scene.world]];
const seatSuffix = state => state.scene.world === 'kiln' && hasKilnSenateSeat(state) ? '.seat' : '';
function sceneKey(state) {
  const { kind, world, index } = state.scene;
  switch (kind) {
    case 'base': case 'previewBoundary': return kind;
    case 'room': return `${world}.room.${index}`;
    case 'endpoint': return `${world}.endpoint`;
    case 'stop': return `${world}.stop.${settledSide(state)}${seatSuffix(state)}`;
    default: return null;
  }
}
export const arrival = state => state ? knownKey(`arrival.${sceneKey(state)}`) : null;

// Legality, affordability and the targeted aid side belong to the resolver.
export function framing(state, verb, _target, resolved) {
  if (!state || !resolved?.allowed) return null;
  const { world, index } = state.scene;
  switch (verb) {
    case 'talk': case 'observe': return knownKey(`frame.${verb}`);
    case 'aid': return knownKey(`frame.${world}.room.${index}.aid.${resolved.params.side}`);
    case 'buy': case 'decrypt': return knownKey(`frame.${world}.${verb}`);
    case 'duel': case 'deliver': return knownKey(`frame.${world}.${verb}.${resolved.params.side}`);
    case 'heal': case 'upgrade': return knownKey(`frame.${world}.${verb}.${settledSide(state)}`);
    default: return null;
  }
}

const aidSides = Object.freeze({
  runner: 'order', stele: 'chaos', keeper: 'order', gauge: 'chaos',
  reedkeeper: 'order', 'reed-marker': 'chaos', ferryman: 'order', sluice: 'chaos',
});

// Called with the actual before/command/after of a committed transition, not a forecast.
export function echo(before, action, after) {
  if (!before || !action || !after || before.campaignId !== after.campaignId || before.revision + 1 !== after.revision) return null;
  const { kind, world, index, side } = before.scene;
  if (action.type === 'PLAY_CARD' || action.type === 'END_TURN') {
    if (kind !== 'duel') return null;
    if (after.scene.kind === 'base') return 'echo.defeat';
    if (after.scene.kind === 'stop') return knownKey(`echo.${world}.victory.${side}${seatSuffix(after)}`);
    return null;
  }
  if (action.type !== 'VERB') return null;
  const { verbId, entityId } = action;
  switch (verbId) {
    case 'aid': return knownKey(`echo.${world}.room.${index}.aid.${aidSides[entityId]}`);
    case 'pass': case 'buy': case 'decrypt': return knownKey(`echo.${world}.room.${index}.${verbId}`);
    case 'deliver': case 'heal': case 'upgrade': return knownKey(`echo.${world}.${verbId}.${settledSide(after)}`);
    case 'advance': return knownKey(`echo.advance.${sceneKey(after)}`);
    case 'extract': return after.scene.kind === 'base' ? 'echo.extract' : null;
    default: return null;
  }
}
