// CHROMIUM_BIN=... node tests/fixtures/arc-art.mjs [--out /external/dir]
//
// Browser smoke for Story 0.3.0 Node E (enemy silhouettes + F27/F28
// backdrops). The fixture composes the same 120×144 standee box, percentage
// aim anchor and clickable actor shell used by battle-standees.js, then checks
// every inline SVG id/reference across multi-enemy screens.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';

export const sizes = [[350, 740], [360, 640], [390, 844]];
export const locales = ['zh-CN', 'en'];

const names = {
  'root-patrol': ['Root Patrol', '巡根者'],
  'wake-courier': ['Wake Courier', '传潮者'],
  'sluice-warden': ['Sluice Warden', '守闸者'],
  varna: ['Varna of the Weir', '守堰人瓦尔娜'],
  'stitch-watch': ['Stitch Watch', '缝旗岗卫'],
  'horn-vigil': ['Horn Vigil', '角铃夜守'],
  'counting-frame': ['Counting Frame', '计更铁架'],
  'dawn-capstan': ['Dawn Capstan', '晨更绞盘'],
  'courtyard-frame': ['Courtyard Frame', '院中铁架'],
  'takeover-sentinel': ['Takeover Sentinel', '接岗哨机'],
  'bell-arbiter': ['Bell Arbiter', '司钟衡机'],
};
const intent = {
  'root-patrol': ['Prune · 7', '剪枝 · 7'],
  'wake-courier': ['Rush the Pier · 5×2', '冲过栈桥 · 5×2'],
  'sluice-warden': ['Gate Drop · 12', '落闸 · 12'],
  varna: ['Sluice Hammer · 13', '闸锤 · 13'],
  'stitch-watch': ['Crossbar · 8', '横杆 · 8'],
  'horn-vigil': ['Wick Snap · 7', '甩灯芯 · 7'],
  'counting-frame': ['Tally Drop · 11', '落牌 · 11'],
  'dawn-capstan': ['Swing the Bar · 10', '摆杆 · 10'],
  'courtyard-frame': ['Knee Bar · 8', '扫膝杆 · 8'],
  'takeover-sentinel': ['Open the Sally Port · 19', '猛开侧门 · 19'],
  'bell-arbiter': ['The Full Swing · 22', '全钟摆击 · 22'],
};
const hp = {
  'root-patrol': 26, 'wake-courier': 28, 'sluice-warden': 57, varna: 108,
  'stitch-watch': 28, 'horn-vigil': 28, 'counting-frame': 55, 'dawn-capstan': 120,
  'courtyard-frame': 19, 'takeover-sentinel': 134, 'bell-arbiter': 148,
};

const foe = (id, boss = false) => ({ id, boss });
export const states = [
  { name: 'f24-duo', depth: 'tower:24', backdrop: null, enemies: [foe('root-patrol'), foe('wake-courier')] },
  { name: 'f24-varna', depth: 'tower:24', backdrop: null, enemies: [foe('varna', true)] },
  { name: 'f27-gate', depth: 'tower:27', backdrop: 'tower:27', enemies: [foe('stitch-watch'), foe('horn-vigil')] },
  { name: 'f27-capstan', depth: 'tower:27', backdrop: 'tower:27', enemies: [foe('dawn-capstan', true)] },
  { name: 'f28-court', depth: 'tower:28', backdrop: 'tower:28', enemies: [foe('courtyard-frame'), foe('takeover-sentinel', true)] },
  { name: 'f29-arbiter', depth: 'tower:29', backdrop: null, enemies: [foe('bell-arbiter', true)] },
];
export const sheet = [
  ['tower:24', 'root-patrol'], ['tower:24', 'wake-courier'], ['tower:24', 'sluice-warden'], ['tower:24', 'varna'],
  ...['stitch-watch', 'horn-vigil', 'counting-frame', 'dawn-capstan', 'courtyard-frame', 'takeover-sentinel', 'bell-arbiter']
    .map(id => ['tower:27', id]),
];

const label = (id, locale) => names[id][locale === 'zh-CN' ? 1 : 0];

async function navigate(page, url) {
  await page.command('Page.navigate', { url });
  await page.until(url => location.href === url && document.readyState === 'complete', url);
}

async function viewport(page, [width, height]) {
  await page.command('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 1, mobile: true });
}
const media = (page, reduced) => page.command('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
});

// Runs in the page. The fixture intentionally composes the real standee shell
// (box, feet-local shadow, percentage aim) instead of a free-floating SVG.
async function setupPage({ locale }) {
  document.documentElement.lang = locale;
  document.head.innerHTML = `<meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="icon" href="data:,">
    <link rel="stylesheet" href="/src/ui/styles/main.css">
    <link rel="stylesheet" href="/src/ui/styles/worlds.css">
    <link rel="stylesheet" href="/src/ui/styles/battle-stage.css">
    <link rel="stylesheet" href="/src/ui/styles/arc-art.css">`;
  // Stylesheet load events can be missed when the head is replaced wholesale;
  // poll the resolved sheet list instead of racing the parser.
  const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
  for (let attempt = 0; attempt < 240 && !sheets.every(link => link.sheet); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  if (!sheets.every(link => link.sheet)) throw new Error('stylesheets did not load');
  document.body.innerHTML = '<div id="game" class="worlds" data-arc></div>';
  window.arcArt = await import('/src/ui/arc-art.js');
  return true;
}

// Runs in the page.
function drawPage(config) {
  const { arcEnemy, arcBackdrop } = window.arcArt;
  const zh = config.locale === 'zh-CN';
  const game = document.querySelector('#game');
  const nameOf = id => config.names[id][zh ? 1 : 0];
  const intentOf = id => config.intents[id][zh ? 1 : 0];
  if (config.sheet) {
    game.className = 'worlds';
    game.innerHTML = `<main class="stage arc-sheet-stage" style="height:100%;overflow:auto;padding:8px">
      <h1 style="font:700 15px/20px Georgia,serif;margin:0 0 6px">${zh ? '敌人剪影一览' : 'Enemy silhouette sheet'}</h1>
      <div class="arc-art-sheet" data-testid="arc-sheet">${config.sheet.map(([depth, id], index) => {
        const art = arcEnemy({ depth, id, uid: `sheet-${index}-${id}` });
        return `<figure data-sheet-id="${id}"><span class="arc-art-cell">${art.svg}</span>
          <figcaption>${nameOf(id)}</figcaption></figure>`;
      }).join('')}</div></main>`;
    return true;
  }
  const art = config.enemies.map((enemy, index) => ({
    ...enemy,
    svg: arcEnemy({ depth: config.depth, id: enemy.id, uid: `${config.state}-${index}-${enemy.id}` }).svg,
  }));
  const backdrop = config.backdrop ? arcBackdrop(config.backdrop, `${config.state}-backdrop`) : '';
  const layout = (enemy, index) => {
    if (art.length === 1) return enemy.boss
      ? '--x:63%;--y:56%;--w:58%;--h:min(300px,88%)'
      : '--x:63%;--y:58%;--w:46%;--h:min(230px,80%)';
    if (enemy.boss) return '--x:72%;--y:58%;--w:48%;--h:min(290px,86%)';
    return index === 0 ? '--x:35%;--y:60%;--w:38%;--h:min(210px,76%)' : '--x:70%;--y:60%;--w:38%;--h:min(210px,76%)';
  };
  game.className = 'worlds';
  game.innerHTML = `<main class="stage battle-stage" data-testid="arc-stage" style="height:100%">
    <div class="stage-content"><div class="battlefield" data-enemy-count="${art.length}">
      ${backdrop ? `<span class="art battle-art" aria-hidden="true">${backdrop}</span>` : ''}
      ${art.map((enemy, index) => `<button type="button" class="actor enemy" data-target-id="enemy-${index + 1}"
        data-boss="${enemy.boss}" data-arc-id="${enemy.id}" style="${layout(enemy, index)}">
        <span class="actor-overhead"><span class="intent" data-intent="attack">⚔ <span>${intentOf(enemy.id)}</span></span>
          <span class="actor-identity"><strong class="actor-name">${nameOf(enemy.id)}</strong></span></span>
        <span class="actor-face"><span class="standee" data-standee="${enemy.id}" data-facing="left"
          style="--art-ratio:120/144">${enemy.svg}<span data-stage-aim style="left:55%;top:48%"></span></span></span>
        <span class="actor-footplate"><span class="vitals"><span>♥ ${config.hp[enemy.id]}/${config.hp[enemy.id]}</span>
          <span class="shield">⬡ 0</span></span><span class="hp-bar" style="--hp:100%"></span></span></button>`).join('')}
    </div></div></main>`;
  return true;
}

// Runs in the page.
function measurePage() {
  const root = document.querySelector('#game');
  const svgs = [...document.querySelectorAll('[data-arc] svg')];
  const ids = [];
  const refs = [];
  for (const svg of svgs) {
    for (const node of svg.querySelectorAll('[id]')) ids.push(node.id);
    for (const match of svg.outerHTML.matchAll(/url\(#([^)]+)\)/g)) refs.push(match[1]);
  }
  const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  const dangling = [...new Set(refs.filter(ref => !document.getElementById(ref)))];
  const bare = svgs.map(svg => svg.outerHTML).join('').replaceAll('xmlns="http://www.w3.org/2000/svg"', '');
  const external = /https?:|<image\b|<filter\b|font-family|@font-face/i.test(bare);
  const fields = [document.documentElement, document.body, root, document.querySelector('.battlefield')].filter(Boolean);
  const overflow = fields.map(el => ({ id: el.id || el.tagName, x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight }));
  const boxes = [...document.querySelectorAll('.actor, .standee, [data-stage-aim]')].map(el => {
    const rect = el.getBoundingClientRect();
    return { kind: String(el.className), aim: el.hasAttribute('data-stage-aim'),
      x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, w: rect.width, h: rect.height };
  });
  const standees = [...document.querySelectorAll('.standee')].map(el => {
    const rect = el.getBoundingClientRect();
    const svg = el.querySelector('svg');
    const svgRect = svg.getBoundingClientRect();
    const shadow = svg.querySelector('[data-arc-part="shadow"]');
    const aim = el.querySelector('[data-stage-aim]');
    return { ratio: rect.width / rect.height, svgFill: [svgRect.width / rect.width, svgRect.height / rect.height],
      shadowY: shadow ? Number(shadow.getAttribute('cy')) / 144 : null,
      aim: aim && [parseFloat(aim.style.left), parseFloat(aim.style.top)] };
  });
  const bbox = selector => {
    const svg = document.querySelector(selector);
    if (!svg) return null;
    const box = svg.getBBox();
    return { x: box.x, y: box.y, w: box.width, h: box.height };
  };
  return {
    svgs: svgs.length,
    ids: ids.length,
    refs: refs.length,
    duplicates,
    dangling,
    external,
    overflow,
    boxes,
    standees,
    viewport: [innerWidth, innerHeight],
    bossBox: bbox('.actor[data-boss="true"] svg'),
    normalBox: bbox('.actor[data-boss="false"] svg'),
    layers: document.querySelectorAll('[data-arc-layer="focus"]').length,
    files: performance.getEntriesByType('resource').map(entry => entry.name),
  };
}

// Runs in the page.
function measureReducedMotion() {
  return {
    matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
    animations: document.getAnimations().filter(track =>
      track.effect?.target?.closest?.('[data-arc] svg')).length,
    names: [...document.querySelectorAll('.standee > svg')].map(svg => getComputedStyle(svg).animationName),
    active: document.querySelectorAll('svg animate, svg animateTransform, svg animateMotion').length,
  };
}

function assertMetrics(metrics, state) {
  assert.deepEqual(metrics.duplicates, [], `${state}: duplicate SVG ids`);
  assert.deepEqual(metrics.dangling, [], `${state}: dangling url(#...) references`);
  assert.equal(metrics.external, false, `${state}: external URL, raster, filter or font`);
  for (const field of metrics.overflow) {
    assert.ok(field.x <= 0 && field.y <= 0, `${state}: overflow ${JSON.stringify(field)}`);
  }
  assert.ok(metrics.svgs > 0, `${state}: no SVG rendered`);
  assert.ok(metrics.layers > 0, `${state}: no attack focal layer`);
  if (metrics.bossBox) {
    assert.ok(metrics.bossBox.h >= 138 && metrics.bossBox.w >= 100,
      `${state}: boss silhouette is not commanding: ${JSON.stringify(metrics.bossBox)}`);
    if (metrics.normalBox) {
      assert.ok(metrics.bossBox.h >= metrics.normalBox.h * 1.15,
        `${state}: boss is not clearly larger than a normal foe: ${JSON.stringify([metrics.bossBox, metrics.normalBox])}`);
    }
  }
  for (const box of metrics.boxes) {
    if (!box.aim) assert.ok(box.w > 0 && box.h > 0, `${state}: zero-size ${box.kind}`);
    assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.right <= metrics.viewport[0] + 0.5 &&
      box.bottom <= metrics.viewport[1] + 0.5, `${state}: ${box.kind || 'aim'} outside the viewport: ${JSON.stringify(box)}`);
  }
  for (const standee of metrics.standees) {
    assert.ok(Math.abs(standee.ratio - 120 / 144) < 0.02, `${state}: standee box changed: ${standee.ratio}`);
    assert.ok(Math.abs(standee.svgFill[0] - 1) < 0.01 && Math.abs(standee.svgFill[1] - 1) < 0.01,
      `${state}: art does not fill the standee box`);
    assert.ok(standee.shadowY > 0.9 && standee.shadowY < 0.95, `${state}: feet baseline moved: ${standee.shadowY}`);
    assert.deepEqual(standee.aim, [55, 48], `${state}: aim anchor moved`);
  }
  for (const name of metrics.files) {
    assert.ok(!/\.(png|webp|jpg|jpeg|gif)(\?|$)/i.test(name) || name.startsWith('data:'),
      `${state}: raster request ${name}`);
  }
}

async function capture(page, outDir, locale, [width, height], state) {
  if (!outDir) return null;
  const dir = join(outDir, locale, `${width}x${height}`);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${state}.png`);
  await page.shot(file);
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`);
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height], `${file} has the wrong size`);
  return file;
}

/**
 * @param {{browser?:object,baseURL?:string,outDir?:string|null}} options
 */
export async function smoke({ browser, baseURL, outDir = null } = {}) {
  const started = performance.now();
  const own = !browser;
  const origin = own ? await portalOrigin() : null;
  const page = browser ?? await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
  const base = baseURL ?? origin?.url;
  if (!base) throw new Error('arc-art smoke needs baseURL when the browser is supplied');
  const url = new URL('tests/fixtures/battle-stage.html', base).href;
  const report = { url, sizes: [], locales, states: [...states.map(state => state.name), 'silhouette-sheet'],
    checks: 0, shots: [], details: [], failures: [] };
  try {
    for (const locale of locales) {
      for (const size of sizes) {
        await viewport(page, size);
        await media(page, false);
        await navigate(page, url);
        await page.evaluate(setupPage, { locale });
        const key = `${locale}/${size[0]}x${size[1]}`;
        report.sizes.push(key);
        for (const state of states) {
          const config = { state: state.name, locale, depth: state.depth, backdrop: state.backdrop,
            enemies: state.enemies.map(enemy => ({ ...enemy })), names, intents: intent, hp };
          await media(page, false);
          await page.evaluate(drawPage, config);
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const metrics = await page.evaluate(measurePage);
          assertMetrics(metrics, `${key}/${state.name}`);
          report.details.push({ key, state: state.name, svgs: metrics.svgs, ids: metrics.ids, refs: metrics.refs,
            boss: metrics.bossBox, normal: metrics.normalBox });
          report.checks++;
          const file = await capture(page, outDir, locale, size, state.name);
          if (file) report.shots.push(file);
        }
        const sheetConfig = { state: 'silhouette-sheet', locale, sheet, names, intents: intent, hp };
        await page.evaluate(drawPage, sheetConfig);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const sheetMetrics = await page.evaluate(measurePage);
        assertMetrics(sheetMetrics, `${key}/silhouette-sheet`);
        assert.equal(sheetMetrics.svgs, 11, `${key}: silhouette sheet must show all 11 enemies`);
        assert.equal(sheetMetrics.ids, 55, `${key}: silhouette sheet must keep 55 unique defs ids`);
        report.details.push({ key, state: 'silhouette-sheet', svgs: sheetMetrics.svgs, ids: sheetMetrics.ids, refs: sheetMetrics.refs });
        report.checks++;
        const sheetFile = await capture(page, outDir, locale, size, 'silhouette-sheet');
        if (sheetFile) report.shots.push(sheetFile);

        await media(page, true);
        await page.evaluate(drawPage, { state: 'f27-gate', locale, depth: 'tower:27', backdrop: 'tower:27',
          enemies: [foe('stitch-watch'), foe('horn-vigil')], names, intents: intent, hp });
        const reduced = await page.evaluate(measureReducedMotion);
        assert.equal(reduced.matches, true, `${key}: prefers-reduced-motion not emulated`);
        assert.equal(reduced.animations, 0, `${key}: ${reduced.animations} animations under reduced motion`);
        assert.deepEqual(reduced.names, ['none', 'none'], `${key}: standee animation survived reduced motion`);
        assert.equal(reduced.active, 0, `${key}: SMIL animation in art`);
        report.checks++;
        await media(page, false);
      }
    }
    report.ms = Math.round(performance.now() - started);
    if (outDir) {
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    }
    return report;
  } finally {
    if (own) {
      await page.close();
      await origin.close();
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  let outDir = null;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--out') outDir = args[++index];
    else if (arg.startsWith('--out=')) outDir = arg.slice(6);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const git = (...parts) => execFileSync('git', parts, { encoding: 'utf8' }).trim();
  const checkout = await realpath(git('rev-parse', '--show-toplevel'));
  if (outDir) {
    assert.equal(git('status', '--short'), '', 'Capture requires a clean checkout');
    const requested = resolve(outDir);
    const outside = candidate => {
      const rel = relative(checkout, candidate);
      assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`),
        'Capture directory must be outside the repository');
    };
    outside(requested);
    await mkdir(requested, { recursive: true });
    outDir = await realpath(requested);
    outside(outDir);
  }
  const origin = await portalOrigin();
  const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
  try {
    const report = await smoke({ browser, baseURL: origin.url, outDir });
    report.head = git('rev-parse', 'HEAD');
    report.tree = git('rev-parse', 'HEAD^{tree}');
    if (outDir) await writeFile(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`arc-art smoke: ${report.checks} checks, ${report.shots.length} PNG, ${report.ms}ms`);
    console.log(`HEAD ${report.head}`);
    console.log(`Tree ${report.tree}`);
    if (outDir) console.log(`report ${join(outDir, 'report.json')}`);
  } finally {
    await browser.close();
    await origin.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
