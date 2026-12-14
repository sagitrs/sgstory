import { esc } from './components/primitives.js';

const build = id => typeof id === 'string' && /^[a-f0-9]{40}-[a-f0-9]{64}$/.test(id);
const bytes = n => Number.isSafeInteger(n) && n >= 0;
const short = id => id.slice(0, 8) + '…' + id.slice(-8);

// The host owns the check sequence, worker verification and safety latch.
// Only request confirming after closing Settings, restoring focus and checking
// the safe point. The release client must revalidate when handling "switch".
export function releasePanelModel({ locale, buildId, state = 'idle', candidateId, safe, confirming,
  unverifiedBytes, completedBytes, totalBytes, offline, runBytes, tables = [] } = {}) {
  const t = (zh, en) => locale === 'zh' || locale === 'zh-CN' ? zh : en;
  const messages = {
    dev: t('开发版 · 不提供更新/离线', 'Dev build · Updates & offline disabled'),
    idle: '',
    checking: t('正在检查更新', 'Checking for updates'),
    verify: t('将联网验证新版，不会安装可选离线包', 'Verify the update online without installing optional offline packages.'),
    current: t('当前版本已是最新', 'Your build is up to date'),
    offline: t('暂时无法检查', 'Unable to check right now'),
    invalid: t('新版校验失败，继续使用当前版本', 'Update verification failed. Keeping the current build.'),
    ready: t('新版已就绪', 'Update ready'),
    'blocked-unsafe': t('请在安全位置切换版本', 'Switch builds at a safe point'),
    quota: t('空间不足，无法离线替换', 'Insufficient space for an offline update'),
  };
  if (!build(buildId)) state = 'dev';
  if (!Object.hasOwn(messages, state) || (state === 'verify' && !bytes(unverifiedBytes))) state = 'invalid';
  if (state === 'ready') {
    if (!build(candidateId) || candidateId === buildId) state = 'invalid';
    else if (safe !== true) state = 'blocked-unsafe';
  }
  const dev = state === 'dev';
  const confirm = state === 'ready' && confirming === true;
  const retry = t('重试', 'Retry');
  const actions = [];
  const add = (action, label, value = '') => actions.push({ action, label, value });
  if (state === 'checking') add('cancel', t('取消', 'Cancel'));
  else if (state === 'verify') {
    add('verify', t('继续验证', 'Continue verification'), String(unverifiedBytes));
    add('cancel', t('取消', 'Cancel'));
  } else if (state === 'ready') {
    add('later', t('稍后', 'Later'), candidateId);
    add(confirm ? 'switch' : 'review', confirm ? t('立即切换', 'Switch now') : t('确认切换…', 'Review update…'), candidateId);
  } else if (['offline', 'invalid', 'quota'].includes(state)) add('retry', retry);
  else if (!dev && state !== 'blocked-unsafe') add('check', t('检查更新', 'Check for updates'));

  if (!dev && !confirm && bytes(runBytes)) {
    add('download-run', t('下载此程基础玩法', 'Download base play for this run') + ' · ' + runBytes + ' B', String(runBytes));
  }
  const rows = [];
  const listed = new Set();
  if (!dev && !confirm && Array.isArray(tables)) {
    for (const row of tables) {
      if (typeof row?.key !== 'string' || !/^table-[a-z0-9-]+$/.test(row.key) ||
          typeof row.name !== 'string' || !row.name.trim() || listed.has(row.key)) continue;
      listed.add(row.key);
      const available = bytes(row.bytes);
      const download = available && ['missing', 'failed'].includes(row.state);
      rows.push({ name: row.name, size: available ? row.bytes + ' B' : '',
        status: row.state === 'ready' ? t('已下载', 'Downloaded') :
          row.state === 'downloading' ? t('下载中', 'Downloading') : t('不可用', 'Unavailable'),
        button: download ? { action: 'download', label: row.state === 'failed' ? retry : t('下载', 'Download'), value: row.key } : null });
    }
  }
  return {
    state, actions, rows, confirm, buildId: dev ? '' : buildId, title: t('当前版本', 'Build'),
    copy: t('复制完整版本号', 'Copy full build ID'), copied: t('已复制', 'Copied'),
    copyFailed: t('请手动复制版本号', 'Select the build ID to copy it manually'),
    status: messages[state] + (state === 'verify' ? ' · ' + unverifiedBytes + ' B' : ''),
    question: confirm ? t('保存已完成，切换到 ', 'Save complete. Switch to ') + short(candidateId) + t('？', '?') : '',
    progress: state === 'checking' && bytes(totalBytes) && totalBytes > 0 && bytes(completedBytes)
      ? { value: Math.min(completedBytes, totalBytes), max: totalBytes } : null,
    // "ready" is the current run qualification from offline-run, never a cache hit.
    run: dev || confirm ? '' : offline === 'ready' || (offline?.base === 'ready' && offline.cinema === 'ready')
      ? t('此程可离线', 'This run is available offline') :
      offline === 'base-ready' || offline?.base === 'ready' ? t('基础玩法可离线', 'Base play available offline') :
      offline === 'pending' ? t('下次安全进入后验证', 'Verify on the next safe entry') : t('需联网', 'Internet required'),
  };
}

function button({ action, label, value }, name = '') {
  return `<button type="button" data-release-action="${action}" data-release-value="${esc(value)}"${
    name ? ` aria-label="${esc(label + ' ' + name)}"` : ''}>${esc(label)}</button>`;
}

export function renderReleasePanel(model) {
  const { state, title, buildId, status, progress, question, run, actions, rows, confirm } = model;
  return `<section data-release-panel="${esc(state)}" aria-label="${esc(title)}" style="overflow-wrap:anywhere">
    ${confirm ? '' : `<h3>${esc(title)}</h3>`}
    ${buildId && !confirm ? `<details><summary>${esc(short(buildId))}</summary>
      <code tabindex="0" style="white-space:normal;overflow-wrap:anywhere">${esc(buildId)}</code>
      ${button({ action: 'copy', label: model.copy, value: buildId })}</details>` : ''}
    <p role="status" aria-atomic="true">${esc(status)}</p>
    ${state === 'checking' ? `<progress aria-label="${esc(status)}"${
      progress ? ` value="${progress.value}" max="${progress.max}"` : ''}></progress>` : ''}
    ${question ? `<p>${esc(question)}</p>` : ''}
    ${actions.map(item => button(item)).join('')}
    ${run ? `<p>${esc(run)}</p>` : ''}
    ${rows.map(row => `<div>${esc(row.name)} ${esc(row.size)} ${row.button ?
      button(row.button, row.name) : esc(row.status)}</div>`).join('')}
  </section>`;
}

// Delegate on a stable dialog/container. read() returns the latest raw inputs.
// onAction handles async work and rendering. Closing never schedules activation.
export function bindReleasePanel(root, { read, onAction, opener, signal,
  copy = id => navigator.clipboard.writeText(id) }) {
  let disposed = false;
  const consumed = new WeakSet();
  const downloads = new WeakSet();
  let copyRequest = 0;
  async function click(event) {
    const control = event.target.closest?.('[data-release-action]');
    if (disposed || !control || !root.contains(control) || control.disabled) return;
    const panel = control.closest('[data-release-panel]');
    const model = releasePanelModel(read());
    if (!panel || consumed.has(panel) || panel.dataset.releasePanel !== model.state) return;
    const { releaseAction: action, releaseValue: value } = control.dataset;
    if (action === 'copy' && value && value === model.buildId && !model.confirm) {
      const status = panel.querySelector('[role="status"]');
      const previous = status.textContent;
      const request = ++copyRequest;
      let message = model.copied;
      try { await copy(value); } catch { message = model.copyFailed; }
      if (!disposed && request === copyRequest && root.contains(status) && status.textContent === previous) {
        status.textContent = [model.status, message].filter(Boolean).join(' · ');
      }
      return;
    }
    const allowed = [...model.actions, ...model.rows.map(row => row.button)].some(item =>
      item?.action === action && item.value === value);
    if (!allowed || downloads.has(control)) return;
    if (action === 'download' || action === 'download-run') downloads.add(control);
    if (['switch', 'later', 'review', 'verify'].includes(action)) consumed.add(panel);
    onAction(action, value);
  }
  function dispose() {
    disposed = true;
    root.removeEventListener('click', click);
    root.removeEventListener('close', close);
    signal?.removeEventListener('abort', dispose);
  }
  function close() {
    if (disposed) return;
    dispose();
    opener?.focus({ preventScroll: true });
  }
  if (!signal?.aborted) {
    root.addEventListener('click', click);
    root.addEventListener('close', close);
    signal?.addEventListener('abort', dispose, { once: true });
  }
  return { close, dispose };
}
