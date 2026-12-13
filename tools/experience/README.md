# Pages release runbook

Use one release owner, protected main, a required reviewer and a main-only deployment rule on the github-pages environment. Block other publishers. Dispatch only from main. Require a signed, verified commit on main with a successful push run of test.yml. Start a fresh dispatch for a retry. Re-running an existing attempt is blocked. No GitHub Release is involved.

## Before switching

1. Back up all six live HTML pages, the manifest, worker if present, every legacy runtime resource and all known deployed IDs with hashes. Compare the served bytes against the live Phase A main export below (Pages run 49172596736). Rehearse restoration. Stop on a mismatch, missing permissions, missing archives or a competing publisher.
2. In an authorized window switch Settings → Pages → Source to GitHub Actions before a merge could overwrite the legacy site. Disable branch publishing. Confirm the old site is still reachable and has no C4 version.json. Legacy source pages have no active update probe.
3. Confirm the environment rules before enabling automatic releases. Review the archive and compare the summary against your signed records before each deployment approval.

## Automatic releases and one-click dispatch

A successful **test** push run on protected main triggers `pages.yml` via `workflow_run` with no inputs. The workflow checks the tested SHA for main ancestry, a valid signature and a successful latest push run of `test.yml`. For a manual release, choose **Pages release → Run workflow** on main and leave `rollback_build_id` blank. This `workflow_dispatch` selects the main SHA at dispatch time. Environment approvals still apply.

- **First deployment** requires no published history and HTTP 404 for live `version.json`. It archives the Phase A runtime from the commit below and publishes A directly.
- **Later releases** audit the latest successful published archive across both triggers. If the current build already matches the selected commit, the run reports a successful no-op without installing dependencies or deploying. Future runs skip these archive-free no-ops.
- **Stage and promote** happen in one run. Staging adds immutable B while A stays current. After verifying live A and B, promotion selects B from the staged archive without rebuilding. Each deployment gets up to four live checks, with 21 seconds between attempts. Check cold and warm loads, saves and older immutable URLs. Record deployment IDs, URLs, workflow run, hashes and results. If the status lookup falls back to the commit SHA, find the numeric ID in the deploy-pages log.

If a deployment may have occurred before failure, disable the Pages workflow and reconcile live bytes with the archive before resuming. The resolver blocks newer partial publishes and missing or expired history from a successful deployment. A fresh dispatch cannot bypass these checks.

## Local rehearsal

Run in Bash from the repository root on Linux x64 with Node 22.22.1, jq, full Git history and clean tracked sources. Use a separate empty output and report for each step. Keep metadata beside the site.

```bash
set -euo pipefail
echo 'd3947048416a1e4e56028af21e8d2819a683685487e7572b7053dec247c854c8  tools/experience/package-lock.json' | sha256sum -c -
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy npm ci --prefix tools/experience --ignore-scripts
D=$(mktemp -d)
mkdir "$D/empty" "$D/legacy"
git archive 6f556a8e7f7e915f91d8dcd21c3c2da411babde1 src assets | tar -x -C "$D/legacy"
P=tools/experience/publish.mjs
node "$P" stage --commit "$(git rev-parse HEAD)" --keep "$D/empty" --legacy-snapshot "$D/legacy" \
  --expected-current initial --history-index-sha256 initial --out "$D/A" --report "$D/A.json"
A=$(jq -r .current "$D/A.json")

# B_SOURCE points to another clean checkout of the approved B commit.
C=$(git -C "$B_SOURCE" rev-parse HEAD)
node "$P" stage --commit "$C" --source "$B_SOURCE" --keep "$D/A" --expected-current "$A" \
  --history-index-sha256 "$(jq -r .retainSha256 "$D/A.json")" --out "$D/AB" --report "$D/AB.json"
B=$(jq -r .buildId "$D/AB.json")
node tools/experience/audit.mjs --root "$D/AB" --all --prefix / --prefix /sgstory/ --report "$D/audit.json"
# After the stage deployment, BASE is the Pages URL including its mount.
node "$P" verify-live --base-url "$BASE" --expected-current "$A" --staged-build-id "$B" --manifest "$D/audit.json"
node "$P" promote --staged "$D/AB" --expected-current "$A" --target-build-id "$B" \
  --history-index-sha256 "$(jq -r .retainSha256 "$D/AB.json")" --out "$D/B" --report "$D/B.json"
node "$P" promote --staged "$D/B" --expected-current "$B" --target-build-id "$A" \
  --history-index-sha256 "$(jq -r .retainSha256 "$D/B.json")" --out "$D/back" --report "$D/back.json"
```

To inspect the underlying build and composition independently, use fresh destinations.

```bash
node tools/experience/build.mjs --source "$B_SOURCE" --commit "$C" --out "$D/raw"
node tools/experience/compose.mjs --keep "$D/A" --next "$D/raw" --current "$A" --out "$D/check"
node tools/experience/audit.mjs --root "$D/check" --all --prefix / --prefix /sgstory/
```

## Freshness and rollback

Audit checks/00.json through checks/63.json against version.json locally. Online, sample only the current pair, starting at twice floor(UTC seconds / 20) modulo 64. Try its neighbor on failure, then retry once next slot within 30 seconds. Require HTTP 200, Date within the request ±2 seconds, Age 0, final X-Cache MISS, no HIT, stale, Warning or redirect. Root alone cannot prove freshness. Test two networks, same-slot contention, warm A during the B switch, next slot, path reuse and no worker. Stop on stale results or unreliable evidence. A failed gate requires requalification before rollout.

**Compiled rollback** requires one input. Check save compatibility and copy the full retained build ID (40 lowercase hex characters, a hyphen and 64 lowercase hex characters) from the latest published archive. Run **Pages release** on main with that ID in `rollback_build_id`. The workflow verifies the retained commit's signature, main ancestry and green push CI even if current main CI is broken. It skips staging, verifies the live target and promotes the retained bytes while preserving later builds. Missing history, an unknown ID or the already-current ID blocks rollback.

**Emergency source recovery** requires stopping automatic releases too. Disable the Pages workflow, stop pending deployments and confirm no deployment is active. Preserve all archives and restore Pages Source to Deploy from a branch → main / (root). Verify the zero-install source pages, saves and existing worker clients. Source mode has no compiled updates or offline guarantee. Reconcile compiled history and live state before re-enabling automation.

## Archive and pins

Sign and store each pages-history and pages-deployment bundle, including the corresponding -stage artifacts, outside Actions before expiration. Retain the site, sibling site.meta including append-only retain.json and compiler graphs, reports and deployment evidence. Only site goes to Pages. Never silently garbage-collect. Block at 850 MB and plan migration preserving old URLs before the 1 GB hard limit. If an artifact expires, stop and restore from the signed archive or reconstruct and compare every hash and live immutable byte before a reviewed recovery. Never bootstrap over history.

| Action | Tag | Commit |
| --- | --- | --- |
| actions/checkout | v7.0.1 | 3d3c42e5aac5ba805825da76410c181273ba90b1 |
| actions/setup-node | v7.2.0 | 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce |
| actions/configure-pages | v6.0.0 | 45bfe0192ca1faeb007ade9deae92b16b8254a0d |
| actions/upload-pages-artifact | v5.0.0 | fc324d3547104276b827a68afc52ff2a11cc49c9 |
| actions/deploy-pages | v5.0.1 | 368f82528645a54fb793d4d04e342629a3f51346 |
| actions/upload-artifact | v7.0.2 | cf430e030ddbb5b0abf93d22962f4752f3646cd9 |
| actions/download-artifact | v8.0.2 | 9000827ccba6bdab643e8b6fd33ac0654aef8333 |
