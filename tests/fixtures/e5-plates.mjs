import assert from 'node:assert/strict';
import * as arc from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { withArcMemory } from '../../src/ui/arc-memory.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { serializeCustom } from '../../src/engine/custom-serialize.js';
import { PANTHEON_CUP_PRINTING } from '../../src/worlds/minigame-printings.js';
import { tavernRules as rules } from '../../src/engine/tavern.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { campaignCase } from './arc-campaigns.js';
import { advance, cup, forge, perfectForge, table } from './tavern.js';
import { claim } from './pantheon-cup.js';
import { V6 } from './e5-driver.mjs';

export { V6 };
export const plates = [
  ['01-lobby', 'E5.1', '三实景、三整 Play、回营与最佳，无全局职业'],
  ['02-forge14', 'E5.2', 'seed 16 还能承受 7°、下一炭未知、刻度'],
  ['03-forge21', 'E5.2', '14→21 实际锤击后蒸汽与成品，未冒领'],
  ['04-finish', 'E5.2', 'claim 的收工主键和可选样张，附一次 skip 结果'],
  ['05-rotate', 'E5.3', 'seed 0 E2 rot3 预览与确认，写 0'],
  ['06-plug', 'E5.3', '第三条提交后 E2 岩塞及工具不反击'],
  ['07-collapse', 'E5.3', 'seed 5 C2 断架与 D2 熄灯，静态前后可辨'],
  ['08-deployment', 'E5.4', 'F22 真开战点亮与实际数值，另支附独立日志'],
  ['09-story', 'E5.5', 'F21 第二门新三杯、真实收益及召回'],
  ['10-sandbox', 'E5.5', '直玩三杯、XP 不累计、试炼与当前池'],
  ['11-classic', 'E5.5', '旧五杯续局、醒目旧名称、自己喝/递杯'],
  ['12-risk', 'E5.6', '锁盘暗杯、无位酒单、KO 与战车差值、门槛形状'],
  ['13-xp', 'E5.7', '499 转折、8:22、XP 0→8、差12、模拟18'],
  ['14-retry', 'E5.7', '三桌勋章、最佳、出处与上局同种重试入口'],
].map(([id, section, spec]) => ({ id, section, spec }));

export function enumerate(plate) {
  const rows = plates.flatMap(item => V6.map(sample => {
    const { locale, width, height } = sample;
    return { ...item, ...sample, path: `E5/${locale}/${width}x${height}/${item.id}.png` };
  }));
  assert.equal(new Set(rows.map(r => r.path)).size, 84);
  const selected = plate === undefined ? rows : rows.filter(r => r.id === plate);
  assert.ok(selected.length, 'Unknown plate ' + plate);
  return selected;
}

const dig = 'dwarven-vein-dig/2';
const mine = [['mg-place', 0, 8, 0], ['mg-survey', 2, 11], ['mg-place', 1, 9, 0],
  ['mg-blast', 0, 10], ['mg-survey', 2, 5]];
const lock = ['mg-cup-lock'], take = ['mg-cup-take', '0'];
const start = (game, seed, prior = null) => rules.open(prior, table(game, seed));
const at14 = advance(start(forge, 16), ...perfectForge.slice(0, 4));
const perfect = advance(at14, ...perfectForge.slice(4), ['mg-claim', 'skip']);
const mined = advance(start(dig, 0, perfect), mine[0], ['mg-cashout']);
const won = prior => advance(start(cup, 499, prior), ...claim.commands, ['mg-claim', 'gold']);

function tavern(state, hash = '#table') {
  const last = state?.active ?? state?.last;
  return { url: 'tavern.html' + hash, values: state ? { [TAVERN_KEY]: tavernCodec.encode(state) } : {},
    state, seed: last?.seed ?? null, commands: last?.commands ?? [] };
}

function sandbox() {
  const commands = [];
  let state = createSandboxRun({ schema: 'custom/5', rules: 'sandbox-deal/2', cupGameId: cup,
    seed: 0, heroId: 'warrior', runId: 'plates', pool: { normal: [], elite: [], event: [PANTHEON_CUP_PRINTING], boss: [] } },
  { instantPlaytest: true });
  while (!state.scene.view.trialIds.length) {
    assert.ok(commands.length < 16);
    for (const op of [lock, take]) {
      state = dispatchCustom(state, op);
      commands.push(op);
    }
  }
  return { url: 'custom.html', seed: 0, commands, trial: state.scene.view.trialIds,
    values: { 'sgstory.custom.v2': JSON.stringify({ revision: '0-1-2-3', snapshot: serializeCustom(state) }) } };
}

function campaign(name) {
  const modern = name === 'story', deploy = name === 'deployment';
  const api = withArcMemory(arc), journal = makeArcJournal(api);
  const route = campaignCase(deploy ? 'dig-choice' : 'cup-live');
  const values = {}, commands = [];
  let live = journal.begin(route.init, modern ? { rules: 'arc/2', startCup: cup } : undefined);
  function append(command) {
    live = journal.append(live.verified, command);
    for (const { key, bytes } of live.pages) values[key] = bytes;
    commands.push(command);
  }
  for (const cmd of modern ? route.commands.slice(0, -3) : route.commands)
    append(modern && cmd.verbId === 'embark' ? { ...cmd, cupGameId: cup } : cmd);
  if (modern) {
    for (const verb of ['select-node', 'mg-start']) {
      const choice = api.arcPublic(live.state).choices.find(c => c.intent?.verbId === verb &&
        (verb === 'mg-start' || c.args.gameId === cup));
      assert.ok(choice, 'F21 v2 ' + verb + ' unavailable');
      if (verb === 'select-node') assert.match(choice.intent.entityId, /:6:1$/);
      append(api.quoteArc(live.state, choice.intent).command);
    }
    assert.equal(api.arcTower(live.state).activeLeg.scene.gameId, cup);
  }
  if (deploy) assert.equal(live.state.revision, 111);
  const key = modern ? 'sgstory.worlds.v2' : WORLDS_SAVE_KEY;
  values[key] = towerEnvelopeFor(live.snapshot);
  return { url: 'worlds.html#start', seed: route.init.seed, commands, key, values };
}

const fixtures = {
  lobby: () => tavern(null, ''),
  forge14: () => tavern(at14),
  forge21: () => tavern(at14),
  finish: () => tavern(advance(at14, ...perfectForge.slice(4))),
  rotate: () => tavern(advance(start(dig, 0), ...mine)),
  plug: () => tavern(advance(start(dig, 0), ...mine.slice(0, 2))),
  collapse: () => tavern(advance(start(dig, 5), mine[0])),
  deployment: () => campaign('deployment'),
  story: () => campaign('story'),
  sandbox,
  classic: () => campaign('classic'),
  risk: () => tavern(advance(start(cup, 0), lock, take, lock)),
  xp: () => tavern(won(null), '#receipt'),
  retry: () => tavern(won(mined), ''),
};

const cache = new Map();
export function fixture(id) {
  const name = id.slice(3);
  if (!cache.has(name)) cache.set(name, fixtures[name]());
  return cache.get(name);
}

export function validate(row) {
  assert.ok(plates.some(p => p.id === row.id));
  assert.equal(row.path, `E5/${row.locale}/${row.width}x${row.height}/${row.id}.png`);
  assert.ok(V6.some(v => ['locale', 'width', 'height'].every(k => v[k] === row[k])));
  for (const key of ['tree', 'commit']) assert.match(row[key], /^[a-f0-9]{40}$/);
  assert.match(row.chrome, /Chrome\/144\./);
  assert.match(row.buildId, /^(source|[a-f0-9]{40}-[a-f0-9]{64})$/);
  assert.ok(row.dpr === 1 && row.font && ['/', '/sgstory/'].includes(row.prefix));
  assert.equal(row.seedType, row.seed === null ? 'none' : 'number');
  assert.ok((row.seed === null || Number.isInteger(row.seed)) && row.pace === 'standard');
  assert.ok(row.rerun?.includes('--plate=' + row.id));
  assert.ok(['pass', 'product-pending', 'fail'].includes(row.status));
  for (const key of ['commands', 'network', 'audio', 'clip', 'hit', 'rerun', 'checks', 'clicks'])
    assert.ok(Array.isArray(row[key]), key);
  assert.ok(Number.isFinite(row.durationMs) && row.durationMs >= 0 && row.delta && typeof row.readableText === 'string');
  if (row.sha256 !== null) {
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isFinite(row.captureAt) && row.readableText.trim());
  }
  if (row.status === 'pass') {
    assert.ok(row.sha256 && row.clip.length && row.hit.length && row.network.length && row.checks.length);
    assert.equal(row.clip.length, row.hit.length);
    assert.equal(row.rects.length, row.hit.length);
    assert.ok(row.rects.every(r => r.width >= 44 && r.height >= 44));
    assert.ok(row.hit.every(h => h.points.length === 9 && h.points.every(p => p.hit)));
    assert.ok(row.checks.every(c => c.ok) && row.images.every(i => i.complete && i.width > 0));
  } else assert.ok(row.error);
}
