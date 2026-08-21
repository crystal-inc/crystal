# Crystal

Crystal is a pnpm/Turborepo monorepo for a design product with profiles, workspaces, onboarding, settings, navigation, and an editor. It has independent web, native Tauri, and server applications.

## Client architecture

```text
apps/web ──────── browser-only ClientHost ────────┐
                                                   │
packages/client/product ─ shared product + contracts
                                                   │
apps/native ───── Tauri-only ClientHost ──────────┘
       └─ src-tauri/ Rust commands and Apple integration
```

`packages/client/product` contains the shared product, including profiles, workspaces, editor, settings, onboarding, navigation, product state, and shared features. `packages/client/ui-kit` contains reusable presentation primitives. Each endpoint is an independent composition root: it installs a `ClientHost` before rendering `ProductApp`.

`ClientHost` is the platform-neutral boundary for navigation, file saves, renderer transport, and viewport policy. `apps/web` supplies browser adapters; `apps/native` supplies Tauri adapters. This keeps Tauri JavaScript dependencies and imports in `apps/native`, while product code stays free of runtime platform detection such as `isTauri` or `__TAURI__`.

The client resolver has two host-specific suffixes:

| Host | Resolution order |
| --- | --- |
| web | `.web` → shared |
| Tauri (macOS and iOS) | `.tauri` → shared |

Other filenames are ordinary source files. The composition root chooses the host; there is no platform environment variable or runtime guess. The native JavaScript frontend is identical for macOS and iOS, while the Tauri CLI and Rust target choose the operating system.

## Applications

| Application | Responsibility |
| --- | --- |
| [apps/web](apps/web/README.md) | Browser composition root and browser-only host adapters. |
| [apps/native](apps/native/README.md) | Tauri composition root for macOS and iOS. |
| [apps/server](apps/server/README.md) | Independently deployed Fastify/oRPC server. Lives in the private `crystal-server` submodule; `apps/server` is a symlink into `.private/crystal-server`. |

## Development

```bash
corepack enable
pnpm setup:submodules --bootstrap

pnpm web:dev
pnpm native:dev
pnpm native:ios
pnpm server:dev

pnpm build
pnpm test
pnpm check-types
pnpm lint
```

Focused endpoint commands are available through their own manifests; for example `pnpm --filter native build:macos` and `pnpm --filter web test`.

### Private submodules

Private repositories are mounted as git submodules under `.private/` and exposed at normal workspace paths by tracked symlinks. `scripts/links.manifest.sh` is the single source of truth for these links; `scripts/ensure-links.sh` creates and repairs them.

| Workspace path | Package | Private repository | Submodule path | Pointer workflow |
| --- | --- | --- | --- | --- |
| `apps/server` | `server` | `crystal-inc/crystal-server` | `.private/crystal-server` | `.github/workflows/bump-server-submodule.yml` |
| `packages/ai` | `@repo/ai` | `crystal-inc/crystal-ai` | `.private/crystal-ai` | `.github/workflows/bump-ai-submodule.yml` |
| `packages/ai-mcp` | `@repo/ai-mcp` | `crystal-inc/crystal-ai` | `.private/crystal-ai` | `.github/workflows/bump-ai-submodule.yml` |

The AI entries are workspace wiring only: the product and endpoint applications do not import or host their runtime. With access, `pnpm setup:submodules --bootstrap` initializes both direct submodules without following their back-links recursively. Commands then work unchanged through the symlinks, for example `pnpm --filter server test`, `pnpm server:dev`, `pnpm --filter @repo/ai test`, and `pnpm --filter @repo/ai-mcp test`.

Without access, each unavailable submodule stays an empty gitlink stub, and **the effect is wider than that workspace**. `scripts/ensure-links.sh` names every uninitialized submodule on stderr and exits non-zero; `apps/web` wires it as `predev`, `prebuild`, `pretest`, and `precheck-types`. A missing `crystal-server` or `crystal-ai` therefore stops those web commands before their underlying task runs. `pnpm install` reports inaccessible submodules but completes; any other setup failure with the relevant submodule already checked out remains a real non-zero error. There is no supported skip flag and private workspace files must not be recreated in this repository.

Editing a mounted path writes into its private repository, so it is a two-repo change — but **only the private-repository commit is yours to make**:

1. Commit and push inside the owning submodule (see `sub_git` below).
2. Leave the pointer alone. `.githooks/pre-commit` silently unstages staged submodule pointer bumps and aborts when a bump was the only staged change. Registering a NEW submodule is the exception because `.gitmodules` without a gitlink would be unusable.
3. Let the matching automation advance the pointer: `crystal-server/main` dispatches `.github/workflows/bump-server-submodule.yml`, while `crystal-ai/main` dispatches `.github/workflows/bump-ai-submodule.yml`. Each opens its own `submodule-bump/…` PR.

`BUMP_SUBMODULE=1 git commit …` is the deliberate override when a pointer must be committed by hand.

Run git inside a submodule through the `sub_git` helper, which strips git's exported `GIT_DIR` and friends so a hook context cannot make git operate on the superproject by mistake:

```bash
source scripts/sub-git.sh
sub_git .private/crystal-server status
sub_git .private/crystal-ai status
```

The hooks in `.githooks/` (`post-checkout`, `post-merge`, `post-rewrite`) restore the symlinks on every such event, and when a git event moves a recorded pointer **between two refs** they re-run `setup-submodules.sh --update`, re-run `pnpm sync:rules`, and warn if that submodule's `pnpm-lock.yaml` moved. A fresh clone or `git worktree add` reports an all-zero previous HEAD, so there is no pointer diff to gate on and the same setup runs unconditionally; whether it succeeds or fails the symlinks are restored, and a failure prints `this checkout is incomplete` with the `pnpm setup:submodules --bootstrap` recovery step instead of leaving dangling links behind in silence. That fresh-checkout path prompts for an ssh passphrase or host key only when stdin is a TTY — a human who just typed `git clone` can answer, while a scripted or IDE-driven checkout gets `--non-interactive` so it fails fast instead of hanging with no visible cause. The hooks never fail the checkout, and `setup-submodules.sh` refuses to detach a submodule that has local work (`NOT updating (refusing to detach)`). They do **not** detect drift on their own: a submodule left on stale contents with no git event triggers nothing, so run `pnpm setup:submodules --update` when in doubt.

The agent-rule generator (`scripts/sync-readme-rules.ts`, run by `pnpm sync:rules`) deliberately **skips** every package that resolves into a private submodule, so private READMEs under `apps/server`, `packages/ai`, and `packages/ai-mcp` are never republished into this public repo. The exclusion is derived from `scripts/links.manifest.sh`, so another submodule would need no code change.

## Key packages

| Package | Responsibility |
| --- | --- |
| [@repo/product](packages/client/product) | Shared client product and host contracts. |
| [@repo/ui-kit](packages/client/ui-kit/README.md) | Shared visual primitives. |
| [@repo/engine](packages/engine/README.md) | Scene-graph and domain operations. |
| [@repo/workspace](packages/workspace/README.md) | Workspace document, persistence, and undo. |
| [@repo/renderer](packages/renderer/README.md) | Canvas interactions and render-core orchestration. |
| [@repo/render-core](packages/render-core/README.md) | Rust/Skia render core. |

## Rules

- Applications compose packages; packages do not import an application.
- Platform-only dependencies belong to their endpoint application.
- Use `ClientHost` for equivalent capabilities; use `.web` or `.tauri` only when host-specific behavior or presentation is required.
- Keep Rust specific to the Tauri app under `apps/native/src-tauri`.
