import { deepFreeze } from './types.js';
import { appendEntry, boundary, checkDeparture, groupsFor, initialRoot, inspectArcSnapshot, need,
  prepareAppend, readBase, receiptHash, snapshotOf } from './arc-journal-v2.js';

export { arcPageKey, baseKey, pageKey, inspectArcSnapshot, listArcRefs } from './arc-journal-v2.js';

export function makeArcJournal(api) {
  const boundaries = new WeakMap();
  function issue(root, state, receipts = [], pages = []) {
    const snapshot = snapshotOf(root);
    const verified = Object.freeze({});
    boundaries.set(verified, { root, state, snapshot });
    return deepFreeze({ verified, state, receipts, snapshot, pages });
  }

  function create(root) {
    const state = root.schema === 'worlds/10'
      ? api.createArc(root.init, { rules: root.rules, startCup: root.startCup })
      : api.createArc(root.init);
    return boundary(state, root, 0);
  }

  function begin(input, options) {
    const root = initialRoot(input, options);
    return issue(root, create(root));
  }

  function replay(root, read, before) {
    const groups = groupsFor(root, read);
    let state = before ?? create(root);
    for (const entries of groups) for (const entry of entries) {
      if (root.schema === 'worlds/10') checkDeparture(state, entry.command);
      const result = api.stepArc(state, entry.command);
      need(receiptHash(result.receipts) === entry.receiptDigest, 'receipt mismatch');
      state = boundary(result.state, root, entry.revision);
    }
    return state;
  }

  function restore(snapshot, read) {
    const root = inspectArcSnapshot(snapshot);
    const before = root.base ? replay(readBase(root, read), read) : undefined;
    return issue(root, replay(root, read, before));
  }

  function append(verified, input, record) {
    need(boundaries.has(verified), 'unverified boundary');
    const before = boundaries.get(verified);
    const pending = prepareAppend(before, input);
    // Preserve the original state identity for withArcMemory, including at cutover.
    const result = api.stepArc(before.state, pending.command, record);
    const next = appendEntry(pending, result.receipts);
    return issue(next, boundary(result.state, next, next.revision), result.receipts, pending.pages);
  }

  return Object.freeze({ begin, restore, append });
}
