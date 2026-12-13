// CHROMIUM_BIN=... node tests/fixtures/arc-art.mjs [--out /external/dir]
//
// Browser smoke for Story 0.3.0 Node D (F24 silhouettes + F27/F28 backdrops).
// The fixture composes the same 120×144 standee box, percentage aim anchor and
// clickable actor shell used by battle-standees.js, checks every inline SVG
// id/reference across multi-enemy screens, and measures the F24 art box through
// getBBox()/getScreenCTM() at the real 50% breath extreme.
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
  // Mirrors the real 360-wide dual-enemy frame: a 43x51 standee per foe.
  { name: 'f24-tight', depth: 'tower:24', backdrop: null, tight: true, enemies: [foe('root-patrol'), foe('wake-courier')] },
  { name: 'f24-varna', depth: 'tower:24', backdrop: null, enemies: [foe('varna', true)] },
  { name: 'f27-gate', depth: 'tower:27', backdrop: 'tower:27', enemies: [foe('stitch-watch'), foe('horn-vigil')] },
  { name: 'f27-capstan', depth: 'tower:27', backdrop: 'tower:27', enemies: [foe('dawn-capstan', true)] },
  { name: 'f28-court', depth: 'tower:28', backdrop: 'tower:28', enemies: [foe('courtyard-frame'), foe('takeover-sentinel', true)] },
  { name: 'f29-arbiter', depth: 'tower:29', backdrop: null, enemies: [foe('bell-arbiter', true)] },
];
const ACT3_IDS = ['stitch-watch', 'horn-vigil', 'counting-frame', 'dawn-capstan',
  'courtyard-frame', 'takeover-sentinel', 'bell-arbiter'];
// Exactly the 25 supported depth/id mappings: four F24 foes plus seven enemies
// supported on each of the three Act III depths.
export const sheet = [
  ['tower:24', 'root-patrol'], ['tower:24', 'wake-courier'], ['tower:24', 'sluice-warden'], ['tower:24', 'varna'],
  ...['tower:27', 'tower:28', 'tower:29'].flatMap(depth => ACT3_IDS.map(id => [depth, id])),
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
      <div class="arc-art-sheet" data-testid="arc-sheet" style="grid-template-columns:repeat(5,minmax(0,1fr))">${config.sheet.map(([depth, id], index) => {
        const art = arcEnemy({ depth, id, uid: `sheet-${index}-${id}` });
        return `<figure data-sheet-id="${id}" data-sheet-depth="${depth}"><span class="arc-art-cell">${art.svg}</span>
          <figcaption title="${nameOf(id)} · ${depth}">${nameOf(id)}</figcaption></figure>`;
      }).join('')}</div></main>`;
    return true;
  }
  const art = config.enemies.map((enemy, index) => ({
    ...enemy,
    svg: arcEnemy({ depth: config.depth, id: enemy.id, uid: `${config.state}-${index}-${enemy.id}` }).svg,
  }));
  const backdrop = config.backdrop ? arcBackdrop(config.backdrop, `${config.state}-backdrop`) : '';
  const layout = (enemy, index) => {
    if (config.tight) return index === 0
      ? '--x:36%;--y:55%;--w:52px;--h:120px'
      : '--x:72%;--y:55%;--w:52px;--h:120px';
    if (art.length === 1) return enemy.boss
      ? '--x:63%;--y:56%;--w:58%;--h:min(300px,88%)'
      : '--x:63%;--y:58%;--w:46%;--h:min(230px,80%)';
    if (enemy.boss) return '--x:72%;--y:58%;--w:48%;--h:min(290px,86%)';
    return index === 0 ? '--x:35%;--y:60%;--w:38%;--h:min(210px,76%)' : '--x:70%;--y:60%;--w:38%;--h:min(210px,76%)';
  };
  game.className = 'worlds';
  game.dataset.arcState = config.state;
  game.innerHTML = `<main class="stage battle-stage" data-testid="arc-stage" style="height:100%">
    <div class="stage-content"><div class="battlefield" data-enemy-count="${art.length}">
      ${backdrop ? `<span class="art battle-art" aria-hidden="true">${backdrop}</span>` : ''}
      ${art.map((enemy, index) => `<button type="button" class="actor enemy" data-target-id="enemy-${index + 1}"
        data-boss="${enemy.boss}" data-arc-id="${enemy.id}" style="${layout(enemy, index)}">
        <span class="actor-overhead"><span class="intent" data-intent="attack">⚔ <span>${intentOf(enemy.id)}</span></span>
          <span class="actor-identity"><strong class="actor-name">${nameOf(enemy.id)}</strong></span></span>
        <span class="actor-face"><span class="standee" data-standee="${enemy.id}" data-facing="left"
          style="--art-ratio:120/144${config.tight ? ';width:42px;height:51px' : ''}">${enemy.svg}<span data-stage-aim style="left:55%;top:48%"></span></span></span>
        <span class="actor-footplate"><span class="vitals"><span>♥ ${config.hp[enemy.id]}/${config.hp[enemy.id]}</span>
          <span class="shield">⬡ 0</span></span><span class="hp-bar" style="--hp:100%"></span></span></button>`).join('')}
    </div></div></main>`;
  return true;
}

// Runs in the page. Pin every enemy standee at the 50% breath keyframe so the
// measured getBBox()/getScreenCTM() box is the worst case the CSS can produce.
function pauseBreathExtreme() {
  let paused = 0;
  for (const svg of document.querySelectorAll('.standee > svg')) {
    for (const animation of svg.getAnimations()) {
      if (animation.animationName !== 'stage-breathe-enemy') continue;
      animation.pause();
      animation.currentTime = (animation.effect.getTiming().duration ?? 3100) / 2;
      paused++;
    }
  }
  return paused;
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
  const screenBox = svg => {
    const box = svg.getBBox();
    const ctm = svg.getScreenCTM();
    const corners = [
      [box.x, box.y], [box.x + box.width, box.y],
      [box.x, box.y + box.height], [box.x + box.width, box.y + box.height],
    ].map(([x, y]) => ({ x: ctm.a * x + ctm.c * y + ctm.e, y: ctm.b * x + ctm.d * y + ctm.f }));
    return { left: Math.min(...corners.map(point => point.x)), top: Math.min(...corners.map(point => point.y)),
      right: Math.max(...corners.map(point => point.x)), bottom: Math.max(...corners.map(point => point.y)) };
  };
  const field = document.querySelector('.battlefield')?.getBoundingClientRect() ?? null;
  const foes = [...document.querySelectorAll('.actor[data-arc-id]')].map(actor => {
    const svg = actor.querySelector('svg');
    const box = svg.getBBox();
    const standee = actor.querySelector('.standee').getBoundingClientRect();
    const actorRect = actor.getBoundingClientRect();
    const art = screenBox(svg);
    const aim = { x: standee.x + standee.width * 0.55, y: standee.y + standee.height * 0.48 };
    const hit = document.elementFromPoint(aim.x, aim.y);
    const parts = {};
    for (const node of svg.querySelectorAll('[data-arc-part]')) {
      const name = node.getAttribute('data-arc-part');
      if (name === 'shadow' || name === 'glow') continue;
      const part = node.getBBox();
      parts[name] = { x: part.x, y: part.y, w: part.width, h: part.height };
    }
    return {
      id: actor.getAttribute('data-arc-id'),
      bbox: { x: box.x, y: box.y, w: box.width, h: box.height },
      standee: { x: standee.x, y: standee.y, w: standee.width, h: standee.height },
      art,
      margins: {
        actor: { left: art.left - actorRect.left, top: art.top - actorRect.top,
          right: actorRect.right - art.right, bottom: actorRect.bottom - art.bottom },
        field: field && { left: art.left - field.left, top: art.top - field.top,
          right: field.right - art.right, bottom: field.bottom - art.bottom },
      },
      // The real stage keeps every actor child pointer-events: none
      // (main.css:211), so a tap at the aim anchor must resolve to the actor
      // button; the aim must also sit on the enemy's painted geometry.
      aim: { x: aim.x, y: aim.y, hit: Boolean(hit) && hit.closest?.('.actor') === actor,
        hitTag: hit ? `${hit.tagName}.${hit.getAttribute('class') ?? ''}` : null,
        inArt: aim.x >= art.left && aim.x <= art.right && aim.y >= art.top && aim.y <= art.bottom,
        inBBox: 66 >= box.x && 66 <= box.x + box.width && 69.12 >= box.y && 69.12 <= box.y + box.height },
      parts,
    };
  });
  const breath = [...document.querySelectorAll('.standee > svg')].flatMap(svg => {
    const style = getComputedStyle(svg);
    return svg.getAnimations()
      .filter(animation => animation.animationName === 'stage-breathe-enemy')
      .map(animation => ({ name: animation.animationName, time: animation.currentTime,
        duration: animation.effect.getTiming().duration, scale: style.scale, translate: style.translate }));
  });
  const sheetCells = [...document.querySelectorAll('[data-sheet-depth]')].map(figure => {
    const svg = figure.querySelector('svg');
    const cell = svg.getBBox();
    return { depth: figure.getAttribute('data-sheet-depth'), id: figure.getAttribute('data-sheet-id'),
      viewBox: svg.getAttribute('viewBox'), bbox: { x: cell.x, y: cell.y, w: cell.width, h: cell.height } };
  });
  return {
    state: root.dataset.arcState ?? null,
    svgs: svgs.length,
    ids: ids.length,
    refs: refs.length,
    duplicates,
    dangling,
    external,
    overflow,
    boxes,
    standees,
    foes,
    breath,
    sheetCells,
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

function assertMetrics(metrics, stateLabel, stateName) {
  assert.deepEqual(metrics.duplicates, [], `${stateLabel}: duplicate SVG ids`);
  assert.deepEqual(metrics.dangling, [], `${stateLabel}: dangling url(#...) references`);
  assert.equal(metrics.external, false, `${stateLabel}: external URL, raster, filter or font`);
  for (const field of metrics.overflow) {
    assert.ok(field.x <= 0 && field.y <= 0, `${stateLabel}: overflow ${JSON.stringify(field)}`);
  }
  assert.ok(metrics.svgs > 0, `${stateLabel}: no SVG rendered`);
  assert.ok(metrics.layers > 0, `${stateLabel}: no attack focal layer`);
  if (metrics.bossBox) {
    assert.ok(metrics.bossBox.h >= 138 && metrics.bossBox.w >= 100,
      `${stateLabel}: boss silhouette is not commanding: ${JSON.stringify(metrics.bossBox)}`);
    if (metrics.normalBox) {
      assert.ok(metrics.bossBox.h >= metrics.normalBox.h * 1.15,
        `${stateLabel}: boss is not clearly larger than a normal foe: ${JSON.stringify([metrics.bossBox, metrics.normalBox])}`);
    }
  }
  for (const box of metrics.boxes) {
    if (!box.aim) assert.ok(box.w > 0 && box.h > 0, `${stateLabel}: zero-size ${box.kind}`);
    assert.ok(box.x >= -0.5 && box.y >= -0.5 && box.right <= metrics.viewport[0] + 0.5 &&
      box.bottom <= metrics.viewport[1] + 0.5, `${stateLabel}: ${box.kind || 'aim'} outside the viewport: ${JSON.stringify(box)}`);
  }
  for (const standee of metrics.standees) {
    assert.ok(Math.abs(standee.ratio - 120 / 144) < 0.02, `${stateLabel}: standee box changed: ${standee.ratio}`);
    // The 50% breath keyframe scales the svg by 1.012 x .988, so the element
    // rect is allowed to differ from the standee box by that much.
    assert.ok(Math.abs(standee.svgFill[0] - 1) < 0.02 && Math.abs(standee.svgFill[1] - 1) < 0.02,
      `${stateLabel}: art does not fill the standee box: ${JSON.stringify(standee.svgFill)}`);
    assert.ok(standee.shadowY > 0.9 && standee.shadowY < 0.95, `${stateLabel}: feet baseline moved: ${standee.shadowY}`);
    assert.deepEqual(standee.aim, [55, 48], `${stateLabel}: aim anchor moved`);
  }
  for (const name of metrics.files) {
    assert.ok(!/\.(png|webp|jpg|jpeg|gif)(\?|$)/i.test(name) || name.startsWith('data:'),
      `${stateLabel}: raster request ${name}`);
  }

  // Every foe is measured through getBBox() -> getScreenCTM() with the standee
  // pinned at the 50% breath keyframe, i.e. the widest/tallest CSS frame.
  assert.equal(metrics.breath.length, metrics.foes.length,
    `${stateLabel}: expected ${metrics.foes.length} pinned enemy breaths, saw ${metrics.breath.length}`);
  for (const breath of metrics.breath) {
    assert.equal(breath.name, 'stage-breathe-enemy');
    assert.ok(Math.abs(Number(breath.duration) - 3100) < 1, `${stateLabel}: enemy breath duration changed`);
    const [scaleX, scaleY] = String(breath.scale).split(/\s+/).map(Number);
    assert.ok(Math.abs(scaleX - 1.012) < 0.002 && Math.abs(scaleY - 0.988) < 0.002,
      `${stateLabel}: standee not pinned at the breath extreme: ${breath.scale}`);
  }
  for (const foe of metrics.foes) {
    assert.ok(foe.standee.w > 0 && foe.standee.h > 0, `${stateLabel}: ${foe.id} has a zero standee box`);
    if (foe.id === 'root-patrol' || foe.id === 'wake-courier') {
      assert.ok(foe.bbox.x >= 0 && foe.bbox.y >= 0 &&
        foe.bbox.x + foe.bbox.w <= 120 && foe.bbox.y + foe.bbox.h <= 144,
        `${stateLabel}: ${foe.id} geometry leaves the 120x144 box: ${JSON.stringify(foe.bbox)}`);
    }
    for (const [edge, margin] of Object.entries(foe.margins.field ?? {})) {
      assert.ok(margin >= 0.5,
        `${stateLabel}: ${foe.id} art crosses the battlefield ${edge} edge at the breath extreme: ${margin}px`);
    }
    for (const [edge, margin] of Object.entries(foe.margins.actor)) {
      assert.ok(margin >= 0,
        `${stateLabel}: ${foe.id} art crosses its actor ${edge} edge at the breath extreme: ${margin}px`);
    }
    assert.ok(foe.aim.hit,
      `${stateLabel}: aim point misses ${foe.id} (hit ${foe.aim.hitTag} at ${foe.aim.x},${foe.aim.y})`);
    assert.ok(foe.aim.inArt, `${stateLabel}: aim point is outside the ${foe.id} screen box`);
    assert.ok(foe.aim.inBBox, `${stateLabel}: aim point is outside the ${foe.id} viewBox box`);
  }

  if (stateName === 'f24-duo' || stateName === 'f24-tight') {
    const root = metrics.foes.find(foe => foe.id === 'root-patrol');
    const courier = metrics.foes.find(foe => foe.id === 'wake-courier');
    assert.ok(root && courier, `${stateLabel}: the F24 pair did not render`);
    const part = (foe, name) => {
      assert.ok(foe.parts[name], `${stateLabel}: ${foe.id} lacks ${name}`);
      return foe.parts[name];
    };
    const rootBody = part(root, 'root-body');
    const courierBody = part(courier, 'courier-body');
    const rootStance = part(root, 'root-stance');
    const courierStance = part(courier, 'courier-stance');
    const shield = part(root, 'root-shield');
    const staff = part(courier, 'courier-staff');
    const ribbon = part(courier, 'courier-ribbon');
    assert.ok(shield.w >= 60 && shield.h >= 40 && shield.w > shield.h,
      `${stateLabel}: root shield is not a wide fan: ${JSON.stringify(shield)}`);
    assert.ok(staff.w >= 45 && staff.h >= 60 && staff.x <= 22 && staff.y <= 32,
      `${stateLabel}: courier staff is not a raised diagonal: ${JSON.stringify(staff)}`);
    assert.ok(ribbon.w >= 28 && ribbon.x < courierBody.x + courierBody.w &&
      ribbon.x + ribbon.w >= courierBody.x + courierBody.w + 28,
      `${stateLabel}: courier sash does not trail behind: ${JSON.stringify(ribbon)}`);
    assert.ok(rootStance.w >= 80 && courierStance.w <= 24,
      `${stateLabel}: stance footprints converged: ${JSON.stringify([rootStance, courierStance])}`);
    assert.ok(rootBody.w / rootBody.h >= 1.1 && courierBody.w / courierBody.h <= 0.5,
      `${stateLabel}: body proportions converged: ${JSON.stringify([rootBody, courierBody])}`);
    assert.equal(root.parts['courier-staff'], undefined, `${stateLabel}: root patrol grew a staff`);
    assert.equal(courier.parts['root-shield'], undefined, `${stateLabel}: wake courier grew a fan shield`);
    assert.ok(courier.bbox.h > root.bbox.h,
      `${stateLabel}: courier must read taller than the root patrol: ${JSON.stringify([root.bbox, courier.bbox])}`);
  }
  if (stateName === 'f24-tight') {
    for (const foe of metrics.foes) {
      assert.ok(Math.abs(foe.standee.w - 42) < 0.6 && Math.abs(foe.standee.h - 51) < 0.6,
        `${stateLabel}: ${foe.id} is not at the 42x51 dual-enemy frame: ${foe.standee.w}x${foe.standee.h}`);
    }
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
          const config = { state: state.name, locale, depth: state.depth, backdrop: state.backdrop, tight: Boolean(state.tight),
            enemies: state.enemies.map(enemy => ({ ...enemy })), names, intents: intent, hp };
          await media(page, false);
          await page.evaluate(drawPage, config);
          const paused = await page.evaluate(pauseBreathExtreme);
          assert.equal(paused, state.enemies.length, `${key}/${state.name}: breath animations missing`);
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const metrics = await page.evaluate(measurePage);
          assertMetrics(metrics, `${key}/${state.name}`, state.name);
          report.details.push({ key, state: state.name, svgs: metrics.svgs, ids: metrics.ids, refs: metrics.refs,
            boss: metrics.bossBox, normal: metrics.normalBox,
            foes: metrics.foes.map(foe => ({ id: foe.id, bbox: foe.bbox, standee: foe.standee,
              margins: foe.margins, aim: foe.aim })) });
          report.checks++;
          const file = await capture(page, outDir, locale, size, state.name);
          if (file) report.shots.push(file);
        }
        const sheetConfig = { state: 'silhouette-sheet', locale, sheet, names, intents: intent, hp };
        await page.evaluate(drawPage, sheetConfig);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const sheetMetrics = await page.evaluate(measurePage);
        assertMetrics(sheetMetrics, `${key}/silhouette-sheet`, 'silhouette-sheet');
        assert.equal(sheetMetrics.svgs, 25, `${key}: silhouette sheet must show all 25 depth/id mappings`);
        assert.equal(sheetMetrics.ids, 125, `${key}: silhouette sheet must keep 125 unique defs ids`);
        assert.equal(sheetMetrics.sheetCells.length, 25, `${key}: mapping cells missing`);
        assert.equal(new Set(sheetMetrics.sheetCells.map(cell => `${cell.depth}/${cell.id}`)).size, 25,
          `${key}: mapping cells are not unique`);
        for (const cell of sheetMetrics.sheetCells) {
          assert.equal(cell.viewBox, '0 0 120 144', `${key}: ${cell.depth}/${cell.id} changed the standee box`);
          assert.ok(cell.bbox.w > 0 && cell.bbox.h > 0, `${key}: ${cell.depth}/${cell.id} is empty`);
        }
        report.details.push({ key, state: 'silhouette-sheet', svgs: sheetMetrics.svgs, ids: sheetMetrics.ids,
          refs: sheetMetrics.refs, sheetCells: sheetMetrics.sheetCells });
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
