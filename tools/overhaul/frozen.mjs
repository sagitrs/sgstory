import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { ERA_EVENTS } from '../../src/worlds/era-rules.js';
import { FLOOR_CARD_PACKS } from '../../src/worlds/floor-card-packs.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { pathToFileURL } from 'node:url';

// Independent per-preset fingerprints make a changed printing or ordering easy to locate.
const expected = [
  ['f21-0', '19252ed3ec98bb903da259dff37a4d573fe2dc5ffecbcbdb39097af3c28556e7'],
  ['f21-1', 'cd82325889f67fbfc210e0a3c7accf767532fee5b892d6bde93dd59541c81f98'],
  ['f21-2', '85341bebbff97d5af096bbca4e3d40a2246f661832bae7c4b9e95bbb71577688'],
  ['f21-3', '8c997c683b5069b331acf0810c05defc8e5b3b880845f7ea141801d7bd28d98a'],
  ['f21-4', '3bf0dd52064462047323a181a4ad195e640b17193a0ae74685eb300bd4904c1d'],
  ['f21-5', 'd262ee8675c34e195c2d99e388d37770cbd197bb45c12d3e66d26416bee7ccb0'],
  ['f22-1', 'b636504f578d6e1bb2e1aadc8c1a16f6e226dff1e3d7b7978a9ab52607e41149'],
  ['f22-2', 'b4be781f1b9bd4daa19549b7ab5b6e59c74cdf7850d2427574a62ee3b9ddac2d'],
  ['f22-3', '5b7ca12fc2daedfab4eaffe823cb37fa7d066caca7cdc5508b5d45b7c272c0d5'],
  ['f22-4', '7f84c63b41195bc419eac21849a832a843e5c9f084857e54831052f244e687bb'],
  ['f22-5', '968a270c219d98d2fbc67b63eafd910114cbf593dc58a8968dfc24d3ea9a3fca'],
  ['kiln:year0', '99d651fdc3eeb2c1313fd423d5a812a41acf916ec5cea9e0115663af688d58a4'],
  ['kiln:year10', '62e28935b49013feb2f0c5a1a7a581fc58b61a57ad56e39c8339949a19ce0138'],
  ['kiln:year20', 'e878a6990ca0e5e762b78706f30119a9b738f0beddfb5dd3aec389ce360fd2ab'],
  ['kiln:rebel1', '430c8e4b902874cce973d653c656321637e6e54e9b0db2537aac5cada5605462'],
  ['kiln:rebel2', '8f14ae2e35cdb0ec90e0f46bc0710a6b58914cd2a55d6035ac99613b6d2d0261'],
  ['act2:f24', 'db71abc24e9efddc6ef3b609da2ab6d04c4c5a20f3ecfcb7ba14813ab0a0b9d9'],
  ['act2:f25', 'ead919cf764dbe63d4ce22e495bed0e24bc2079e8ca85055ab20b1fb726748bd'],
  ['act2:f26', '895b2e0786a8dffc5d39a250c360a5d687a4c408175bd7365fbd6d16affd55e2'],
  ['act3:f27', 'd85692bf5456c9f179d5093a9a9957aac96fefa80685ac96cd11ba08e2c466aa'],
  ['act3:f28', '3f62470ef5691330637d0b04e2be1ffac51217d34531482f55636d3d11d85184'],
  ['act3:f29', '525851890e0763918e858218fd2ff0b35b1f207e7eebd8478bee29f09977cee7'],
];

export function checkFrozen() {
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const floors = [...ACT2_FLOORS, ...ACT3_FLOORS];
  assert.equal(sha(readFileSync(new URL('../../tests/fixtures/floor-packs/w50-oracle.json', import.meta.url))),
    '77c0a989d558478be8c5b87eb22f586922c1fb89d2af96aedf98798555036d62');
  assert.equal(sha(JSON.stringify([FLOOR_CARD_PACKS.map(p => [p.id, p.eventCards.map(e => e.sourceId)]),
    floors.map(p => [p.id, p.events.map(e => e.id)])])), '6281775f58bc81ce3f4f5be1c1ff39bbd77c3962fc7bcd150c7c150ff3228e1a');
  assert.equal(sha(JSON.stringify(FLOOR_PRESETS.map(p => [p.id, p.printingIds]))),
    '8922cbd19479ba016459d2744a2d9329f6096205b33f0a6f19427e4fbd01df01');
  assert.equal(sha(JSON.stringify([ERA_EVENTS, ...floors.map(p => [p.id, p.events])])),
    '3a377981f33c8198dee2166a7af8a20b721887ad1b71708567c0681f11b8363c');
  assert.equal(FLOOR_PRESETS.length, 22);
  assert.deepEqual(FLOOR_PRESETS.map(({ id, printingIds }) => [id, sha(JSON.stringify(printingIds))]), expected);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkFrozen();
  console.log('Verified 4 frozen hashes and 22 ordered floor presets.');
}
