# Project Instructions

Design tool — monorepo with pnpm workspaces + Turborepo.

## Architecture

Three-layer architecture with dependency inversion:

```
apps/web          — React UI + Zustand stores (orchestrator)
    └── @repo/renderer  — render-core host, interactions, and chrome projection
            └── @repo/engine          — pure TypeScript domain model (zero deps)
```

`@repo/engine` has zero framework dependencies. `@repo/renderer` never imports Zustand — all state flows through the `CanvasStateProvider` interface. `apps/web` provides the adapter bridging its stores to this interface.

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

For deeper context on how rules, skills, and instructions are authored and propagated across agent integrations, see the `oneagent` skill in `.oneagent/skills/oneagent/`.

## Package Documentation

Each package has a dedicated architecture rule (auto-generated from READMEs via `pnpm sync:rules`), loaded automatically when editing files in that package:

- `@repo/engine architecture` (`packages-engine-architecture.md`) — ECS-inspired node component model, SceneGraph API, geometry functions (transforms, bounds, coordinates, resize/rotate/scale), traversal and hierarchy
- `@repo/renderer architecture` (`packages-renderer-architecture.md`) — render-core host lifecycle, delta serialization, chrome projection, interactions, and readback channels
- `@repo/paint architecture` (`packages-paint-architecture.md`) — pure TypeScript color types, style definitions (Fill, Stroke, Effect), color space conversions (RGBA, HSVA, OKLCH, hex, packed RGB), and shared paint models
- `@repo/ui-kit architecture` (`packages-ui-kit-architecture.md`) — shared React component library, glass morphism containers, ScrubInput, color picker system (solid + gradients), framework-agnostic drag-and-drop, CSS variable theming
- `web architecture` (`apps-web-architecture.md`) — Three-layer compound component architecture (hooks → compounds → templates), Zustand stores wrapped by core hooks, CanvasStateProvider bridge, swappable layout templates
- `native architecture` (`apps-native-architecture.md`) — Tauri v2 shell (macOS + iOS) compositing the web editor over a native Metal `RenderHost` behind a transparent webview

## Stack

- React 19, TypeScript 5.9, Vite
- Zustand (state management, apps/web only)
- Rust/Skia render-core (WebGL/WASM on web, Metal in native)
- Tailwind CSS 4
- Vitest (testing)
- pnpm workspaces + Turborepo

## Design for the target product, not today's code

This repo is building a professional design tool — most "single-use" helpers are actually the first user of a category that will grow. Structural decisions optimize for the 6-month shape. **This rule overrides the default "don't extract until you have two consumers" advice, but only for structure — behavior still follows YAGNI strictly.**

- **Extraction test** — if the logic has a name a designer would recognize (`wrapInFrame`, `groupSelection`, `deepClone`, `findDropTarget`, `detachInstance`…), it's an operation, not a snippet. It gets its own file in the matching folder (`core/operations/`, `interactions/gestures/`, `core/hooks/`, …) on the **first** caller, not the second. Three-line helpers without a domain name stay inline.
- **Placement test** — pick the folder where a new file of this kind *would belong*, not the folder where its current caller lives. Single-member category folders are fine; the next feature lands next door.
- **Behavior minimal, structure generic** — the extracted helper does exactly what today's caller needs, with no branch nobody asked for. But its interfaces and structure stay **generic and extensible**: a *plausible* next feature / data type / case must be a small local change, never a rewrite. YAGNI cuts only what **definitely** won't come — no parameter or config for a future nobody can name. Generality that makes the next feature trivial is good structure; speculative behavior is not. Forward-looking applies to the *shell* (file, folder, export surface) AND to keeping the *contents* extensible — never to speculative behavior.
- **Consolidate after every extraction** — when you pull a piece of logic into a new helper/file, immediately grep the rest of the repo for inline copies of the same pattern. If you find any, **list them to the user and ask before migrating** — don't silently rewrite unrelated files, but don't pretend they aren't there either. Large refactors are welcome, they just need a one-line "yes" first.

## Guidelines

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

## Debugging with Editor Devtools

Use the development-only Editor Devtools as the default way to collect structured
runtime diagnostics. Open it from the editor with `Cmd+Shift+P` on macOS or
`Ctrl+Shift+P` elsewhere, then select the **Logs** tab.

When diagnosing a runtime problem:

1. Add focused `devTrace('<channel>.<event>', () => ({ ...details }))` events at
   the relevant ownership and state-transition boundaries. Reuse an existing
   domain channel when it fits; add a real domain channel to
   `DEV_TRACE_CHANNELS` when none fits.
2. Reproduce the problem through normal user interaction.
3. For a focused time window, select the relevant channels, click **Start**,
   reproduce the problem, click **Stop**, then use **Copy JSON** on the recording.
4. If the problem already happened, use **Open history** instead. The background
   history records all registered channels continuously; use **Refresh history**
   for a newer immutable snapshot and **Copy history JSON** to export it.

Keep trace payloads structured, bounded, JSON-safe, and free of secrets. Prefer
durable diagnostic events that remain useful over one-off console logging.
