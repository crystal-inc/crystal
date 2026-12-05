# Project Instructions

Design tool — monorepo with pnpm workspaces + Turborepo.

## Architecture

Four layers with dependency inversion:

```
apps/web · apps/native  — composition roots: install a ClientHost, render ProductApp
    └── @repo/product         — the editor: React UI + Zustand stores (orchestrator)
            └── @repo/renderer      — render-core host, interactions, chrome projection
                    └── @repo/engine      — pure TypeScript domain model (no UI framework, no state management)
```

`@repo/engine` has no framework dependencies: it uses data-structure libraries (`yjs`, ProseMirror, `zod`, `rbush`, …) but never React, Zustand or a platform API. `@repo/renderer` never imports Zustand — all state flows through the `CanvasStateProvider` interface, and `@repo/product` provides the adapter bridging its stores to it.

The spine is supported by packages it depends on, each with its own rule (see Package Documentation): `@repo/workspace` (Y.Docs, pages, Tokens, undo, persistence), `@repo/crystal-format` (the `.crystal` text format), `@repo/document-ops` (the compact document model), `@repo/design-render` (rendering a design outside the canvas), `@repo/render-core` (the Rust/Skia rasterizer), `@repo/ui-kit`, `@repo/paint`, `@repo/shared`, `@repo/api-contracts` and `@repo/web-capture`.

**The applications are endpoints, not the UI.** `apps/web` is a handful of files; `apps/native` adds little beyond its native render-host transport (`src/host/`). Both own browser- or Tauri-specific navigation, file saving, renderer transport and viewport policy, and nothing else. Essentially all product code — features, stores, hooks, compounds, templates — lives in `@repo/product` and is shared by both. When a change sounds like "the editor does X", it belongs in `@repo/product`; reach for an app only when the behaviour genuinely differs per platform, and then through `ClientHost` or a `.web` / `.tauri` suffixed module.

## Private submodules

The server workspace lives in a separate private repository, mounted as a git submodule under `.private/` and exposed at its normal workspace path by a tracked symlink. `scripts/links.manifest.sh` is the single source of truth for those links; `scripts/ensure-links.sh` creates and repairs them.

| Workspace path | Private repository | Submodule path |
|---|---|---|
| `apps/server` | `crystal-inc/crystal-server` | `.private/crystal-server` |

`apps/server` is an ordinary working path — everything resolves through the symlink, so `pnpm --filter server test` and `pnpm server:dev` are unchanged. `pnpm setup:submodules --bootstrap` initializes it.

Without access to the private repository its slot stays an empty gitlink stub, and the blast radius is wider than that one workspace: `scripts/ensure-links.sh` exits non-zero when the submodule is uninitialized, and `apps/web` wires it as `predev` / `prebuild` / `pretest` / `precheck-types`. A missing `crystal-server` therefore fails `pnpm --filter web dev|build|test|check-types` at the `pre*` step. `pnpm install` does NOT fail: its `postinstall` runs `pnpm setup:submodules`, and when that aborts it names the uninitialized submodule plus the workspace path derived from `scripts/links.manifest.sh` and exits 0, so the install completes without the server workspace. A setup failure with the submodule checked out is a real bug and does fail the install. The `pre*` guard above, not `install`, is what stops you — and there is no supported skip flag. Never work around a missing submodule by recreating its files in `crystal` — say the submodule is missing and stop.

**Editing a file under one of these paths writes into the private repository, so it is a two-repo change — but only the first commit is yours to make:**

1. Commit and push inside the submodule (use `sub_git`, below).
2. Do NOT stage the pointer. `.githooks/pre-commit` unstages any staged submodule pointer BUMP and, if it was the only staged change, aborts with `nothing else was staged — aborting`. `BUMP_SUBMODULE=1 git commit …` is the deliberate override. Registering a NEW submodule is the one exception the hook keeps staged — a `.gitmodules` entry without its gitlink would leave every teammate with an uninitializable stub.
3. The bump arrives on its own: pushing the private repo's `main` dispatches `.github/workflows/bump-server-submodule.yml`, which advances the pointer on a `submodule-bump/…` branch and opens a PR to merge.

Run git inside a submodule through the `sub_git` helper — it strips git's exported `GIT_DIR` and friends, so a hook context cannot make git operate on the superproject by mistake:

```bash
source scripts/sub-git.sh
sub_git .private/crystal-server status
```

`.githooks/post-checkout`, `post-merge` and `post-rewrite` restore the symlinks on every such event, and when a git event moves a recorded pointer between two refs they re-run `setup-submodules.sh --update`, re-run `pnpm sync:rules`, and warn if that submodule's `pnpm-lock.yaml` moved. A fresh clone or `git worktree add` (all-zero previous HEAD, so there is no pointer diff to gate on) runs the same setup unconditionally; it prompts for an ssh passphrase / host key only when stdin is a TTY and forces `--non-interactive` otherwise, so a scripted or IDE-driven checkout fails fast instead of hanging invisibly. Whether setup succeeds or fails, the workspace symlinks are restored and the checkout is never failed — a failure prints `this checkout is incomplete` and tells you to run `pnpm setup:submodules --bootstrap`. `setup-submodules.sh` refuses to detach a submodule carrying local work. The hooks do NOT detect drift on their own — a submodule sitting on stale contents with no git event triggers nothing.

## Agent config sync

Two scripts keep AI-agent integrations (`.claude/`, `.cursor/`, `.windsurf/`, etc.) in sync with the single source of truth in `.oneagent/`:

| When you change… | Run |
|---|---|
| Any package's `README.md` (architecture rules are generated from READMEs) | `pnpm sync:rules` (regenerates `.oneagent/rules/*-architecture.md` and fans out to all integrations) |
| `pnpm-workspace.yaml` (added/removed a workspace glob) | `pnpm sync:rules` |
| `.oneagent/instructions.md` | `pnpm sync:agents` (fanout only) |
| Any file under `.oneagent/rules/` (manually-authored rules like `testing-conventions.md`, `import-hygiene.md`) | `pnpm sync:agents` (fanout only) |
| Any file under `.oneagent/skills/` | `pnpm sync:agents` (fanout only) |

`pnpm sync:rules` chains into `sync:agents`, so you never need to call both manually. `postinstall` runs `sync:rules` automatically after `pnpm install`.

**A README that lives in a private submodule (`apps/server`) is NEVER published as a rule here.** `scripts/sync-readme-rules.ts` runs automatically from `postinstall` and from the git hooks, so generating a rule from a private README would copy that repository's design into this one with nobody deciding to. The generator resolves each package directory and skips any that lands inside a submodule listed in `scripts/links.manifest.sh` (and deletes such a rule if an older run left one behind). The exclusion is derived, so another submodule would be covered by its manifest data line alone. When editing that README, the private repository is the only place the change lands — agents working in `apps/server` read the README directly.

For deeper context on how rules, skills, and instructions are authored and propagated across agent integrations, see the `oneagent` skill in `.oneagent/skills/oneagent/`.

## Package Documentation

Each package has a dedicated architecture rule (auto-generated from READMEs via `pnpm sync:rules`), loaded automatically when reading or editing files in that package:

Core spine:
- `@repo/engine architecture` (`packages-engine-architecture.md`) — ECS-inspired node component model, SceneGraph API, geometry functions (transforms, bounds, coordinates, resize/rotate/scale), traversal and hierarchy
- `@repo/renderer architecture` (`packages-renderer-architecture.md`) — render-core host lifecycle, delta serialization, chrome projection, interactions, and readback channels
- `@repo/product architecture` (`packages-client-product-architecture.md`) — the editor product itself: features, Zustand stores wrapped by core hooks, the three-layer compound architecture (hooks → compounds → templates), the `CanvasStateProvider` bridge, and the `ClientHost` platform seam
- `web architecture` (`apps-web-architecture.md`) — the browser composition root: installs the browser `ClientHost` and renders `ProductApp`
- `native architecture` (`apps-native-architecture.md`) — Tauri v2 shell (macOS + iOS) compositing the shared editor over a native Metal `RenderHost` behind a transparent webview

Document and format:
- `@repo/workspace architecture` (`packages-workspace-architecture.md`) — workspace documents around the engine: Y.Docs with pages, Tokens, undo history, injected persistence, cross-page indexes
- `@repo/crystal-format architecture` (`packages-crystal-format-architecture.md`) — the `.crystal` text format and its one bridge to a `WorkspaceDoc`, used by agents, autocomplete, export and import
- `@repo/document-ops architecture` (`packages-document-ops-architecture.md`) — the compact document model: entities with per-property last-writer-wins properties and the deterministic batch apply shared by server and client
- `@repo/design-render architecture` (`packages-design-render-architecture.md`) — host-neutral rendering and measuring of a `.crystal` design outside the editor's canvas

Rendering, UI and shared:
- `@repo/render-core architecture` (`packages-render-core-architecture.md`) — the Rust/Skia rasterizer: WASM/WebGL in browsers, Metal in the native host
- `@repo/ui-kit architecture` (`packages-client-ui-kit-architecture.md`) — shared React component library, glass morphism containers, ScrubInput, color picker system (solid + gradients), framework-agnostic drag-and-drop, CSS variable theming
- `@repo/paint architecture` (`packages-paint-architecture.md`) — pure TypeScript color types, style definitions (Fill, Stroke, Effect), color space conversions (RGBA, HSVA, OKLCH, hex, packed RGB), and shared paint models
- `@repo/shared architecture` (`packages-shared-architecture.md`) — small zero-dependency utilities used by several packages
- `@repo/eslint-config architecture` (`packages-tooling-eslint-config-architecture.md`) — the shared ESLint variants and the `transform-guard` rule

Server boundary, capture, plugins and agents:
- `@repo/api-contracts architecture` (`packages-server-api-contracts-architecture.md`) — shared oRPC and Zod contracts between the product and the private server
- `@repo/web-capture architecture` (`packages-web-capture-architecture.md`) — web page capture into an editable layer tree, shared by the server and the native app
- `plugins architecture` (`packages-plugins-architecture.md`) and `@crystal/universal-plugin architecture` (`packages-plugins-universal-plugin-architecture.md`) — the plugin platform and the cross-tool plugin SDK
- `@crystal/mcp architecture` (`apps-mcp-architecture.md`) — the MCP relay and stdio helper that connect external agents to the editor
- `landing architecture` (`apps-landing-architecture.md`) — the marketing site

Testing:
- `e2e architecture` (`testing-e2e-architecture.md`), `@repo/perf architecture` (`testing-perf-architecture.md`) and `compatibility architecture` (`testing-compatibility-architecture.md`) — the product E2E runner, the headless performance harness, and released-client compatibility evidence

The user launches Crystal and decides whether its UI and behaviour are acceptable.
Finish implementation with automated checks; launch or reopen the app only when
the user explicitly asks. When asked to launch or preview the native desktop app,
read **Previewing a native dev app** in `apps/native/README.md` and select the exact
slot bundle ID (`com.crystal.design.dev.s<slot>`).

`apps/server` has NO rule here by design (see Agent config sync above) — its README lives in the private submodule and is read in place.

## Stack

- React 19, TypeScript 5.9, Vite
- Zustand (state management, in `@repo/product` only)
- Rust/Skia render-core (WebGL/WASM on web, Metal in native)
- Tailwind CSS 4
- Vitest (testing)
- pnpm workspaces + Turborepo

## Design for the target product, not today's code

This repo is building a professional design tool — most "single-use" helpers are actually the first user of a category that will grow. Structural decisions optimize for the 6-month shape. **This rule overrides the default "don't extract until you have two consumers" advice, but only for structure — behavior still follows YAGNI strictly.**

- **Extraction test** — if the logic has a name a designer would recognize (`wrapInFrame`, `groupSelection`, `deepClone`, `findDropTarget`, `detachInstance`…), it's an operation, not a snippet. It gets its own file in the matching folder (`core/operations/`, `interactions/gestures/`, `core/hooks/`, …) on the **first** caller, not the second. Three-line helpers without a domain name stay inline.
- **Placement test** — pick the folder where a new file of this kind *would belong*, not the folder where its current caller lives. Single-member category folders are fine; the next feature lands next door.
- **Behavior minimal, structure generic** — the extracted helper does exactly what today's caller needs, with no branch nobody asked for. But its interfaces and structure stay **generic and extensible**: a *plausible* next feature / data type / case must be a small local change, never a rewrite. YAGNI cuts only what **definitely** won't come — no parameter or config for a future nobody can name. Generality that makes the next feature trivial is good structure; speculative behavior is not. Forward-looking applies to the *shell* (file, folder, export surface) AND to keeping the *contents* extensible — never to speculative behavior.
- **Consolidate after every extraction** — search the rest of the repo for copies of the same mechanism. Include confirmed occurrences of the same root cause in the fix and report them; this is part of the authorized repair. Ask before migrating unrelated behavior or changing product semantics.

## Fix the cause at its owner

For every bug or performance regression, distinguish the place where the symptom
appears from the module that owns the violated invariant or unnecessary work.
Reproduce the problem, trace its cause across callers and platform boundaries,
and state the evidence and owning module before implementing the repair.
Repair the shared mechanism and inspect all callers, duplicated implementations,
and supported platforms for the same cause. A local conditional is appropriate
only when it expresses a real domain or platform rule at that rule's owner;
timeouts, retries, memoization, and throttling require a demonstrated mechanism
and correctness contract. Preserve intended behavior and rendering quality.
Verify both the original scenario and other confirmed manifestations with a
regression check at the owning boundary. Report remaining evidence gaps rather
than presenting symptom suppression as a completed repair.

Before diagnosing a new bug or performance problem, changing canvas scheduling
or rendering, or claiming a performance improvement, read
`.oneagent/rules/performance-debugging.md`. These rules govern
measurement and completion even when a generic skill suggests a different loop.

Before adding or changing a TypeScript in-memory cache, read and follow
`.oneagent/rules/cache-lifecycle.md`; use its shared cache scope for every cache
covered by that rule.

## Planning documents stay local

`docs/superpowers/`, `docs/research/` and `.superpowers/` are gitignored. Design
docs, implementation plans, research notes and handoffs under them live on the
author's machine and are **never committed**, even though the work they
describe is. Other project documentation under `docs/` is committed normally.

A planning document describes intent, tradeoffs and unshipped direction that
nobody has decided to share. The code is the deliverable; the reasoning that
produced it is not.

Skills that generate these documents are configured accordingly, but they are
third-party defaults and can drift back on update — so if you find a plan or
spec tracked by git, it was force-added past the ignore rule. Remove it from
history rather than from the tip, or it stays published in the commits.

Documentation that belongs to the code — a package README, a rule, a test
catalogue — is a different thing and is committed as normal.

## Agent skills

### Issue tracker

Linear is the source of truth for planned product work; GitHub Issues is the
repository-facing intake. See `.oneagent/context/issue-tracker.md`.

### Domain docs

Use the single shared domain context under `.oneagent/context/`. See
`.oneagent/context/domain.md`.

## Guidelines

### Compatibility with shipped clients

Crystal has shipped desktop clients. Preserve their API, sync and persisted-data
contracts by default, including clients returning after offline work. Before
changing these boundaries, read `.oneagent/rules/shipped-client-compatibility.md`.
Every relevant change must include the required migration/compatibility path and
regression evidence, or explain why no migration is needed. Retiring support or
forcing updates requires an explicit owner decision; merging new code does not
retire a shipped client.

- Use composition over inheritance
- Keep components small and focused
- Colocate state as close to where it's used as possible
- Prefer functional components and hooks
- `@repo/engine` must remain pure TypeScript — no framework imports
- `@repo/renderer` must never import Zustand or any state management — use `CanvasStateProvider` interface
- Compound components = UI structure only, zero domain logic — use React Context with `{ state, actions, meta }` pattern
- Domain hooks (`core/hooks/`) wrap Zustand stores — components never import stores directly
- Templates (`templates/`) compose shared compounds into layouts — swapping template = swapping UI style
- React 19 patterns: `use()` instead of `useContext()`, ref as regular prop, no `forwardRef`
- Don't add `Object.freeze` by default — in ~95% of cases it adds nothing, because TypeScript `readonly` types already express immutability. Use it only when there is genuinely no other way to protect shared runtime state.

## Debugging with Editor Devtools

Use the development-only Editor Devtools as the default way to collect structured
runtime diagnostics. Open it from the editor with `Cmd+Shift+P` on macOS or
`Ctrl+Shift+P` elsewhere, then select the **Logs** tab.

**The trace is OFF until you ask for it.** A DEV session installs no trace store,
so `devTrace(...)` costs one null check and never resolves its details factory.
Press **Start tracing** on the Logs tab to install it; the choice is remembered
for the tab (through reloads) and never beyond it. This matters because the trace
is an instrument that adds cost to every frame it observes — it was live inside
the recording the renderer performance audit was built on, which put the
instrument's own cost inside every number that audit produced. It also means
**history begins when you turn tracing on**: there is no record of what happened
before that.

When diagnosing a runtime problem:

1. Add focused `devTrace('<channel>.<event>', () => ({ ...details }))` events at
   the relevant ownership and state-transition boundaries. Reuse an existing
   domain channel when it fits; add a real domain channel to
   `DEV_TRACE_CHANNELS` when none fits.
2. Open the **Logs** tab and press **Start tracing**.
3. Reproduce the problem through normal user interaction.
4. For a focused time window, select the relevant channels, click **Start**,
   reproduce the problem, click **Stop**, then use **Copy JSON** on the recording.
5. If the problem already happened *while tracing was on*, use **Open history**
   instead. The background history records all registered channels continuously
   from the moment tracing starts; use **Refresh history** for a newer immutable
   snapshot and **Copy history JSON** to export it.
6. Press **Stop tracing** before measuring anything with the Performance tab —
   a trace running inside a profiler recording is measured by it.

Keep trace payloads structured, bounded, JSON-safe, and free of secrets. Prefer
durable diagnostic events that remain useful over one-off console logging.
