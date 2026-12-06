import { loadLocale, modeNames, saveLocale } from './i18n.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Language remains usable in memory. */ }
let locale = loadLocale(storage, navigator);
const modes = [
  ['story', './worlds.html', 'Follow the campaign through changing eras.', '在时代更迭中推进故事。'],
  ['custom', './custom.html', 'Mix floor packs for one 11-row expedition.', '混搭楼层卡包，挑战 11 站远征。'],
];
function render() {
  const zh = locale === 'zh';
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  root.innerHTML = `<main class="mode-landing">
    <div class="mode-languages" role="group" aria-label="${zh ? '语言' : 'Language'}">
      <button type="button" lang="zh-CN" data-locale="zh" aria-pressed="${zh}">中文</button>
      <button type="button" lang="en" data-locale="en" aria-pressed="${!zh}">EN</button>
    </div>
    <header><p>${zh ? '卡牌攀登' : 'A deckbuilding climb'}</p><h1>SGStory</h1></header>
    <nav aria-label="${zh ? '游戏模式' : 'Game modes'}">${modes.map(([mode, href, en, cn], i) => `<a href="${href}">
      <span class="mode-number">0${i + 1}</span><span><strong>${modeNames[mode][zh ? 1 : 0]}</strong>
      <small lang="${zh ? 'en' : 'zh-CN'}">${modeNames[mode][zh ? 0 : 1]}</small>
      <span>${zh ? cn : en}</span></span><span aria-hidden="true">→</span></a>`).join('')}</nav>
  </main>`;
}
root.addEventListener('click', event => {
  const button = event.target.closest('button[data-locale]');
  if (!button) return;
  locale = button.dataset.locale;
  saveLocale(storage, locale);
  render();
  root.querySelector(`[data-locale="${locale}"]`).focus({ preventScroll: true });
});
render();
