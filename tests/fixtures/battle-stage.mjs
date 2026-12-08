import assert from 'node:assert/strict';
import { createCustomRun, customReachable, dispatchCustom } from '../../src/engine/custom-run.js';
import { customCodec } from '../../src/ui/custom-storage.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { ACT2_FLOORS, ACT2_FACTIONS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS, ACT3_FACTIONS } from '../../src/worlds/tower-act3.js';

export const sizes = [[350, 740], [360, 640], [390, 844]];
export const locales = ['en', 'zh-CN'];
export const seed = 124;
const [runner] = floor21Kiln.pools.enemies.normal[0].enemies;
const two = ACT2_FLOORS[0].fights.normal[2];
const three = ACT3_FLOORS[0].fights;
const formations = [
  { floor: 21, world: 'kiln', name: { en: 'Cinder Kiln', 'zh-CN': '余烬窑' }, art: floor21Kiln.theme.art, enemies: [runner] },
  { floor: 24, world: 'marsh', name: { en: two.name, 'zh-CN': two.nameZh }, art: ACT2_FLOORS[0].art, enemies: two.enemies },
  { floor: 27, world: 'kiln', name: { en: three.boss.name, 'zh-CN': three.boss.nameZh }, art: ACT3_FLOORS[0].art,
    enemies: [...three.boss.enemies, ...three.normal[2].enemies] },
];
const factions = { ...ACT2_FACTIONS, ...ACT3_FACTIONS };
export const stageCase = (locale, foes, cards) => ({ locale, cards, seed, formation: formations[foes - 1], factions });

// Production comparison: identical sandbox seed, Floor Pack and node, with no
// fixture substitution for either the scene or its art.
export function comparison() {
  const pair = ['warrior', 'rogue'].map(heroId => {
    const run = createCustomRun({ seed, heroId, packIds: ['f21-3'], runId: `battle-stage-${heroId}` });
    const pick = customReachable(run).find(n => n.type === 'normal');
    const state = dispatchCustom(run, ['node', pick.r, pick.col]);
    const formation = state.scene.combat.enemies.map(foe => foe.definition.id);
    return { heroId, seed: state.seed, formation, bytes: customCodec.encode(state) };
  });
  assert.deepEqual(pair[0].formation, pair[1].formation);
  return pair;
}

// Execute in an isolated browser document. A controlled opening draw and
// formation stress the view without introducing a production save/engine seam.
export async function mountStageFixture({ locale: lang, cards, seed, formation, factions, motion, pace }) {
  const load = path => import(new URL(`/src/${path}.js`, location.origin));
  const [stage, view, worlds, ink, game, rng, effects, heroes, input, targeting, fx, impact, era, copy] = await Promise.all([
    load('ui/battle-stage-view'), load('ui/viewmodel'), load('ui/worlds-view'), load('ui/i18n'), load('engine/combat'),
    load('engine/rng'), load('engine/effects'), load('worlds/heroes'), load('ui/interaction'), load('ui/overlay-arrow'),
    load('ui/combat-impact-view'), load('ui/combat-impact'), load('ui/worlds-era-view'), load('ui/worlds-copy'),
  ]);
  const art = motion && await load('ui/battle-standees');
  const locale = lang === 'zh-CN' ? 'zh' : lang;
  const t = ink.translator(locale);
  document.documentElement.lang = lang;
  const styles = ['main', 'worlds', 'battle-stage'].map(name => `<link rel="stylesheet" href="/src/ui/styles/${name}.css">`).join('');
  document.head.innerHTML = `${motion ? '<base href="/">' : ''}<meta name="viewport" content="width=device-width,initial-scale=1">${styles}`;
  document.body.innerHTML = `<div id="game" class="worlds" data-tower data-world="${formation.world}">
    <div class="bands" data-band="combat"></div><dialog></dialog></div>`;
  const root = document.querySelector('#game'), bands = root.querySelector('.bands'), modal = root.querySelector('dialog');
  const arrow = targeting.mountTargetingArrow(root), fxLayer = fx.mountCombatImpact(root, { getPace: () => pace });
  const hero = heroes.getHeroClass('warrior');
  const defs = [...hero.starterCards, ...hero.classCards];
  const deck = Array.from({ length: cards }, (_, i) => ({ id: `card-${i + 1}`,
    cardId: ['strike', 'defend', 'cleave', 'brace', 'shield-bash'][i % 5], upgraded: false }));
  let combat = game.startCombat({ deck, cards: defs, encounter: formation,
    player: { hp: hero.maxHp, maxHp: hero.maxHp, drawPerTurn: cards, maxEnergy: 3 }, rng: rng.createRng(seed).serialize() });
  combat.hand.sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
  if (motion) {
    for (const enemy of combat.enemies) {
      enemy.definition.intents = [{ name: 'Strike', 'zh-CN': '攻击', type: 'attack', effects: [{ type: 'attack', amount: 5 }] }];
      enemy.intentIndex = 0;
    }
    if (motion === 'blocked') combat.enemies[0].block = 20;
    if (motion === 'fallen') combat.enemies[0].hp = 1;
  } else if (formation.enemies.length === 3) {
    combat.enemies[0].statuses = { ...combat.enemies[0].statuses, doom: 24, strength: 1, weak: 2, vulnerable: 2, frail: 1 };
    combat.enemies[0].hp = 24;
  }
  if (formation.enemies.length === 1) {
    const def = combat.enemies[0].definition;
    def.intents.unshift({ name: 'Twin Rush', 'zh-CN': '双冲', type: 'attack', effects: [{ type: 'attack', amount: 7, hits: 2 }] });
    combat.enemies[0].intentIndex = 0;
  }
  combat.player.energy = formation.enemies.length === 2 ? 5 : 3;
  const actor = (raw, def) => ({ ...raw, ...view.artSlot('combat', def), statuses: view.statusesOf(raw, locale),
    name: def.nameZh && locale === 'zh' ? def.nameZh : ink.worldCopy(locale, def) });
  let vm, page = 0;
  function render() {
    arrow.hide();
    const enemies = combat.enemies.filter(e => e.hp > 0).map(e => {
      const plain = actor(e, e.definition);
      const rite = e.definition.intents[e.intentIndex].effects.some(effect => effect.status === 'morning-rite');
      return { ...plain, faction: e.definition.faction, intent: rite ? { icon: 'buff', name: 'Morning Rite',
        compact: locale === 'zh' ? '☀ 晨仪 1' : '☀ Morning Rite 1' } : view.enemyIntentView(e, combat.player, [], defs, locale), rite };
    });
    vm = { phase: 'combat', locale, floor: formation.floor, handDensity: 'normal',
      player: actor(combat.player, hero), enemies, battle: { name: formation.name[lang], turn: combat.turn, ...view.artSlot('portal', formation) },
      piles: ['drawPile', 'discardPile', 'exhaustPile'].map(id => ({ id, name: ink.label(locale, 'pile', id), count: combat[id].length })),
      cards: combat.hand.map(instance => {
        const def = effects.getCardDefinition(combat, instance);
        const legalTargets = def.targetMode === 'single-enemy' ? enemies.map(enemy => enemy.id) : ['player'];
        return { ...view.cardView(def, instance.id, defs, locale), legalTargets,
          playable: (def.cost ?? Infinity) <= combat.player.energy, explicitTarget: true };
      }) };
    const cueMap = new Map(enemies.map(e => {
      const faction = factions[e.faction], doom = e.statuses.find(s => s.id === 'doom')?.amount ?? 0;
      return [e.id, { morningRite: e.rite, faction: faction && { ...faction, name: faction.name[lang],
        path: 'M4 4h16l-3 15-5-4-5 4Z M12 6v6' },
        doom: doom ? { doom, width: Math.min(doom, e.hp) / e.maxHp * 100, executes: doom >= e.hp } : undefined }];
    }));
    bands.innerHTML = stage.battleStage(vm, { job: 'warrior', page,
      hud: worlds.worldsHud({ ...combat.player, gold: 43, items: [] }, vm, copy.worldsTranslator(locale)),
      action: worlds.button('hamlet-recall', locale === 'zh' ? '召回' : 'Recall'),
      narrative: locale === 'zh' ? '旅人踏入古老的战场。' : 'The Traveler steps into the old arena.',
      cues: { enemies: cueMap } });
    stage.mountBattleTiles(bands, vm);
    if (art) art.syncTravelerStandees(bands, 'male');
  }
  const show = (title, body) => {
    modal.innerHTML = '<h2></h2><p></p><form method="dialog"><button>OK</button></form>';
    modal.querySelector('h2').textContent = title;
    modal.querySelector('p').textContent = body;
    modal.showModal();
  };
  let selected;
  function paint(gesture) {
    if (motion && gesture.mode === 'dragging' && !bands.querySelector('[data-stage-aiming]')) fxLayer.clear();
    const card = vm.cards.find(c => c.id === (gesture.mode === 'dragging' ? gesture.cardId : gesture.selectedId));
    selected = gesture.mode === 'idle' ? card : null;
    const activeId = gesture.activeId;
    const trace = card && activeId && effects.previewCardPlay(combat, card.id, activeId);
    const quote = trace?.playable && (() => {
      const formatted = view.formatPreview(trace, locale);
      return { lineText: formatted.summary, targetDeltas: Object.fromEntries(trace.targets.map(foe =>
        [foe.id, { ...foe, badgeText: formatted.targets[foe.id] }])) };
    })();
    const drops = input.dropStates(gesture, vm);
    let target, origin;
    for (const node of bands.querySelectorAll('.actor')) {
      const id = node.dataset.targetId;
      node.dataset.dropState = drops[id] ?? 'idle';
      if (id === activeId) target = node;
      era.paintDelta(node, quote?.targetDeltas[id]);
    }
    for (const node of bands.querySelectorAll('[data-card-id]')) {
      const match = card?.id === node.dataset.cardId;
      node.setAttribute('aria-pressed', String(match));
      node.dataset.cardState = match ? 'selected' : 'idle';
      if (match) origin = node;
    }
    stage.paintBattleForecast(bands, { card, preview: quote, details: selected, armed: gesture.armed });
    stage.aimBattleStage(bands, arrow, gesture, origin, target, quote);
  }
  function commit(action, redraw = true) {
    const before = { phase: 'combat', combat }, old = fxLayer.capture(action.cardInstanceId);
    combat = action.type === 'END_TURN' ? game.endTurn(combat) : game.playCard(combat, action.cardInstanceId, action.targetId);
    if (combat === before.combat) return;
    if (redraw) render();
    else {
      // Retire decoded art as a real redraw would, without requesting the replacement art.
      for (const { visual } of old.actors.values()) {
        if (visual?.art.localName === 'img') visual.art.remove();
      }
    }
    fxLayer.play(impact.deriveCombatImpact(before, { phase: 'combat', combat }, { action }), old, t, action.targetId);
    root.dataset.released = 'true';
  }
  const binding = input.bindInteraction(root, {
    getContext: () => vm, onChange: paint,
    onInspectActor: id => show('Inspect actor', [vm.player, ...vm.enemies].find(e => e.id === id).name),
    onAction({ cardInstanceId, targetId }) {
      commit({ type: 'PLAY_CARD', cardInstanceId, targetId });
    },
  });
  bands.addEventListener('click', event => {
    const id = event.target.closest('[data-control]')?.dataset.control;
    if (id === 'next' || id === 'prev') { binding.clear(); page += id === 'next' ? 1 : -1; render(); }
    if (id === 'details' && selected) show('Card details', selected.name);
    if (motion && id === 'end-turn') { binding.clear(); commit({ type: 'END_TURN' }); }
  });
  if (motion) window.stageFixture = { commit };
  render();
  await Promise.all([...document.querySelectorAll('link')].map(link => link.sheet ? null : new Promise((resolve, reject) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', reject, { once: true });
  })));
  await document.fonts.ready;
  await Promise.all([...document.images].filter(image => !motion || !image.hidden).map(image => image.decode()));
}
