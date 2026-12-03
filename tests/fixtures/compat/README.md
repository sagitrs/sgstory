# Historical save corpus

Each save is the raw `sgstory.run.v1` value from the `saveRun` implementation
at the full writer SHA in `manifest.json` (followed by a file newline). The
writer modules were loaded from `git archive` exports, not from this branch.
No game state or serialized definitions were patched. The two later writers
produce identical bytes for the seed-73 combat route.

To reproduce a fixture, call the writer's `createRun({ seed: initialSeed })`,
apply the recorded `actions` in order, and capture the value set by its
`saveRun`. For the S13/S14 writers, use `dispatchWithOutcome` and `commitFeedback`
and acknowledge any reveal before advancing to the next action. The unread
fixture stops before that acknowledgment. Terminal History files the returned
`lastReceipt` and clears recent results, as in the shipped UI.

The manifest's state digests were computed with the historical writer before
and after `nextAction`. The digest sorts object keys and omits art paths, so
RNG, seed type, and mechanics must match even when the reader rehydrates art.
The reader's narrower art allowlist is checked separately with negative tests.

At the audited `36877d20`, the `acab9dd8` seed-73 Rogue fixture failed with
`combat: combat definitions differ from registry`. Its startup load and
persist sequence replaced that save with Base. The same route from `1a34fa78`
and `36877d20` loaded in combat.
