# History rewrite

On 2026-11-27 the repository history from 2026-11-08 onward was rewritten to
remove files that should never have been committed. Commits after that date
have new hashes, so `sourceCommit` in `release.json` and `workspace/schema-5.json`
(`fb96bb468f46d715b8927ec60e8d1642c7b068a6`) is no longer on any branch.

Its rewritten equivalent is `435454e3c181864569a6c807a728140633802316`
(Merge pull request #332). The two commits differ only by the removed
`docs/analytics-*` files. Every tree listed in `sourceTrees` and the
`.private/crystal-server` gitlink (`3496a6fb09a29946bdaaa25d3776892aa0638ddf`)
are identical in both, so the recorded provenance still holds for the rewritten
commit.

`release.json` is left unchanged because it must match the release's `build.json`.
