# Local 0.1.0 qualification

Run from a **clean, committed** candidate on Node.js 22+, with a pinned Chromium,
Python 3 and Info-ZIP (`unzip`):

```sh
CHROMIUM_BIN=/path/to/chromium FONTCONFIG_FILE=/path/to/fonts.conf \
  node tools/release/run-qualification.mjs --out /absolute/external/empty-directory
```

The runner refuses checkout paths (including symlink aliases) and existing
evidence. It reports G1–G6 independently, exits nonzero if any gate fails,
and writes the candidate SHA, tree, tool versions and artifact metrics to
`summary.json`. Test logs, per-run input traces, screenshots, archives and
the extracted release all stay in the evidence directory. Use a new directory
when retesting a failed candidate. Runs can take several minutes; this does
not add a long-running job to `npm test`.

The individual entry points are `verify-g2.mjs`, `tests/browser/journeys.mjs`,
`tests/browser/gestures.mjs` and `build-and-verify-g6.mjs`. Each accepts the
same `--out` flag. G3 drives the unmodified app with trusted input only;
its policy uses read-only saved progress, and CDP observes each save. G4
deliberately uses fixtures to reach difficult geometry and fault cases.
G6 uses the tracked runtime files from the exact candidate, comparing checkout
bytes to the Git blobs and to HTTP responses from the extracted archive.
A root LICENSE is included only if present.

These are **local automated** gates, not a release authorization. They do not
certify the remote mainline Pages deployment, physical standalone launch,
mobile performance (G7), device/assistive-technology checks (G8), or owner GO.
