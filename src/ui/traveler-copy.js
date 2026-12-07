import { getTravelerJob } from '../worlds/traveler-jobs.js';
import { esc } from './components/primitives.js';

export const travelerLanguage = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
export const jobName = (id, locale) => getTravelerJob(id)?.name[travelerLanguage(locale)];

const copy = {
  identity: [job => `Traveler · ${job}`, job => `旅人 · ${job}`],
  outfitter: ['Outfitter’s Lodge', '旅装小屋'],
  outfitterSubtitle: ['Appearance & job', '形象与职业'],
  appearance: ['Appearance', '旅人形象'],
  language: ['Language', '语言'],
  job: ['Story job', '故事职业'],
  male: ['Male Traveler', '男旅人'],
  female: ['Female Traveler', '女旅人'],
  maleJob: [job => `Male · ${job}`, job => `男 · ${job}`],
  femaleJob: [job => `Female · ${job}`, job => `女 · ${job}`],
  pageOnly: ['This page only', '仅本页生效'],
  outfitPreview: ['Outfit preview', '试装'],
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
  unsafeBoundary: ['Return to a safe F20 Story camp before switching jobs.', '回到安全的 F20 故事营地后才能换职。'],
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

export function outfitterBadge(persona, jobId, locale) {
  const t = travelerTranslator(locale), job = jobName(jobId, locale);
  const key = persona === 'female' ? 'female' : 'male';
  return job ? t(`${key}Job`, job) : t(key);
}

export function appearanceMarkup({ persona, pageOnly }, locale) {
  const t = travelerTranslator(locale);
  return `<fieldset class="traveler-appearance"><legend>${esc(t('appearance'))}</legend>
    <div class="traveler-persona-options">${['male', 'female'].map(id => `<button type="button" data-control="persona-${id}"
      data-persona-choice="${id}" aria-pressed="${id === persona}"><span aria-hidden="true">✓</span>${esc(t(id))}</button>`).join('')}</div>
    <p data-persona-status role="status" data-page-only-label="${esc(t('pageOnly'))}"${pageOnly ? '' : ' hidden'}>${pageOnly ? esc(t('pageOnly')) : ''}</p>
  </fieldset>`;
}

export function paintTravelerPreferences(root, { persona, pageOnly }, locale) {
  for (const toggle of root.querySelectorAll('[data-persona-choice]')) {
    toggle.setAttribute('aria-pressed', String(toggle.dataset.personaChoice === persona));
  }
  for (const status of root.querySelectorAll('[data-persona-status]')) {
    status.hidden = !pageOnly;
    status.textContent = pageOnly ? status.dataset.pageOnlyLabel : '';
  }
  for (const badge of root.querySelectorAll('[data-outfitter-job]')) {
    badge.textContent = outfitterBadge(persona, badge.dataset.outfitterJob, locale);
  }
}
