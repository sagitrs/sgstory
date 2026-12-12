# sgstory

## Legacy 0.0.x

The legacy `0.0.x` line is preserved read-only on the `archive/0.0.x-pre-0.1.0` branch (`7f9ef4ea`) and on `0.0.1-alpha`. History and Issue context remain available there; `main` no longer carries the old sources, docs, tests, build scripts, or vendored assets.

## 0.1.0

`0.1.0` is a mobile-first, card-driven tower climber for the Web, built with native JavaScript ES modules. It uses Slay the Spire combat rules and supports both drag-to-target and tap-to-select play. Work is tracked in Issue [#2080](https://github.com/sagitrs/sgstory/issues/2080).

## Reproduce the 0.3.0 checks

Use Node.js 22+ and set `CHROMIUM_BIN` to full Chrome 144 for native
back/forward cache tests. Set `FONTCONFIG_FILE` to a config with Noto CJK.
Run the performance check on an idle host. Keep output outside the checkout.

```sh
npm test
node tools/overhaul/frozen.mjs
node tools/overhaul/run.mjs --gate --seeds=0..199 --jobs=warrior,rogue --retries=2 --out=/tmp/sgstory-gate
node tools/ci/run-daily.mjs --out /tmp/sgstory-daily --dry-run
node tests/browser/arc-inspector.mjs --out /tmp/sgstory-inspector
node tests/browser/arc-story.mjs --out /tmp/sgstory-audit
node tests/browser/arc-save.mjs --out /tmp/sgstory-audit
```

Both arc-story and arc-save run their core checks without arguments.
Use `--out` for captures and JSON reports. Split either suite with zero-based
`--shard=i/n` and separate output directories per worker. Run every index
from 0 through n−1. The performance comparison stays together on shard 0.

## Directory layout

```
src/engine/   Pure game engine (headless; no DOM or browser imports)
src/worlds/   World/floor content and data (headless; no DOM or browser imports)
src/ui/       Browser-facing rendering and input layer
tests/        Node test-runner suites
```

Strict headless separation: `src/engine/` and `src/worlds/` have zero DOM or browser imports, so the simulation can run unmodified under Node.js.

## Play SGStory 0.3.0-dev

Run `npm start` (Node.js 22+) and open <http://127.0.0.1:4173>.
The homepage opens [Story](./worlds.html#start). With an empty Story slot,
choose Warrior or Rogue to start Fight 1 on F21. Advanced lets you enter a
seed. Opening the page alone leaves the slot empty. [Direct entry](./worlds.html)
also resumes an unfinished expedition or a pending decision.

New runs use worlds/9. Follow the route through F21–F29, build your deck and
choose between delivery and a duel. Delivery requires the material and two
victory seals. Build before earning the second seal. Guard spends one energy
for four block. Pause keeps your hand and expedition intact, including when
you visit camp. Check the recall preview before confirming a return, since
earnings can be lost.

Older worlds/1–8 campaigns resume under their existing rules. Continue through
the old writer until a safe camp transition permits an upgrade. To start over,
use the confirmed replacement in Story Settings. Sandbox and Tavern keep
separate saves. Use the same browser and origin to find your campaign again.

[F20 · Ashen Crossroads](./worlds.html#camp) is a seven-building
camp with four upgrade buildings, the Outfitter’s Lodge, a Story Portal (Tower
and Echo), and the [Sandbox](./custom.html#sandbox) for Custom Expedition and
Card Lab. Browse recent expedition receipts in Returns.

- Change your Traveler’s appearance at the Outfitter’s Lodge or under
  Appearance in Settings. The change is immediate and shared by Story and
  Sandbox on this browser and origin. It never changes your job or save.
  To switch Story jobs, bring your registered Traveler back to F20 with no
  open commission, then review and confirm the switch at the Lodge.

- Register a Story traveler in the Tower or Echo section. [Opening Story directly](./worlds.html)
  resumes an unfinished leg; visiting camp while upstairs does not recall the
  traveler. Use Story Settings to recall and settle the leg.
- Custom Expedition needs no Story traveler. Use or combine floor presets, then
  edit the **Encounter Pool** to choose who you meet. You only need one Normal and
  one Boss for an 11-stop run; without events, the event stops are Quiet passages.
  Shared printings count as one face. Your endpoint sets the freight sold at the
  shop, even when the boss comes from a different floor.
- **Starting job** selects Warrior or Rogue without Story unlocks. **Mix job
  cards** is off by default. Turn it on to choose which jobs supply ordinary
  draft and shop cards, and whether to include local/world cards from the
  selected Encounter Pool. It doesn't change your starter deck, encounters,
  or endpoint contract.
- The separate **Card Lab** drawer controls what cards you test: Cadence, Verdict,
  and Margins. Turn it off to test native enemy curses. Opening samples put
  three test cards in your first hand; optional Curse stress adds a combat-only
  challenge. With mixing off, Lab replaces the draft and shop card pools;
  with mixing on, selected Lab cards join the mixed pool. Neither changes
  starters or explicit event rewards. Copy a playtest summary from Settings → Lab Summary; nothing is
  uploaded.
  Suspend from Settings to resume later, or finish or confirm abandonment
  to return to F20 with a receipt. Replacing the Custom save requires confirmation.

The read-only Run Encounter Pool lists your choices without revealing the deal
or unopened doors, and shows active mix settings. New runs save as `custom/3`
unless mixing is enabled (`custom/4`); existing `custom/1`–`custom/3` runs can
still be resumed. Story (`sgstory.worlds.v1`) and Custom
(`sgstory.custom.v1`) have separate saves; Custom never changes Story progress,
camp gold, or the Vault.

## Resume an older save

Open [Classic](./classic.html) for a Floors 20–23 save (`sgstory.run.v1`), or
[Kiln](./kiln.html) for a Kiln contract (`sgstory.kiln.v1`). Use the same browser
profile and origin where you played. These archive clients do not convert saves
to Story or Custom.

### Classic: Floors 20–23

With Node.js 22 or newer, run `npm start` and open <http://127.0.0.1:4173>.
Use `npm start -- --port 8080` or set `PORT` to change the port.
Drag a card upward onto a target, or select it and tap its highlighted target.
Reachable map nodes can also be tapped directly. The browser saves the current
run and completed run receipts locally. Enter the portal at Ashen Crossroads
(Floor 20), then climb through Cinder Kiln, Glass Marsh, and Starlit Spire.
Defeat the Celestial Arbiter to return to Floor 20 and save a Victory receipt
in Run History.

Choose the 80-HP Warrior (Strength, Vulnerable, Guard) or the 70-HP Rogue
(Poison, multi-hit, Weak) at the Floor 20 portal. Tap a class card to compare
its starter deck. As you climb, build around Class cards and utility unique to
each World. Each three-card battle draft offers one of
each origin plus a seeded coin flip for the third; boss drafts are all Rare.
Shops stock three Class cards and three cards from the current World.
Origin badges identify which pool a card came from.

Cards come in five types: Attack, Skill, Power, Status, and Curse. The four
rarity tiers are Common, Uncommon, Rare, and Special; starter cards have their
own Starter label. The unified, read-only Card & Relic Inspector shows your
deck, relics, and combat piles without exposing Draw-pile order. Portrait
layouts give the stage and card tray different amounts of room depending on
the phase. Action outcomes summarize what changed, show a reveal when needed,
and remain available in Recent results. The initial art batch covers 18 of 107
entries with bespoke WebP artwork; the rest use crisp SVG fallbacks.

### Settings and local saves

Use the gear to choose a language, retry the same seed, abandon to Base, start
a New run with an optional seed, or view Run History. The available actions
depend on the current phase. Run History records completed Warrior and Rogue
runs. Saves are local to this browser and origin, not synced across devices.
If another tab saves first, reload before continuing. If a save cannot be
loaded, the game keeps it until you start a replacement run. Earlier snapshots
from before the two classes are not supported.

`0.1.0` is an **online-first Web/PWA**. It provides a web app manifest for
standalone launch on supported browsers, but has no service worker or offline
app shell. A loaded session can keep playing and saving locally when the
connection drops; cold offline launch or reload is not guaranteed.

### Deterministic replay and Balance Arena

A run's seed and ordered actions can be replayed by the headless engine. Use
the Balance Arena CLI to compare deterministic bot runs and inspect their
outcomes, including crashes and softlocks:

```sh
npm run balance -- --seeds 50 --heroes warrior,rogue --bots all
```

## Tests

Requires Node.js 22 or newer. There are zero runtime and development dependencies.

```sh
npm test
```

The suite simulates the full climb with 50 deterministic seeds per class.
Equivalent direct invocation:

```sh
node --test "tests/**/*.test.js"
```
