---
name: "@repo/ui-kit architecture"
description: "Architecture and API docs for @repo/ui-kit"
globs: "packages/ui-kit/**"
applyTo: "packages/ui-kit/**"
---

# @repo/ui-kit

Shared React component library for design tool UI. Purely presentational — no state management, all data flows via props and callbacks.

**Dependencies:** `@repo/paint` (color types/conversions), `lucide-react` (icons), `clsx` (class names)

## Architecture

### Granular Path Exports

No top-level barrel — each component is exported individually via `package.json` exports. Import paths mirror the directory structure:

```ts
import { cn } from '@repo/ui-kit/utils/cn'
import { IconButton } from '@repo/ui-kit/buttons/IconButton'
import { Panel } from '@repo/ui-kit/containers/Panel'
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput'
import { Section } from '@repo/ui-kit/layout/Section'
import { ColorPickerPopover, ColorSwatch, GradientPanel } from '@repo/ui-kit/color'
import { DragProvider, useDraggable } from '@repo/ui-kit/list/drag'
```

### CSS Variable Theming

All components use CSS custom properties — no hardcoded colors:

- Glass morphism: `--glass-bg`, `--glass-blur`, `--glass-border`, `--glass-shadow`
- Inputs: `--panel-input-bg`, `--panel-separator`
- Text: `--foreground`, `--foreground-muted`, `--foreground-secondary`
- Surfaces: `--color-surface-tertiary`

## Structure

```
src/
  utils/              — cn() class name helper (clsx wrapper)
  buttons/            — icon buttons with variant support
  containers/         — glass morphism containers (Panel, Pill, Popover)
  inputs/             — numeric scrub input, hex input, select, color picker
  layout/             — Row, Section (collapsible), PropertyGrid, PropertyStack
  color/              — full color picker system (barrel export)
  list/drag/          — framework-agnostic drag system + React bindings
```

## Key Patterns

### Glass Morphism via `cloneElement`

`Glass` applies CSS variable styling directly onto its child element — no extra wrapper div. `Panel`, `Pill`, and `Popover` compose it for different shapes.

### Color System

Full-featured color picker built on `@repo/paint` for all conversions (RGBA, HSVA, HSLA, Hex, CSS). Supports solid colors and gradient types (linear, radial, angular, diamond). Main entry point is `ColorPickerPopover` — portal-based popover with tab interface.

### Drag-and-Drop System

Framework-agnostic core (`DragManager`) + thin React bindings (`DragProvider`, `useDraggable`). Used for layer tree reordering.

- Activation distance threshold prevents accidental drags
- `getDragGroup` callback resolves which items move together
- No built-in reordering logic — consumer implements drop behavior
- `callbacksRef` pattern keeps fresh callbacks without recreating DragManager

## Design Decisions

- **No state management** — purely presentational, ready for any React app
- **Pointer Events API** — not Mouse API, for better multi-touch support
- **Pointer capture** — smooth dragging that works outside element bounds
- **Granular exports** — tree-shakeable, explicit imports mirror directory structure
