import { deepFreeze } from '../engine/types.js';
import { ERA_RELICS } from './era-items.js';
import { ACT2_RELICS } from './tower-act2.js';
import { ACT3_RELICS } from './tower-act3.js';
import { thinAnvilOffer } from './tower-catalog.js';

const line = (en, zh) => ({ en, 'zh-CN': zh });
const copy = {
  'synergy-warrior': line('Play Grit before Twin Cut to add Strength to each hit.', '先用斗志再出双斩，力量会加到每一段伤害上。'),
  'synergy-rogue': line('Apply Weak to soften attacks while Poison ticks.', '用虚弱压低敌人的攻击，等毒伤逐回合生效。'),
  'lend-a-hand': line('Steady the knee', '扶稳膝盖'),
  'lend-a-hand-body': line('Pay 7 HP to upgrade a card at Bardin’s bench.', '支付7点生命，在巴林的工作台强化一张牌。'),
  help: line('Bardin flexes the joint. Both knees hold.', '巴林弯了弯关节。两只膝盖都稳了。'),
  recognition: line('“I remember those bruised knuckles,” Bardin says with a wave.', '巴林挥挥手：「我还记得你那双夹青的手。」'),
  refit: line('Knee Rivets', '护膝铆钉'),
  'refit-body': line('Bardin offers to rivet one legacy card. Its first play each fight this floor grants 3 Block.',
    '巴林认出了你，要给一张传承牌装铆钉。本层每场战斗首次打出该牌时获得3点格挡。'),
  'refit-skip-body': line('Continue without a refit this floor.', '本层不安装铆钉，继续前进。'),
  'refit-skip': line('Decline the rivets', '婉拒铆钉'),
  deploy: line('Put the ore to work', '部署矿料'),
  'deploy-block': line('Pit props', '支架'),
  'deploy-block-body': line('Start the next fight this trip with 6 extra Block.', '本程下一场战斗开场额外获得6点格挡。'),
  'deploy-energy': line('First move', '先手'),
  'deploy-energy-body': line('Gain 1 extra Energy on turn one of the next fight this trip.', '本程下一场战斗首回合额外获得1点能量。'),
  letter: line('File the letter at F20', '将信件收入20层纪事'),
  'kiln-order': line('Kiln bulletin, signed by Bardin. This time a duel settled the order. F20 now gets a weekly coal cart.',
    '炉城公函，巴林署名。本次决斗定下调令。每周一车煤送往20层。'),
  'kiln-supply': line('Kiln bulletin, signed by Bardin. This time the convoy got through. F20 now stocks spare axles.',
    '炉城公函，巴林署名。本次护送的车队到了。20层库里从此备有车轴。'),
  'tide-gate': line('Tide notice, signed by Ilen. The duel opened the sluice. F20 posts the new tide marks.',
    '潮汐公函，伊伦署名。决斗后水闸开了。20层贴出了新潮线。'),
  'tide-ferry': line('Ferry notice, signed by Ilen. The convoy brought fresh rope. The ferry to F20 runs at dusk again.',
    '渡口公函，伊伦署名。护送队带来了新缆绳。开往20层的晚渡复航了。'),
  'bell-watch': line('Watch notice, signed by Lim. The duel ended the double shift. F20 rings once at each change of watch.',
    '值守公函，林姆署名。决斗后撤了连班。20层换岗只敲一声钟。'),
  'bell-answer': line('Roll call, signed by Lim. The convoy delivered the brass names. F20 waits for each reply.',
    '点名公函，林姆署名。护送队送到了铜名牌。20层点名时等每个人应声。'),
};

const advice = {
  multi: line('Use multi-hit attacks to add Strength to every hit.', '用多段攻击让每一段都吃到力量。'),
  'need-multi': line('Look for a multi-hit attack to use Strength repeatedly.', '牌组缺少多段攻击，可补一张让力量多次生效。'),
  temper: line('Keep an upgradeable card in hand for Temper.', '手里留一张可强化的牌再用锻打。'),
  'need-target': line('Temper needs another upgradeable card in hand.', '锻打还需要另一张可强化的手牌。'),
  'need-temper': line('You need a Temper card to trigger this.', '还缺一张锻打牌才能触发。'),
  offset: line('Pair Energized and Overload before your next turn.', '下回合前凑齐储能与过载。'),
  'need-offset': line('Your deck needs both Energized and Overload to offset.', '牌组尚未凑齐储能和过载，无法抵消。'),
  block: line('Play Block cards to benefit from Dexterity.', '打出格挡牌利用敏捷。'),
  'need-block': line('Add a Block card to strengthen your defense.', '牌组缺少格挡牌，可补一张加强防守。'),
  wait: line('Block while the enemy takes damage.', '用格挡拖住敌人，等待伤害生效。'),
  costly: line('Spend extra Energy on a high-cost card.', '把额外能量留给高费牌。'),
  'need-costly': line('Consider a card costing 2 or more to spend extra Energy.', '还缺高费牌，可补一张费用至少为2的牌。'),
  cheap: line('Use cheap cards to make room for more draws.', '先出低费牌，给抽牌腾位置。'),
  'need-cheap': line('Add cheap cards so you can play more of what you draw.', '缺少低费牌，补一张更容易打出新抽的牌。'),
  attack: line('Lead with an Attack when defense allows.', '防守够用时先出攻击牌。'),
  'need-attack': line('Add an Attack to pressure enemies.', '牌组缺少攻击牌，可补一张压制敌人。'),
  poison: line('Apply Poison early to give it time to work.', '尽早施毒，给毒伤留足回合。'),
  jam: line('Save Frequency Jam for Furnace Kin.', '把同频干扰留给炉裔。'),
};
for (const [key, text] of Object.entries(advice)) {
  copy['active-' + key] = line('Equipped. ' + text.en, '已装备。' + text['zh-CN']);
  copy['stored-' + key] = key === 'jam' ? text : line('Equip before combat. ' + text.en, '需先装备。' + text['zh-CN']);
}

const timing = {
  onCombatStart: line('Combat start', '战斗开始时'),
  onTurnStart: line('Each turn start', '每回合开始时'),
  onTurnEnd: line('Each turn end', '每回合结束时'),
};
const units = {
  block: ['Block', '点格挡'], energy: ['Energy', '点能量'],
  heal: ['HP restored', '点生命恢复'], attack: ['damage', '点伤害'], strength: ['Strength', '点力量'],
  dexterity: ['Dexterity', '点敏捷'], weak: ['Weak', '层虚弱'], vulnerable: ['Vulnerable', '层易伤'],
  poison: ['Poison', '层中毒'], ritual: ['Ritual', '层仪式'], thorns: ['Thorns', '层荆棘'],
  energized: ['Energized', '层储能'], 'morning-rite': ['Morning Rite', '层晨仪'],
};
function describe(effect, locale) {
  if (effect.type === 'draw') return locale === 'en' ? 'Draw ' + effect.amount : '抽' + effect.amount + '张牌';
  const [en, zh] = units[effect.status ?? effect.type];
  const all = effect.target === 'all-enemies';
  if (locale === 'en') return effect.amount + ' ' + en + (all ? ' to all enemies' : '');
  return (all ? '敌方全体' : '') + effect.amount + zh;
}

const special = {
  'fathers-cipher-box': [line('While owned', '持有期间'), line('Adds Frequency Jam until surrendered.', '携带同频干扰，交出盒子时移除。')],
  'steam-clasp': [line('First Attack each fight, before damage', '每场首次打出攻击牌，伤害结算前'),
    line('Gain 4 Block, or 8 at half HP or less.', '获得4点格挡，生命不高于一半时改为8点。')],
  'thin-anvil-plate': [line('First card upgraded by Temper each fight', '每场首次以锻打强化牌时')],
  'twin-chamber-pod': [line('First Energized–Overload offset each fight', '每场首次以储能抵消过载时')],
  'cork-bracer': [line('After the first enemy attack to cost HP each fight', '每场首次因敌人攻击损失生命后')],
};

const origin = {
  kiln: line('Kiln', '炉城'), marsh: line('Marsh', '沼泽'),
  act2: line('Act II', '第二幕'), act3: line('Act III', '第三幕'),
};
for (const def of [...ERA_RELICS, thinAnvilOffer, ...ACT2_RELICS, ...ACT3_RELICS]) {
  const { id, hooks } = def;
  const timings = Object.keys(hooks);
  const trigger = locale => timings.map(t => timing[t][locale]).join(' / ');
  const effects = locale => timings.map(t => hooks[t].map(e => describe(e, locale)).join(locale === 'en' ? ', ' : '、')).join(' / ');
  const when = special[id]?.[0] ?? line(trigger('en'), trigger('zh-CN'));
  const source = origin[def.world];
  copy['trigger-' + id] = line(source.en + ' · ' + when.en, source['zh-CN'] + ' · ' + when['zh-CN']);
  copy['effect-' + id] = special[id]?.[1] ?? (def.block ? line('Gain ' + def.block + ' Block.', '获得' + def.block + '点格挡。') :
    line(effects('en'), effects('zh-CN')));
}
export const ARC_STORY_COPY = deepFreeze(copy);
