import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CUP_TYPES, KILN_CUP_DUEL, kilnCupDuel } from '../../src/engine/kiln-cup-duel.js';
import { minigamePrinting } from '../../src/worlds/minigame-printings.js';
import { worldCopy } from '../../src/ui/i18n.js';
import { TABLE_VERSION_IDS, TABLE_VERSIONS, cupRuleOptionCopy, isLegacyTableVersion,
  tableVersionBadge, tableVersionEntry, tableVersionLabel } from '../../src/ui/table-labels.js';
import { cupAnnouncement, cupReceiptText, cupText, handleKilnCupControl, kilnCupRulesMarkup,
  renderKilnCupMarkup } from '../../src/ui/kiln-cup-view.js';
import { cupDeal, customContext } from '../fixtures/kiln-cup-duel.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = file => readFileSync(resolve(ROOT, file), 'utf8');
const IDS = ['kiln-cup-duel/2', 'kiln-cup-duel/1', 'forge-overheat/1', 'dwarven-vein-dig/2', 'dwarven-vein-dig/1'];
const PRINTINGS = {
  'kiln-cup-duel/2': 'minigame/kiln-cup-duel/v2',
  'kiln-cup-duel/1': 'minigame/kiln-cup-duel/v1',
  'forge-overheat/1': 'minigame/forge-overheat/v1',
  'dwarven-vein-dig/2': 'minigame/dwarven-vein-dig/v2',
  'dwarven-vein-dig/1': 'minigame/dwarven-vein-dig/v1',
};
const LOCALES = ['en', 'zh-CN'];
const isZh = locale => locale === 'zh' || locale === 'zh-CN';
const noXP = text => assert.doesNotMatch(text, /\bXP\b|经验/);
const publicPlay = () => kilnCupDuel.publicView(cupDeal(customContext(2)));
const playView = () => {
  const view = publicPlay();
  return { ...view, peek: 'kiln-red', known: 'kiln-red', legal: ['mg-drink', 'mg-trick', 'mg-forfeit'],
    choices: { 'mg-trick': ['nose', 'cool-rag', 'tin-lid'], 'mg-drink': ['self', 'keeper'] },
    player: { ...view.player, hand: ['nose', 'cool-rag'] } };
};

// Five self/keeper drinks win the seeded classic table; keep the fixture exact.
const CLAIM_PATH = [['mg-drink', 'self'], ['mg-drink', 'self'], ['mg-drink', 'keeper'], ['mg-drink', 'keeper'], ['mg-drink', 'self']];
function reachClaim() {
  let game = cupDeal(customContext(2));
  for (const action of CLAIM_PATH) game = kilnCupDuel.step(game, action);
  assert.equal(game.phase, 'claim');
  return game;
}

test('all five table versions have distinct bilingual names, badges and printing identities', () => {
  assert.deepEqual(TABLE_VERSION_IDS, IDS);
  assert.deepEqual(TABLE_VERSIONS.map(entry => entry.gameId), IDS);
  for (const id of IDS) {
    const entry = tableVersionEntry(id);
    assert.equal(entry.printingId, PRINTINGS[id]);
    assert.equal(minigamePrinting(PRINTINGS[id]).gameId, id);
    assert.ok(entry.blurb.en && entry.blurb['zh-CN']);
    for (const locale of LOCALES) {
      const label = tableVersionLabel(id, locale), badge = tableVersionBadge(id, locale);
      assert.ok(label?.length && badge?.length);
      noXP(label);
      noXP(badge);
    }
  }
  assert.equal(new Set(IDS.map(id => tableVersionLabel(id, 'en'))).size, 5);
  assert.equal(new Set(IDS.map(id => tableVersionLabel(id, 'zh-CN'))).size, 5);
  assert.equal(tableVersionLabel('kiln-cup-duel/2', 'zh-CN'), '诸神酒桌');
  assert.equal(tableVersionLabel('kiln-cup-duel/2', 'en'), 'Pantheon Cup');
  assert.equal(tableVersionLabel('kiln-cup-duel/1', 'zh'), '递杯旧玩法');
  assert.equal(tableVersionLabel('kiln-cup-duel/1', 'en'), 'Classic Cup Passing');
  assert.match(tableVersionBadge('kiln-cup-duel/2', 'en'), /3/);
  assert.match(tableVersionBadge('kiln-cup-duel/2', 'zh-CN'), /3/);
  assert.match(tableVersionBadge('kiln-cup-duel/1', 'en'), /5/);
  assert.match(tableVersionBadge('kiln-cup-duel/1', 'zh-CN'), /5/);
  assert.equal(tableVersionLabel('kiln-cup-duel/2', 'zh'), tableVersionLabel('kiln-cup-duel/2', 'zh-CN'));
});

test('legacy classification and creation-boundary options are explicit and non-inheriting', () => {
  assert.deepEqual(IDS.filter(isLegacyTableVersion), ['kiln-cup-duel/1', 'dwarven-vein-dig/1']);
  for (const id of IDS) assert.equal(isLegacyTableVersion(id), tableVersionEntry(id).legacy);
  assert.equal(isLegacyTableVersion('unknown/1'), false);
  assert.equal(tableVersionEntry('unknown/1'), null);
  assert.equal(tableVersionLabel('unknown/1', 'en'), null);
  assert.equal(tableVersionBadge('unknown/1', 'en'), null);

  const fresh = cupRuleOptionCopy('kiln-cup-duel/2', 'zh-CN');
  assert.deepEqual({ ...fresh }, { value: 'kiln-cup-duel/2', gameId: 'kiln-cup-duel/2',
    printingId: 'minigame/kiln-cup-duel/v2', name: '诸神酒桌', badge: '默认 · 3 杯',
    blurb: fresh.blurb, legacy: false, default: true });
  assert.ok(Object.isFrozen(fresh) && Object.isFrozen(TABLE_VERSION_IDS));
  const legacy = cupRuleOptionCopy('kiln-cup-duel/1', 'en');
  assert.equal(legacy.name, 'Classic Cup Passing');
  assert.equal(legacy.legacy, true);
  assert.equal(legacy.default, false);
  assert.deepEqual(cupRuleOptionCopy('kiln-cup-duel/1', 'zh'), cupRuleOptionCopy('kiln-cup-duel/1', 'zh-CN'));
  for (const id of ['forge-overheat/1', 'dwarven-vein-dig/2', 'dwarven-vein-dig/1', 'unknown/1']) {
    assert.equal(cupRuleOptionCopy(id, 'en'), null);
  }
});

test('classic source stays a valid C4 package root with no cinema, art or Pantheon imports', () => {
  const labels = read('src/ui/table-labels.js');
  assert.doesNotMatch(labels, /^\s*import\s/m);
  assert.doesNotMatch(labels, /\b(document|window|localStorage|sessionStorage|fetch|WebGL)\b/);
  const view = read('src/ui/kiln-cup-view.js');
  assert.match(view, /from '\.\.\/engine\/kiln-cup-duel\.js'/);

  const seen = new Set(), pending = [resolve(ROOT, 'src/ui/kiln-cup-view.js')];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(/\bfrom\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]/g)) {
      pending.push(resolve(dirname(file), match[1] ?? match[2]));
    }
  }
  assert.ok(seen.has(resolve(ROOT, 'src/engine/kiln-cup-duel.js')));
  assert.ok(seen.has(resolve(ROOT, 'src/ui/table-labels.js')));
  for (const forbidden of ['pantheon-cup-duel', 'pantheon-art', 'table-cinema', 'pantheon-fx', 'pantheon-audio']) {
    assert.deepEqual([...seen].filter(file => file.includes(forbidden)), [], `unexpected ${forbidden} import`);
  }
});

test('classic table shows a prominent legacy banner, five-cup tray, meters and legal controls in every host', () => {
  const view = playView();
  const hosts = [
    [{ story: true }, 'legacyStory'],
    [{ host: { kind: 'sandbox' } }, 'legacySandbox'],
    [{ host: { kind: 'tavern' } }, 'legacyTavern'],
  ];
  for (const locale of LOCALES) {
    for (const [options, note] of hosts) {
      const html = renderKilnCupMarkup(view, locale, options);
      assert.match(html, /data-testid="cup-table"/);
      assert.match(html, /data-table-version="kiln-cup-duel\/1"/);
      assert.match(html, /data-legacy="true"/);
      assert.match(html, /<div class="forge-intro"><aside class="cup-legacy-banner"[^>]*data-cup-banner="legacy"/);
      assert.ok(html.includes(tableVersionLabel(KILN_CUP_DUEL, locale)));
      assert.ok(html.includes(tableVersionBadge(KILN_CUP_DUEL, locale)));
      assert.ok(html.includes(cupText(note, locale)));
      assert.ok(html.includes(cupText('legacySummary', locale)));
      assert.match(html, /data-cup-round="1"/);
      assert.match(html, /data-cup-remaining="5"/);
      assert.match(html, /data-cup-total="5"/);
      for (const type of CUP_TYPES) assert.match(html, new RegExp(`data-cup-type="${type}"`));
      assert.match(html, new RegExp(`data-cup-type="water">${cupText('water', locale)} <b>2</b>`));
      assert.match(html, new RegExp(`data-cup-type="amber">${cupText('amber', locale)} <b>1</b>`));
      assert.match(html, new RegExp(`data-cup-type="kiln-red">${cupText('kiln-red', locale)} <b>2</b>`));
      assert.equal((html.match(/<meter /g) ?? []).length, 2);
      assert.match(html, /data-cup-seat="player" data-tipsy="0"/);
      assert.match(html, /data-cup-seat="keeper" data-tipsy="0"/);
      assert.match(html, /data-cup-known="kiln-red"/);
      assert.match(html, /data-cup-peek="kiln-red"/);
      assert.match(html, /class="cup-face"[^>]*><small class="cup-peek"[^>]*>[^<]+<\/small>\s*<strong>[^<]+<\/strong><\/div>/);
      assert.match(html, /data-cup-trick="ready"/);
      assert.match(html, /data-action="mg-drink" data-choice="self"/);
      assert.match(html, /data-action="mg-drink" data-choice="keeper"/);
      assert.ok(html.includes(cupText('drinkSelf', locale)));
      assert.ok(html.includes(cupText('passKeeper', locale)));
      assert.match(html, /data-action="mg-forfeit"/);
      assert.doesNotMatch(html, /undefined|\bnull\b/);
      noXP(html);
    }
  }
  for (const trick of ['nose', 'cool-rag', 'tin-lid']) {
    const bare = playView();
    const view = { ...bare, player: { ...bare.player, hand: [trick] },
      choices: { 'mg-trick': [trick], 'mg-drink': ['self', 'keeper'] } };
    for (const locale of LOCALES) {
      const html = renderKilnCupMarkup(view, locale, { story: true });
      assert.match(html, new RegExp(`data-action="mg-trick" data-choice="${trick}" data-trick="${trick}" data-legal="true"`));
      assert.ok(html.includes(cupText(trick, locale)));
      assert.match(html, new RegExp(`>${cupText(trick, locale)}<`));
    }
  }
});

test('the public tray projection never reveals cup order, decks or private thresholds', () => {
  const view = playView();
  const leaky = { ...view, queue: ['SECRET-QUEUE'], secondRound: ['SECRET-SECOND'],
    player: { ...view.player, deck: ['SECRET-DECK'], crossed: ['SECRET-CROSSED'] } };
  const html = renderKilnCupMarkup(leaky, 'en', { host: { kind: 'sandbox' } });
  for (const sentinel of ['SECRET-QUEUE', 'SECRET-SECOND', 'SECRET-DECK', 'SECRET-CROSSED']) {
    assert.ok(!html.includes(sentinel), sentinel);
  }
  assert.match(html, /data-cup-known="kiln-red"/);
});

test('claim, gold, card and forfeit receipts stay distinct across story, sandbox and tavern hosts', () => {
  const game = reachClaim();
  const claim = kilnCupDuel.publicView(game);
  const goldReceipt = kilnCupDuel.settle(kilnCupDuel.step(game, ['mg-claim', 'gold']), 'gold').receipt;
  const cardReceipt = kilnCupDuel.settle(kilnCupDuel.step(game, ['mg-claim', claim.prize.id]), claim.prize.id).receipt;
  const forfeitReceipt = kilnCupDuel.settle(kilnCupDuel.step(cupDeal(customContext(1)), ['mg-forfeit'])).receipt;
  assert.equal(goldReceipt.outcome, 'win');
  assert.equal(goldReceipt.gold, 12);
  assert.equal(cardReceipt.cardId, claim.prize.id);
  assert.equal(forfeitReceipt.outcome, 'forfeit');

  const hosts = [{ story: true }, { host: { kind: 'sandbox' } }, { host: { kind: 'tavern' } }];
  for (const locale of LOCALES) for (const options of hosts) {
    const claimHtml = renderKilnCupMarkup(claim, locale, options);
    assert.match(claimHtml, /data-testid="cup-table"/);
    assert.match(claimHtml, /data-cup-remaining="0"/);
    assert.match(claimHtml, /data-cup-trick="closed"/);
    assert.match(claimHtml, new RegExp(`data-action="mg-claim" data-choice="${claim.prize.id}"`));
    assert.match(claimHtml, /data-action="mg-claim" data-choice="gold"/);
    assert.doesNotMatch(claimHtml, /data-action="mg-drink"/);
    assert.ok(claimHtml.includes(cupText('win', locale)));
    noXP(claimHtml);

    const goldHtml = renderKilnCupMarkup(null, locale, { ...options, receipt: goldReceipt });
    assert.match(goldHtml, /data-testid="cup-receipt"/);
    assert.match(goldHtml, /data-cup-outcome="win"/);
    assert.match(goldHtml, /<div class="forge-intro"><aside class="cup-legacy-banner"[^>]*data-cup-banner="legacy"/);
    assert.ok(goldHtml.includes(isZh(locale) ? '12 金' : '12G'));
    assert.ok(goldHtml.includes(cupText('win', locale)));
    noXP(goldHtml);

    const cardHtml = renderKilnCupMarkup(null, locale, { ...options, receipt: cardReceipt });
    const prizeName = worldCopy(isZh(locale) ? 'zh' : 'en', claim.prize) ?? claim.prize.name;
    assert.ok(cardHtml.includes(prizeName));
    assert.match(cardHtml, /data-cup-outcome="win"/);
    noXP(cardHtml);

    const forfeitHtml = renderKilnCupMarkup(null, locale, { ...options, receipt: forfeitReceipt });
    assert.match(forfeitHtml, /data-cup-outcome="forfeit"/);
    assert.ok(forfeitHtml.includes(cupText('forfeit', locale)));
    noXP(forfeitHtml);

    const text = cupReceiptText(goldReceipt, locale);
    assert.ok(text.startsWith(tableVersionLabel(KILN_CUP_DUEL, locale)));
    assert.ok(text.includes(cupText('win', locale)));
    noXP(text);
  }
});

test('static rules copy and live announcements cover the classic-only rules without XP', () => {
  for (const locale of ['en', 'zh-CN']) {
    const rules = kilnCupRulesMarkup(locale);
    for (const trick of ['nose', 'cool-rag', 'tin-lid']) assert.ok(rules.includes(cupText(trick, locale)));
    for (const cup of CUP_TYPES) assert.ok(rules.includes(cupText(cup, locale)));
    assert.ok(isZh(locale) ? rules.includes('旧版五杯玩法') : rules.includes('Classic five-cup rules'));
    assert.doesNotMatch(rules, /<img|\sid=|pantheon|XP|经验/i);
    const announcement = cupAnnouncement(playView(), locale);
    assert.ok(announcement.startsWith(tableVersionLabel(KILN_CUP_DUEL, locale)));
    noXP(announcement);
  }
});

function harness(view, receipt, locale = 'en') {
  const actions = [], sheets = [];
  const modal = { open: false };
  const options = { view, receipt, locale, modal, sheet: (...args) => sheets.push(args),
    submit: (...args) => actions.push(args), host: { kind: 'sandbox' } };
  const click = (control, dataset = {}) => handleKilnCupControl(
    { dataset: { control, ...dataset }, getAttribute: () => null, closest: () => null }, options);
  const action = (name, choice) => handleKilnCupControl({ dataset: { action: name, choice }, getAttribute: () => null }, options);
  return { actions, sheets, modal, click, action, options };
}

test('control handler submits the exact classic action tuples and gates dialogs', () => {
  const play = harness(playView());
  assert.equal(play.click('cup-rules'), true);
  assert.equal(play.sheets[0][1], cupText('title', 'en'));
  assert.ok(play.sheets[0][2].includes('Classic five-cup rules'));
  assert.equal(play.click('cup-drink'), true);
  assert.equal(play.click('cup-serve'), true);
  assert.equal(play.click('cup-trick-0', { trick: 'nose' }), true);
  assert.deepEqual(play.actions, [['mg-drink', 'self'], ['mg-drink', 'keeper'], ['mg-trick', 'nose']]);

  assert.equal(play.click('mg-forfeit'), true);
  assert.equal(play.sheets.at(-1)[0], 'cup-leave');
  play.modal.open = true;
  play.modal.dataset = { sheet: 'cup-leave' };
  assert.equal(play.click('cup-confirm-leave'), true);
  assert.deepEqual(play.actions.at(-1), ['mg-forfeit']);

  const claim = harness(kilnCupDuel.publicView(reachClaim()));
  assert.equal(claim.click('cup-claim'), true);
  assert.equal(claim.sheets.at(-1)[0], 'cup-claim');
  claim.modal.open = true;
  claim.modal.dataset = { sheet: 'cup-claim' };
  assert.equal(claim.click('cup-award'), true);
  assert.deepEqual(claim.actions.at(-1), ['mg-claim', claim.options.view.prize.id]);
  const gold = harness(kilnCupDuel.publicView(reachClaim()));
  assert.equal(gold.click('cup-gold'), true);
  assert.deepEqual(gold.actions, [['mg-claim', 'gold']]);

  const direct = harness(playView());
  assert.equal(direct.action('mg-drink', 'self'), true);
  assert.equal(direct.action('mg-trick', 'cool-rag'), true);
  assert.deepEqual(direct.actions, [['mg-drink', 'self'], ['mg-trick', 'cool-rag']]);
  assert.equal(direct.action('mg-forfeit'), true);
  assert.equal(direct.sheets.at(-1)[0], 'cup-leave');
  const directClaim = harness(kilnCupDuel.publicView(reachClaim()));
  assert.equal(directClaim.action('mg-claim', 'gold'), true);
  assert.equal(directClaim.action('mg-claim', directClaim.options.view.prize.id), true);
  assert.deepEqual(directClaim.actions, [['mg-claim', 'gold']]);
  assert.equal(directClaim.sheets.at(-1)[0], 'cup-claim');

  const blocked = harness(playView());
  assert.equal(handleKilnCupControl({ dataset: { control: 'cup-drink' }, getAttribute: () => 'true' }, blocked.options), true);
  assert.deepEqual(blocked.actions, []);
  assert.equal(play.click('not-a-control'), false);
});
