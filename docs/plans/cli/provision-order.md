# A saveable provision order (#2068)

A traveller needs to see the **total** for a supply purchase before spending coins,
and may change their mind or leave the terminal before paying. See the shop purchase
and no-charge refusal in [books#570](https://github.com/sagitrs/sgstory-books/issues/570)
and visible cost before commitment in [books#597](https://github.com/sagitrs/sgstory-books/issues/597).
The [provision counter](../../../src/cli/examples/provision-order.mjs) is a small
engine-side playable example of that need, not an implementation of the book's shop.

**Fixture rules (house rule, not SRD):** the counter has two ration packs at three
coins per pack; the traveller has six coins and no packs. These amounts let one
player request the whole shelf, lose availability, and still buy a smaller order.
A quote is not a reservation. Letting the next traveller go first sells them one
pack; cancelling the player's own order does not undo that independent sale.

| At the prompt | Saved `state.order` | Normal input and effect | Guarded input |
|---|---|---|---|
| Counter, nothing bought | `null` | `1` starts an order, no charge | None |
| Choose quantity | `{"step":"quantity"}` | `1` or `2` selects that many available packs for review; no charge | `-1` discards order |
| Review quote | `{"step":"review","quantity":n}` | `1` checks current stock and pays the quoted total; when offered, `2` lets the other traveller buy first and leaves the quote pending | `-1` discards order |
| Receipt, packs bought | `null` | None; stock, coins and packed quantity reflect one sale | None |

The order is game state, **not a scene history or a saved call stack**. Each row
is a synchronous waiting point. Only payment debits coins and delivers the
player's packs, in the same accepted action that clears the order. A paid
state with a pending order is invalid. A pending quote for more packs than now
remain is *valid data*: it can be loaded, but payment refuses with `CONDITION`.
The player can cancel, start a new order, and choose the remaining pack.

Use the existing [v2 contract](interface-v2.md):

- Each accepted action, including cancellation or yielding, advances the saved
  envelope's `revision` once. A refusal changes neither state, revision, RNG,
  log nor waiting boundary. No second progress counter is needed.
- For a delayed choice in a live Session, pass the **boundary from the displayed
  frame** to `choose(id, boundary)`. A successful action or load invalidates it,
  even if the new quote offers the same choice ID or has the same saved revision.
  A boundary is process-local, not a persistent request ID. Plain numbered stdin
  selects from the current prompt; it does not carry a revision tag.
- `0` remains read-only navigation; on an action page it returns `NAV_NO_PARENT`.
  Cancelling is an accepted game action, not navigation, undo or load.
- Only use ordinary `save` at the prompt; there is no entry point for suspending
  half a payment. Loading a pre-payment save restores that branch, not a global
  purchase history. No changes to the envelope, interface or existing game versions.

## Try it in two processes

From the repository root:

```sh
node src/cli/main.mjs --game src/cli/examples/provision-order.mjs --seed 42 --save-dir "$HOME/tmp/sgstory-provisions"
```

Enter `1`, `2`, `save quote`, `quit`. Start the same command again and enter
`load quote`. The prompt offers **Pay 6 coins**. Enter `2` to let another
traveller buy first, then `1` to attempt payment: the two-pack order is no
longer fillable. `status` should show six coins and zero packed.
Enter `-1`, then `1`, `1`, `1` to order and pay for the remaining pack.
The receipt should show three coins and one packed on `status`.

The registered [unit cases](../../../tests/cli/unit/provision-order.test.mjs)
check complete records on refusal, old inputs on a newly selected or restored
quote, malformed checkpoints and atomic settlement. The registered
[player cases](../../../tests/cli/e2e/provision-order.test.mjs) use ordinary
stdin/stdout, including save/quit/new process/load at quantity, valid and
invalidated review, cancelled counter and paid receipt. Run with:

```sh
node tests/cli/check-ci.mjs
node tests/cli/run-unit.mjs
node tests/cli/run-e2e.mjs
```
