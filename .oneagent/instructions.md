# Project Instructions

Design tool (Figma-like) — monorepo with pnpm workspaces + Turborepo.

## Architecture

Three-layer architecture with dependency inversion:

```
apps/web          — React UI + Zustand stores (orchestrator)
    └── @repo/canvas-renderer  — PixiJS rendering engine (plugin-based)
            └── @repo/engine          — pure TypeScript domain model (zero deps)
```

`@repo/engine` has zero framework dependencies. `@repo/canvas-renderer` never imports Zustand — all state flows through the `CanvasStateProvider` interface. `apps/web` provides the adapter bridging its stores to this interface.

## Package Documentation

Each package has a technical README with architecture details, API surface, and patterns:

- [`packages/engine/README.md`](packages/engine/README.md) — ECS-inspired node component model, SceneGraph API, geometry functions (transforms, bounds, coordinates, resize/rotate/scale), traversal and hierarchy
- [`packages/canvas-renderer/README.md`](packages/canvas-renderer/README.md) — plugin-based three-layer engine (systems, interactions, rendering), DirtyTracker, BaseShape template method pattern, ShapeFactory, handler vs gesture distinction
- [`apps/web/README.md`](apps/web/README.md) — Zustand multi-store state management, CanvasStateProvider bridge, 4-panel editor layout, feature modules (canvas, toolbar, layers, properties)

## Stack

- React 19, TypeScript 5.9, Vite
- Zustand (state management, apps/web only)
- PixiJS 8 (canvas rendering, canvas-renderer only)
- Tailwind CSS 4
- Vitest (testing)
- pnpm workspaces + Turborepo

## Guidelines

- Use composition over inheritance
- Keep components small and focused
- Colocate state as close to where it's used as possible
- Prefer functional components and hooks
- `@repo/engine` must remain pure TypeScript — no framework imports
- `@repo/canvas-renderer` must never import Zustand or any state management — use `CanvasStateProvider` interface
