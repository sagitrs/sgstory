import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveTowerVerb } from '../../src/engine/tower-run.js';
import { towerPicker } from '../../src/ui/tower-view.js';
import { openChromium } from '../browser/chromium.mjs';
import { panelCase } from './arc-panels.mjs';
import { stageCase, locales, sizes } from './arc-stage.mjs';
import { portalOrigin } from './portal-origin.mjs';
import * as first from './tower-policy.js';
import * as second from './tower-act2-policy.js';
import * as third from './tower-act3-policy.js';

// Public9 is a contract double. Every Tower checkpoint is reached by play.
export function checkpoints() {
  const opening = first.embark(first.start());
  const fight = first.until(opening, s => first.at(s, 'fight', 7));
  const rest = first.until(opening, s => first.at(s, 'rest'));
  const camp = second.readyForAct2(0, 'warrior');
  const f24 = second.select(second.embark(camp, 'tower:24'));
  const depart = (base, depth) => third.embark(base, depth,
    third.loadoutFor(base, { principal: Math.min(100, base.base.treasury) }));
  const map27 = depart(third.readyForAct3(0, 'warrior', camp), 'tower:27');
  const f27 = third.until(map27, s => first.at(s, 'fight', 2));
  const map28 = depart(third.toCamp(f27, { deliver: true }), 'tower:28');
  const f28 = third.until(map28, s => first.at(s, 'fight', 2));
  const boss = third.until(depart(third.toCamp(f28, { deliver: true }), 'tower:29'), s => first.at(s, 'fight', 11));
  const strike = f27.activeLeg.scene.combat.hand.find(c => c.cardId === 'strike');
  const action = third.play(strike.id, f27.activeLeg.scene.combat.enemies[0].id);
  const battle = (tower, guard = false) => {
    const { view } = stageCase('escort');
    return { tower, view: { ...view, depth: tower.activeLeg.depthId, row: tower.activeLeg.scene.r,
      choices: guard ? view.choices : [], contract: guard ? view.contract : null, recall: panelCase('recall-fight').view.recall } };
  };
  const picker = { kind: 'card', verbId: 'rest', entityId: null, ids: towerPicker(rest, 'en', 'rest', null).options.map(o => o.id) };
  const choice = { ...stageCase('shop').view.choices[0], titleKey: 'upgrade', bodyKey: '', args: {}, intent: null,
    picker, cost: { gold: 0, hp: 0, energy: 0 }, confirm: true };
  return {
    'fight-guard': battle(fight, true),
    'draw-after': battle(first.step(fight, { type: 'END_TURN' }), true),
    'f24-aim': battle(f24),
    'f27-impact': { ...battle(f27), map: map27, action, after: third.step(f27, action) },
    'f28-court': { ...battle(f28), map: map28 },
    'f29-boss': battle(boss),
    'picker-confirm': { tower: rest, view: { ...stageCase('shop').view, scene: 'rest', depth: 'tower:21',
      row: rest.activeLeg.scene.r, choices: [choice] } },
    'letter-overlay': { tower: first.start(), view: panelCase('letter').view },
  };
}

async function mount(prefix, cases) {
  const base = new URL(prefix, location.origin);
  document.head.innerHTML = `<base href="${base}"><meta name="viewport" content="width=device-width,initial-scale=1">`;
  await Promise.all(['main', 'worlds', 'battle-stage', 'arc-panels', 'arc-stage', 'arc-art'].map(name =>
    new Promise((done, fail) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `src/ui/styles/${name}.css`;
      link.onload = done;
      link.onerror = fail;
      document.head.append(link);
    })));
  const load = name => import(new URL(`src/ui/${name}.js`, base));
  const [presenter, stage, towerUI, interaction, arrowUI, impactUI, impact, ink, art] = await Promise.all(
    ['arc-presenter', 'battle-stage-view', 'tower-view', 'interaction', 'overlay-arrow', 'combat-impact-view', 'combat-impact', 'i18n', 'battle-standees'].map(load));
  document.body.innerHTML = '<div id="game" class="worlds" data-tower data-hamlet><div class="bands"></div></div>';
  const root = document.querySelector('#game'), bands = root.firstElementChild;
  const arrow = arrowUI.mountTargetingArrow(root), fx = impactUI.mountCombatImpact(root);
  let screen, record, locale;
  const draw = (local = {}, state = record.tower) => {
    const api = { arcTower: s => s, arcPublic: () => record.view,
      storyCopy: key => {
        if (key !== 'upgrade') throw new Error(key);
        return locale === 'en' ? 'Upgrade a card' : '升级一张牌';
      } };
    screen = presenter.presentArc({ api, state, local, locale, persona: 'female' });
    const { vm } = screen;
    root.dataset.world = vm.palette;
    root.toggleAttribute('data-act3', !!vm.act3);
    bands.dataset.band = vm.band;
    bands.innerHTML = screen.html;
    stage.mountBattleTiles(bands, vm);
    art.syncTravelerStandees(bands, 'female');
  };
  const binding = interaction.bindInteraction(root, {
    getContext: () => screen.vm,
    onChange(gesture) {
      const { vm } = screen;
      if (vm.phase !== 'combat') return;
      const card = vm.cards.find(c => c.id === gesture.cardId);
      const origin = card && bands.querySelector(`[data-card-id="${card.id}"]`);
      const target = bands.querySelector(`[data-target-id="${gesture.activeId}"]`);
      const preview = card && target && towerUI.towerCombatPreview(record.tower, vm, card, gesture.activeId);
      stage.paintBattleForecast(bands, { card, preview });
      stage.aimBattleStage(bands, arrow, gesture, origin, target, preview);
    },
    onAction() {},
  });
  root.addEventListener('click', event => {
    const key = event.target.closest('[data-arc-action]')?.dataset.arcAction;
    const action = presenter.readArcAction(screen, key);
    if (action?.id === 'pause') {
      draw({ dialog: 'pause' });
      bands.querySelector('[data-arc="pause"] [data-arc-action="pause"]').focus();
    } else if (action?.id === 'resume') {
      draw();
      bands.querySelector('[data-arc-focus-key="pause"]').focus();
    }
  });
  window.renderCase = async (name, lang, map) => {
    if (screen) binding.clear();
    arrow.hide();
    fx.clear();
    locale = lang === 'en' ? 'en' : 'zh';
    document.documentElement.lang = lang;
    record = cases[name];
    if (map) record = { tower: record.map, view: map };
    draw();
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    if (name === 'picker-confirm') {
      const action = presenter.readArcAction(screen, 'choice-1');
      const { picker, confirm } = record.view.choices.find(c => c.key === action.key);
      const options = towerUI.towerPicker(record.tower, locale, picker.verbId, picker.entityId).options;
      const pick = options.find(o => picker.ids.includes(o.id));
      if (!confirm || !pick) throw new Error('missing picker');
      const section = bands.querySelector('[data-arc="stage"]');
      const detail = document.createElement('p');
      detail.textContent = pick.detail;
      section.append(detail);
      const button = document.createElement('button');
      button.className = 'arc-control arc-primary';
      button.textContent = locale === 'en' ? 'Confirm upgrade' : '确认升级';
      button.onclick = () => { window.confirmed = pick.selection; };
      section.append(button);
      button.focus();
    }
    const card = screen.vm.cards.find(c => c.playable && c.targetMode === 'single-enemy');
    return card && [card.id, card.legalTargets[0]];
  };
  window.playImpact = () => {
    const { action, tower, after } = record;
    const previous = fx.capture(action.cardInstanceId);
    const snapshot = s => ({ phase: 'combat', combat: s.activeLeg.scene.combat });
    const cues = impact.deriveCombatImpact(snapshot(tower), snapshot(after), { action });
    draw({}, after);
    fx.play(cues, previous, ink.translator(locale), action.targetId);
    return cues.lunges.length;
  };
}

function inspect() {
  const all = selector => [...document.querySelectorAll(selector)];
  const rect = node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return [x, y, width, height];
  };
  const ids = all('[id]').map(node => node.id);
  const refs = [...document.body.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1]);
  const controls = all('button, a').map(node => [node.dataset.arcAction ?? node.dataset.testid ?? node.textContent, ...rect(node)]);
  const clipped = all('.battle-heading, .battle-heading-group > div, .battle-header span, .battle-header button')
    .filter(node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight)
    .map(node => node.textContent);
  return { controls, clipped, text: document.querySelector('.bands').innerText,
    hit: all('.actor,.actor-face,.standee,[data-stage-aim],[data-card-id]').map(rect),
    overflow: Math.max(...all('html,body,#game,.bands,[data-arc]').map(n => n.scrollWidth - n.clientWidth)),
    invalid: [...ids.filter((id, i) => ids.indexOf(id) !== i), ...refs.filter(id => !ids.includes(id))],
    broken: [...document.images].filter(i => !i.complete || !i.naturalWidth).map(i => i.src),
    backdrop: document.querySelector('[data-arc-backdrop]')?.dataset.arcBackdrop,
    enemies: all('[data-arc-foe]').map(n => n.dataset.arcFoe) };
}

export async function smoke({ browser, baseURL, outDir } = {}) {
  const start = performance.now(), cases = checkpoints();
  const origin = baseURL ? null : await portalOrigin({ cacheControl: 'no-store' });
  if (outDir) await mkdir(outDir, { recursive: true });
  const root = baseURL ?? origin.url;
  const own = !browser?.newPage;
  const chrome = own ? await openChromium(browser ?? process.env.CHROMIUM_BIN ?? 'chromium', { url: root }) : browser;
  const page = await chrome.newPage(), report = [], seen = new Map();
  const { command, evaluate, shot, until } = page;
  const kiln = [];
  let active;
  page.on('Network.requestWillBeSent', ({ request }) => {
    if (active && request.url.includes('f21-kiln')) kiln.push(request.url);
  });
  try {
    for (const prefix of ['/', '/sgstory/']) {
      const url = new URL(prefix + 'tests/fixtures/battle-stage.html', root).href;
      await command('Page.navigate', { url });
      await until(url => location.href === url && document.readyState === 'complete', url);
      await evaluate(mount, prefix, cases);
      for (const [width, height] of sizes) for (const lang of locales) {
        await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion',
          value: prefix === '/' ? 'no-preference' : 'reduce' }] });
        await evaluate(reduced => {
          document.querySelector('#game').style.cssText = reduced ? '--safe-top:12px;--safe-bottom:12px' : '';
        }, prefix !== '/');
        const cell = join(lang, `${width}x${height}`);
        const dir = outDir && prefix === '/' && join(outDir, cell);
        if (dir) await mkdir(dir, { recursive: true });
        for (const name of Object.keys(cases)) {
          active = /^f2[78]/.test(name);
          if (active) {
            const view = { ...stageCase('doors').view, depth: cases[name].view.depth };
            await evaluate((n, l, v) => window.renderCase(n, l, v), name, lang, view);
            const map = await evaluate(inspect);
            assert.equal(map.backdrop, view.depth);
            assert.deepEqual(map.invalid, []);
            assert.equal(map.overflow, 0);
          }
          const pair = await evaluate((n, l) => window.renderCase(n, l), name, lang);
          const before = await evaluate(inspect);
          const key = cell + '/' + name;
          assert.deepEqual(before.clipped, [], key);
          if (active) {
            assert.equal(before.backdrop, cases[name].view.depth);
            if (dir) await shot(join(dir, name + '-first.png'));
          }
          if (name === 'fight-guard') {
            await evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
            await page.tap('[data-arc-action="pause"]');
            await until(() => !!document.activeElement.closest('[data-arc="pause"]'));
            await page.key('Enter', 13);
            await until(() => !document.querySelector('[data-arc="pause"]') && document.activeElement.dataset.arcAction === 'pause');
          }
          if (name === 'f24-aim') {
            const points = await evaluate(([card, target]) => [`[data-card-id="${card}"]`, `[data-target-id="${target}"]`].map(sel => {
              const r = document.querySelector(sel).getBoundingClientRect();
              return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            }), pair);
            for (const [i, point] of points.entries()) {
              await command('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [point] });
              assert.deepEqual((await evaluate(inspect)).hit, before.hit);
            }
            await until(() => !!document.querySelector('[data-stage-aiming]'));
          }
          if (name === 'f27-impact') assert.ok(await evaluate(() => window.playImpact()));
          await until(() => [...document.images].every(i => i.complete));
          const info = await evaluate(inspect);
          assert.deepEqual(info.clipped, [], key);
          assert.deepEqual(info.invalid, [], key);
          assert.deepEqual(info.broken, [], key);
          assert.equal(info.overflow, 0, key);
          assert.deepEqual(info.controls.filter(([, , , w, h]) => w < 44 || h < 44), [], key);
          if (active) assert.equal(info.backdrop, before.backdrop);
          if (/^f2/.test(name)) assert.ok(info.enemies.length, key);
          if (dir) await shot(join(dir, name + '.png'));
          if (name === 'f24-aim') {
            assert.deepEqual(info.hit, before.hit);
            await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          }
          if (name === 'picker-confirm') {
            await page.key('Enter', 13);
            const selection = await evaluate(() => window.confirmed);
            assert.ok(cases[name].view.choices[0].picker.ids.includes(selection));
            assert.ok(resolveTowerVerb(cases[name].tower, 'rest', null, selection).allowed);
          }
          if (seen.has(key)) assert.equal(info.text, seen.get(key), key);
          else seen.set(key, info.text);
          report.push({ prefix, key, ...info });
        }
      }
    }
    assert.deepEqual(kiln, []);
    assert.deepEqual(page.errors, []);
    return { seconds: (performance.now() - start) / 1000, states: report.length };
  } finally {
    if (outDir) await writeFile(join(outDir, 'report.json'), JSON.stringify({ kiln, failures: page.errors, report }, null, 2));
    await page.closePage();
    if (own) await chrome.close();
    await origin?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const outDir = process.env.OUT && join(process.env.OUT, head, 'L');
  console.log('Arc presenter', await smoke({ outDir }));
}
