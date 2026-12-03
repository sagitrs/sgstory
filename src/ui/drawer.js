import { esc } from './components/primitives.js';
import { localeToggle } from './components/screens.js';
import { replacementPrompt, seedEditor, settingsRoot } from './components/settings.js';
import { translator } from './i18n.js';
import { isFinished, parseSeedDraft } from './session.js';

const randomSeed = () => globalThis.crypto.randomUUID?.() ??
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
const launchPoint = event => event?.detail > 0 ? { x: event.clientX, y: event.clientY, time: event.timeStamp } : null;

export function mountDrawer(dialog, game, { read, content, restore, prepare, switchLocale, reset }) {
  let frames = [];
  let opener;
  let expected;
  let draft = '';
  let viewportLock;
  let backdropDown = false;
  const viewport = window.visualViewport;
  const current = () => frames.at(-1);
  const scroller = () => dialog.hasAttribute('data-settings') ? dialog.querySelector('.drawer-content') : dialog;
  const find = key => dialog.querySelector(`[data-setting="${key}"]`);
  const focus = node => node?.focus({ preventScroll: true });
  const viewportHeight = () => viewport?.height ?? window.innerHeight;

  function lockGame() {
    if (!viewportLock) {
      viewportLock = { height: viewportHeight(), shrunk: false };
      game.style.setProperty('--viewport-lock-height', `${game.getBoundingClientRect().height}px`);
    }
    size();
  }

  function releaseGame() {
    if (!viewportLock) return;
    if (viewportHeight() < viewportLock.height - 1) return;
    viewportLock = null;
    game.style.removeProperty('--viewport-lock-height');
    dialog.removeAttribute('data-keyboard');
  }

  function size() {
    if (!viewportLock) return;
    const height = viewportHeight();
    if (height < viewportLock.height - 1) viewportLock.shrunk = true;
    else if (viewportLock.shrunk) {
      releaseGame();
      return;
    }
    if (!dialog.open) return;
    dialog.dataset.keyboard = '';
    dialog.style.setProperty('--visual-height', `${height}px`);
    dialog.style.setProperty('--visual-top', `${viewport?.offsetTop ?? 0}px`);
  }
  viewport?.addEventListener('resize', size);
  viewport?.addEventListener('scroll', size);
  window.addEventListener('resize', size);

  function render({ scroll = 0, target } = {}) {
    const frame = current();
    const { state, locale } = read();
    const t = translator(locale);
    let view;
    switch (frame.id) {
      case 'settings': view = { title: t('settings'), content: settingsRoot(state, locale) }; break;
      case 'new-run': view = seedEditor(locale, draft); break;
      case 'confirm': view = replacementPrompt(state, locale, frame.action, frame.seed, frame.failed); break;
      default: view = content(frame.id, frame.subject);
    }
    if (!view) return false;
    dialog.dataset.sheet = frame.id;
    dialog.toggleAttribute('data-settings', opener.id === 'settings' || opener.id === 'return-card' || frame.id === 'recent-results');
    dialog.innerHTML = `<header>${frames.length > 1 && frame.id !== 'new-run' ? `<button type="button" data-setting="back">${esc(t('back'))}</button>` : ''}
      <h2 id="drawer-title" tabindex="-1">${esc(view.title)}</h2><div class="drawer-actions">
      ${frame.id === 'settings' ? '' : localeToggle(locale)}
      <button type="button" data-setting="close" data-testid="close-drawer">${esc(t('close'))}</button></div></header>
      <div class="drawer-content"${dialog.hasAttribute('data-settings') ? ' tabindex="0"' : ''}>${view.content}</div>
      ${view.footer ? `<footer>${view.footer}</footer>` : ''}`;
    if (!dialog.open) dialog.showModal();
    size();
    scroller().scrollTop = scroll;
    focus(target?.() ?? find('close'));
    return true;
  }

  function open(id, subject) {
    if (dialog.open) return;
    opener = { id, subject };
    expected = read().state;
    frames = [{ id, subject }];
    render();
  }

  function close(restoreFocus = true) {
    const entry = opener;
    opener = undefined;
    frames = [];
    if (dialog.open) dialog.close();
    releaseGame();
    if (restoreFocus && entry) restore(entry.id, entry.subject);
  }

  function push(frame, launcher, target) {
    current().scroll = scroller().scrollTop;
    frames.push({ ...frame, launcher });
    render({ target });
  }
  function back() {
    if (frames.length <= 1) return close();
    const { launcher } = frames.pop();
    const { scroll } = current();
    releaseGame();
    render({ scroll, target: () => launcher === 'review' ? dialog.querySelector('[form="new-run"]') : find(launcher) });
  }

  function showError() {
    current().failed = true;
    const alert = dialog.querySelector('.reset-error');
    alert.hidden = false;
    alert.textContent = translator(read().locale)('resetSaveError');
    alert.scrollIntoView({ block: 'nearest' });
  }

  function returnFailed() {
    opener = { id: 'return-card' };
    expected = read().state;
    frames = [{ id: 'confirm', action: 'return', failed: true }];
    render({ target: () => find('keep') });
  }

  const confirm = (action, launcher, launch, extra = {}) => push({ id: 'confirm', action,
    // A fast second tap at the launch point must not acknowledge a replacement,
    // even if an unusually small keyboard viewport changes the footer geometry.
    launch,
    ...extra }, launcher, () => find('keep'));

  async function copySeed() {
    const text = dialog.querySelector('#current-seed');
    let copied = false;
    try {
      await navigator.clipboard.writeText(text.textContent);
      copied = true;
    } catch { /* Leave the exact text selected for the platform's Copy action. */ }
    if (!text.isConnected || !dialog.open || current()?.id !== 'settings') return;
    const t = translator(read().locale);
    if (copied) {
      find('copy').textContent = t('copied');
    } else {
      focus(text);
      const range = document.createRange();
      range.selectNodeContents(text);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    dialog.querySelector('.seed-status').textContent = t(copied ? 'copied' : 'selectSeed');
  }

  dialog.addEventListener('pointerdown', event => { backdropDown = event.target === dialog; });
  dialog.addEventListener('click', async event => {
    if (!dialog.open) return;
    if (event.target === dialog && backdropDown) return close();
    const id = event.target.closest('[data-setting]')?.dataset.setting;
    if (!id) {
      if (event.target.closest('[form="new-run"]')) current().reviewLaunch = launchPoint(event);
      return;
    }
    switch (id) {
      case 'close': case 'keep': close(); break;
      case 'back': back(); break;
      case 'language-zh': case 'language-en': switchLocale(id.slice(-2), event.target.closest('button')); break;
      case 'copy': void copySeed(); break;
      case 'history': case 'recent-results': push({ id }, id, () => dialog.querySelector('h2')); break;
      case 'new':
        lockGame();
        push({ id: 'new-run' }, id, () => dialog.querySelector('#seed'));
        break;
      case 'retry': case 'return':
        if (isFinished(read().state.phase)) {
          if (await reset(expected, id) === 'failed') confirm(id, id, launchPoint(event), { failed: true });
          break;
        }
        // Unfinished Retry is only available after an explicit confirmation.
        if (id === 'retry') confirm(id, id, launchPoint(event));
        break;
      case 'abandon': confirm(id, id, launchPoint(event)); break;
      case 'confirm': {
        const frame = current();
        const { launch } = frame;
        if (event.detail > 0 && launch && event.timeStamp - launch.time < 600 &&
          Math.hypot(event.clientX - launch.x, event.clientY - launch.y) < 18) return;
        const result = await reset(expected, frame.action, () => frame.seed ?? (frame.random ??= randomSeed()));
        if (result === 'failed') showError();
        break;
      }
    }
  });
  dialog.addEventListener('input', event => {
    if (event.target.id === 'seed') draft = event.target.value;
  });
  dialog.addEventListener('focusin', event => {
    if (event.target.id === 'seed') lockGame();
  });
  dialog.addEventListener('submit', event => {
    if (event.target.id !== 'new-run') return;
    event.preventDefault();
    draft = event.target.elements.seed.value;
    const launch = current().reviewLaunch;
    current().reviewLaunch = null;
    releaseGame();
    confirm('new', 'review', launch, { seed: parseSeedDraft(draft) });
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.repeat) event.preventDefault();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) back();
    }
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    back();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open && opener) close();
  });

  return {
    open(id, subject) {
      if (dialog.open) return;
      prepare(id);
      open(id, subject);
    },
    close,
    returnFailed,
    refreshLocale(source) {
      const active = source ?? document.activeElement;
      const id = active?.dataset.setting;
      const toggle = active?.dataset.control === 'locale';
      const selector = active?.id ? `#${active.id}` : active?.getAttribute('form') === 'new-run' ? '[form="new-run"]' : '.drawer-content';
      const selection = active?.id === 'seed' ? [active.selectionStart, active.selectionEnd] : null;
      render({ scroll: scroller().scrollTop, target: () => id ? find(id) : toggle ? dialog.querySelector('[data-control="locale"]') : dialog.querySelector(selector) });
      if (selection) dialog.querySelector('#seed')?.setSelectionRange(...selection);
    },
    clearDraft() { draft = ''; },
  };
}
