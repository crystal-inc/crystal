# Crystal

Crystal is a design tool: a canvas editor with components, design tokens and auto layout, and an AI agent that edits the design with you. It ships as a native macOS app; the same editor also builds for the web. The canvas is drawn by its own Rust/Skia engine.

This repository holds the editor, the rendering engine and the shared document model. The backend server is in a separate private repository.

## Status

Crystal is in active development. Expect breaking changes and missing pieces.

You can build and test the core packages from this repository alone (see [CONTRIBUTING.md](.github/CONTRIBUTING.md)). Running the full app locally needs the private server for now, so `pnpm --filter web dev`, `build`, `test` and `check-types` fail without it. Making the editor run standalone is planned.

## License

Crystal is licensed under [AGPL-3.0](LICENSE), with the additional terms below. A package with a `LICENSE` file of its own is licensed under that file instead. The Crystal name and logo are covered by [TRADEMARKS.md](.github/TRADEMARKS.md).

### Additional terms

These additional terms supplement the GNU Affero General Public License, version 3, as permitted by section 7 of that License. They apply to every part of this repository licensed under that License, and to every covered work based on it.

1. **Author attribution (section 7(b)).** You must preserve the attribution "Based on Crystal (https://crystal.design)" in the Appropriate Legal Notices displayed by any covered work.
2. **Origin of the material (section 7(c)).** You must not misrepresent the origin of this material, and modified versions of it must be marked in reasonable ways as different from the original version.
3. **Trademarks (section 7(e)).** This License grants no rights under trademark law for use of the Crystal name, logo or icons. How they may be used is described in [TRADEMARKS.md](.github/TRADEMARKS.md).

## Contributing

Bug reports, ideas and bug fixes are welcome. Report a bug or suggest an idea in an issue; a fix comes as a pull request that links its issue. We design new features ourselves, so we do not take feature pull requests. See [CONTRIBUTING.md](.github/CONTRIBUTING.md) and the [Code of Conduct](.github/CODE_OF_CONDUCT.md), and report security issues privately as described in [SECURITY.md](.github/SECURITY.md).

---

The rest of this file describes how the repository is put together.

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
pnpm native:dev:hosted
pnpm native:ios
pnpm server:dev

pnpm build
pnpm test
pnpm check-types
pnpm lint
```

Focused endpoint commands are available through their own manifests; for example `pnpm --filter native build:macos` and `pnpm --filter web test`.

To prepare the editable Performance scenes, start development with
`pnpm native:dev --bench-workspaces` or `pnpm web:dev --bench-workspaces`.
Ordinary dev startup reuses any existing benchmark files.

### Private submodules

The server workspace lives in a separate private repository, mounted as a git submodule under `.private/` and exposed at its normal workspace path by a tracked symlink. `scripts/links.manifest.sh` is the single source of truth for those links; `scripts/ensure-links.sh` creates and repairs them.

| Workspace path | Private repository | Submodule path |
| --- | --- | --- |
| `apps/server` | `crystal-inc/crystal-server` | `.private/crystal-server` |

With access, `pnpm setup:submodules --bootstrap` initializes the server, and every command works unchanged through the symlink: `pnpm --filter server test`, `pnpm server:dev`.

Without access, the submodule stays an empty gitlink stub, and **the effect is wider than that one workspace**. `scripts/ensure-links.sh` names every uninitialized submodule on stderr and then exits non-zero, and `apps/web` wires it as `predev`, `prebuild`, `pretest` and `precheck-types`. So a missing `crystal-server` makes `pnpm --filter web dev`, `build`, `test` and `check-types` fail at their `pre*` step, before the underlying command runs. `pnpm install` is no way around it, but it does not fail either: its `postinstall` runs `pnpm setup:submodules`, and when that aborts it names the uninitialized submodule with the workspace path derived from `scripts/links.manifest.sh`, then exits 0, so the install completes without that workspace. Any other setup failure — the submodule checked out, yet setup still aborted — is a real bug and surfaces as a non-zero install. Without the private server, `install` succeeds and the `pre*` guard above is what stops you: there is no supported flag to skip it. Initialize the submodule, or expect those commands to fail.

Editing a file under this path writes into the private repository, so it is a two-repo change — but **only the first commit is yours to make**:

1. Commit and push inside the submodule (see `sub_git` below).
2. Leave the pointer alone. `.githooks/pre-commit` silently unstages any staged submodule pointer bump and prints what it dropped; if the pointer was the only staged change it aborts with `nothing else was staged — aborting`, so a lone `git add .private/crystal-server && git commit` cannot succeed. That is the guard working, not your submodule commit being lost. Registering a NEW submodule is the exception: a gitlink for a path with no committed pointer is KEPT (with a notice), because a commit whose `.gitmodules` names a submodule git has no pointer for leaves every teammate with a stub that can never be initialized.
3. The pointer bump arrives on its own. Pushing the private repo's `main` dispatches to `.github/workflows/bump-server-submodule.yml`, which advances the pointer on a `submodule-bump/…` branch and opens a PR for you to merge.

`BUMP_SUBMODULE=1 git commit …` is the deliberate override when a pointer must be committed by hand.

Run git inside a submodule through the `sub_git` helper, which strips git's exported `GIT_DIR` and friends so a hook context cannot make git operate on the superproject by mistake:

```bash
source scripts/sub-git.sh
sub_git .private/crystal-server status
```

The hooks in `.githooks/` (`post-checkout`, `post-merge`, `post-rewrite`) restore the symlinks on every such event, and when a git event moves a recorded pointer **between two refs** they re-run `setup-submodules.sh --update`, re-run `pnpm sync:rules`, and warn if that submodule's `pnpm-lock.yaml` moved. A fresh clone or `git worktree add` reports an all-zero previous HEAD, so there is no pointer diff to gate on and the same setup runs unconditionally; whether it succeeds or fails the symlinks are restored, and a failure prints `this checkout is incomplete` with the `pnpm setup:submodules --bootstrap` recovery step instead of leaving dangling links behind in silence. That fresh-checkout path prompts for an ssh passphrase or host key only when stdin is a TTY — a human who just typed `git clone` can answer, while a scripted or IDE-driven checkout gets `--non-interactive` so it fails fast instead of hanging with no visible cause. The hooks never fail the checkout, and `setup-submodules.sh` refuses to detach a submodule that has local work (`NOT updating (refusing to detach)`). They do **not** detect drift on their own: a submodule left on stale contents with no git event triggers nothing, so run `pnpm setup:submodules --update` when in doubt.

The agent-rule generator (`scripts/sync-readme-rules.ts`, run by `pnpm sync:rules`) deliberately **skips** every package that resolves into a private submodule, so `apps/server/README.md` is never republished into this public repo. The exclusion is derived from `scripts/links.manifest.sh`, so another submodule would need no code change.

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
