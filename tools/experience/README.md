# Pages release runbook

Use one release owner, protected main, a required reviewer and a main-only deployment rule on the github-pages environment. Block other publishers. Dispatch only from main. Require a signed, verified commit on main with a successful push run of test.yml. Use a new dispatch for each step. No GitHub Release is involved.

## Before switching

1. Back up all six live HTML pages, the manifest, worker if present, every legacy runtime resource and all known deployed IDs with hashes. Compare the served bytes against the live Phase A main export below (Pages run 49172596736). Rehearse restoration. Stop on a mismatch, missing permissions, missing archives or a competing publisher.
2. In an authorized window switch Settings → Pages → Source to GitHub Actions before a merge could overwrite the legacy site. Disable branch publishing. Confirm the old site is still reachable and has no C4 version.json. Legacy source pages have no active update probe.
3. Dispatch pages.yml with phase stage, commit A, both expected_current_build_id and history_index_sha256 set to initial, include_legacy_snapshot checked and both optional IDs blank. Check the archive before approving deployment. This first stage sets the root to A and retains the live Phase A src and assets, including lazy modules.
4. For every later run leave the legacy box clear. Supply history_artifact_run_id from the latest successful Pages run and expected_current_build_id and history_index_sha256 from its independently signed current and retainSha256. Compare the summary with your archive before approval. Stage B with its signed commit and no target. The root must stay on A. Verify B online, cold-load A's lazy resources and compare the root, worker and manifest to A.
5. Dispatch promote with B's commit, target_build_id equal to the complete staged B ID, and the **stage** run's history inputs. This verifies B online again before flipping the aliases. Check B, cold and warm paths, saves, and all prior immutable URLs. Record the Pages deployment ID, URL, workflow run, hashes and results. Inspect the deploy-pages log for the numeric ID when the status lookup fails or omits the ID and the report falls back to the commit SHA.

If a deployment occurred but the run failed, freeze further dispatches. Reconcile the actual deployment and its archive before resuming. A failed verification is a release blocker.

## Local rehearsal

Run in Bash from the repository root on Linux x64 with Node 22.22.1, jq, full Git history and clean tracked sources. Use a separate empty output and report for each step. Keep metadata beside the site.

```bash
set -euo pipefail
echo 'd3947048416a1e4e56028af21e8d2819a683685487e7572b7053dec247c854c8  tools/experience/package-lock.json' | sha256sum -c -
npm ci --prefix tools/experience --ignore-scripts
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

For compiled rollback choose promote, the prior compatible signed commit and retained ID, and the latest archive, digest and live current. Verify save compatibility first. Keep B and every earlier closure. For emergency source recovery freeze dispatches and restore Pages Source to Deploy from a branch → main / (root). Verify the zero-install source pages, saves and existing worker clients. Source mode has no compiled updates or offline guarantee.

## Archive and pins

Sign and store each pages-history and pages-deployment bundle outside Actions before expiration. Retain the site, sibling site.meta including append-only retain.json and compiler graphs, reports and deployment evidence. Only site goes to Pages. Never silently garbage-collect. Block at 850 MB and plan migration preserving old URLs before the 1 GB hard limit. If an artifact expires, stop and restore from the signed archive or reconstruct and compare every hash and live immutable byte before a reviewed recovery. Never bootstrap over history.

| Action | Tag | Commit |
| --- | --- | --- |
| actions/checkout | v7.0.1 | 3d3c42e5aac5ba805825da76410c181273ba90b1 |
| actions/setup-node | v7.2.0 | 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce |
| actions/configure-pages | v6.0.0 | 45bfe0192ca1faeb007ade9deae92b16b8254a0d |
| actions/upload-pages-artifact | v5.0.0 | fc324d3547104276b827a68afc52ff2a11cc49c9 |
| actions/deploy-pages | v5.0.1 | 368f82528645a54fb793d4d04e342629a3f51346 |
| actions/upload-artifact | v7.0.2 | cf430e030ddbb5b0abf93d22962f4752f3646cd9 |
| actions/download-artifact | v8.0.2 | 9000827ccba6bdab643e8b6fd33ac0654aef8333 |
