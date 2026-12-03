import { deepFreeze } from '../engine/types.js';

export const floor20Base = deepFreeze({
  id: 'floor20-base',
  floor: 20,
  name: 'Ashen Crossroads',
  subtitle: 'A quiet vault beneath the tower',
  theme: {
    palette: { background: '#1d2028', surface: '#353945', accent: '#e6ac64', text: '#f2e5d4' },
    icon: 'portal',
    art: './assets/art/worlds/f20-base.webp',
  },
  topology: {
    type: 'full-mesh',
    nodes: [{ id: 'portal-f21', type: 'portal', name: 'Portal to Floor 21', toFloor: 21 }],
  },
});

export default floor20Base;
