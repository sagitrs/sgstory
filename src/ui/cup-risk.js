import { PANTHEON_PAIRS } from '../engine/pantheon-cup-duel.js';
import { deepFreeze } from '../engine/types.js';

const orders = [
  [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
];

function delta(values, slot, mode) {
  const drink = values[slot];
  switch (mode) {
    case 'self': return drink;
    case 'dionysus': return values[(slot + 1) % 3] + values[(slot + 2) % 3];
    case 'cupid': return drink - Math.max(0, drink);
    case 'ares': return 0;
  }
}

function countBusts(menu, cups, takes, mode, tipsy, max) {
  if (menu.length !== 3 || !Array.isArray(cups) || cups.length !== 3 ||
      !Number.isInteger(tipsy) || !Number.isInteger(max) ||
      !Array.isArray(takes) || !takes.length || new Set(takes).size !== takes.length) return null;
  for (const slot of takes) {
    if (!['0', '1', '2'].includes(slot)) return null;
  }

  let consensus = null;
  nextOrder: for (const order of orders) {
    const values = [];
    for (let i = 0; i < 3; i++) {
      const cup = cups[i];
      if (cup?.slot !== i) return null;
      const { id, value } = menu[order[i]];
      if (cup.id !== null && cup.id !== id) continue nextOrder;
      switch (cup.mark) {
        case 'base': values.push(value); break;
        case 'double': values.push(value * 2); break;
        case 'moon': values.push(-3); break;
        default: return null;
      }
      if (cup.value !== (cup.id === null ? null : values[i])) continue nextOrder;
    }

    // Toll is already in tipsy. Keeper choices and keeper-only trials cannot change it.
    let count = 0;
    for (const take of takes) {
      if (Math.max(0, tipsy + delta(values, Number(take), mode)) >= max) count++;
    }
    if (consensus !== null && consensus !== count) return null;
    consensus = count;
  }
  return consensus;
}

// Project only current public fields. The engine resolves Seal priority and includes Fog in min.
export function cupRisk({ phase, playerTipsy, playerMaxTipsy, keeperTipsy, hand, tray, cups, choices, finisher }) {
  const mode = finisher ?? 'self';
  const menu = PANTHEON_PAIRS.filter(({ id }) => tray?.includes(id)).map(({ id, value }) => ({ id, value }));
  const active = (phase === 'play' && finisher === null) ||
    (phase === 'pick' && ['dionysus', 'cupid', 'ares'].includes(finisher));
  const bustCount = active && tray?.length === 3
    ? countBusts(menu, cups, choices?.['mg-cup-take'], mode, playerTipsy, playerMaxTipsy)
    : null;
  return deepFreeze({
    toKO: { player: Math.max(0, playerMaxTipsy - playerTipsy), keeper: Math.max(0, 15 - keeperTipsy) },
    hand: hand.map(({ slot, min, why }) => ({ slot, need: Math.max(0, min - playerTipsy), why })),
    menu, bustCount, mode,
  });
}
