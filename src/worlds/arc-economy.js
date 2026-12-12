import { deepFreeze } from '../engine/types.js';

export const ARC_ECONOMY = deepFreeze({
  normal: [14, 18], smith: 25, freight: [30, 25, 30],
  energy: 1, block: 4, required: 2, rows: [5, 7, 9],
});
