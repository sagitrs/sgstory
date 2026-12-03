# sgstory

## Legacy 0.0.x

The legacy `0.0.x` line is preserved read-only on the `archive/0.0.x-pre-0.1.0` branch (`7f9ef4ea`) and on `0.0.1-alpha`. History and Issue context remain available there; `main` no longer carries the old sources, docs, tests, build scripts, or vendored assets.

## 0.1.0

`0.1.0` is a clean-slate rebuild: a mobile-portrait, pure modern JavaScript (ES modules) Web/PWA card-driven tower-climber covering Floors 20–23. It uses a unified drag-to-target interaction kernel that stays click-compatible, and strict Slay the Spire combat rules. Work is tracked in Issue [#2080](https://github.com/sagitrs/sgstory/issues/2080).

## Directory layout

```
src/engine/   Pure game engine (headless; no DOM or browser imports)
src/worlds/   World/floor content and data (headless; no DOM or browser imports)
src/ui/       Browser-facing rendering and input layer
tests/        Node test-runner suites
```

Strict headless separation: `src/engine/` and `src/worlds/` have zero DOM or browser imports, so the simulation can run unmodified under Node.js.

## Play Floors 20–23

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

Earlier development snapshots from before the two classes do not resume.
Completed Warrior and Rogue runs appear with their class in Run History.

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
