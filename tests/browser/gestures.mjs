import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dispatch, dispatchWithOutcome } from '../../src/engine/run.js';
import { deserializeState, serializeState } from '../../src/engine/serialize.js';
import { commitFeedback, emptyFeedback } from '../../src/ui/feedback.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { binary, chromiumVersion, evidenceDir, identity, writeEvidence, writeJson } from '../../tools/release/evidence.mjs';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { outcomeFixtures } from '../fixtures/outcome.js';
import { openChromium } from './chromium.mjs';
import { card, control, dimensions, rcInput, setting, target } from './rc-input.mjs';

const out = await evidenceDir();
const meta = { ...identity(), chromium: chromiumVersion() };
const shots = join(out, 'G4-gestures');
await mkdir(shots);
let browser, command, evaluate, until, key, input, checked, pointer, point, tap, tapAt, read;
const chromiumErrors = [];
async function open() {
  browser = await openChromium(binary, { entryPath: '/classic.html', profileDir: out, touchPoints: 2 });
  ({ command, evaluate, until, key } = browser);
  input = await rcInput(browser);
  ({ checked, pointer, point, tap, tapAt, read } = input);
  await command('Page.navigate', { url: browser.url });
  await input.phase('base');
}
async function close() {
  if (!browser) return;
  chromiumErrors.push(...browser.errors);
  await browser.close();
  browser = null;
}
const { states, curse } = proportionsFixtures();
const matrix = [];
const click = (cardInstanceId, targetId) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
const baseline = { viewport: [390, 844], locale: 'en' };
let viewport = baseline.viewport, locale = baseline.locale, device;
let maxShift = 0;
const persistent = async (state, feedback = emptyFeedback()) => {
  const snapshot = serializeState(state);
  deserializeState(snapshot);
  let raw;
  assert.ok(saveRun({ setItem: (_, value) => { raw = value; } }, state, [], feedback));
  await evaluate((key, value, lang, locale) => {
    localStorage.setItem(key, value);
    localStorage.setItem(lang, locale);
    window.reloading = true;
  }, SAVE_KEY, raw, LOCALE_KEY, locale);
  await command('Page.reload');
  await until((phase, lang) => !window.reloading && document.querySelector('.bands')?.dataset.phase === phase &&
    document.documentElement.lang === lang, state.phase, locale === 'zh' ? 'zh-CN' : 'en');
  await evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal((await read()).envelope.snapshot, snapshot);
};
const frames = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const boxes = () => evaluate(() => [...document.querySelectorAll('.hand [data-card-id], .stage [data-target-id]')].map(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [el.dataset.cardId ?? el.dataset.targetId, x, y, width, height];
}));
const shift = async before => {
  const after = await boxes();
  assert.deepEqual(after.map(x => x[0]), before.map(x => x[0]));
  const distance = Math.max(0, ...after.flatMap((row, i) => row.slice(1).map((n, j) => Math.abs(n - before[i][j + 1]))));
  maxShift = Math.max(maxShift, distance);
  matrix.at(-1).maxShiftPx = Math.max(matrix.at(-1).maxShiftPx, distance);
  assert.equal(distance, 0, 'pre-release hit rect shifted');
  return distance;
};
const cleanGesture = async () => {
  assert.equal(await evaluate(() => {
    const id = window.pointerUnderTest;
    return [...document.querySelectorAll('[data-card-id]')].some(el => ['armed', 'dragging'].includes(el.dataset.cardState) ||
      (id !== undefined && el.hasPointerCapture(id)));
  }), false, 'stale capture/armed gesture');
};
const drag = async (id, hit, before, release = true) => {
  const start = await point(card(id));
  const end = await point(target(hit));
  await pointer(device, 'down', start);
  await pointer(device, 'move', end);
  await until(sel => document.querySelector(sel).dataset.armed === 'true', card(id));
  await shift(before);
  if (release) await pointer(device, 'up', end);
  return { start, end };
};
const select = async (id, hit, before) => {
  await tap(card(id), device);
  await shift(before);
  assert.equal(await evaluate(sel => document.querySelector(sel).dataset.cardState, card(id)), 'selected');
  await tap(target(hit), device);
};
const scenario = async (name, state, expected, fn, options = {}) => {
  const row = { name, device, gesture: options.gesture ?? 'adversarial', phase: state.phase, viewport: viewport.join('x'), locale,
    expected, maxShiftPx: 0, status: 'FAIL' };
  matrix.push(row);
  try {
    await persistent(state, options.feedback);
    await evaluate(() => {
      window.observedPointers = [];
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture']) {
        document.addEventListener(type, event => {
          if (type === 'pointerdown' && event.isPrimary) window.pointerUnderTest = event.pointerId;
          window.observedPointers.push({ type, id: event.pointerId, x: event.clientX, y: event.clientY,
            target: event.target.dataset?.cardId ?? event.target.dataset?.control ?? event.target.dataset?.targetId ?? event.target.tagName,
            captures: event.target.hasPointerCapture?.(event.pointerId) });
        }, { capture: true });
      }
    });
    const before = await read();
    const geometry = await boxes();
    row.observed = await checked(expected, () => fn(geometry), `${name}/${device}`);
    const after = await read();
    if (options.action) assert.equal(after.envelope.snapshot, serializeState(dispatch(state, options.action)));
    else if (expected === 0) assert.equal(after.raw, before.raw);
    else if (options.ack) {
      assert.equal(after.envelope.snapshot, before.envelope.snapshot);
      assert.equal(after.envelope.feedbackV1.pendingId, null);
    }
    await cleanGesture();
    row.status = 'PASS';
    if (row.gesture === 'adversarial') console.log(`${name}/${device}: ${expected} commits`);
  } catch (error) {
    row.error = error.message;
    row.events = await evaluate(() => window.observedPointers).catch(() => []);
    throw new Error(`${name}/${device} ${row.viewport} ${locale}: ${error.message}`, { cause: error });
  }
};
const connections = [
  ['Warrior class', states.base, 'embark-warrior', 'portal-f21'],
  ['Rogue class', states.base, 'embark-rogue', 'portal-f21'],
  ['Altar', states.blessing, 'stoked-hearth', 'altar'],
  ['take reward', states.reward, `reward-${states.reward.scene.cardIds[0]}`, 'reward'],
  ['skip reward', states.reward, 'skip-reward', 'reward'],
  ['event', states.event, 'walk-on', 'event'],
  ['rest', states.rest, 'rest', 'campfire'],
  ['open Smith', states.rest, 'smith', 'campfire'],
  ['Smith upgrade', dispatch(states.rest, { type: 'SMITH' }), states.rest.deck[0].id, 'campfire'],
  ['treasure', states.treasure, 'open', 'chest'],
  ['treasure Continue', states.opened, 'skip-reward', 'reward'],
  ['merchant purchase', states.shop, `buy-${states.shop.scene.cards[0].id}`, 'merchant'],
  ['pedestal', states.shop, 'remove', 'pedestal'],
  ['remove Curse', dispatch(states.shop, { type: 'REMOVE_CARD' }), curse.id, 'pedestal'],
  ['Defeat Return', states.defeat, 'return-to-base', 'base'],
];
const chooseDevice = async kind => {
  device = kind;
  await command('Emulation.setTouchEmulationEnabled', { enabled: kind === 'touch', ...(kind === 'touch' && { maxTouchPoints: 2 }) });
};
function dense(enemyCount) {
  const state = structuredClone(states.worst);
  const pack = state.registry.find(p => p.floor === 21);
  const fight = pack.pools.enemies.normal.find(e => e.id === state.path.at(-1).contentId);
  fight.enemies.length = enemyCount;
  state.combat.enemies.length = enemyCount;
  state.combat.nextEnemyId = enemyCount + 1;
  state.player.hp = state.combat.player.hp = 65;
  state.combat.player.statuses = {};
  for (const enemy of state.combat.enemies) {
    enemy.hp = enemy.maxHp;
    enemy.statuses = {};
  }
  return state;
}
const hitAt = (start, rise) => ({ x: start.x, y: start.y - rise });
const heldEnter = async () => {
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  for (const autoRepeat of [false, true, true]) {
    await command('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r', autoRepeat });
  }
  await command('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
};
const tabTo = async selector => {
  for (let i = 0; i < 80; i++) {
    if (await evaluate(selector => document.activeElement.matches(selector), selector)) return;
    await key('Tab');
  }
  assert.fail(`Keyboard focus trap before ${selector}`);
};

try {
  await open();
  for (const kind of ['mouse', 'touch']) {
    await chooseDevice(kind);
    for (const [name, state, id, hit] of connections) for (const gesture of ['tap', 'drag']) {
      await scenario(name, state, 1, before => (gesture === 'tap' ? select : drag)(id, hit, before), { gesture, action: click(id, hit) });
    }
    await scenario('map direct node', states.map, 1, () => tap(target('f21-r1-n0'), device),
      { gesture: 'tap', action: { type: 'SELECT_NODE', nodeId: 'f21-r1-n0' } });
    await scenario('map Advance card', states.map, 1, before => drag('advance', 'f21-r1-n0', before),
      { gesture: 'drag', action: { type: 'SELECT_NODE', nodeId: 'f21-r1-n0' } });
    for (const enemyCount of [1, 2, 3]) {
      const state = dense(enemyCount);
      const rowCards = [state.combat.hand[1], state.combat.hand[4], state.combat.hand[8]];
      for (let i = 0; i < rowCards.length; i++) for (const gesture of ['tap', 'drag']) {
        const id = rowCards[i].id, hit = i === 0 ? 'player' : `enemy-${enemyCount}`;
        await scenario(`combat row ${i + 1}/10, ${enemyCount} enemies`, state, 1, async before => {
          assert.equal(await evaluate(sel => [...document.querySelectorAll('.hand .card-row')].findIndex(r => r.querySelector(sel)),
            `[data-card-id="${id}"]`), i);
          await (gesture === 'tap' ? select : drag)(id, hit, before);
        }, { gesture, action: click(id, hit) });
      }
    }
    const state = dense(3);
    const defend = state.combat.hand[1].id, strike = state.combat.hand[4].id, curse = state.combat.hand[3].id;
    for (const rise of [24, 25, 55, 56]) {
      await scenario(`rise ${rise}px`, state, Number(rise === 56), async before => {
        const start = await point(card(defend));
        const end = hitAt(start, rise);
        assert.equal(await evaluate(p => !!document.elementFromPoint(p.x, p.y)?.closest('[data-target-id]'), end), false);
        await pointer(device, 'down', start);
        await pointer(device, 'move', end);
        await frames();
        assert.equal(await evaluate(sel => document.querySelector(sel).dataset.cardState, card(defend)),
          rise === 56 ? 'armed' : rise > 24 ? 'dragging' : 'idle');
        await shift(before);
        await pointer(device, 'up', end);
      }, rise === 56 ? { action: click(defend, 'player') } : {});
    }
    await scenario('ambiguous single-enemy fast flick', state, 0, async before => {
      const start = await point(card(strike)), end = hitAt(start, 65);
      await pointer(device, 'down', start);
      await pointer(device, 'move', end);
      await until(sel => document.querySelector(sel).dataset.cardState === 'dragging', card(strike));
      await shift(before);
      await pointer(device, 'up', end);
    });
    for (const gesture of ['tap', 'drag']) await scenario('disabled Curse', state, 0, async before => {
      assert.equal(await evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card(curse)), 'true');
      if (gesture === 'tap') {
        await tap(card(curse), device);
        await tap(target('enemy-1'), device);
      } else {
        await pointer(device, 'down', await point(card(curse)));
        const end = await point(target('enemy-1'));
        await pointer(device, 'move', end);
        await shift(before);
        await pointer(device, 'up', end);
      }
    }, { gesture });
    for (const fault of ['pull-back', 'lost capture', 'resize', 'background', 'Settings gear', ...(device === 'touch' ? ['pointercancel', 'two-contact'] : [])]) {
      await scenario(fault, state, 0, async before => {
        const { start, end } = await drag(defend, 'player', before, false);
        if (fault === 'pointercancel') await pointer(device, 'cancel', end);
        else if (fault === 'pull-back') {
          await pointer(device, 'move', start);
          await shift(before);
          await pointer(device, 'up', start);
        } else if (fault === 'two-contact') {
          const secondary = { ...await point(control('end-turn')), id: 2 };
          await pointer(device, 'down', end, { contacts: [secondary] });
          // Lift only second contact. Primary remains armed but neither the
          // extra contact nor cancelling primary is allowed to execute End Turn.
          await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [secondary] });
          await until(() => window.observedPointers.some(event => event.type === 'pointerup' && event.id !== window.pointerUnderTest));
          await shift(before);
          await pointer(device, 'cancel', end);
        } else if (fault === 'Settings gear') {
          const gear = await point(control('settings'));
          await pointer(device, 'move', gear);
          await shift(before);
          await pointer(device, 'up', gear);
        } else {
          if (fault === 'lost capture') {
            await evaluate(sel => {
              const el = document.querySelector(sel), id = window.pointerUnderTest;
              if (!el.hasPointerCapture(id)) throw new Error(`Capture wasn't active for pointer ${id}`);
              el.releasePointerCapture(id);
              if (el.hasPointerCapture(id)) throw new Error(`UA did not release pointer ${id}`);
            }, card(defend));
            await pointer(device, 'move', { ...end, x: end.x + 1 }); // flush pending lostpointercapture
            await frames();
            await cleanGesture();
          } else if (fault === 'resize') {
            await dimensions(browser, 390, 700);
            await until(() => innerHeight === 700);
            await until(() => !document.querySelector('[data-armed]'));
          } else {
            await command('Page.setWebLifecycleState', { state: 'frozen' });
            await command('Page.setWebLifecycleState', { state: 'active' });
            await command('Page.bringToFront');
          }
          if (fault === 'background' && device === 'touch') {
            // Chromium suspends the touch input pipeline when the target is
            // frozen. Test cancellation/capture directly before retiring it.
            await cleanGesture();
          } else await pointer(device, 'up', end);
          if (fault === 'resize') await dimensions(browser, ...viewport);
        }
        assert.equal(await evaluate(() => document.querySelectorAll('dialog[open]').length), 0, 'click-through opened a drawer');
      });
      if (fault === 'background') {
        // CDP's freeze leaves the headless target occluded even after active;
        // don't let an occluded renderer affect later geometry/frame tests.
        await close();
        await open();
        await chooseDevice(kind);
      }
    }
    const end = { type: 'END_TURN' };
    await scenario('rapid double End Turn', state, 1, async () => {
      const p = await point(control('end-turn'));
      await tapAt(p, device);
      await tapAt(p, device, { clickCount: 2 });
    }, { action: end });
    {
      const id = `buy-${states.shop.scene.cards[0].id}`;
      await scenario('rapid duplicate purchase', states.shop, 1, async before => {
        const p = await point(target('merchant'));
        await select(id, 'merchant', before);
        await tapAt(p, device, { clickCount: 2 });
        assert.equal(await evaluate(() => !!document.querySelector('dialog[open]')), false);
      }, { action: click(id, 'merchant') });
    }
    const { upgrade } = outcomeFixtures();
    const { state: revealed, outcome } = dispatchWithOutcome(upgrade, { type: 'CHOOSE_EVENT', choiceId: 'hold-clamp' });
    await scenario('rapid double Reveal Continue', revealed, 1, async () => {
      const p = await point(control('outcome-continue'));
      await tapAt(p, device);
      await tapAt(p, device, { clickCount: 2 });
      await browser.settled(); // Keep both inputs rapid, but assert after durable acknowledgment.
      assert.equal(await evaluate(() => !!document.querySelector('dialog[open]')), false);
    }, { feedback: commitFeedback(emptyFeedback(), outcome), ack: true });
  }
  await chooseDevice('keyboard');
  {
    const state = dense(3);
    const id = state.combat.hand[4].id;
    await scenario('keyboard-only card → enemy', state, 1, async before => {
      await tabTo(card(id));
      await key('Enter', 13);
      assert.equal(await evaluate(selector => document.querySelector(selector).dataset.cardState, card(id)), 'selected');
      await shift(before);
      await tabTo(target('enemy-3'));
      assert.equal(await evaluate(selector => document.querySelector(selector).dataset.cardState, card(id)), 'selected',
        'Tab traversal lost the selected card');
      await key('Enter', 13);
    }, { gesture: 'keyboard', action: click(id, 'enemy-3') });
    await scenario('held Enter End Turn', state, 1, async () => {
      await tabTo(control('end-turn'));
      await heldEnter();
    }, { action: { type: 'END_TURN' } });
    await scenario('Settings Back/Close focus', state, 0, async () => {
      await tabTo(control('settings'));
      await key('Enter', 13);
      await tabTo(setting('new'));
      await key('Enter', 13);
      assert.equal(await evaluate(() => document.activeElement.id), 'seed');
      await key('Escape');
      assert.equal(await evaluate(() => document.activeElement.dataset.setting), 'new');
      await key('Escape');
      assert.equal(await evaluate(() => document.activeElement.dataset.control), 'settings');
    });
  }
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  for (const size of [[390, 844], [390, 700], [350, 740]]) for (const lang of ['zh', 'en']) {
    viewport = size;
    locale = lang;
    await dimensions(browser, ...size);
    await chooseDevice('touch');
    const state = dense(3);
    await scenario('reduced motion, dense geometry', state, 0, async before => {
      assert.equal(await evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      const { end } = await drag(state.combat.hand[4].id, 'enemy-3', before, false);
      assert.equal(await evaluate(() => [...document.querySelectorAll('.card-face, [data-target-id]')].every(el => {
        const style = getComputedStyle(el);
        return style.animationName === 'none' && style.transitionDuration === '0s';
      })), true);
      await browser.shot(join(shots, `${lang}-${size.join('x')}-armed.png`));
      await pointer(device, 'cancel', end);
    });
  }
  assert.deepEqual([...chromiumErrors, ...browser.errors], []);
  console.log(`G4 ${matrix.length} matrix cases; ${maxShift.toFixed(2)}px max shift; zero Chromium errors`);
} finally {
  const failed = matrix.find(row => row.status === 'FAIL');
  if (failed && browser) await browser.shot(join(shots, 'failed.png')).catch(() => {});
  await close();
  const columns = ['name', 'device', 'gesture', 'phase', 'viewport', 'locale', 'expected', 'observed', 'maxShiftPx', 'status', 'error'];
  const csv = values => values.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',');
  await writeEvidence(out, 'G4-input.csv', [csv(columns), ...matrix.map(row => csv(columns.map(k => row[k])))].join('\n') + '\n');
  await writeJson(out, 'G4-worst-case.json', { ...meta, cases: matrix.length, maxShiftPx: maxShift,
    commands: matrix.reduce((sum, row) => sum + (row.observed ?? 0), 0),
    errors: chromiumErrors, failures: matrix.filter(row => row.status !== 'PASS') });
}
