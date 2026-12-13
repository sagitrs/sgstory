// Story browser journeys. Only the runner installs saves and checks publications.
// Renderer vectors below never become commands or change a persisted prefix.
import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { resolveTowerCardDef } from '../../src/engine/tower-combat.js';
import { towerCardDefinition } from '../../src/worlds/tower-catalog.js';
import { masterworkLoanFace } from '../../src/worlds/tower-keywords.js';
import { storyFace } from '../../src/ui/arc-faces.js';
import { cardVisual } from '../../src/ui/components/card-visual.js';
import { inspectorMarkup } from '../../src/ui/components/inspector.js';
import { cardMechanicDetails, rewardDetailMarkup } from '../../src/ui/reward-detail.js';
import * as copy from '../../src/ui/tower-copy.js';
import { towerModel } from '../../src/ui/tower-view.js';
import { queryInspector } from '../../src/ui/viewmodel.js';
import { key, project } from '../fixtures/arc-journeys.mjs';

const choice = id => `[data-arc-choice-key="draft/-/${id}"]`;
const skip = choice('-');
const take = '[data-arc-action="draft-take"]';
const detail = '[data-arc-action="draft-detail"]';
const banner = '[data-arc-action="relic-detail"]';
const preview = '[data-arc-draft-preview]';
const deck = '[data-control="deck"]';
const items = '[data-control="items"]';
const drawer = '.inspector[open]';
const tile = '[data-inspector-stack]';
const zone = id => `[data-inspector-action="zone"][data-value="${id}"]`;
const chip = id => `[data-inspector-action="primary"][data-value="${id}"]`;
const zones = ['run', 'drawPile', 'discardPile', 'items', 'exhaustPile'];
const chisel = 'thousand-forge-chisel';
const formula = /\br\b|min\s*\(|undefined|NaN/i;
const lang = p => p.sample.locale === 'en' ? 'en' : 'zh';
const draft = selection => ({ type: 'VERB', verbId: 'draft', entityId: null, selection,
  ...(selection !== null && { confirmed: true }) });
const text = (p, sel) => p.evaluate(s => document.querySelector(s)?.innerText.trim(), sel);
const visible = (p, sel) => p.until(s => document.querySelector(s)?.checkVisibility(), sel);
const focused = (p, sel) => p.until(s => document.activeElement.matches(s), sel);
const escape = async h => {
  await h.keyboard(h.p, 'Escape');
  await h.settle(h.p);
};

async function activate(h, selector, key = 'Enter') {
  const { p } = h;
  if (p.sample.mode !== 'keyboard') await h.press(p, selector);
  else {
    await p.evaluate(s => document.querySelector(s).focus({ preventScroll: true }), selector);
    await focused(p, selector);
    await h.keyboard(p, key);
  }
  await h.settle(p);
}

function model(p) {
  const { state, view } = project(api, p.before);
  const tower = api.arcTower(state);
  return { tower, view, vm: towerModel(tower, lang(p), { arcView: view }) };
}

// Executed in Chrome for both live hosts and isolated printer vectors.
function fingerprint(selector) {
  const face = document.querySelector(selector);
  if (!face?.checkVisibility()) throw Error('Missing C3 face ' + selector);
  const get = s => face.querySelector(s);
  const art = get('.card-visual .art');
  const image = art.querySelector('img');
  if (image && !image.naturalWidth) throw Error('Undecoded ' + image.src);
  return { art: image?.getAttribute('src') ?? art.querySelector('.emblem').innerHTML,
    cost: get('.card-visual > .card-head > .cost')?.textContent ?? null,
    name: get('.card-copy > .card-name').textContent,
    badge: get('.card-name .upgrade-mark')?.textContent ?? '',
    micro: get('.card-micro')?.textContent ?? '' };
}
const surface = id => `.card-face[data-surface="${id}"]`;

async function selected(h, f, index) {
  const { p } = h, cards = f.summary.draft;
  const result = await p.evaluate((take, preview) => {
    const rows = [...document.querySelectorAll('[data-arc-choice-key^="draft/-/"][aria-pressed]')];
    const button = document.querySelector(take);
    return { keys: rows.map(row => row.dataset.arcChoiceKey),
      pressed: rows.map(row => row.getAttribute('aria-pressed')),
      costs: rows.map(row => row.querySelector('.card-face[data-surface="draft"] .cost')?.textContent),
      disabled: button?.matches(':disabled,[aria-disabled=true]'),
      names: rows.map(row => row.querySelector('.card-name')?.textContent),
      preview: document.querySelector(preview)?.innerText ?? '',
      effect: document.querySelector(preview + ' p')?.innerText,
      metadataWrites: window.coordinatorWrites,
      previews: document.querySelectorAll(preview).length };
  }, take, preview);
  assert.deepEqual(result.keys, cards.map(id => 'draft/-/' + id), 'all three direct draft rows, in engine order');
  assert.deepEqual(result.pressed, cards.map((_, i) => String(i === index)));
  assert.deepEqual(result.costs, ['1', '0', '1']);
  assert.equal(result.disabled, index === null);
  assert.equal(result.previews, Number(index !== null));
  if (result.metadataWrites !== undefined) assert.equal(result.metadataWrites, 0);
  if (index !== null) {
    const count = f.summary.cards.filter(c => c.cardId === cards[index] && !c.upgraded).length;
    assert.ok(result.preview.includes(result.names[index]), result.preview);
    assert.ok(result.preview.includes(result.costs[index] + (lang(p) === 'en' ? ' Energy' : ' 能量')), result.preview);
    assert.ok(result.effect?.trim(), 'missing draft effect');
    assert.ok(result.preview.includes(`${count} → ${count + 1}`), result.preview);
  }
  await h.unchanged(p);
}

async function draftJourney(h, fixture, measure, id) {
  const { p } = h, f = await h.load(p, await fixture(id));
  const [first, , last] = f.summary.draft, en = lang(p) === 'en';
  await p.evaluate(() => {
    window.coordinatorWrites = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'slots') window.coordinatorWrites++;
      return put.apply(this, args);
    };
  });
  await selected(h, f, null);
  const hint = f.job === 'warrior' ? (en ? 'Grit first · Twin Cut +4 over two hits' : '先斗志，双斩两击共多 4 基础伤害') :
    (en ? 'Weaken their hits while poison ticks' : '虚弱减轻来袭，等毒发作');
  assert.equal(await text(p, choice(first) + ' .card-hint'), hint);
  const relic = en ? 'Slag Apron' : '炉裙';
  const line = await text(p, banner);
  assert.ok(line.includes(relic));
  assert.match(line, en ? /5\s*Block.*(?:combat|battle) start/i : /开局.*5\s*(?:点)?(?:格挡|甲)/);
  const [hints, hintCopies, relicCopies, lines, extra] = await p.evaluate((banner, hint, relic) => {
    const all = document.body.innerText;
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(banner + ' span'));
    return [document.querySelectorAll('.card-hint').length, all.split(hint).length - 1,
      all.split(relic).length - 1, new Set([...range.getClientRects()].map(r => r.top)).size,
      !!document.querySelector('[data-arc-action="more"],[data-arc-notice]')];
  }, banner, hint, relic);
  assert.deepEqual([hints, hintCopies, relicCopies, extra], [1, 1, 1, false]);
  if (en && ['scale', 'combined'].includes(p.sample.mode)) {
    assert.ok(lines >= 1 && lines <= 2, `Scaled English relic banner spans ${lines} lines`);
  } else assert.equal(lines, 1);
  const geometry = () => measure(p, id, { scope: '[data-arc="stage"]', hold: false, numbers: '.cost,[data-arc-comparison]' });
  await geometry();
  const twin = f.job === 'warrior' && await p.evaluate(fingerprint, choice(last) + ' ' + surface('draft'));
  await h.drag(p, choice(first), choice(last), { cancel: true });
  await selected(h, f, null);
  await activate(h, choice(first));
  await selected(h, f, 0);
  await geometry();
  for (const trigger of [banner, detail]) {
    await activate(h, trigger);
    await visible(p, 'dialog[open] .reward-detail');
    const body = await text(p, 'dialog[open]');
    if (trigger === banner) {
      assert.ok(body.includes(relic));
      assert.match(body, en ? /battle|combat/i : /战/);
      assert.match(body, en ? /5\s*Block/i : /5\s*(点)?(格挡|甲)/);
    } else assert.ok(body.includes(await text(p, choice(first) + ' .card-name')));
    await escape(h);
    await focused(p, trigger === detail ? choice(first) : banner);
    await selected(h, f, 0);
  }
  await activate(h, choice(last), 'Space');
  await selected(h, f, 2);
  await geometry();
  await h.tap(p, choice(last));
  await h.tap(p, choice(last));
  await selected(h, f, 2);
  await h.drag(p, take, choice(first));
  await h.drag(p, take, skip, { cancel: true });
  await selected(h, f, 2);
  await escape(h);
  await selected(h, f, null);
  await activate(h, choice(first));
  await activate(h, take);
  const state = await h.committed(p, draft(first));
  assert.equal(api.arcTower(state).activeLeg.deck.length, f.summary.cards.length + 1);
  await h.unchanged(p);

  await h.load(p, f);
  await selected(h, f, null);
  await activate(h, choice(last));
  await activate(h, skip);
  const skipped = await h.committed(p, draft(null));
  assert.deepEqual(api.arcTower(skipped).activeLeg.deck, f.summary.cards);
  await h.unchanged(p);
  return twin;
}

async function rollback(h, fixture) {
  const { p } = h;
  const f = await h.load(p, await fixture('01-warrior-draft'));
  await activate(h, choice('grit'));
  await p.evaluate(k => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === k) throw new DOMException('Rejected Story write', 'QuotaExceededError');
      return save.call(this, id, value);
    };
  }, key);
  await activate(h, take);
  await visible(p, '.notice:not([hidden])');
  assert.match(await text(p, '.notice'), /Could not save|保存失败/);
  await h.unchanged(p);
  await h.reload(p);
  await selected(h, f, null);

  // A different, valid publication wins while the old offer is selected.
  await activate(h, choice('grit'));
  const winner = await fixture('S', { revision: 5, intents: [draft(null)] });
  assert.deepEqual(winner.parts, f.parts);
  await p.evaluate((k, root) => localStorage.setItem(k, root), key, winner.root);
  await activate(h, take);
  await visible(p, '[data-reload-save]');
  assert.deepEqual(await h.read(p), { root: winner.root, parts: winner.parts });
  assert.deepEqual(await p.evaluate(() => window.arcWrites), [['setItem', key]]);
  await h.press(p, '[data-reload-save]');
  await visible(p, '[data-arc-scene="map"]');
  assert.equal(await p.evaluate(s => !!document.querySelector(s), preview), false);
  assert.equal((await h.read(p)).root, winner.root);
}

async function openInspector(h, control, relics, combat) {
  const { p } = h, en = lang(p) === 'en';
  assert.equal(await text(p, items), '◈ ' + (en ? 'Relics ' : '遗物 ') + relics);
  await activate(h, control);
  await visible(p, drawer);
  const tabs = await p.evaluate(() => [...document.querySelectorAll('.inspector[open] [data-inspector-action="zone"]')]
    .map(e => {
      const r = e.getBoundingClientRect();
      return { id: e.dataset.value, disabled: e.disabled, text: e.innerText,
        reachable: r.width >= 44 && r.height >= 44 && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) };
    }));
  assert.deepEqual(tabs.map(t => t.id), zones);
  for (const tab of tabs) {
    assert.ok(tab.reachable, tab.id);
    assert.equal(tab.disabled, !combat && !['run', 'items'].includes(tab.id));
    if (tab.disabled) {
      assert.ok(tab.text.includes(en ? 'Combat only' : '仅战斗中'), tab.text);
      assert.doesNotMatch(tab.text, /\d/);
    }
  }
  await visible(p, zone(control === items ? 'items' : 'run') + '[aria-pressed=true]');
}

async function stacks(p, count) {
  const rows = await p.evaluate(sel => [...document.querySelectorAll('.inspector-grid ' + sel)].map(e => ({
    key: e.dataset.inspectorStack, copies: Number(e.querySelector('.inspector-count')?.textContent.slice(1) ?? 1),
    face: e.querySelectorAll('.card-face[data-surface="inspector"] .card-visual .cost').length,
  })), tile);
  assert.equal(rows.reduce((n, r) => n + r.copies, 0), count);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length);
  for (const row of rows) {
    assert.equal(row.face, 1);
    assert.doesNotMatch(row.key, /(?:card|train)-\d+/);
  }
  return rows.map(r => JSON.parse(r.key));
}

async function switchZone(h, id) {
  await activate(h, zone(id));
  await visible(h.p, zone(id) + '[aria-pressed=true]');
}

// Permute only a disposable input to the production projector. Compare every
// result to the actual mounted drawer, including the browser's Tab sequence.
async function hiddenDraw(h) {
  const { p } = h, { tower, view } = model(p), locale = lang(p);
  const source = tower.activeLeg.scene.combat.drawPile;
  assert.ok(new Set(source.map(c => c.cardId)).size > 1);
  const orders = [source, [...source].reverse(), [...source.filter((_, i) => i % 2), ...source.filter((_, i) => !(i % 2))]];
  const variants = orders.map(order => {
    const input = structuredClone(tower);
    input.activeLeg.scene.combat.drawPile = order;
    const vm = towerModel(input, locale, { arcView: view });
    const draw = vm.inspectorZones.find(z => z.id === 'drawPile');
    const projection = JSON.stringify(vm);
    const exposed = JSON.stringify({ draw, pile: vm.piles[0] });
    assert.doesNotMatch(exposed, /(?:card|train)-\d+|"(?:instanceIds?|order|topCard|index)"\s*:/i);
    assert.ok(draw.stacks.every(stack => !Object.hasOwn(stack, 'id')));
    assert.equal(draw.count, source.length);
    return { projection, vm };
  });
  assert.equal(new Set(variants.map(v => v.projection)).size, 1, 'draw projection changed with order');
  await switchZone(h, 'drawPile');
  await visible(p, '.order-hidden');
  await stacks(p, source.length);
  for (const primary of ['all', 'attack', 'skill']) {
    if (primary !== 'all') await activate(h, chip(primary));
    const results = variants.map(({ vm }) => {
      const query = queryInspector(vm.inspectorZones, { zone: 'drawPile', primary }, locale);
      const html = inspectorMarkup(query, locale, 'grid', null, vm.story);
      assert.doesNotMatch(html, /(?:card|train)-\d+|instanceId|topCard|data-order/i);
      return { query, html };
    });
    assert.equal(new Set(results.map(r => JSON.stringify(r))).size, 1, 'draw filter/markup changed ' + primary);
    const { html, query } = results[0];
    const matches = await p.evaluate((html, sel) => {
      const actual = document.querySelector(sel);
      const expected = actual.cloneNode(false);
      expected.innerHTML = html;
      // Same styles and layout, off the interaction path. Remove synchronously.
      expected.style.position = 'fixed';
      expected.style.left = '-200vw';
      actual.after(expected);
      try {
        return [actual.innerHTML === expected.innerHTML, actual.innerText === expected.innerText];
      } finally { expected.remove(); }
    }, html, drawer);
    assert.deepEqual(matches, [true, true], 'live draw DOM and visible text ' + primary);
    if (query.stacks.length) {
      await p.evaluate(sel => document.querySelector(sel).focus({ preventScroll: true }), tile);
      const order = [];
      for (let i = 0; i < query.stacks.length; i++) {
        if (i) await h.keyboard(p, 'Tab');
        order.push(await p.evaluate(() => document.activeElement.dataset.inspectorStack));
      }
      assert.deepEqual(order, query.stacks.map(stack => stack.stackKey));
      if (order.length > 1) {
        await h.keyboard(p, 'Tab', { shift: true });
        assert.equal(await p.evaluate(() => document.activeElement.dataset.inspectorStack), order.at(-2));
      }
    }
  }
  await h.unchanged(p);
}

function gridSnapshot() {
  const root = document.querySelector('.inspector[open]');
  const body = root.querySelector('.inspector-body');
  const bounds = body.getBoundingClientRect();
  const visible = [...body.querySelectorAll('[data-inspector-stack]')].filter(e => {
    const r = e.getBoundingClientRect();
    return r.y + r.height / 2 > bounds.top && r.y + r.height / 2 < bounds.bottom;
  });
  return { scroll: body.scrollTop, left: root.querySelector('.inspector-chips').scrollLeft,
    filter: root.querySelector('[data-inspector-action=primary][aria-pressed=true]').dataset.value,
    tiles: visible.map(e => e.dataset.inspectorStack), grid: body.innerHTML };
}

async function scrollJourney(h) {
  const { p } = h;
  await activate(h, chip('attack'));
  await p.evaluate(() => {
    const body = document.querySelector('.inspector-body');
    body.scrollTop = body.scrollHeight;
  });
  await h.settle(p);
  const { scroll: initial, ...before } = await p.evaluate(gridSnapshot);
  assert.equal(before.filter, 'attack');
  assert.ok(initial >= 1 && before.tiles.length > 0, 'rev42 needs natural non-zero scroll and a visible tile');
  const index = await p.evaluate(key => [...document.querySelectorAll('[data-inspector-stack]')]
    .findIndex(t => t.dataset.inspectorStack === key), before.tiles[0]);
  await h.press(p, tile, { index });
  await visible(p, '.inspector-body[data-panel=detail]');
  await escape(h);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.inspectorStack), before.tiles[0]);
  const restored = async () => {
    const { scroll, ...grid } = await p.evaluate(gridSnapshot);
    assert.ok(Math.abs(initial - scroll) <= 1 && scroll > 0, `${initial} → ${scroll}`);
    assert.deepEqual(grid, before);
  };
  await restored();
  await switchZone(h, 'drawPile');
  await visible(p, '.order-hidden');
  await switchZone(h, 'items');
  await visible(p, chip('relics') + '[aria-pressed=true]');
  await switchZone(h, 'run');
  await focused(p, zone('run'));
  await restored();
  for (let i = 1; i <= 20; i++) {
    const target = zone(zones[i % zones.length]);
    await p.tap(target);
    await visible(p, target + '[aria-pressed=true]');
  }
  await h.settle(p);
  await restored();
  await h.unchanged(p);
}

export async function storyInspector(h, { fixture }) {
  const { p } = h;
  await h.load(p, await fixture('S', { revision: 0 }));
  await openInspector(h, deck, 0, true);
  await stacks(p, 10);
  await hiddenDraw(h);
  for (const id of ['discardPile', 'exhaustPile']) {
    await switchZone(h, id);
    await visible(p, '.inspector-empty');
    await stacks(p, 0);
  }
  await escape(h);
  await focused(p, deck);
  await h.unchanged(p);

  await h.load(p, await fixture('05-inspector-return'));
  const { tower } = model(p);
  const hand = tower.activeLeg.scene.combat.hand;
  const handFace = id => p.evaluate(fingerprint, `[data-card-id="${hand.find(c => c.cardId === id).id}"] ` + surface('hand'));
  const twin = await handFace('twin-cut'), strike = await handFace('strike');
  await openInspector(h, deck, 1, true);
  const keys = await stacks(p, tower.activeLeg.deck.length);
  assert.deepEqual(keys.filter(k => k[1] === 'twin-cut').map(k => k[2]).sort(), [false, true]);
  const selector = `${tile}[data-upgraded="false"]:has(img[src$="/twin-cut.webp"]) ` + surface('inspector');
  assert.deepEqual(await p.evaluate(fingerprint, selector), twin);
  await h.drag(p, tile, zone('drawPile'), { cancel: true });
  await visible(p, '.inspector-body[data-panel=grid]');
  await scrollJourney(h);
  // Simulate the host replacing the opener while the modal owns focus.
  await p.evaluate(s => {
    const opener = document.querySelector(s);
    opener.replaceWith(opener.cloneNode(true));
  }, deck);
  await escape(h);
  await focused(p, deck);
  await h.unchanged(p);

  const buy = { type: 'VERB', verbId: 'buy', entityId: 'good', confirmed: true };
  for (const combat of [false, true]) {
    const intents = combat ? [buy, { type: 'VERB', verbId: 'pass', entityId: null }] : [buy];
    await h.load(p, await fixture('S0', { intents }));
    assert.deepEqual(model(p).vm.view.items, ['slag-apron', 'sealed-forge-core']);
    await openInspector(h, items, 1, combat);
    await visible(p, chip('relics') + '[aria-pressed=true]');
    assert.equal(await text(p, chip('relics') + ' b'), '1');
    assert.equal(await text(p, chip('cargo') + ' b'), '1');
    await activate(h, chip('cargo'));
    await visible(p, '[data-card-category="cargo"]');
    await escape(h);
    await focused(p, items);
    await h.unchanged(p);
  }

  const mixed = await fixture('legacy', { revision: 18, intents: [draft('scale-fold')] });
  await h.load(p, mixed);
  await openInspector(h, deck, 1, false);
  const kinds = await stacks(p, mixed.summary.cards.length);
  assert.ok(kinds.some(k => k[0] === 'tower-card' && k[1] === 'scale-fold'));
  assert.ok(kinds.some(k => k[0] === 'normal-card' && k[1] === 'strike'));
  await escape(h);
  await h.unchanged(p);
  return { twin, strike };
}

async function liveParity(h, fixture, draftTwin, { twin, strike }) {
  const { p } = h;
  assert.deepEqual(twin, draftTwin);
  assert.ok(twin.art.endsWith('/twin-cut.webp') && twin.micro && !twin.badge);
  const shop = await h.load(p, await fixture('shop', { seed: 15 }));
  assert.equal(shop.revision, 16);
  const offer = model(p).view.choices.find(c => c.args?.id === 'twin-cut');
  assert.equal(offer.args.kind, 'card');
  const shopFace = `[data-arc-choice="${offer.key}"] ` + surface('shop');
  if (!await p.evaluate(s => !!document.querySelector(s), shopFace)) await activate(h, '[data-arc-action="more"]');
  assert.deepEqual(await p.evaluate(fingerprint, shopFace), twin);
  await h.unchanged(p);

  await h.load(p, await fixture('10-legacy-pairs'));
  const { view, vm } = model(p);
  const originals = view.legacy.cards.filter(c => c.cardId === 'twin-cut');
  assert.equal(originals.length, 2);
  const seen = new Set();
  for (let page = 0; page < view.legacy.cards.length; page++) {
    for (const card of originals) {
      const selector = `[data-arc="legacy"] [data-arc-card="${card.id}"] ` + surface('legacy');
      if (!await p.evaluate(s => !!document.querySelector(s), selector)) continue;
      const face = await p.evaluate(fingerprint, selector);
      if (card.upgraded) {
        assert.equal(face.badge, '+');
        assert.equal(face.name, twin.name + '+');
        assert.equal(face.micro, vm.print(card).micro);
        assert.notEqual(face.micro, twin.micro);
      } else assert.deepEqual(face, twin);
      seen.add(card.id);
    }
    if (seen.size === originals.length) break;
    await activate(h, `[data-arc-local="legacy-edit"][data-legacy-kind="page"][data-legacy-desired="${page + 1}"]`);
  }
  assert.equal(seen.size, 2);
  await h.unchanged(p);

  await h.load(p, await fixture('12-keepsake'));
  assert.equal(model(p).view.letter.cardId, 'strike');
  assert.deepEqual(await p.evaluate(fingerprint, '[data-arc="keepsake"] ' + surface('keepsake')), strike);
  await h.unchanged(p);

  for (const [revision, rivet] of [[56, 'ready'], [57, 'spent']]) {
    await h.load(p, await fixture('refit', { revision }));
    const { tower } = model(p);
    const { scene, deck: cards } = tower.activeLeg;
    const refit = cards.find(c => c.id === scene.origin.opening.refitId);
    assert.equal(refit.cardId, 'grit');
    await openInspector(h, deck, 0, true);
    const face = await p.evaluate(fingerprint, surface('inspector') + `[data-rivet="${rivet}"]`);
    assert.equal(face.badge, '+');
    assert.equal(face.name, model(p).vm.print(refit).name);
    await escape(h);
    await h.unchanged(p);
  }
}

async function clearDraft(h, fixture) {
  const { p } = h, en = lang(p) === 'en';
  await h.load(p, await fixture('04-chisel'));
  const { vm } = model(p);
  await activate(h, choice(chisel));
  assert.equal(await text(p, choice(chisel) + ' .cost'), '2');
  assert.match(await text(p, '[data-arc-settlement]'), en ? /floor cleared.*bring.*back.*(?:skip.*forfeit|lose it)/i : /本层结算.*带回.*跳过.*放弃/);
  assert.match(await text(p, preview), en ? /Rank 0.*11.*Next rank.*13.*11/is : /0 阶.*11.*下一阶.*13.*11/s);
  const audit = async () => {
    const ui = await p.evaluate(() => {
      const root = document.querySelector('dialog[open]') ?? document.querySelector('[data-arc="stage"]');
      return { labels: [root.innerText, ...[...root.querySelectorAll('[aria-label],[aria-description],[title]')]
        .map(e => [e.ariaLabel, e.ariaDescription, e.title].join(' '))].join('\n'),
      buttons: [...root.querySelectorAll('button')].map(b => [b.innerText, b.ariaLabel, b.dataset.arcAction].join(' ')).join('\n') };
    });
    assert.doesNotMatch(ui.labels, formula);
    assert.doesNotMatch(ui.buttons, /upgrade|smith|强化|升级|锻造/i);
    await h.unchanged(p);
  };
  await audit();
  await activate(h, detail);
  await visible(p, '.reward-detail');
  assert.match(await text(p, '.reward-detail'), /11/);
  await audit();
  await escape(h);
  await activate(h, take);
  await visible(p, 'dialog[open] [data-control="confirm-verb"]');
  await audit();
  await activate(h, '[data-control="confirm-verb"]');
  const state = await h.committed(p, draft(chisel));
  const original = api.arcTower(state).base.vaultCards.find(c => c.cardId === chisel);
  assert.equal(original.forgeRank, 0);
  await h.unchanged(p);
  await forgeMatrix(p, vm, original, await fixture('S', { revision: 0 }));
}

// Independent numeric expectations. Resolve a single definition with the
// actual awarded instance and per-copy combat counters, never a patched save.
async function forgeMatrix(p, vm, original, combatPrefix) {
  const locale = lang(p), en = locale === 'en', t = copy.towerTranslator(locale);
  const def = towerCardDefinition(chisel);
  const resolve = (card, used = 0, temper = false) => resolveTowerCardDef({
    combat: { cards: [def] }, tower: { hpLossCount: 0, temperUpgrades: temper ? [card.id] : [],
      masterworkChargesUsed: { [card.id]: used } },
  }, card);
  const glossary = cardMechanicDetails(def, locale).find(entry => entry.id === 'masterwork');
  assert.match(glossary.text, /11/);
  assert.match(t('forgeRule'), /11.*13.*15.*17/);
  assert.match(t('masterworkGate'), en ? /Lv2.*base.*vault.*Lv3.*full/ : /2 级.*基础.*仓库.*3 级.*完整/);
  assert.doesNotMatch([glossary.text, t('forgeRule'), t('masterworkGate')].join(' '), formula);
  const rows = [];
  for (const [rank, damage] of [11, 13, 15, 17, 17].entries()) {
    const card = { ...original, forgeRank: rank };
    const effective = resolve(card), print = vm.print(card);
    assert.deepEqual([effective.cost, effective.masterworkRemaining, effective.effects[0].amount], [2, rank, damage]);
    assert.equal(resolve(card, rank).effects[0].amount, 11);
    assert.ok(print.name.endsWith('+' + rank));
    assert.equal(print.upgraded, false);
    assert.ok(print.micro.includes(String(damage)));
    assert.deepEqual(print.rules.match(/\d+/g).map(Number),
      rank === 0 ? [11] : rank === 1 && !en ? [13, 11] : [rank, damage, 11]);
    assert.match(print.next, [/13.*11/, /2.*15.*11/, /3.*17.*11/, en ? /extra.*17.*11.*5/ : /额外.*17.*5.*11/, /extra|多一次/][rank]);
    assert.equal(vm.previewUpgrade(card).name, vm.print({ ...card, forgeRank: rank + 1 }).name);
    rows.push(rewardDetailMarkup(print, { kind: 'card', locale }));
  }
  const vaulted = { ...original, forgeRank: 3 };
  for (const level of [0, 1]) assert.equal(masterworkLoanFace(vaulted, level), null);
  for (const [level, rank] of [[2, 0], [3, 3]]) {
    const loan = masterworkLoanFace(vaulted, level);
    assert.equal(loan.forgeRank, rank);
    assert.equal(vaulted.forgeRank, 3);
    assert.equal(resolve(loan).effects[0].amount, rank ? 17 : 11);
    assert.ok(vm.print(loan).name.endsWith('+' + rank));
  }
  const { state, view } = project(api, combatPrefix);
  for (const [rank, used, tempered, remaining] of [[3, 1, false, 2], [3, 3, false, 0], [2, 1, true, 2]]) {
    const card = { ...original, forgeRank: rank };
    const effective = resolve(card, used, tempered);
    assert.deepEqual([effective.masterworkRemaining, effective.effects[0].amount], [remaining, remaining ? 17 : 11]);
    const result = copy.forgeText({ rank: rank + Number(tempered), remaining: effective.masterworkRemaining,
      damage: def.effects[0].amount, locale });
    assert.equal(result.rules, remaining ? (en ? '2 plays at 17 left, then 11' : '本战还剩 2 次 17，之后 11') :
      (en ? '11 only' : '仅 11'));
    if (tempered) assert.equal(resolve(card).effects[0].amount, 15);
    // Feed the same vector through the production combat printer and accessible
    // inspector. Only this disposable projection sees the controlled counters.
    const input = structuredClone(api.arcTower(state));
    const { scene } = input.activeLeg;
    scene.combat.cards.push(def);
    scene.combat.drawPile = [card];
    scene.tower.masterworkChargesUsed[card.id] = used;
    if (tempered) scene.tower.temperUpgrades.push(card.id);
    const battle = towerModel(input, locale, { arcView: view });
    const query = queryInspector(battle.inspectorZones, { zone: 'drawPile' }, locale);
    const [stack] = query.stacks;
    assert.equal(stack.rules, result.rules);
    assert.equal(stack.masterworkRemaining, remaining);
    const markup = inspectorMarkup(query, locale, 'grid', null, battle.story);
    assert.ok(markup.match(/aria-label="[^"]*"/g).some(label => label.includes(result.rules)));
    assert.doesNotMatch(markup, formula);
    rows.push(rewardDetailMarkup(stack, { kind: 'card', locale }));
  }
  const rendered = await p.evaluate(html => {
    const box = document.createElement('div');
    box.innerHTML = html;
    return [...box.querySelectorAll('.reward-detail')].map(e => [e.textContent, ...[...e.querySelectorAll('[aria-label]')]
      .map(el => el.ariaLabel)].join(' '));
  }, rows.join(''));
  assert.equal(rendered.length, rows.length);
  for (const row of rendered) {
    assert.match(row, /11/);
    assert.doesNotMatch(row, formula);
  }
}

// Exercise the shared renderer in the real draft layout after the independent
// host journeys. Never click a vector or publish its temporary presentation.
async function rendererEdges(h, fixture) {
  const { p } = h, locale = lang(p);
  await h.load(p, await fixture('01-warrior-draft'));
  const { vm } = model(p);
  const original = vm.view.deck.find(c => c.cardId === 'twin-cut');
  const host = choice(original.cardId);
  const print = face => storyFace(face, vm.print);
  const base = print(original);
  assert.equal(base.id, original.id);
  assert.equal(storyFace(towerCardDefinition(original.cardId)).id, null);
  const render = async (face, options = {}) => {
    const html = cardVisual(face, { locale, surface: 'draft', ...options });
    await p.evaluate((s, html) => { document.querySelector(s).innerHTML = html; }, host, html);
    await h.settle(p);
  };
  for (const upgraded of [false, true]) {
    const face = print({ ...original, upgraded });
    for (const id of ['hand', 'draft', 'shop', 'inspector', 'legacy', 'keepsake']) {
      await render(face, { surface: id });
      assert.deepEqual(await p.evaluate(fingerprint, host + ' ' + surface(id)), {
        art: face.artPath, cost: '1', name: face.name, badge: upgraded ? '+' : '', micro: face.micro,
      }, id);
    }
  }
  await render({ ...base, cost: 0, bloodCost: 2, hpCost: 1 });
  assert.equal(await text(p, host + ' .cost'), '0');
  assert.equal(await text(p, host + ' [data-hp-cost="3"][data-hp-cost-kind="bloodCost hpCost"]'),
    locale === 'en' ? '-3 HP' : '-3 生命');
  await render({ ...base, cost: null });
  assert.equal(await text(p, host + ' .cost[data-unplayable]'), '×');
  assert.equal(await p.evaluate(s => document.querySelector(s).ariaLabel, host + ' .cost'),
    locale === 'en' ? 'Unplayable' : '不可打出');
  await render({ ...base, cost: undefined });
  assert.equal(await p.evaluate(s => document.querySelector(s) === null, host + ' .cost'), true);

  const hostile = '"><svg onload="window.badCard=1"></svg><script>window.badCard=2</script>&';
  await render({ ...base, name: hostile, micro: hostile, cost: hostile }, { hint: hostile });
  assert.deepEqual(await p.evaluate(s => {
    const root = document.querySelector(s);
    return [!!window.badCard, !!root.querySelector('script,[onload],[onerror]'),
      ...['.cost', '.card-name', '.card-micro', '.card-hint'].map(k => root.querySelector(k).textContent)];
  }, host), [false, false, hostile, hostile, hostile, hostile]);

  if (locale === 'en') {
    await render({ ...base, name: 'Sundering Arc of the Unbroken Vow' });
    const layout = await p.evaluate(s => {
      const row = document.querySelector(s), name = row.querySelector('.card-name');
      const range = document.createRange();
      range.selectNodeContents(name);
      const rects = [...range.getClientRects()];
      const fits = rects.every(r => {
        for (let e = name; e; e = e.parentElement) {
          const b = e.getBoundingClientRect();
          if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) return false;
          if (e === row) break;
        }
        return row.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      return [new Set(rects.map(r => r.top)).size, fits];
    }, host);
    assert.ok(layout[0] >= 1 && layout[0] <= 2 && layout[1], JSON.stringify(layout));
    if (p.sample.width === 350) assert.equal(layout[0], 2);
  }

  async function fallback() {
    assert.deepEqual(await p.evaluate(s => {
      const row = document.querySelector(s);
      return ['.art .emblem', '.card-name', '.cost', '.card-micro'].map(sel => {
        const e = row.querySelector(sel), r = e.getBoundingClientRect();
        return e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && r.width > 0 && r.height > 0 &&
          row.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
    }, host), [true, true, true, true]);
    assert.equal(await text(p, host + ' .card-name'), base.name);
    assert.equal(await text(p, host + ' .cost'), '1');
    assert.equal(await text(p, host + ' .card-micro'), base.micro);
  }
  const start = p.network.length;
  for (const path of [null, '../unknown-card.webp', '/unknown-card.webp', 'https://unknown.invalid/unknown-card.webp']) {
    await render({ ...base, artPath: path });
    assert.equal(await p.evaluate(s => !!document.querySelector(s), host + ' img'), false);
    await fallback();
  }
  assert.ok(p.network.slice(start).every(r => !r.path.includes('unknown-card')));
  await render(base);
  // Empty src causes an actual decoding error without a request or a 404.
  await p.evaluate(s => new Promise(resolve => {
    const img = document.querySelector(s);
    img.addEventListener('error', () => resolve(true), { once: true });
    img.src = '';
  }), host + ' img');
  await fallback();
  await h.unchanged(p);
}

export async function run(h, { caseId, fixture, measure, capture }) {
  assert.equal(caseId, 'cards');
  assert.equal(typeof capture, 'function'); // Formal frames belong to audit.
  const twin = await draftJourney(h, fixture, measure, '01-warrior-draft');
  await draftJourney(h, fixture, measure, '02-rogue-draft');
  await rollback(h, fixture);
  await clearDraft(h, fixture);
  const faces = await storyInspector(h, { fixture });
  await liveParity(h, fixture, twin, faces);
  await rendererEdges(h, fixture);
}
