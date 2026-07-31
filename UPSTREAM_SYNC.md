# Synchronizing with immisterio/Lampac

The repository has one long-lived production branch. Upstream changes are
merged, never force-pushed over production history.

## Remotes

```bash
git remote add upstream https://github.com/immisterio/Lampac.git
git fetch upstream main --tags
```

`origin` points to `calmshv-star/lc`; `upstream` is fetch-only.

## Update flow

1. Run the `Upstream sync` workflow or create a branch named
   `sync/upstream-YYYYMMDD-SHA` from `main`.
2. Merge `upstream/main` into that branch with `--no-ff`.
3. Resolve conflicts without replacing the custom APN/source changes.
4. Run the public-tree guard, .NET builds, Nginx syntax check and staging HLS
   tests.
5. Merge the pull request into `main` only after the staging server passes.
6. Tag the deployed commit as `custom-YYYY.MM.DD.N` and record the upstream
   SHA in the release notes.

Do not rebase published production commits. Rebase is acceptable only for an
unpublished feature branch.

The scheduled workflow opens an update PR when upstream advances. A conflict
stops the workflow and requires manual resolution; it never deploys directly.
