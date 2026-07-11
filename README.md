# Designer

A design tool built as a monorepo. Pure TypeScript domain model, CRDT-backed document with real-time persistence, PixiJS canvas, React 19 editor.

## Layer cake

```
apps/web              React editor — composes everything into the user-facing app
apps/native           Tauri desktop/iPad shell for the web app

@repo/workspace       Yjs-backed document layer (CRDT, persistence, undo, variables)
@repo/renderer        PixiJS rendering engine (plugin-based, reads state via interface)
@repo/engine          Pure domain model (nodes, geometry, scene, paths, variables)
@repo/ui-kit          Shared React UI primitives (glass containers, inputs, color picker)
@repo/paint           Color + style types
@repo/shared          Small shared utilities

@repo/typescript-config  Shared tsconfig
@repo/eslint-config      Shared ESLint config

@repo/ai              AI experiment platform — bridge, runtime (kinds/behaviors/store/commands),
                      dev panel, LLM adapters, Vite proxy. Lives in `.private/glaze-ai` as
                      a separate sub-monorepo (private git submodule). Consumed by apps/web
                      via installAi(surface, { providers }). Workspace surface knows nothing about it.
```

Dependencies flow downward. No package imports upward. `@repo/engine` has zero framework dependencies. `@repo/renderer` never knows Zustand or Yjs exists — it reads state through narrow interfaces. `@repo/workspace` owns the document lifecycle and all CRDT concerns. `apps/web` wires everything together. `@repo/ai` consumes a `WorkspaceSurface` from `@repo/workspace` and is the only package allowed to know about AI providers.

## What each layer owns

| Layer | Owns |
|-------|------|
| `@repo/paint` | Color types (RGBA, HSVA, HSLA), paint model (solid + gradients), style types (Fill, Stroke, Effect, BlendMode), color conversions. |
| `@repo/engine` | `BaseNode` with component bags, `SceneGraph` and `VariableStore` classes (Yjs-backed, with POJO shadow caches), CRDT plumbing (`transact`, fractional indices, observer dispatch), geometry (transforms, bounds, resize/rotate/scale), bezier paths, snapping, variable resolver + binding. |
| `@repo/workspace` | `WorkspaceDoc` factory (Y.Doc + pages), composes engine's `SceneGraph`/`VariableStore` per page, `Y.UndoManager` wrapper with labeled stack items, `y-indexeddb` persistence with StrictMode safety, cross-page indexes (binding, component-set), workspace-picker index. |
| `@repo/renderer` | `CanvasEngine` orchestrator, plugin-based systems/interactions/renderers, per-node-type shape classes, `DirtyTracker` polling, `PresenceProvider` for gesture previews. |
| `@repo/ui-kit` | Glass morphism containers, scrub input, color picker, drag system. Pure presentational — no state management. |
| `apps/web` | Three-layer UI architecture (core hooks / compound components / templates), Zustand stores for per-user session state, React context for the `WorkspaceDoc`, variables UI, workspace picker. |
| `@repo/ai` | Bridge contract consuming a `WorkspaceSurface`, experiment runtime with the kind × behavior plugin framework (toggle + choice kinds, cache + fake behaviors, generic KV store, programmatic command channel), tabbed dev panel (Experiments / Active / Records / Commands), LLM adapters, `installAi(surface, { providers })` entry, `aiProxy` Vite plugin, `aiProviderKeysSchema` Zod helper for hosts that want a typed provider-key parse step. Lives in `.private/glaze-ai`. |

## Key architectural patterns

### Dependency inversion at the renderer boundary

The renderer never imports stores or the document. Two interfaces (`CanvasStateProvider`, `PresenceProvider`) are implemented by `apps/web` and injected. This keeps the canvas reusable and testable.

### Document state vs. session state

`@repo/workspace`'s `WorkspaceDoc` owns the **document** — scene graph, variables, undo history, canvas background, page list. Shared between collaborators (multiplayer-ready).

`apps/web` Zustand stores own **session state** — selection, viewport, active tool, hover, editing caret, theme. Per-user, never persisted to the document.

### Gestures commit once

Transform gestures (drag, resize, rotate, corner-radius) write to `PresenceProvider` every frame instead of the scene graph. On `pointerup` they commit once via `state.commit(label, fn)` which routes to `await doc.atomic(...)`. Result: one undo entry per gesture, and the architecture is ready for `y-protocols/awareness` once multiplayer ships.

### Atomic actions with labeled undo

Every undoable write goes through `await doc.atomic('Action name', fn)`. `fn` can be sync or async; the method always returns `Promise<T>`. The label rides on the Yjs transaction `origin` as a `LocalOrigin` object (`{ kind: 'local', label, host }`). The `stack-item-added` handler reads the label and writes it to `stackItem.meta`. Selection + editing caret are carried alongside via a sidecar so Cmd+Z restores the exact UI state. Top-level `atomic` calls serialize through a per-doc queue so undo/redo and atomics never race.

### Async doc factory

`WorkspaceDoc.open(...)` is the only way to create a doc. It constructs, attaches persistence, awaits the initial sync, and seeds defaults only if the underlying IDB is empty — preventing duplicate-page accumulation on re-entry. Private constructor, public factory. A separate `@repo/workspace/testing` subpath provides `WorkspaceTesting.open(...)` for in-memory unit tests.

### AI lives in a private sub-monorepo

`@repo/ai` is a sub-monorepo in `.private/glaze-ai` — its own pnpm workspace, its own Turborepo pipeline, its own README. It depends on `@repo/workspace`'s surface contract but the surface itself stays pure workspace-domain (scene / selection / viewport / page / tool / awareness / variables — no commands, no AI). `apps/web` wires the two together at workspace bootstrap: a local `installAiFromEnv(surface)` helper maps `VITE_*_API_KEY` env vars to `@repo/ai`'s `AiProviders` shape and calls `installAi(surface, { providers })`. The library never sees Vite-specific names — apps can source keys from env, a server response, or a secrets manager. A conditional mount (`{env.MODE !== 'production' && <AiDevPanel />}`) renders the dev panel. The submodule pointer is bumped **deliberately**: the submodule normally sits on a local working branch (≠ the recorded pointer), so a `pre-commit` guard keeps that pointer change out of unrelated commits (it auto-unstages it, with a notice) — the host records a specific AI revision only when you opt in (`BUMP_SUBMODULE=1 git commit …`), and the dedicated bump CI does exactly that.

**First-time setup.** After `git clone`, run `pnpm setup:submodules --bootstrap` once — it initializes the submodule(s), creates the workspace symlinks, sets `core.hooksPath = .githooks`, and runs `pnpm install`. Plain `pnpm install` alone is not enough on a fresh clone: pnpm resolves the workspace (which includes `@repo/ai`) before its own `postinstall` runs, so without the submodule initialized first the resolve step fails.

**Staying in sync.** The workspace symlinks self-heal at three layers, so a stale/broken link never reaches a build:

- **Point of use** — `pnpm ensure:links` (cheap, idempotent — verifies in ms, repairs only if broken) runs before every dev/build/test/typecheck (via `pre*` scripts + a Turbo `//#ensure:links` dependency). This is the catch-all: it fixes the links regardless of *how* they broke (branch switch, reset, CI, a submodule-internal merge).
- **Git hooks** — `.githooks/` `post-checkout`/`post-merge`/`post-rewrite` run `ensure:links` on every branch switch / pull / rebase, and when the submodule pointer actually moves they additionally reconcile (`setup:submodules --update`) and re-sync rules. A `pre-commit` guard auto-unstages a submodule pointer bump (with a notice), so a stray `git add -A` still commits your real changes but leaves the working-branch pointer out; opt in with `BUMP_SUBMODULE=1` to include it.
- **Manual** — `pnpm setup:submodules` is the escape hatch.

None of these ever touch a submodule that has local commits or uncommitted changes (`--update` refuses to detach local work), so working on a submodule branch is safe.

## Stack

React 19 · TypeScript 5.9 · Vite · Zustand (web only) · PixiJS 8 · Yjs + y-indexeddb · Tailwind CSS 4 · Vitest · pnpm + Turborepo

## Development

All-at-once commands run via Turborepo:

```bash
pnpm install          # install everything
pnpm dev              # start all dev servers
pnpm test             # run every test suite
pnpm check-types      # typecheck the whole monorepo
pnpm lint             # lint everything
pnpm build            # build all packages and apps
```

Per-package aliases (skip having to remember `pnpm --filter=...`):

```bash
pnpm web:dev                pnpm web:test                pnpm web:check-types
pnpm native:dev
pnpm engine:test            pnpm engine:test:watch       pnpm engine:check-types
pnpm workspace:test         pnpm workspace:test:watch    pnpm workspace:check-types
pnpm renderer:test          pnpm renderer:test:watch     pnpm renderer:check-types
pnpm paint:test             pnpm paint:test:watch
pnpm ui-kit:test            pnpm ui-kit:test:watch
pnpm shared:test
```

## Per-package docs

Each package has a technical README with folder layout, public API, and house rules:

- [`packages/paint`](packages/paint/README.md)
- [`packages/engine`](packages/engine/README.md)
- [`packages/workspace`](packages/workspace/README.md)
- [`packages/renderer`](packages/renderer/README.md)
- [`packages/ui-kit`](packages/ui-kit/README.md)
- [`packages/shared`](packages/shared/README.md)
- [`apps/web`](apps/web/README.md)
- [`apps/native`](apps/native/README.md)
- [`.private/glaze-ai`](.private/glaze-ai/README.md) — AI sub-monorepo (`@repo/ai`)
- [`.private/glaze-ai/packages/ai`](.private/glaze-ai/packages/ai/README.md) — `@repo/ai` package reference

## House rules

- **No upward imports.** Lower layers never import from higher ones.
- **No re-export bridges between packages.** Import from the owner — `BaseNode` from `@repo/engine/nodes`, `SceneGraph` from `@repo/engine/scene`, `RGBA` from `@repo/paint`.
- **`@repo/engine` stays pure TypeScript.** No React, no Zustand, no Yjs.
- **`@repo/renderer` stays Zustand-free.** State arrives through `CanvasStateProvider` and `PresenceProvider` interfaces.
- **Never call `new WorkspaceDoc(...)`.** Use `WorkspaceDoc.open(...)` (production) or `WorkspaceTesting.open(...)` (tests).
- **Every undoable write uses `await doc.atomic('Label', fn)`.** Unlabeled writes produce unlabeled undo entries.
- **Gestures write to presence per-frame, commit once on pointerup.** Don't mutate the scene graph inside `pointermove`.
- **React 19 conventions.** Use `use()` for context, ref as a regular prop, no `forwardRef`.
- **Compound UI in `apps/web`** carries zero domain logic — render what hooks hand you.
