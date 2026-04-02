# Designer

Design tool — monorepo with pnpm workspaces + Turborepo.

## Architecture

Three-layer architecture with dependency inversion:

```
@repo/paint          — pure TypeScript color/style types (zero deps)
    ↑
@repo/engine         — pure TypeScript domain model (nodes, scene graph, geometry, paths)
    ↑
@repo/renderer       — PixiJS rendering engine (plugin-based, reads state via interface)
    ↑
@repo/ui-kit         — shared React UI primitives (Glass, Pill, ScrubInput, ColorPicker...)
    ↑
apps/web             — React editor app (Zustand stores, compound components, templates)
apps/desktop         — Electron wrapper
```

No package imports upward. `@repo/engine` never imports from renderer or web. `@repo/renderer` never imports Zustand — all state flows through the `CanvasStateProvider` interface.

## Packages

| Package | Purpose | Dependencies |
|---------|---------|-------------|
| `@repo/paint` | Color types (RGBA, Paint, gradients), style types (Fill, Stroke, Effect, BlendMode), conversions, gradient sampling | none |
| `@repo/engine` | Domain model: nodes, SceneGraph, geometry (transforms, bounds, coordinates), paths (bezier, boolean ops) | `@repo/paint` |
| `@repo/renderer` | PixiJS rendering: plugin-based engine with systems, interactions, renderers, shapes | `@repo/engine`, `@repo/paint` |
| `@repo/ui-kit` | Shared React components: Glass, Pill, Popover, ScrubInput, ColorPicker, DragProvider | `@repo/paint` |
| `@repo/typescript-config` | Shared tsconfig | — |
| `@repo/eslint-config` | Shared ESLint config | — |

## Apps

| App | Purpose |
|-----|---------|
| `apps/web` | React 19 + Vite editor with compound component architecture, Zustand stores, swappable layout templates |
| `apps/desktop` | Electron wrapper for web app |

## Stack

- **Runtime:** React 19, TypeScript 5.9, Vite
- **State:** Zustand (apps/web only)
- **Canvas:** PixiJS 8 (renderer only)
- **Styling:** Tailwind CSS 4
- **Testing:** Vitest
- **Build:** pnpm workspaces + Turborepo

## Development

```bash
pnpm install          # install all dependencies
pnpm dev              # dev server (all apps)
pnpm web:dev          # dev server (web only)
pnpm test             # run all tests
pnpm test:watch       # watch mode (all packages)
pnpm web:test         # web tests only
pnpm engine:test      # engine tests only
pnpm renderer:test    # renderer tests only
pnpm build            # build all
pnpm lint             # lint all
pnpm check-types      # type check all
```

## Package Documentation

Each package has a technical README:

- [`packages/engine/README.md`](packages/engine/README.md) — ECS-inspired node model, SceneGraph, geometry, paths
- [`packages/renderer/README.md`](packages/renderer/README.md) — plugin-based engine, shapes, handlers, renderers
- [`apps/web/README.md`](apps/web/README.md) — compound component architecture, core/ui/templates structure, stores, hooks

## Guidelines

- Use composition over inheritance
- Keep components small and focused
- `@repo/paint` has zero dependencies — pure TypeScript types and conversions
- `@repo/engine` must remain pure TypeScript — no framework imports
- `@repo/renderer` must never import Zustand — use `CanvasStateProvider` interface
- `@repo/ui-kit` depends on `@repo/paint` (not engine) for color types
- Compound components = UI structure only, zero domain logic — `{ state, actions, meta }` context pattern
- Domain hooks (`core/hooks/`) wrap Zustand stores — components never import stores directly
- Templates (`templates/`) compose shared compounds into layouts — swapping template = swapping UI style
- React 19 patterns: `use()` instead of `useContext()`, ref as regular prop, no `forwardRef`
- No re-exports between packages — every import is direct from the package where the code lives
