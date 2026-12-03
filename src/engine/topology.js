import { createRng } from './rng.js';
import { array, check, id, integer, member, NODE_TYPES, shape, string, unique,
  validateDiamondRows, validateOptionalArt } from './types.js';

const adjacent = (a, b, rows) =>
  Math.abs(2 * a.column - rows[a.row].length - (2 * b.column - rows[b.row].length)) <= 2;

export function generateTopology(pack, rng = createRng(pack.floor)) {
  const { floor, topology: blueprint } = pack;
  const topologyType = blueprint.type;
  let nodes;
  let rows;
  let edges;
  if (topologyType === 'full-mesh') {
    nodes = blueprint.nodes.map((node, column) => ({ ...node, row: 0, column }));
    rows = [nodes.map(node => node.id)];
    edges = nodes.flatMap(from => nodes.filter(to => to !== from).map(to => ({ from: from.id, to: to.id })));
  } else if (topologyType === 'diamond-dag') {
    const { enemies, events } = pack.pools;
    const pools = { combat: enemies.normal, elite: enemies.elite, boss: enemies.boss, event: events };
    const bags = {};
    nodes = [];
    rows = blueprint.rows.map((row, r) => row.map((type, column) => {
      const node = { id: `f${floor}-r${r}-n${column}`, row: r, column, type };
      if (Object.hasOwn(pools, type)) {
        if (!bags[type]?.length) {
          const slotIds = blueprint.slots?.[type] ?? pools[type].map(item => item.id);
          bags[type] = rng.shuffle(slotIds);
        }
        node.contentId = bags[type].pop();
      }
      nodes.push(node);
      return node.id;
    }));
    edges = nodes.flatMap(from => nodes
      .filter(to => to.row === from.row + 1 && adjacent(from, to, rows))
      .map(to => ({ from: from.id, to: to.id })));
  } else {
    throw new TypeError(`Unknown topology type: ${topologyType}`);
  }
  return validateTopology({ topologyType, floor, rows, nodes, edges });
}

function traverse(start, links) {
  const seen = new Set([start]);
  const pending = [start];
  while (pending.length) {
    for (const next of links.get(pending.pop())) {
      if (!seen.has(next)) {
        seen.add(next);
        pending.push(next);
      }
    }
  }
  return seen;
}

export function validateTopology(graph) {
  shape(graph, ['topologyType', 'floor', 'rows', 'nodes', 'edges'], [], 'topology');
  const { topologyType, floor, rows, nodes, edges } = graph;
  member(topologyType, ['diamond-dag', 'full-mesh'], 'topology.type');
  integer(floor, 'topology.floor', 1);
  const diamond = topologyType === 'diamond-dag';
  array(nodes, 'topology.nodes', diamond ? 14 : 1, diamond ? 14 : Infinity);
  array(rows, 'topology.rows', diamond ? 7 : 1, diamond ? 7 : 1);
  const byId = new Map();
  for (const node of nodes) {
    shape(node, ['id', 'row', 'column', 'type'], ['name', 'toFloor', 'contentId', 'art'], 'topology.node');
    validateOptionalArt(node, 'topology.node');
    id(node.id, 'topology.node.id');
    check(!byId.has(node.id), 'topology.nodes', `duplicate node ID ${node.id}`);
    byId.set(node.id, node);
    member(node.type, Object.values(NODE_TYPES), 'topology.node.type');
    integer(node.row, 'topology.node.row', 0, rows.length - 1);
    integer(node.column, 'topology.node.column');
    if (Object.hasOwn(node, 'name')) string(node.name, 'topology.node.name');
    if (node.type === 'portal') integer(node.toFloor, 'topology.portal.toFloor', 1);
    else check(!Object.hasOwn(node, 'toFloor'), 'topology.node', 'only portal nodes have a destination floor');
    if (Object.hasOwn(node, 'contentId')) id(node.contentId, 'topology.node.contentId');
  }
  const rowTypes = rows.map((row, r) => {
    array(row, `topology.rows[${r}]`, 1);
    return row.map((nodeId, column) => {
      const node = byId.get(nodeId);
      check(node?.row === r && node.column === column, 'topology.rows', `invalid row membership for ${nodeId}`);
      return node.type;
    });
  });
  check(rows.flat().length === nodes.length, 'topology.rows', 'every node must appear exactly once');
  if (diamond) validateDiamondRows(rowTypes, 'topology.rows');

  const forward = new Map(nodes.map(node => [node.id, new Set()]));
  const backward = new Map(nodes.map(node => [node.id, new Set()]));
  array(edges, 'topology.edges');
  for (const edge of edges) {
    shape(edge, ['from', 'to'], [], 'topology.edge');
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    check(from && to, 'topology.edge', 'dangling edge');
    check(from !== to, 'topology.edge', 'self edge');
    check(!forward.get(from.id).has(to.id), 'topology.edge', 'duplicate edge');
    if (diamond) {
      // A strict increase by one row proves acyclicity.
      check(to.row === from.row + 1, 'topology.edge', 'edges must go strictly forward by one row');
      check(adjacent(from, to, rows), 'topology.edge', 'nodes must be adjacent');
    }
    forward.get(from.id).add(to.id);
    backward.get(to.id).add(from.id);
  }
  if (diamond) {
    check(traverse(rows[0][0], forward).size === nodes.length, 'topology.edges', 'unreachable from Row 0');
    check(traverse(rows[6][0], backward).size === nodes.length, 'topology.edges', 'cannot reach Row 6');
  } else {
    check(edges.length === nodes.length * (nodes.length - 1), 'topology.edges', 'incomplete full mesh');
  }
  return graph;
}

export function getReachableNodeIds(graph, currentNodeId, visitedNodeIds = []) {
  const visited = new Set(visitedNodeIds);
  if (currentNodeId == null) {
    return (graph.topologyType === 'diamond-dag' ? graph.rows[0] : graph.nodes.map(node => node.id))
      .filter(nodeId => !visited.has(nodeId));
  }
  check(graph.nodes.some(node => node.id === currentNodeId), 'topology', `unknown current node ${currentNodeId}`);
  const candidates = graph.edges.filter(edge => edge.from === currentNodeId).map(edge => edge.to);
  unique(candidates, 'reachable nodes');
  return candidates.filter(nodeId => !visited.has(nodeId));
}
