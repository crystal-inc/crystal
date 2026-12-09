# Project Instructions

Crystal is a professional design tool: a pnpm + Turborepo monorepo with shipped desktop clients.

## Architecture

```
apps/web · apps/native  — composition roots: install a ClientHost, render ProductApp
    └── @repo/product         — the editor: React UI + Zustand stores (orchestrator)
            └── @repo/renderer      — render-core host, interactions, chrome projection
                    └── @repo/engine      — pure TypeScript domain model
```

- `@repo/engine` must remain pure TypeScript — no framework imports. It uses data-structure libraries (`yjs`, ProseMirror, `zod`, `rbush`), never React, Zustand or a platform API.
- `@repo/renderer` must never import Zustand or any state management — all state flows through `CanvasStateProvider`, and `@repo/product` supplies the adapter over its stores.
- The apps are endpoints. "The editor does X" belongs in `@repo/product`; an app changes only for genuinely per-platform behaviour, through `ClientHost` or a `.web` / `.tauri` module.

Every package's README is its architecture rule, loaded automatically for files under it. Supporting packages: `@repo/workspace` (Y.Docs, pages, Tokens, undo, persistence), `@repo/crystal-format` (the `.crystal` format agents read and write), `@repo/document-ops` (compact document model), `@repo/design-render` (rendering a design off the canvas), `@repo/render-core` (Rust/Skia rasterizer), `@repo/ui-kit`, `@repo/paint`, `@repo/shared`, `@repo/api-contracts`, `@repo/web-capture`. `apps/server` is a private submodule: with access, `apps/server/README.md` is its architecture rule, read in place; without access it stays empty, so say the submodule is missing and stop rather than recreating its files.

## How to work here

- **Structure for the 6-month shape, behaviour for today.** Logic with a name a designer would recognise (`wrapInFrame`, `findDropTarget`) is an operation: its own file in the folder where its kind belongs (`core/operations/`, `core/hooks/`, …), from its first caller. Keep its behaviour exactly what today's caller needs and its interface open to the plausible next case. After extracting, search the repo for copies of the same mechanism and consolidate them; ask before changing unrelated behaviour.
- **Fix at the owner.** For a bug or regression, find the module that owns the violated invariant, state the evidence, repair the shared mechanism and every confirmed caller and platform, and add a regression check at that boundary. A local conditional is right only when it encodes a real rule at its owner. Timeouts, retries, memoization and throttling need a demonstrated mechanism. Before diagnosing, touching canvas scheduling/rendering, or claiming a performance win, read `.oneagent/rules/performance-debugging.md`.
- **Shipped clients.** Keep released API, sync and persisted-data contracts working, including clients returning from offline work; read `.oneagent/rules/shipped-client-compatibility.md` before changing such a boundary.
- **Caches.** A TypeScript in-memory cache uses the shared cache scope (`.oneagent/rules/cache-lifecycle.md`).
- **Verify** with the tests, type checks and lint of the packages you changed (`pnpm --filter <pkg> test|check-types|lint`), narrowed to the affected areas.
- **Agent config** lives in `.oneagent/`; use the `oneagent` skill before editing it, `CLAUDE.md`/`AGENTS.md` or a package README (READMEs generate rules: run `pnpm sync:rules`).
- **Planning documents** (`docs/superpowers/`, `docs/research/`, `.superpowers/`) are **never committed**: they stay on the author's machine. A tracked one was force-added past the ignore rule; remove it from history, not just the tip. Docs that belong to the code (READMEs, rules) are committed.
- **Commits and pull request titles** follow Conventional Commits (`type(scope): summary`, the `conventional-commit` skill). A pull request is squash-merged, so its title becomes the commit on `main`: it names the whole change.
- **Runtime diagnostics** go through Editor Devtools traces (`.oneagent/rules/runtime-diagnostics.md`).
- **Planned work** lives in Linear (`.oneagent/context/issue-tracker.md`); domain language in `.oneagent/context/domain.md`.

## Code conventions

- Composition over inheritance; small, focused components; state colocated with its use.
- `@repo/product` layers: hooks (`core/hooks/`, wrap stores) → compounds (UI structure only, zero domain logic, `{ state, actions, meta }` context) → templates (layouts). Components never import stores directly.
- React 19: `use()` for context, ref as a prop.
- Don't add `Object.freeze` by default — `readonly` types already express immutability. Use it only when there is genuinely no other way to protect shared runtime state.
