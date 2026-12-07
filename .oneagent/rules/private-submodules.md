---
name: 'Private submodules'
description: 'Working in apps/server and other private submodules: links, setup, two-repo commits and the sub_git helper'
globs: 'apps/server/**, .private/**, .gitmodules, scripts/*submodule*, scripts/*links*'
applyTo: 'apps/server/**, .private/**, .gitmodules, scripts/*submodule*, scripts/*links*'
paths:
  - "apps/server/**"
  - ".private/**"
  - ".gitmodules"
  - "scripts/*submodule*"
  - "scripts/*links*"
---

# Private submodules

| Workspace path | Private repository | Submodule path |
|---|---|---|
| `apps/server` | `crystal-inc/crystal-server` | `.private/crystal-server` |

`apps/server` is a tracked symlink into the submodule, so it is an ordinary working path (`pnpm --filter server test`, `pnpm server:dev`). `scripts/links.manifest.sh` is the single source of truth for the links; `scripts/ensure-links.sh` creates and repairs them; `pnpm setup:submodules --bootstrap` initializes a checkout. A README inside a submodule is read in place and never generated into a rule here.

**A missing submodule.** Without access, the slot stays an empty gitlink. `pnpm install` still completes (its `postinstall` names the missing submodule and exits 0), but `apps/web`'s `predev` / `prebuild` / `pretest` / `precheck-types` run `ensure-links.sh` and fail. There is no supported skip flag. Never work around a missing submodule by recreating its files in `crystal` — say the submodule is missing and stop.

**Editing under a submodule path is a two-repo change.**

1. Commit (and push, when asked) inside the submodule through `sub_git`, which strips git's exported `GIT_DIR` and friends so a hook context cannot redirect git to the superproject:

   ```bash
   source scripts/sub-git.sh
   sub_git .private/crystal-server status
   ```

2. Do NOT stage the pointer. `.githooks/pre-commit` unstages a pointer bump (and aborts with `nothing else was staged — aborting` when it was the only change); `BUMP_SUBMODULE=1 git commit …` is the deliberate override. Registering a new submodule is the one case the hook keeps staged.
3. The bump arrives on its own: pushing the private repo's `main` runs `.github/workflows/bump-server-submodule.yml`, which opens a `submodule-bump/…` PR.

**Hooks.** `post-checkout`, `post-merge` and `post-rewrite` restore the symlinks; when a git event moves a recorded pointer they re-run `setup-submodules.sh --update` and `pnpm sync:rules`, and warn if that submodule's `pnpm-lock.yaml` moved. A fresh clone or `git worktree add` runs setup unconditionally (interactive only on a TTY) and never fails the checkout — a failure prints `this checkout is incomplete`. `setup-submodules.sh` refuses to detach a submodule carrying local work, and nothing detects a submodule left on stale contents without a git event.
