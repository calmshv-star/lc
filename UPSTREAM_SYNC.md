# Synchronizing with immisterio/Lampac

The repository has one long-lived production branch. Upstream changes are
merged, never force-pushed over production history.

## Remotes

```bash
git remote add upstream https://github.com/immisterio/Lampac.git
git fetch --no-tags upstream main
```

`origin` points to `calmshv-star/lc`; `upstream` is fetch-only.

## Update flow

1. Run the `Upstream sync` workflow or create a branch named
   `sync/upstream-SHA` from `main`.
2. Merge the exact full SHA of `upstream/main` into that branch with
   `--no-ff`. The `.github` tree is custom-owned and is always restored from
   `main`; upstream workflows never receive repository write permissions.
3. Resolve any conflict outside `.github` manually without replacing the
   custom APN/source changes.
4. Run the public-tree guard, whitespace check, njs syntax check and .NET
   builds. The workflow dispatches `Custom CI` explicitly for the sync commit.
5. Approve and run the protected staging checks for Nginx and HLS
   master/variant/segment playback, CORS and qualities.
6. Merge the pull request into protected `main` only after all required checks
   and the owner review pass.
7. Tag the deployed commit as `custom-YYYY.MM.DD.N` and record the upstream
   SHA in the release notes.

Do not rebase published production commits. Rebase is acceptable only for an
unpublished feature branch.

The scheduled workflow is idempotent for each upstream SHA. It reuses an
existing branch/PR, merges the latest protected `main` into a reused sync
branch, and reruns CI only when that branch SHA changes. It attempts to open an
update PR only when upstream advances. Some GitHub account policies block PR
creation by the workflow token; in that case the run still validates the sync
branch and publishes a ready-to-use `Create PR` comparison link in its summary.
It never deploys directly. A conflict outside `.github` stops the workflow and
requires manual resolution.
