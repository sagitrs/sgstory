export const COMBAT_PACE_KEY = 'sgstory.combat.pace.v1';
export const COMBAT_PACES = Object.freeze(['standard', 'fast']);
export const normalizeCombatPace = value => value === 'fast' ? 'fast' : 'standard';

export function mountCombatPace(storage, events, onChange, { signal } = {}) {
  let disposed = !!signal?.aborted;
  const read = () => {
    try { return normalizeCombatPace(storage?.getItem(COMBAT_PACE_KEY)); }
    catch { return 'standard'; }
  };
  let pace = disposed ? 'standard' : read(), pageOnly = false;
  function update(next, local) {
    if (disposed || (next === pace && local)) return;
    const previous = pace, wasPageOnly = pageOnly;
    pace = next;
    pageOnly = false;
    if (local) {
      try { storage.setItem(COMBAT_PACE_KEY, next); }
      catch { pageOnly = true; }
    }
    if (previous !== pace || wasPageOnly !== pageOnly) onChange();
  }
  function onStorage(event) {
    if ((event.key === COMBAT_PACE_KEY || event.key === null) &&
        (!event.storageArea || event.storageArea === storage)) update(read(), false);
  }
  function onPageShow(event) {
    if (event.persisted) update(read(), false);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    events.removeEventListener('storage', onStorage);
    events.removeEventListener('pageshow', onPageShow);
  }
  if (!disposed) {
    events.addEventListener('storage', onStorage);
    events.addEventListener('pageshow', onPageShow);
    signal?.addEventListener('abort', dispose, { once: true });
  }
  return {
    dispose,
    get pace() { return pace; },
    get pageOnly() { return pageOnly; },
    select(value) { if (COMBAT_PACES.includes(value)) update(value, true); },
  };
}

const copy = {
  en: {
    legend: 'Combat Animations', standard: 'Standard', fast: 'Fast', pageOnly: 'This page only',
    descriptions: {
      standard: 'Full dash, card launch trail, and sequential enemy turns.',
      fast: 'Compressed hit timings with no stagger for rapid play.',
    },
  },
  zh: {
    legend: '战斗动画', standard: '标准', fast: '快速', pageOnly: '仅本页生效',
    descriptions: {
      standard: '默认演出：卡牌飞影、大步冲刺与敌人依次出手，打击感更强。',
      fast: '效率优先：压缩动作时长与等待间隔，快速连出更跟手。',
    },
  },
};
const labels = locale => locale === 'zh' || locale === 'zh-CN' ? copy.zh : copy.en;

export function combatPaceMarkup({ pace, pageOnly }, locale) {
  const t = labels(locale);
  return `<fieldset class="combat-pace"><legend>${t.legend}</legend>
    <div class="combat-pace-options">${COMBAT_PACES.map(id => `<button type="button" data-control="pace-${id}"
      data-pace-choice="${id}" aria-pressed="${id === pace}"><span aria-hidden="true">✓</span>${t[id]}</button>`).join('')}</div>
    <p data-pace-description>${t.descriptions[pace]}</p>
    <p data-pace-status role="status"${pageOnly ? '' : ' hidden'}>${pageOnly ? t.pageOnly : ''}</p>
  </fieldset>`;
}

export function paintCombatPacePreferences(root, { pace, pageOnly }, locale) {
  const t = labels(locale);
  for (const toggle of root.querySelectorAll('[data-pace-choice]')) {
    toggle.setAttribute('aria-pressed', String(toggle.dataset.paceChoice === pace));
  }
  for (const description of root.querySelectorAll('[data-pace-description]')) {
    description.textContent = t.descriptions[pace];
  }
  for (const status of root.querySelectorAll('[data-pace-status]')) {
    status.hidden = !pageOnly;
    status.textContent = pageOnly ? t.pageOnly : '';
  }
}
