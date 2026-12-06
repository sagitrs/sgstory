import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunReceipt, getActionCards } from '../../src/engine/run.js';
import { parseSeedDraft } from '../../src/ui/session.js';
import { binary, chromiumVersion, evidenceDir, identity, sha256, writeEvidence, writeJson } from '../../tools/release/evidence.mjs';
import { chooseAction } from '../fixtures/climb-policy.js';
import { openChromium } from './chromium.mjs';
import { card, control, dimensions, rcInput, setting, target, terminal } from './rc-input.mjs';

// The oracle reads durable progress; it cannot change the browser. Every move
// (including selecting the seed, paging, dismissing a reveal, and filing the
// result) requires an actual rendered control and trusted CDP input.
export async function playJourney(browser, input, config, { checkpoint = () => {}, trace = [], coverage = new Set() } = {}) {
  const { hero, seed, locale, viewport, elite, idle, retry, reloads, stopFloor } = config;
  const { command, evaluate, until } = browser;
  const { tap, present, read, checked, reboot } = input;
  await dimensions(browser, ...viewport);
  await command('Page.navigate', { url: browser.url });
  await input.phase('base');
  const launch = async () => {
    const newLocale = locale === 'zh' ? 'zh-CN' : 'en';
    await tap(control('settings'));
    if (await evaluate(() => document.documentElement.lang) !== newLocale) await tap(setting(`language-${locale}`));
    assert.equal(await evaluate(() => document.documentElement.lang), newLocale);
    await tap(setting('new'));
    assert.equal(await evaluate(() => document.activeElement.id), 'seed');
    if (seed !== undefined) {
      trace.push({ type: 'insertText', text: seed });
      await command('Input.insertText', { text: seed });
    }
    await tap('dialog[open] [form="new-run"]');
    await checked(1, () => tap(setting('confirm')), 'New run');
    const base = (await read()).state;
    assert.equal(base.phase, 'base');
    if (seed === undefined) assert.ok(typeof base.seed === 'string' && base.seed.length > 0);
    else assert.equal(base.seed, parseSeedDraft(seed));
  };
  await launch();
  const play = async (id, hit) => {
    for (let i = 0; !await present(card(id)); i++) {
      assert.ok(i < 5 && await present(`${control('next')}:enabled`), `Card is not reachable: ${id}`);
      await tap(control('next'));
    }
    await checked(0, () => tap(card(id)), `select ${id}`);
    await tap(target(hit));
  };
  await checked(1, () => play(`embark-${hero}`, 'portal-f21'), 'Embark');
  let saved = await read();
  const actualSeed = saved.state.seed;
  assert.equal(saved.state.heroId, hero);
  const first = {};
  let retryDone = false;
  const reloaded = new Set();
  const phases = new Set();
  let lastEndTurn = -Infinity;
  for (let steps = 0; !terminal(saved.state); steps++) {
    assert.ok(steps < 1000, 'Organic journey did not terminate');
    const { state, envelope } = saved;
    phases.add(`F${state.floor}:${state.phase}`);
    const key = state.phase === 'blessing' && state.floor === 22 ? 'floor-transition' : state.phase;
    if (reloads && ['combat', 'reward', 'floor-transition'].includes(key) && !reloaded.has(key) &&
        (key !== 'combat' || state.combat.turn > 1)) {
      await reboot();
      const pending = envelope.feedbackV1.pendingId !== null;
      assert.equal(await present('.outcome-sheet[open]'), pending);
      reloaded.add(key);
      trace.push({ reload: key, snapshot: sha256(envelope.snapshot) });
    }
    await checkpoint(saved, input);
    if (state.phase === 'blessing' && state.floor === stopFloor) return { seed: actualSeed, trace, stoppedAt: stopFloor };
    if (retry && state.floor === 21) {
      const stage = state.phase === 'blessing' ? ['blessing', state.scene.optionIds] :
        state.phase === 'map' && state.path.length === 1 ? ['map', state.graph] :
        state.phase === 'combat' ? ['hand', state.combat.hand] : null;
      if (stage) {
        if (retryDone) {
          assert.deepEqual(stage[1], first[stage[0]], `retry changed F21 ${stage[0]}`);
          if (stage[0] === 'hand') return { seed: actualSeed, trace, retry: ['blessing', 'map', 'first hand'] };
        } else {
          first[stage[0]] = stage[1];
          if (stage[0] === 'hand') {
            await tap(control('settings'));
            await tap(setting('retry'));
            await checked(1, () => tap(setting('confirm')), 'Same-seed Retry');
            saved = await read();
            assert.equal(saved.state.seed, actualSeed);
            assert.equal(saved.state.heroId, hero);
            assert.equal(saved.state.phase, 'blessing');
            assert.deepEqual(saved.envelope.history, []);
            retryDone = true;
            continue;
          }
        }
      }
    }
    if (await present('.outcome-sheet[open]')) {
      await checked(1, () => tap(control('outcome-continue')), 'Reveal acknowledgment');
      const after = await read();
      assert.equal(after.envelope.snapshot, envelope.snapshot);
      assert.equal(after.envelope.feedbackV1.pendingId, null);
    }
    const action = idle && state.phase === 'combat' ? { type: 'END_TURN' } : chooseAction(state);
    if (action.type === 'SELECT_NODE' && elite && state.floor === 21) {
      const reachable = getActionCards(state)[0].legalTargets;
      const node = state.graph.nodes.find(node => node.type === 'elite' && reachable.includes(node.id));
      if (node) action.nodeId = node.id;
    }
    const nodeType = state.graph.nodes.find(node => node.id === action.nodeId)?.type;
    if (nodeType) coverage.add(nodeType);
    if (state.phase === 'blessing') coverage.add('blessing');
    if (state.scene?.source === 'treasure') coverage.add('treasure-continue');
    if (['TAKE_REWARD', 'SKIP_REWARD', 'SMITH', 'REMOVE_CARD'].includes(action.type)) coverage.add(action.type);
    trace.push({ floor: state.floor, phase: state.phase, action, before: sha256(envelope.snapshot) });
    const apply = async () => {
      if (action.type === 'END_TURN') {
        // A deliberate repeat is spaced apart from a rapid double-tap.
        const delay = 320 - (performance.now() - lastEndTurn);
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        await tap(control('end-turn'));
        lastEndTurn = performance.now();
        return;
      }
      if (action.type === 'SELECT_NODE') return tap(target(action.nodeId));
      if (action.type === 'PLAY_CARD') {
        // All-target cards can be dropped on any live foe; self/untargeted
        // cards have the rendered hero as their drop zone.
        const instance = state.combat.hand.find(c => c.id === action.cardInstanceId);
        const def = state.combat.cards.find(c => c.id === instance.cardId);
        const hit = action.targetId ?? (def.targetMode === 'all-enemies' ? state.combat.enemies.find(e => e.hp > 0).id : 'player');
        return play(action.cardInstanceId, hit);
      }
      const match = command => command.type === action.type && Object.entries(action).every(([key, value]) => command[key] === value);
      let current = state;
      if (['SMITH', 'REMOVE_CARD'].includes(action.type) && state.scene.mode === 'browse') {
        const opener = getActionCards(state).find(({ command }) => command.type === action.type && !command.cardInstanceId);
        await checked(1, () => play(opener.id, opener.legalTargets[0]), `Open ${action.type} picker`);
        current = (await read()).state;
      }
      const tile = getActionCards(current).find(({ command }) => match(command));
      assert.ok(tile, `No rendered action mapping: ${JSON.stringify(action)}`);
      return play(tile.id, tile.legalTargets[0]);
    };
    const opensPicker = ['SMITH', 'REMOVE_CARD'].includes(action.type) && state.scene.mode === 'browse';
    await checked(opensPicker ? 2 : 1, apply, action.type);
    saved = await read();
    assert.notEqual(saved.envelope.snapshot, envelope.snapshot, 'command did not change the snapshot');
  }
  const final = saved.state;
  const receipt = createRunReceipt(final);
  if (config.expected) assert.equal(final.phase, config.expected);
  if (final.phase === 'victory') {
    assert.deepEqual(final.clearedFloors, [21, 22, 23]);
    for (const floor of final.clearedFloors) {
      assert.ok(phases.has(`F${floor}:blessing`));
      assert.ok(final.path.some(node => node.floor === floor && node.type === 'boss'));
    }
  }
  if (reloads) assert.deepEqual([...reloaded].sort(), ['combat', 'floor-transition', 'reward']);
  if (await present('.outcome-sheet[open]')) await checked(1, () => tap(control('outcome-continue')), 'Terminal acknowledgment');
  await evaluate(async () => { await document.fonts.ready; });
  if (config.screenshot) await browser.shot(config.screenshot);
  await checked(1, () => play('return-to-base', 'base'), 'Return to F20');
  await input.phase('base');
  assert.deepEqual((await reboot('base')).envelope.history, [receipt]);
  await tap(control('settings'));
  await tap(setting('history'));
  await until(() => document.querySelectorAll('dialog[open] .history > li').length === 1);
  assert.ok(await evaluate(seed => document.querySelector('.history > li > span').textContent.endsWith(String(seed)), actualSeed));
  trace.push({ history: receipt.outcome, matches: 1 });
  return { seed: actualSeed, seedType: typeof actualSeed, receipt, reloads: [...reloaded], phases: [...phases], historyMatches: 1, trace };
}

async function main() {
  const out = await evidenceDir();
  const shots = join(out, 'G3-screenshots');
  await mkdir(shots);
  const meta = { ...identity(), chromium: chromiumVersion() };
  const configs = [[390, 844], [390, 700], [350, 740]].flatMap((viewport, i) => ['zh', 'en'].map((locale, j) => ({
    viewport, locale, hero: (i + j) % 2 ? 'rogue' : 'warrior', seed: ['1', '3', '007'][i], expected: 'victory',
    elite: i === 0, reloads: i === 0 && j === 0,
  })));
  configs.push(...['warrior', 'rogue'].map(hero => ({ hero, viewport: [390, 844], locale: 'en' })),
    { hero: 'rogue', viewport: [350, 740], locale: 'zh', seed: '007', expected: 'defeat', idle: true },
    { hero: 'warrior', viewport: [390, 700], locale: 'en', seed: '007', retry: true });
  const entries = [], allCoverage = new Set();
  try {
    for (const [index, config] of configs.entries()) {
      const trace = [], coverage = new Set();
      const browser = await openChromium(binary, { entryPath: '/classic.html', profileDir: out });
      const screenshot = join(shots, `journey-${index + 1}.png`);
      try {
        const input = await rcInput(browser, { record: event => trace.push({ at: performance.now(), ...event }) });
        const result = await playJourney(browser, input, { ...config, screenshot }, { coverage, trace });
        assert.deepEqual(browser.errors, []);
        if (index < 6) for (const feature of coverage) allCoverage.add(feature);
        entries.push({ ...meta, config, ...result, coverage: [...coverage], errors: browser.errors });
        console.log(`G3 ${index + 1}: ${config.hero} ${config.locale} ${config.viewport.join('×')} seed ${result.seed}: ${result.receipt?.outcome ?? 'retry parity'}`);
      } catch (error) {
        await browser.shot(join(shots, `failed-${index + 1}.png`)).catch(() => {});
        entries.push({ ...meta, config, trace, coverage: [...coverage], errors: browser.errors, failure: error.stack });
        throw error;
      } finally { await browser.close(); }
    }
    for (const feature of ['blessing', 'combat', 'elite', 'boss', 'event', 'shop', 'treasure', 'rest',
      'TAKE_REWARD', 'SKIP_REWARD', 'SMITH', 'REMOVE_CARD', 'treasure-continue']) assert.ok(allCoverage.has(feature), `Missing organic coverage: ${feature}`);
    await writeJson(out, 'G3-metrics.json', { ...meta, wins: 6, blankAttempts: 2, explicitDefeats: 1, retries: 1,
      reloads: entries.flatMap(e => e.reloads ?? []), covered: [...allCoverage], chromiumErrors: 0 });
  } finally {
    await writeEvidence(out, 'G3-journeys.jsonl', entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  }
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) await main();
