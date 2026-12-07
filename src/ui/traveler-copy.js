import { getTravelerJob } from '../worlds/traveler-jobs.js';

export const travelerLanguage = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
export const jobName = (id, locale) => getTravelerJob(id)?.name[travelerLanguage(locale)];

const copy = {
  identity: [job => `Traveler · ${job}`, job => `旅人 · ${job}`],
  job: ['Traveler job', '旅人职业'],
  intro: ['Same Traveler. Two outfits, two separate core decks.', '同一位旅人，两套装束、两副独立核心牌组。'],
  equipped: ['Equipped', '当前职业'],
  preview: ['After switching', '换职后'],
  currentHP: ['Current HP', '当前生命'],
  maxHP: ['Max HP', '生命上限'],
  core: [n => `Core deck · ${n}`, n => `核心牌组 · ${n} 张`],
  starterCore: ['First switch: starter deck', '首次换入：初始牌组'],
  savedCore: ['Kept for this job', '此职业保留的牌'],
  emptyCore: ['No cards remain.', '已无剩余卡牌。'],
  vault: ['Vault changes', '仓库变化'],
  noVaultChange: ['No cards change eligibility.', '没有卡牌的携带资格发生变化。'],
  locks: ['Locks', '将锁定'],
  unlocks: ['Unlocks', '将解锁'],
  excessHP: [n => `Switching lowers max HP; ${n} current HP above the new cap will not be kept`,
    n => `换职后有 ${n} 点当前生命超出上限，将不保留`],
  review: ['Review switch', '查看换职确认'],
  confirm: ['Confirm switch', '确认换职'],
  notRegistered: ['Register a Story Traveler before switching jobs.', '登记故事旅人后才能换职。'],
  notAtCamp: ['Your Traveler is away. Return to F20 before switching jobs.', '旅人仍在远征中。回到 F20 后才能换职。'],
  openCommission: ['Finish the open commission before switching jobs.', '完成未完委托后才能换职。'],
  recovery: ['Recover the Story save before switching jobs.', '恢复故事存档后才能换职。'],
  lockedJob: ['This job has not been unlocked.', '该职业尚未解锁。'],
  alreadyEquipped: ['This job is already equipped.', '当前已是此职业。'],
};

export function travelerTranslator(locale) {
  const index = travelerLanguage(locale) === 'zh-CN' ? 1 : 0;
  return (key, ...args) => {
    const entry = copy[key][index];
    return typeof entry === 'function' ? entry(...args) : entry;
  };
}
export function travelerIdentity(jobId, locale) {
  const name = jobName(jobId, locale);
  return name ? travelerTranslator(locale)('identity', name) : '';
}
