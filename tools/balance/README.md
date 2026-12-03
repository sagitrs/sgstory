# Multi-AI Balance Testing Arena

Run on Node 22; no installation, network, or GPU needed.

```sh
npm run balance -- --seeds 20
node tools/balance/run.mjs --seeds 10 --start-seed 90 --heroes rogue --bots novice,search
node tools/balance/run.mjs --seeds 10 --bots archetypes --format json --out /tmp/sgstory/arena.json
```

Seeds are consecutive and shared across eligible hero/bot pairs. The roster
contains Novice, Warrior Strength and Guard, Rogue Poison and Tempo, and Turn
Search. Use `--help` for options. The report separates crashes and action-budget
softlocks from defeats. Elapsed time is the only nondeterministic episode field.

## Add a bot

A bot exports `{ id, name, description, heroIds, chooseAction(state, ctx) }`.
Register it in the roster in `run.mjs` to expose it on the CLI, or pass it to
`runEpisode` directly. Return a synchronous engine action; return `null` when
stuck. Treat the engine state and `ctx.cardDefinitions` (a map by card ID) as
read-only. Use `ctx.seed`, `ctx.heroId`, and the per-episode `ctx.memory` to
maintain reproducible private state. The runner handles embark and return.
Terminal HP, floor, and deck refer to the dungeon snapshot *before* the return
resets the run; `returnedToBase` records successful return. The action limit
bounds the dungeon loop; the automatic return is counted separately in
`actionsTaken`.

Turn Search explores a beam of up to 12 distinct continuations over actual
engine card transitions. It grades stopping points with exact end-turn
resolution and estimates future value from the resulting HP, enemy threats,
poison, scaling statuses and card resources. It stops planning at newly
revealed draws and otherwise reuses the checked action suffix within that
turn. This is a bounded heuristic search, not a guarantee of optimal play.
Shops and rewards use live deck features, while each archetype favors a
different draft and play profile.

## Read the diagnostics

- **Matrix:** reach counts include all attempts; elapsed includes the runner
  and bot. Turns count observed player turns. HP minima are sampled at engine
  action boundaries.
- **Cards:** offer counts are reward/shop slots per visit, not visits
  re-counted on each purchase. Picks include event and Altar grants, but only
  reward/shop acquisitions count toward pick rate. Plays include temporary cards;
  deck inclusion is binary per episode. Special, Status, and Curse cards are
  reported separately without draft balance flags.
  Deltas compare completed runs to that hero's completed-run baseline.
  OP thresholds are +12 percentage points (12 final decks and 12% pick rate)
  or +25 points (8 final decks). Traps trigger at −12 points (12 decks),
  at most 3% pick rate (20 offers), or at most 0.15 plays per final deck
  containing the card (10 decks).
- **Encounters:** HP drain is the nonnegative net change from entry to end.
  Flags need at least five completed fights and use different thresholds
  for normal fights, elites and bosses.
- **Adoption:** averages are winning decks only; Class and World shares exclude
  starters and non-draft cards and use copies, not unique IDs.

These are triage heuristics, not causal estimates. Hero/bot strategies, routing,
and access to later floors all influence the samples. Compare matrices on the
same seeds and check sample size before changing a card or fight.
