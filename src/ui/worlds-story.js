const pair = (en, zh) => Object.freeze({ en, 'zh-CN': zh });
export const STORY_COPY = Object.freeze({
  'arrival.base': pair('The transit desk has a map of the upper passage.', '通行办事桌上摊着一张上层通道图。'),
  'arrival.kiln.room.0': pair('The bell falls silent. The pistons strike once more.', '钟声歇了，活塞又打了一下。'),
  'arrival.kiln.room.1': pair('One sealed core sits beside an open wage book.', '一枚封印炉芯摆在翻开的工钱簿旁。'),
  'arrival.kiln.room.2': pair('A pipe to the bunks shivers at each piston stroke.', '活塞每打一下，通往铺位的管子就抖一下。'),
  'arrival.kiln.endpoint': pair('Two charters hang above the anvil.', '铁砧上方挂着两份章程。'),
  'arrival.kiln.stop.order': pair('The smith works by a warm hearth. A relief slip hangs unsigned.', '铁匠守着暖炉干活。上方挂着一张无人签字的换班条。'),
  'arrival.kiln.stop.chaos': pair('Dressings change on the piston stroke. Heat petitions go to the next desk.', '活塞一响便换药。用暖申请递到隔壁桌。'),
  'arrival.marsh.room.0': pair('The Reedkeeper counts heads at the landing.', '守苇人在渡口清点人头。'),
  'arrival.marsh.room.1': pair('One fare lies beside two faces in the pool.', '池边摆着一份船钱，水里却有两张脸。'),
  'arrival.marsh.room.2': pair('The ferryman checks his sheet. The sluice flashes.', '摆渡人核对纸班表，水闸闪了两下。'),
  'arrival.marsh.endpoint': pair('Paper berths and light-signs line the shoal.', '浅滩两边列着纸面泊位与光纹。'),
  'arrival.marsh.stop.order': pair('Families cross on time. Their reflections go uncounted.', '一家家准时渡水，倒影没被点数。'),
  'arrival.marsh.stop.chaos': pair('A reflection boards. The socket flashes the berth on time.', '一个倒影登船，棱晶槽准时闪出泊位。'),
  'arrival.previewBoundary': pair('A ledger waits beyond the sill. Floor 23 is not playable.', '门槛那边摆着账簿。第廿三层尚不可游玩。'),

  'frame.talk': pair('Hear what the witness chooses to tell you.', '听听当事人愿意说什么。'),
  'frame.observe': pair('Look for what the fixture records.', '看看这件物件留下了什么。'),
  'frame.kiln.room.0.aid.order': pair('Brace on the beat Forgehold calls.', '按铸炉堡喊的拍子站稳。'),
  'frame.kiln.room.0.aid.chaos': pair('Follow the Boiler Crews’ extra stroke.', '跟上炉班多打的那一拍。'),
  'frame.kiln.room.2.aid.order': pair('Bleed pressure toward the ward bunks.', '泄出管压，把热送往街坊的铺位。'),
  'frame.kiln.room.2.aid.chaos': pair('Feed the pistons at the crews’ mark.', '照炉班的刻线给活塞加压。'),
  'frame.marsh.room.0.aid.order': pair('Learn the Reedkeepers’ footing.', '学守苇人的落脚法。'),
  'frame.marsh.room.0.aid.chaos': pair('Follow the Shard Court’s glint.', '跟着碎晶议庭的闪光走。'),
  'frame.marsh.room.2.aid.order': pair('Brace the ferry for the paper schedule.', '为纸班表上的渡船稳住船身。'),
  'frame.marsh.room.2.aid.chaos': pair('Signal the next crossing with mirrors.', '用水闸镜打出下一班的信号。'),
  'frame.kiln.buy': pair('The core sale goes into the wage book.', '卖炉芯的钱会记入工钱簿。'),
  'frame.marsh.buy': pair('The tinker wraps both faces of the prism.', '工匠把棱晶的两面都包好。'),
  'frame.kiln.duel.order': pair('Challenge the colossus for Forgehold’s timetable.', '为铸炉堡的班表挑战巨像。'),
  'frame.kiln.deliver.chaos': pair('Back the Boiler Crews’ charter.', '出资支持炉班的章程。'),
  'frame.marsh.duel.order': pair('Challenge the sovereign for the paper schedule.', '为纸班表挑战碎晶君主。'),
  'frame.marsh.deliver.chaos': pair('Light the Shard Court’s route.', '点亮碎晶议庭的航线。'),
  'frame.kiln.upgrade.order': pair('Bring a permanent skill to the warm hearth.', '到暖炉边打磨一门长留的技艺。'),
  'frame.kiln.heal.chaos': pair('Sit at the crews’ dressing station.', '在炉班的换药台前坐下。'),
  'frame.marsh.heal.order': pair('Have the Reedkeeper tend your cuts.', '请守苇人处理伤口。'),
  'frame.marsh.upgrade.chaos': pair('Let the lapidary hone a lasting skill.', '让琢晶师打磨一门长留的技艺。'),

  'echo.kiln.room.0.aid.order': pair('The runner calls the beat as you brace.', '你站稳时，奔行者喊出了拍子。'),
  'echo.kiln.room.0.aid.chaos': pair('Your hand traces the stroke the bell missed.', '你的手描过了钟声漏掉的那一拍。'),
  'echo.kiln.room.0.pass': pair('The extra stroke follows you out.', '多出的那一拍跟着你出了门。'),
  'echo.kiln.room.1.buy': pair('The Merchant folds your coins into the wage envelope.', '商人把你的金币包进了工钱袋。'),
  'echo.kiln.room.1.pass': pair('The wage book closes as you leave.', '你走时，工钱簿合上了。'),
  'echo.kiln.room.2.aid.order': pair('The bunk pipe warms as pressure falls.', '管压落下，铺位的管子暖了起来。'),
  'echo.kiln.room.2.aid.chaos': pair('The needle rises to the crews’ mark.', '指针升到了炉班的刻线。'),
  'echo.kiln.room.2.pass': pair('The needle holds as you pass the gate.', '你越过闸门时，指针纹丝未动。'),
  'echo.marsh.room.0.aid.order': pair('The reeds bend under your practiced step.', '你踏出练过的步子，芦苇随之弯下。'),
  'echo.marsh.room.0.aid.chaos': pair('A glint catches on your next foothold.', '下一处落脚点闪了一下。'),
  'echo.marsh.room.0.pass': pair('The Reedkeeper ties another knot.', '守苇人又系了一个结。'),
  'echo.marsh.room.1.buy': pair('The tinker wraps the prism and pockets your fare.', '工匠包好棱晶，收起你付的钱。'),
  'echo.marsh.room.1.pass': pair('Both faces fade from the pool.', '两张脸都从池中淡去。'),
  'echo.marsh.room.2.aid.order': pair('The ferry steadies against the landing.', '渡船稳稳靠住了码头。'),
  'echo.marsh.room.2.aid.chaos': pair('The sluice mirrors flash back in sequence.', '水闸镜依次闪光回应。'),
  'echo.marsh.room.2.pass': pair('Both schedules post another crossing.', '两套班表各报出下一班渡船。'),
  'echo.kiln.victory.order': pair('The wards open their heat valves at the bell.', '钟一响，街坊就打开了暖管阀。'),
  'echo.marsh.victory.order': pair('The ferry leaves on the paper timetable.', '渡船按纸班表开航了。'),
  'echo.kiln.deliver.chaos': pair('The crews stamp their charter and post a rota.', '炉班盖了章，贴出自订的轮值表。'),
  'echo.marsh.deliver.chaos': pair('The first light-sign goes into the berth book.', '第一道光纹记入了泊位簿。'),
  'echo.kiln.heal.chaos': pair('The keeper ties off a fresh dressing on the beat.', '看守踩着拍子扎好新绷带。'),
  'echo.kiln.upgrade.order': pair('The smith quenches your work in a warm room.', '铁匠在暖屋里为你的技艺淬火。'),
  'echo.marsh.heal.order': pair('The Reedkeeper binds your cuts before the ferry.', '开船前，守苇人为你包扎了伤口。'),
  'echo.marsh.upgrade.chaos': pair('The lapidary holds your work up to the beacon.', '琢晶师举起打磨好的技艺，对准信标。'),
  'echo.advance.marsh.room.0': pair('The foundry gives way to the sound of reeds.', '铸造厂的动静退去，芦苇沙沙响起。'),
  'echo.advance.marsh.stop.order': pair('The paper timetable is still posted when you return.', '你折返时，纸班表仍贴在原处。'),
  'echo.advance.marsh.stop.chaos': pair('The light-signs still call the berths on your return.', '你折返时，光纹仍在报出泊位。'),
  'echo.advance.previewBoundary': pair('The ferry drops you at the ledger threshold.', '渡船把你送到记忆账簿的门槛前。'),
  'echo.defeat': pair('The transit clerk helps you back to your feet.', '通行书记扶你重新站了起来。'),
  'echo.extract': pair('You report back at the transit desk.', '你回到通行办事桌前报到。'),

  'confirm.kiln.order': pair('Win, and the wards get heat by the bell. The pumps cannot refuse a shift.', '若你取胜，街坊就能按钟取暖。水泵却不能拒绝值班。'),
  'confirm.kiln.chaos': pair("Fund the crews' charter. They set their shifts; the wards must petition for heat.", '出资让炉班立约。炉班自排轮值，街坊用暖须递申请。'),
  'confirm.marsh.order': pair('Win, and the paper ferry schedule stands. A reflection still cannot book its own berth.', '若你取胜，渡船仍按纸班表开航。倒影仍不能单独订位。'),
  'confirm.marsh.chaos': pair("Light the Court's route. Reflections gain standing; flesh passengers must register a light-sign.", '点亮议庭航线，倒影便有了席位；血肉乘客也须登记光纹。'),
});

const knownKey = key => Object.hasOwn(STORY_COPY, key) ? key : null;
export const storyText = (key, locale) => knownKey(key) && Object.hasOwn(STORY_COPY[key], locale) ? STORY_COPY[key][locale] : '';
export const endpointConfirm = (world, side) => knownKey(`confirm.${world}.${side}`);

// Read the settled label; the engine has already chosen the rating.
const settledSide = ({ scene, chaosByWorld }) => ({ 0: 'order', 6: 'chaos' })[chaosByWorld[scene.world]];
function sceneKey(state) {
  const { kind, world, index } = state.scene;
  switch (kind) {
    case 'base': case 'previewBoundary': return kind;
    case 'room': return `${world}.room.${index}`;
    case 'endpoint': return `${world}.endpoint`;
    case 'stop': return `${world}.stop.${settledSide(state)}`;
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
    case 'buy': return knownKey(`frame.${world}.buy`);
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
    if (after.scene.kind === 'stop') return knownKey(`echo.${world}.victory.${side}`);
    return null;
  }
  if (action.type !== 'VERB') return null;
  const { verbId, entityId } = action;
  switch (verbId) {
    case 'aid': return knownKey(`echo.${world}.room.${index}.aid.${aidSides[entityId]}`);
    case 'pass': case 'buy': return knownKey(`echo.${world}.room.${index}.${verbId}`);
    case 'deliver': case 'heal': case 'upgrade': return knownKey(`echo.${world}.${verbId}.${settledSide(after)}`);
    case 'advance': return knownKey(`echo.advance.${sceneKey(after)}`);
    case 'extract': return after.scene.kind === 'base' ? 'echo.extract' : null;
    default: return null;
  }
}
