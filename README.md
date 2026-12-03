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

## Tests

Requires Node.js 22 or newer. There are zero runtime and development dependencies.

```sh
npm test
```

Equivalent direct invocation:

```sh
node --test "tests/**/*.test.js"
```
