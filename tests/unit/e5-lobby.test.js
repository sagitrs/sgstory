import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { CAMP_HREF } from '../../src/ui/portal-routes.js';
import {
  LOBBY_FIXED_DIG_JOB, LOBBY_STATES, TAVERN_LOBBY_TABLE_COUNT,
  lobbyBest, lobbyJobFor, lobbyJobPrompt, lobbyTableFor, lobbyText,
  lobbyVignette, projectTavernLobby, renderTavernLobby, tavernLobbyRows,
} from '../../src/ui/tavern-lobby.js';

const SOURCE = readFileSync(new URL('../../src/ui/tavern-lobby.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../../src/ui/styles/tavern.css', import.meta.url), 'utf8');
const tag = (html, id) => html.match(new RegExp(`<button\\b[^>]*data-control="${id}"[^>]*>`))?.[0];
const articles = html => html.match(/<article class="tavern-row"/g) ?? [];
const activeTable = (gameId, job = 'warrior') =>
  ({ gameId, practiceJobId: job, tableId: 'a'.repeat(32), seed: 7, practiceRules: 'starter/1', commands: [] });
const books = {
  'forge-overheat/1': { bests: { bestTemp: 21, bestGold: 9 } },
  'kiln-cup-duel/2': { bests: { bestOver: 7, bestGold: 12 } },
  'dwarven-vein-dig/2': { bests: { bestGold: 22 } },
};

test('three catalog rows stay ordered 1/2/3 with localized titles, actions and origins', () => {
  assert.equal(TAVERN_LOBBY_TABLE_COUNT, 3);
  assert.equal(TAVERN_TABLES.length, 3);
  const en = tavernLobbyRows({ locale: 'en' }), zh = tavernLobbyRows({ locale: 'zh-CN' });
  assert.deepEqual(en.map(row => [row.order, row.gameId]),
    [[1, 'forge-overheat/1'], [2, 'kiln-cup-duel/2'], [3, 'dwarven-vein-dig/2']]);
  assert.deepEqual(en.map(row => row.title), ['Forge Overheat', 'Pantheon Cup', 'Saboteur Duel']);
  assert.deepEqual(zh.map(row => row.title), ['炉温淬火', '诸神酒桌', '破坏者对抗']);
  assert.deepEqual(en.map(row => row.action),
    ['Draw coal. Aim for 21°.', 'Pick a cup. Play Tarot.', 'Dig past the saboteur.']);
  assert.deepEqual(en.map(row => row.origin), ['F23', 'F21', 'F22']);
  assert.match(en[0].action, /21°\.$/);
});

test('best headline uses each table metric, keeps zero and falls back to an em dash', () => {
  const rows = tavernLobbyRows({ locale: 'en', ledger: books });
  assert.deepEqual(rows.map(row => [row.best, row.bestText]),
    [['21°', 'Best 21°'], ['+7', 'Best +7'], ['22 G', 'Best 22 G']]);
  const zero = tavernLobbyRows({ locale: 'zh-CN', ledger: {
    'forge-overheat/1': { bests: { bestTemp: 0 } }, 'kiln-cup-duel/2': { bests: { bestOver: 0 } },
    'dwarven-vein-dig/2': { bests: { bestGold: 0 } } } });
  assert.deepEqual(zero.map(row => row.bestText), ['最佳 0°', '最佳 +0', '最佳 0 G']);
  assert.deepEqual(tavernLobbyRows({ locale: 'en' }).map(row => row.best), ['—', '—', '—']);
  assert.equal(lobbyBest(TAVERN_TABLES[2], { bests: { bestGold: null } }), '—');
});

test('idle lobby renders three ready Play buttons, three Rules drawers and the camp header', () => {
  const html = renderTavernLobby({ locale: 'en' });
  assert.doesNotMatch(html, /data-control="tavern-resume"/);
  assert.equal(articles(html).length, 3);
  assert.match(html, new RegExp(`class="tavern-header"[\\s\\S]*href="${CAMP_HREF.replace('.', '\\.')}"`));
  assert.match(html, /class="tavern-subheader"[\s\S]*aria-label="Badges \/ Recent"/);
  assert.match(html, /class="tavern-lobby" data-state="idle" data-table-count="3" aria-busy="false"/);
  for (const order of [1, 2, 3]) {
    const play = tag(html, `play-${order}`), rules = tag(html, `rules-${order}`);
    assert.match(play, /data-action="play"/);
    assert.match(play, new RegExp(`class="play-${order}"`));
    assert.doesNotMatch(play, /aria-disabled/);
    assert.match(rules, /aria-haspopup="dialog"/);
    assert.doesNotMatch(rules, /aria-disabled/);
  }
  assert.equal((html.match(/data-action="play"/g) ?? []).length, 3);
});

test('each row owns a distinct inline SVG vignette with no bitmap or external URL', () => {
  const html = renderTavernLobby({ locale: 'en' });
  const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
  assert.equal(svgs.length, 3);
  assert.equal(new Set(svgs).size, 3);
  assert.deepEqual([1, 2, 3].map(lobbyVignette), svgs);
  assert.doesNotMatch(html, /<img|https?:|\burl\(/);
});

test('checking paints a status line and never claims a ready or active table', () => {
  const html = renderTavernLobby({ locale: 'zh-CN', checking: true, active: activeTable('kiln-cup-duel/2') });
  assert.doesNotMatch(html, /data-control="tavern-resume"/);
  assert.match(html, /class="tavern-lobby" data-state="checking" data-table-count="3" aria-busy="true"/);
  assert.match(html, /role="status">正在核对酒馆记录…/);
  for (const order of [1, 2, 3]) assert.match(tag(html, `play-${order}`), /aria-disabled="true"/);
  assert.doesNotMatch(html, /data-action="resume"|data-action="leave"/);
  assert.match(tag(html, 'tavern-record'), /aria-disabled="true"/);
  assert.equal(projectTavernLobby({ locale: 'en', checking: true }).state, LOBBY_STATES.CHECKING);
});

test('active shortcut preserves all three Play controls and the single row resume', () => {
  for (const { gameId, order } of [...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES]) {
    for (const locale of ['en', 'zh-CN']) {
      const html = renderTavernLobby({ locale, state: { active: activeTable(gameId) } });
      assert.match(tag(html, 'tavern-resume'), /data-action="resume-active" data-testid="tavern-resume"/);
      assert.ok(html.includes(tag(html, 'tavern-resume') + lobbyText(locale, 'resume') + '</button>'));
      assert.equal((html.match(/data-action="resume"/g) ?? []).length, 1);
      for (const n of [1, 2, 3]) assert.ok(tag(html, `play-${n}`));
      assert.match(tag(html, `play-${order}`), /data-action="resume"/);
    }
  }
});

test('an active current table resumes one row, locks the other two and keeps Rules enabled', () => {
  const active = activeTable('kiln-cup-duel/2', 'rogue');
  const rows = tavernLobbyRows({ locale: 'en', active, ledger: books });
  assert.deepEqual(rows.map(row => row.status), ['locked', 'active', 'locked']);
  assert.equal(rows[1].controls.primary.action, 'resume');
  assert.equal(rows[1].controls.leave.action, 'leave');
  assert.equal(rows[1].job.label, 'Rogue');
  assert.equal(rows[0].lockReason, 'Another table is active');
  assert.equal(rows[0].controls.primary.reason, 'active-table');
  assert.doesNotMatch(rows[0].controls.primary.action, /resume/);
  const html = renderTavernLobby({ locale: 'en', active, ledger: books });
  assert.equal((html.match(/data-action="resume"/g) ?? []).length, 1);
  assert.equal((html.match(/data-action="leave"/g) ?? []).length, 1);
  assert.equal((html.match(/Another table is active/g) ?? []).length, 2);
  assert.match(tag(html, 'play-1'), /aria-disabled="true"/);
  assert.match(tag(html, 'play-3'), /aria-disabled="true"/);
  assert.doesNotMatch(tag(html, 'play-2'), /aria-disabled/);
  for (const order of [1, 2, 3]) assert.doesNotMatch(tag(html, `rules-${order}`), /aria-disabled/);
});

for (const [gameId, order, legacyLabel] of [
  ['kiln-cup-duel/1', 2, 'Classic Cup Passing'],
  ['dwarven-vein-dig/1', 3, 'Classic Vein Dig'],
]) {
  test(`archived ${gameId} maps to row ${order} with legacy rules and original job, never a fourth row`, () => {
    const active = activeTable(gameId, 'rogue');
    const ledger = { [gameId]: { bests: { bestOver: 7, bestMargin: 5, bestGold: 22 } } };
    const rows = tavernLobbyRows({ locale: 'en', active, ledger });
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(row => row.order), [1, 2, 3]);
    assert.ok(!rows.some(row => row.gameId === gameId));
    assert.equal(rows[order - 1].status, 'active');
    assert.equal(rows[order - 1].legacy, true);
    assert.equal(rows[order - 1].legacyGameId, gameId);
    assert.equal(rows[order - 1].legacyLabel, legacyLabel);
    assert.equal(rows[order - 1].job.label, 'Rogue');
    assert.equal(rows[order - 1].best, '22 G');
    const html = renderTavernLobby({ locale: 'en', active, ledger });
    assert.equal(articles(html).length, 3);
    assert.match(html, new RegExp(`data-order="${order}" data-state="active"`));
    assert.match(html, new RegExp(legacyLabel));
    assert.deepEqual(ARCHIVED_TAVERN_TABLES.map(table => table.gameId).includes(gameId), true);
  });
}

test('Forge and Cup confirm warrior/rogue inline; Dig opens directly with the fixed job', () => {
  assert.equal(lobbyJobPrompt(3, 'en'), null);
  for (const order of [1, 2]) {
    const prompt = lobbyJobPrompt(order, 'zh-CN');
    assert.deepEqual(prompt.choices.map(choice => choice.id), ['warrior', 'rogue']);
    assert.deepEqual(prompt.choices.map(choice => choice.label), ['战士', '盗贼']);
    assert.equal(prompt.back.action, 'job-back');
    assert.equal(prompt.confirm.action, 'job-confirm');
    assert.equal(lobbyJobFor(order, 'rogue'), 'rogue');
    assert.match(renderTavernLobby({ locale: 'en', pendingJobOrder: order }), /class="tavern-job-prompt"/);
  }
  assert.equal(lobbyJobFor(3, 'rogue'), LOBBY_FIXED_DIG_JOB);
  assert.equal(lobbyJobFor(1, 'not-a-job'), 'warrior');
  const forge = renderTavernLobby({ locale: 'en', pendingJobOrder: 1 });
  assert.match(forge, /data-action="job" data-job="warrior"/);
  assert.match(forge, /data-action="job" data-job="rogue"/);
  assert.match(forge, /data-action="job-back"[^>]*>Back</);
  assert.match(forge, /data-action="job-confirm"[^>]*>Play</);
  assert.doesNotMatch(forge, /localStorage|fetch\(/);
  assert.doesNotMatch(renderTavernLobby({ locale: 'en', pendingJobOrder: 3 }), /tavern-job-prompt/);
  assert.doesNotMatch(renderTavernLobby({ locale: 'en', pendingJobOrder: 1, checking: true }), /tavern-job-prompt/);
  assert.doesNotMatch(renderTavernLobby({ locale: 'en', pendingJobOrder: 1,
    active: activeTable('forge-overheat/1') }), /tavern-job-prompt/);
});

test('bilingual copy is escaped exactly once and raw job IDs cannot become markup', () => {
  assert.equal(lobbyText('zh-CN', 'title'), '营地酒馆');
  assert.equal(lobbyText('en', 'locked'), 'Another table is active');
  const evil = activeTable('kiln-cup-duel/1', '<img src=x onerror=alert(1)>');
  const html = renderTavernLobby({ locale: 'en', active: evil });
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Draw coal\. Aim for 21°\./);
});

test('no interactive entry is nested inside another button or link', () => {
  for (const html of [renderTavernLobby({ locale: 'en' }),
    renderTavernLobby({ locale: 'en', active: activeTable('kiln-cup-duel/1', 'rogue') }),
    renderTavernLobby({ locale: 'en', pendingJobOrder: 1 })]) {
    assert.doesNotMatch(html, /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*<button/);
    assert.doesNotMatch(html, /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<button/);
  }
});

test('projection is read-only and maps current and archived IDs onto the same row', () => {
  const state = { active: null, last: null, ledger: books, revision: 4 };
  const before = structuredClone(state);
  const model = projectTavernLobby({ state, locale: 'en' });
  assert.deepEqual(state, before);
  assert.equal(model.tableCount, 3);
  assert.equal(model.activeOrder, null);
  assert.equal(model.record.hasLast, false);
  assert.equal(lobbyTableFor('kiln-cup-duel/2').order, 2);
  assert.equal(lobbyTableFor('kiln-cup-duel/1').order, 2);
  assert.equal(lobbyTableFor('dwarven-vein-dig/1').order, 3);
  assert.equal(lobbyTableFor('unknown/9'), null);
});

test('lobby source and CSS avoid M0 art, cinema, audio, bitmaps and external URLs', () => {
  assert.doesNotMatch(SOURCE,
    /(?:pantheon-art|pantheon-audio|pantheon-fx|table-cinema|floor-pack|audio-bus|release-client|fetch\(|new Image|<img|\burl\()/);
  assert.doesNotMatch(SOURCE, /\.(?:png|jpe?g|webp|avif|mp3|ogg|wav)['"]/);
  assert.doesNotMatch(CSS, /\burl\(|@import/);
});

test('CSS holds the 360x640 lobby geometry contract', () => {
  assert.match(CSS, /\.tavern-header\s*\{[^}]*min-height:\s*54px/);
  assert.match(CSS, /\.tavern-row-art\s*\{[^}]*width:\s*64px;[^}]*height:\s*64px/);
  assert.match(CSS, /\.tavern-row-actions[^{]*\{[^}]*min-height:\s*46px/);
  assert.match(CSS, /\.tavern-row\s*\{[^}]*row-gap:\s*8px/);
  assert.match(CSS, /\.tavern-row-foot\s*\{[^}]*gap:\s*8px/);
  assert.match(CSS, /\.tavern-lobby\[data-state\]\s*\{[^}]*gap:\s*8px/);
  assert.ok((CSS.match(/min-height:\s*46px/g) ?? []).length >= 3);
  assert.doesNotMatch(CSS, /worlds\.css/);
});
