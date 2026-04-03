# Project Instructions

Design tool — monorepo with pnpm workspaces + Turborepo.

## Architecture

Three-layer architecture with dependency inversion:

```
apps/web          — React UI + Zustand stores (orchestrator)
    └── @repo/renderer  — PixiJS rendering engine (plugin-based)
            └── @repo/engine          — pure TypeScript domain model (zero deps)
```

`@repo/engine` has zero framework dependencies. `@repo/renderer` never imports Zustand — all state flows through the `CanvasStateProvider` interface. `apps/web` provides the adapter bridging its stores to this interface.

## Package Documentation

Each package has a dedicated architecture rule (auto-generated from READMEs via `pnpm sync:rules`), loaded automatically when editing files in that package:

- `@repo/engine architecture` (`packages-engine-architecture.md`) — ECS-inspired node component model, SceneGraph API, geometry functions (transforms, bounds, coordinates, resize/rotate/scale), traversal and hierarchy
- `@repo/renderer architecture` (`packages-renderer-architecture.md`) — plugin-based three-layer engine (systems, interactions, rendering), DirtyTracker, BaseShape template method pattern, ShapeFactory, handler vs gesture distinction
- `@repo/paint architecture` (`packages-paint-architecture.md`) — pure TypeScript color types, style definitions (Fill, Stroke, Effect), color space conversions (RGBA, HSVA, hex, PixiJS), Paint model (solid + gradient), shared across entire monorepo
- `@repo/ui-kit architecture` (`packages-ui-kit-architecture.md`) — shared React component library, glass morphism containers, ScrubInput, color picker system (solid + gradients), framework-agnostic drag-and-drop, CSS variable theming
- `web architecture` (`apps-web-architecture.md`) — Three-layer compound component architecture (hooks → compounds → templates), Zustand stores wrapped by core hooks, CanvasStateProvider bridge, swappable layout templates
- `desktop architecture` (`apps-desktop-architecture.md`) — Electron application with React and TypeScript

## Stack

- React 19, TypeScript 5.9, Vite
- Zustand (state management, apps/web only)
- PixiJS 8 (canvas rendering, renderer only)
- Tailwind CSS 4
- Vitest (testing)
- pnpm workspaces + Turborepo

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
