import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FORGE_OVERHEAT, forgeOverheat as forge } from '../../src/engine/forge-overheat.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { forgeCue, forgeStageMarkup, forgeClaimActions, forgeClaimCommand, forgeUpgradeMarkup,
  planForgeTransition, playForgeTimeline } from '../../src/ui/forge-stage.js';

const table = { tableId: 'a'.repeat(32), gameId: FORGE_OVERHEAT, seed: 16,
  practiceJobId: 'warrior', practiceRules: 'starter/1', commands: [] };
const replay = (...verbs) => tavernRules.replay({ ...table, commands: verbs.map(v => [v]) });
const coals = n => Array(n).fill('mg-coal');
const stage = (...verbs) => replay(...verbs).scene.view;
const deal = order => forge.deal({ rng: () => ({ shuffle: () => order }), upgrades: [] });
const fourteen = stage(...coals(3)), perfect = stage(...coals(4));
const claim = stage(...coals(4), 'mg-take-out');

test('warrior 16 cold replay through peek, play at 21, take out and one-command Finish', () => {
  let state = tavernRules.open(null, table);
  function advance(...command) {
    state = tavernRules.validate(JSON.parse(JSON.stringify(tavernRules.advance(state, command))));
    const { scene, receipt } = tavernRules.replay(state.active ?? state.last);
    return scene?.view ?? receipt;
  }
  const first = advance('mg-peek');
  assert.equal(first.temperature, 0);
  assert.equal(forgeCue(first).peek, 3);
  assert.match(forgeStageMarkup(first), /Next coal \+3°/);
  for (const t of [3, 8, 14, 21]) {
    const view = advance('mg-coal'), html = forgeStageMarkup(view);
    assert.equal(view.temperature, t);
    assert.equal(forgeCue(view).peek, null);
    assert.doesNotMatch(html, /Next coal|<mark>/);
    if (t === 14) {
      // The frozen engine consumes 3, 5, 6. The unused 4 produces the later 25°.
      assert.deepEqual(forgeCue(view), { temperature: 14, room: 7, band: 'amber', peek: null,
        armed: false, remaining: [2, 4, 7] });
      assert.match(html, /Room for 7°/);
      assert.match(html, /Coal 6° · Mod 0° · 8° → 14° \(\+6°\)/);
      assert.match(forgeStageMarkup(view, 'zh'), /还能承受 7°/);
      for (const tick of [0, 14, 17, 21]) assert.ok(html.includes('>' + tick + '</span>'));
    }
    if (t === 21) {
      assert.equal(view.phase, 'play');
      assert.ok(view.legal.includes('mg-take-out'));
      assert.match(html, /Take Out Now/);
      assert.match(forgeStageMarkup(view, 'zh'), /现在出炉/);
      assert.equal(forgeClaimActions(view, 'en', { kind: 'tavern' }), '');
      assert.equal(forgeClaimCommand(view, 'forge-skip'), null);
    }
  }
  const pending = advance('mg-take-out');
  assert.equal(pending.phase, 'claim');
  assert.doesNotMatch(forgeStageMarkup(pending), /Take Out Now/);
  const host = { kind: 'tavern' }, html = forgeClaimActions(pending, 'en', host);
  assert.match(html, /^<button [^>]*data-control="forge-skip"[^>]*>Finish<\/button>.*Samples/);
  assert.match(forgeClaimActions(pending, 'zh', host), />收工</);
  assert.equal(pending.upgrades.length, 10);
  const command = forgeClaimCommand(pending, 'forge-skip');
  assert.deepEqual(command, ['mg-claim', 'skip']);
  const receipt = advance(...command);
  assert.deepEqual([receipt.outcome, receipt.gold, state.revision], ['perfect', 9, 7]);
  assert.throws(() => advance(...command));
});

test('sample and real chooser keep ten instances, before/after, priced and free offers', () => {
  const candidates = claim.upgrades;
  const choices = forgeUpgradeMarkup(candidates, 'en');
  assert.equal(choices.match(/data-control="forge-upgrade-/g).length, 10);
  const detail = forgeUpgradeMarkup(candidates, 'en', 0, def => def.name + ' rules');
  assert.match(detail, /Upgrade cost 0G/);
  assert.match(detail, /Current[\s\S]*Strike rules[\s\S]*Upgraded[\s\S]*Strike\+ rules/);
  assert.match(forgeUpgradeMarkup([{ ...candidates[0], cost: 3 }], 'zh', 0), /升级费用 3 金/);
  for (const host of [undefined, { kind: 'story' }, { kind: 'sandbox' }]) {
    const html = forgeClaimActions(claim, 'en', host);
    assert.match(html, /Choose upgrade.*Take 9G only/);
    assert.doesNotMatch(html, /Finish|Samples/);
  }
  assert.equal(forgeClaimCommand(claim, 'forge-claim'), null);
  assert.equal(forgeClaimCommand(claim, 'forge-award-10'), null);
  for (const [i, card] of candidates.entries()) {
    const command = forgeClaimCommand(claim, 'forge-award-' + i);
    assert.deepEqual(command, ['mg-claim', card.instanceId]);
    const result = tavernRules.replay({ ...table, commands: [...coals(4), 'mg-take-out'].map(v => [v]).concat([command]) });
    assert.equal(result.receipt.upgrade, card.instanceId);
  }
});

test('public projection is canonical, including singleton, duplicates, bands and armed state', () => {
  const remaining = Object.freeze([7, 2, 6]);
  assert.deepEqual(forgeCue({ ...fourteen, remaining }).remaining, [2, 6, 7]);
  assert.deepEqual(forgeCue({ ...fourteen, remaining: [6, 2, 2] }).remaining, [2, 2, 6]);
  assert.doesNotMatch(forgeStageMarkup({ ...fourteen, remaining: [7] }), /Next coal|<mark>/);
  assert.equal(forgeCue(stage('mg-stoker')).armed, true);
  assert.deepEqual([0, 13, 14, 16, 17, 20, 21, 25].map(temperature => forgeCue({ ...fourteen, temperature }).band),
    ['cold', 'cold', 'amber', 'amber', 'danger', 'danger', 'perfect', 'overheat']);
  assert.match(forgeStageMarkup({ ...fourteen, temperature: 17 }), /⚠ Tempered/);
});

test('14° preview explicitly keeps unpeeked coal unknown in both languages', () => {
  for (const [locale, cue] of [['en', /Next lump of coal: unknown/], ['zh', /下一块炭：未知/]]) {
    const preview = forgeStageMarkup(fourteen, locale).match(/<div class="forge-preview">([\s\S]*?)<\/div>/)[1];
    assert.match(preview, cue);
    assert.doesNotMatch(preview, /\+\d+°/);
  }
});

test('two different hidden next coals leave markup, aria, SVG, timing and audio identical', () => {
  const project = order => {
    const game = deal(order), next = forge.step(game, ['mg-coal']);
    const before = forge.publicView(game), after = forge.publicView(next);
    const plan = planForgeTransition(before, 'mg-coal', after);
    const exposed = forge.publicView(forge.step(next, ['mg-peek']));
    return { publicBytes: JSON.stringify([before, after, forgeCue(after), forgeStageMarkup(after, 'en', { plan }),
      forgeStageMarkup(after, 'zh', { plan }), plan.animations, plan.audio]), peek: forgeCue(exposed).peek };
  };
  const a = project([3, 7, 2, 4, 5, 6]), b = project([3, 2, 7, 4, 5, 6]);
  assert.equal(a.publicBytes, b.publicBytes);
  assert.deepEqual([a.peek, b.peek], [7, 2]);
});

test('overheat, vent floor, quench and stacked techniques use actual changes', () => {
  const { receipt } = replay(...coals(5));
  assert.deepEqual([receipt.temperature, receipt.gold], [25, 2]);
  const over = planForgeTransition(perfect, 'mg-coal', receipt);
  assert.deepEqual([over.raw, over.modifier, over.delta], [null, null, 4]);
  assert.ok(over.animations.some(a => a.part === 'fragments'));
  const html = forgeStageMarkup(receipt, 'en', { plan: over });
  assert.match(html, /Scrap · 2G/);
  assert.match(html, /Room for 0°/);
  assert.match(html, /21° → 25°/);
  assert.doesNotMatch(html, /Coal|Mod|Take Out/);
  for (const [n, t] of [[1, 0], [2, 2]]) {
    const before = stage(...coals(n)), after = stage(...coals(n), 'mg-vent');
    const plan = planForgeTransition(before, 'mg-vent', after);
    assert.deepEqual([after.temperature, plan.delta], [t, t - before.temperature]);
    assert.ok(forgeStageMarkup(after, 'en', { plan }).includes(before.temperature + '° → ' + t + '°'));
  }
  for (const [verbs, t] of [[coals(1), 6], [[...coals(2), 'mg-vent'], 6],
    [[...coals(2), 'mg-stoker', 'mg-vent'], 8]]) {
    const before = stage(...verbs), result = replay(...verbs, 'mg-quench').receipt;
    const plan = planForgeTransition(before, 'mg-quench', result);
    assert.deepEqual([result.temperature, plan.delta, plan.raw], [t, t - before.temperature, null]);
    assert.ok(plan.audio.some(a => a.id === 'forge.steam'));
  }
});

test('empty pile auto-finishes and genuinely absent upgrade targets pay 17', () => {
  const start = deal([7, 2, 3, 4, 5, 6]);
  for (const verbs of [['mg-coal', 'mg-vent', ...coals(5)], [...coals(5), 'mg-take-out']]) {
    const terminal = verbs.reduce((game, verb) => forge.step(game, [verb]), start);
    assert.equal(terminal.phase, 'terminal');
    const view = forge.publicView(terminal);
    if (verbs.includes('mg-vent')) assert.equal(view.remaining.length, 0);
    const { receipt } = forge.settle(terminal, undefined, {});
    assert.deepEqual([receipt.temperature, receipt.gold], [21, 17]);
    assert.match(forgeStageMarkup(receipt), /Perfect · 17G/);
  }
});

test('only arrival strikes, with bounded, scaled decorative frames and static fallback', () => {
  const plan = planForgeTransition(fourteen, ['mg-coal'], perfect);
  assert.equal(plan.durationMs, 680);
  assert.deepEqual(plan.audio, [{ id: 'forge.drop', delayMs: 0 }, { id: 'forge.hammer', delayMs: 260 },
    { id: 'forge.steam', delayMs: 420 }]);
  assert.deepEqual(plan.animations.filter(a => ['coal', 'sparks', 'hammer', 'steam'].includes(a.part))
    .map(a => [a.part, a.delay, a.duration]), [['coal', 0, 180], ['sparks', 180, 80],
    ['hammer', 260, 160], ['steam', 420, 260]]);
  assert.deepEqual(plan.animations.find(a => a.part === 'glow').frames, [{ opacity: 14 / 21 }, { opacity: 1 }]);
  const markup = forgeStageMarkup(perfect);
  for (const { part, frames, delay, duration } of plan.animations) {
    assert.ok(markup.includes('data-forge-fx="' + part + '"'));
    assert.ok(delay + duration <= 680);
    for (const frame of frames) assert.ok(Object.keys(frame).every(k => ['transform', 'opacity'].includes(k)));
  }
  const fast = planForgeTransition(fourteen, 'mg-coal', perfect, { pace: 'fast' });
  assert.equal(fast.durationMs, 272);
  assert.deepEqual(fast.animations, plan.animations.map(a => ({ ...a, delay: a.delay * .4, duration: a.duration * .4 })));
  assert.deepEqual(fast.audio.map(a => a.delayMs), [0, 104, 168]);
  const reduced = planForgeTransition(fourteen, 'mg-coal', perfect, { reduced: true });
  assert.equal(reduced.durationMs, 0);
  assert.deepEqual(reduced.animations, []);
  assert.ok(reduced.audio.length <= 1);
  for (const verb of ['mg-take-out', 'mg-claim', 'mg-peek', 'mg-stoker']) {
    const same = planForgeTransition(perfect, verb, claim);
    assert.deepEqual([same.animations, same.audio], [[], []]);
  }
});

test('WAAPI and pending C2 sounds share cancellation, including early abort and missing WAAPI', () => {
  const plan = planForgeTransition(fourteen, 'mg-coal', perfect);
  const calls = [], stops = [];
  const root = { querySelector: selector => ({ animate: () => ({ cancel: () => stops.push(selector) }) }) };
  const audio = { play: (id, options) => calls.push({ id, ...options }) };
  const controller = new AbortController();
  const args = { plan, root, audio, signal: controller.signal };
  const cancel = playForgeTimeline(args);
  assert.deepEqual(calls.map(({ id, delayMs }) => ({ id, delayMs })), plan.audio);
  assert.ok(calls.every(c => !c.signal.aborted));
  controller.abort();
  cancel();
  assert.ok(calls.every(c => c.signal.aborted));
  assert.equal(stops.length, plan.animations.length);
  playForgeTimeline(args);
  assert.equal(calls.length, 3);
  playForgeTimeline({ ...args, signal: undefined, root: { querySelector: () => ({}) } })();
  assert.equal(stops.length, plan.animations.length);
  assert.ok(calls.every(c => c.signal.aborted));
});

test('C4 source budget and local vector-only dependencies', () => {
  const [js, css] = ['forge-stage.js', 'styles/forge-stage.css'].map(path =>
    readFileSync(new URL('../../src/ui/' + path, import.meta.url), 'utf8'));
  assert.ok(Buffer.byteLength(js + css) <= 32768);
  assert.match(js, /from '\.\.\/engine\/forge-overheat\.js'/);
  assert.doesNotMatch(js + css, /@import|url\s*\(|pantheon-|table-cinema|requestAnimationFrame|<image|<img|@font-face|https?:|\.(png|webp|mp3|wav|woff)/i);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
