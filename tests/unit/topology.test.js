import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRng } from '../../src/engine/rng.js';
import { generateTopology, getReachableNodeIds, validateTopology } from '../../src/engine/topology.js';
import { floor20Base } from '../../src/worlds/floor20-base.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { quickPack } from '../helpers.js';

test('Floor 20 is a one-node full mesh, with no self edges', () => {
  const graph = generateTopology(floor20Base);
  assert.deepEqual(graph.rows, [['portal-f21']]);
  assert.deepEqual(graph.edges, []);
  assert.deepEqual(getReachableNodeIds(graph, null), ['portal-f21']);
  assert.deepEqual(getReachableNodeIds(graph, 'portal-f21'), []);
  assert.deepEqual(getReachableNodeIds(graph, null, ['portal-f21']), []);
});

test('generic full mesh has all ordered pairs between distinct nodes', () => {
  const nodes = ['a', 'b', 'c'].map((id, i) => ({ id, name: id, type: 'portal', toFloor: i + 22 }));
  const graph = generateTopology({ floor: 10, topology: { type: 'full-mesh', nodes } });
  assert.equal(graph.edges.length, 6);
  for (const node of nodes) {
    assert.deepEqual(getReachableNodeIds(graph, node.id), nodes.filter(n => n !== node).map(n => n.id));
  }
  graph.edges.pop();
  assert.throws(() => validateTopology(graph), /incomplete full mesh/);
});

test('F21 diamond is a seeded 7-row, 14-node forward lattice with no dead ends', () => {
  const generate = seed => generateTopology(floor21Kiln, createRng(seed));
  const graph = generate(597);
  assert.deepEqual(graph, generate(597));
  assert.notDeepEqual(graph, generate(768));
  assert.deepEqual(graph.rows.map(r => r.length), [1, 2, 3, 3, 2, 2, 1]);
  assert.equal(graph.nodes.length, 14);
  assert.equal(graph.nodes[0].type, 'blessing');
  assert.equal(graph.nodes.at(-1).type, 'boss');
  let reachable = graph.rows[0];
  for (let row = 1; row < 7; row++) {
    reachable = [...new Set(reachable.flatMap(id => getReachableNodeIds(graph, id)))];
    assert.deepEqual(reachable.sort(), [...graph.rows[row]].sort());
  }
  for (const { from, to } of graph.edges) {
    const nodes = [from, to].map(id => graph.nodes.find(node => node.id === id));
    assert.equal(nodes[0].row + 1, nodes[1].row);
  }
  assert.deepEqual(getReachableNodeIds(graph, graph.rows[0][0], [graph.rows[1][1]]), [graph.rows[1][0]]);
  assert.throws(() => getReachableNodeIds(graph, 'absent'), /unknown current node/);
});

test('diamond respects a later pack’s row blueprint and restricted slots', () => {
  const pack = quickPack(22);
  pack.topology.slots.combat = ['twin-clinkers'];
  const graph = generateTopology(pack);
  assert.equal(graph.nodes.find(node => node.id === graph.rows[4][0]).type, 'elite');
  assert.ok(graph.nodes.filter(node => node.type === 'combat').every(node => node.contentId === 'twin-clinkers'));
});

test('topology validation rejects cycles, skipped rows, dangling/duplicate edges and disconnected nodes', () => {
  const corrupt = (change, err) => {
    const graph = generateTopology(floor21Kiln);
    change(graph);
    assert.throws(() => validateTopology(graph), err);
  };
  corrupt(g => g.edges.push({ from: g.rows[1][0], to: g.rows[0][0] }), /strictly forward/);
  corrupt(g => g.edges.push({ from: g.rows[0][0], to: g.rows[2][0] }), /strictly forward/);
  corrupt(g => g.edges.push({ from: 'absent', to: g.rows[1][0] }), /dangling/);
  corrupt(g => g.edges.push(g.edges[0]), /duplicate edge/);
  corrupt(g => g.edges.push({ from: g.rows[2][0], to: g.rows[3][2] }), /adjacent/);
  corrupt(g => g.nodes[1].id = g.nodes[0].id, /duplicate node ID/);
  corrupt(g => g.nodes.pop(), /exactly 14/);
  corrupt(g => g.edges = g.edges.filter(edge => edge.to !== g.rows[1][0]), /unreachable from Row 0/);
  corrupt(g => g.edges = g.edges.filter(edge => edge.from !== g.rows[5][0]), /cannot reach Row 6/);
});
