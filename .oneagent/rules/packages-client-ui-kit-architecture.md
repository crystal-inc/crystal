---
name: "@repo/ui-kit architecture"
description: "Architecture and API docs for @repo/ui-kit"
globs: "packages/client/ui-kit/**"
applyTo: "packages/client/ui-kit/**"
paths:
  - "packages/client/ui-kit/**"
---

# @repo/ui-kit

Shared React component library for the editor. Purely presentational: data in through props, events out through callbacks. No state management, no domain logic, no imports from `@repo/engine` or `@repo/workspace`.

**Dependencies:** `@repo/paint` (color types + conversions), `@repo/shared` (`useMountEffect`, `useDebouncedCallback`, `useWindowEvent`, …), `iconoir-react` (outline icon system), `cn` (class names and Tailwind conflict resolution), React 19.

## Folder layout

```
src/
├── utils/
│   └── cn.ts                   # cn wrapper configured for the app theme
├── hooks/                      # useDraftEditor (draft + commit-on-Enter/blur + cancel-on-Escape + parse-error machinery)
├── icons/                      # the icon system: Iconoir adapter + bespoke inline SVGs
├── graphics/
│   └── AspectPreview.tsx       # a proportion/aspect preview glyph; presentational, `aria-hidden`, sized by a `box` prop
├── buttons/
│   ├── Button.tsx              # general button primitive
│   ├── IconButton.tsx          # variant-aware icon button
│   ├── ToolIconButton.tsx      # icon (+ optional label) button with active-indicator treatment: hover color, accent (+ optional icon fill); icon-only buttons also lift + show a dot, labelled ones mark active by accent alone (toolbar tools + left-rail nav)
│   ├── activeSurface.ts        # the raised black surface of what is in effect, or of the one action to take
│   └── SectionAddButton.tsx    # the always-visible "+" on a section header, shared across the left panel (Pages, Token groups) and the right properties panel (Fill/Stroke/Effects)
├── containers/                 # floating and glass surfaces
│   ├── FloatingContainer.tsx   # the card everything floating stands on: one hairline and one soft shadow
│   ├── Glass.tsx               # applies styling to child via cloneElement (no wrapper div)
│   ├── Pill.tsx
│   ├── Popover.tsx
│   ├── Dialog.tsx
│   └── ScrollArea.tsx
├── inputs/
│   ├── Input/                  # base text input (folder for variants)
│   ├── HexInput.tsx
│   ├── Select/                # custom dropdown: nested groups (with an optional non-selectable `note` line, which may be a node such as a command chip), keyboard nav + typeahead, overlay-positioned (always on-screen); a drop-in for a native <select> (flat options unchanged); `selectionLabel='option'` names a nested selection by its option alone (default `path`) when a `leadingIcon` already says which group it is in; `onOpenChange` reports the menu opening and closing; `SelectTrigger` is the closed control, shared by `Select` and any picker that must look like one
│   ├── InputRow.tsx
│   ├── RangeSlider.tsx         # the browser's own range input, drawn as a raised knob on a sunken track
│   ├── Toggle.tsx
│   ├── SegmentedControl.tsx
│   ├── fieldSurface.ts         # the fill and edge every control that holds a value shares
│   └── parseCssShorthand.ts    # pure parser + expandShorthandToSides/Corners helpers (1/2/3/4-value CSS-spec rules)
├── feedback/
│   ├── notify.ts               # framework-neutral notification publisher
│   ├── Toaster.tsx             # notification viewport
│   └── InlineNotice.tsx        # in-flow info / warning / error line (icon + message + optional action, which can be `disabled` while it runs); `role="alert"` for errors, `role="status"` otherwise; appearances `surface` (the quick-action tile's shape; the whole notice can be one button with `onClick`) and `plain` (field caption)
├── layout/
│   ├── Section.tsx             # collapsible section
│   └── PropertyGrid.tsx
├── overlays/                   # Floating-UI-backed overlay subsystem (positioning + dismiss + drag-bounds)
│   ├── floating.ts             # the ONLY @floating-ui/react import; curated re-export (single dependency boundary)
│   ├── useOverlay.ts           # useFloating + useDismiss + useRole composition (anchor: element | DOMRect | point)
│   ├── overlayMiddleware.ts    # shared preset: offset+flip+shift+size (fits any anchored overlay to the viewport)
│   ├── FieldMenu.tsx           # the choices of a field, drawn out of the field itself
│   ├── MenuCard.tsx            # the card of a menu opened by anything but a field
│   ├── MenuRow.tsx, MenuSearch.tsx, menuStyles.ts  # the rows, labels, notes and search both share
│   ├── constants.ts            # OVERLAY_VIEWPORT_PADDING, MAX_OFFSCREEN_RATIO
│   ├── drag/                   # clampOffscreen (pure) + useDragBounds + DragBounds (keep a free-dragged modal ≥20% on screen)
│   └── context-menu/           # Floating-UI nested menu (FloatingTree + useListNavigation + useHover/safePolygon); Sub/SubTrigger/SubContent compound
├── color/                      # full color picker system
│   ├── ColorPickerPopover.tsx  # top-level entry (tabbed solid/gradient picker)
│   ├── ColorSwatch.tsx
│   ├── SaturationBrightnessArea.tsx
│   ├── HueSlider.tsx, AlphaSlider.tsx
│   ├── GradientPanel.tsx, GradientStopBar.tsx
│   ├── ColorInputs.tsx         # hex / R / G / B / A fields
│   ├── paintToCss.ts           # Paint → CSS gradient string for DOM preview
│   └── checkerboard.ts         # alpha-channel preview background
└── list/
    └── drag/                   # framework-agnostic drag system + React bindings
        ├── core/               # no React (DragManager, ListReorderController, types)
        └── react/              # React bindings (DragProvider, useDraggable, useListReorderDrag, context)
```

## Imports (granular subpaths)

No top-level barrel. Each component is exported under its own path:

```ts
import { cn } from '@repo/ui-kit/utils/cn';
import { AspectPreview } from '@repo/ui-kit/graphics/AspectPreview';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Input } from '@repo/ui-kit/inputs/Input';
import { Section } from '@repo/ui-kit/layout/Section';
import {
  ColorPickerPopover,
  ColorSwatch,
  GradientPanel,
} from '@repo/ui-kit/color';
import { DragProvider, useDraggable } from '@repo/ui-kit/list/drag';
import { notify } from '@repo/ui-kit/feedback/notify';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
```

Benefits: explicit imports mirror the directory structure, tree-shaking works per component, and renaming a file surfaces as a broken import (not a silent barrel change).

## Key patterns

### Glass morphism via `cloneElement`

`Glass` applies styling directly to its child element using `cloneElement`: no extra wrapper `div`. `Pill` composes it for its shape. CSS variables drive the look: `--glass-bg`, `--glass-blur`, `--glass-border`, `--glass-shadow`.

### CSS variable theming

Every component reads from CSS custom properties: zero hardcoded colors. The consuming app sets the variables (light/dark modes); components adapt without code changes.

Common variable groups:

- **Glass**: `--glass-bg`, `--glass-blur`, `--glass-border`, `--glass-shadow`
- **Inputs**: `--panel-input-bg`, `--panel-separator`
- **Text**: `--foreground`, `--foreground-muted`, `--foreground-secondary`
- **Surfaces**: `--color-surface-tertiary`

### Color picker system

`ColorPickerPopover` is the top-level entry. Portal-based popover with tabs for solid vs gradient. Built on `@repo/paint` for all conversions (`rgbaToHsva`, `hsvaToRgba`, `rgbaToHex`, `hexToRgba`). Gradient editor lets users add/remove/reorder stops via `GradientStopBar`.

Everything below the popover is a pure controlled component: props-in (`paint`, `onChange`), callback-out. No internal state beyond picker-local interaction (e.g., which stop is being dragged).

### Drag system

Framework-agnostic `DragManager` handles the raw pointer events, distance threshold, and pointer-capture. `DragProvider` + `useDraggable` are thin React bindings on top. Consumers register via `useDraggable({ id, getDragGroup, onDrop })`.

- Activation distance threshold prevents accidental drags.
- `getDragGroup(id)` callback resolves which items move together (used by the layer-panel multi-select).
- No built-in reordering logic: the consumer implements drop behavior in `onDrop`.
- `callbacksRef` pattern keeps callbacks fresh across renders without recreating the `DragManager`.

Used by the layer tree in `apps/web`.

### `Input` compound (incl. numeric scrub)

`Input` is a compound family (`Input.Provider`, `Input.Root`, `Input.Value`, `Input.DragLabel`, `Input.Action`, `Input.Suffix`, …) that powers every text and numeric field in the inspector. The numeric variant supports drag-to-change via `Input.DragLabel`: holds focus for keyboard typing, switches to `pointerdown`-drag when the user grabs the label slot. Includes alt-for-fine and shift-for-coarse multipliers, used by x/y/w/h/rotation, opacity, font size, etc.

### `useDraftEditor` (draft / commit / cancel / parse-error)

Generic controller for text inputs that need to validate before committing. Mirrors external state when idle, holds a draft while the user types, runs `parse(draft)` on Enter / blur, surfaces a parse error without snapping back. Used everywhere the input persists structured values: padding shorthand, hex colors, RGBA channels, line-height, page name, set name, color-modifier amount, etc. The returned `bindings` (`value` / `onChange` / `onBlur` / `onKeyDown`) spread directly onto the `<input>`; spread first so explicit props override.

### CSS shorthand utilities

`inputs/parseCssShorthand.ts` parses 1/2/3/4-value CSS shorthands respecting `baseFontSize` (so `1rem` matches `16` when base is 16). Two expanders, `expandShorthandToSides` (top/right/bottom/left) and `expandShorthandToCorners`, turn the parsed values into named slots. Backs the auto-layout padding shorthand and the corner-radius shorthand inputs.

### Context-menu submenus

`ContextMenu.Sub` / `Sub.Trigger` / `Sub.Content` render nested menus on Floating UI's nested-menu pattern (`FloatingTree` + per-level `FloatingNode`): submenus portal to the body and flip/shift to stay in the viewport, open on `safePolygon`-aware hover or `→`, close on `←` / `Esc`, with `useListNavigation` roving-tabindex keyboard nav. One submenu branch is open at a time (the tree collapses siblings). The public compound API is unchanged; the old hand-rolled `useContextMenu` state hook is gone.

`ContextMenu.OpenAt x y` opens the root menu at a client point as it mounts (first item focused), for a menu a gesture asks for rather than a click, such as a connection dropped on empty canvas; the root's `onDismiss` reports Escape or an outside press, a chosen item its own `onSelect`.

### One look for everything that opens

What opens from a field (`Select`, a picker behind a `SelectTrigger`) is a `FieldMenu`: the field's own fill, edge and width, joined to it, with `data-menu-side` on the trigger straightening the corners where the two meet. What opens from anything else (a context menu, a button's menu) stands on a `MenuCard`. Both hold the same rows (`menuRowClassName`), lit by the pointer or the keyboard and quietly filled when checked. There is no native `<select>`, and no second menu appearance.

### Dialogs & popovers

`Dialog` and `Popover` render through `FloatingPortal` and position via the overlay subsystem (Floating UI `autoUpdate` + the `overlayMiddleware` preset). `Popover` accepts an `HTMLElement` or `DOMRect` anchor; `ColorPickerPopover` passes a rect from the click target. The draggable `Dialog` variant is a non-modal movable panel (drag-bounds via `useDragBounds`); centered dialogs are modal.

## Overlay subsystem (`@repo/ui-kit/overlays`)

All anchored overlays (popovers, menus, dropdowns, autocompletes) and draggable
modals run on **Floating UI** through one subsystem. `@repo/ui-kit` is the SOLE
owner of `@floating-ui/react`: `overlays/floating.ts` is the only file that
imports it (a curated re-export), so the positioning engine has a single swap
point. Consumers (ui-kit components AND apps/web features) import from
`@repo/ui-kit/overlays`, NEVER `@floating-ui/react` directly.

Three exposure levels:

1. **Ready-made components**: `Popover`, `ContextMenu`, `Dialog`,
   `ColorPickerPopover`. The 90% case.
2. **`useOverlay({ open, onOpenChange, anchor, placement, role, dismiss })`**:
   composition of `useFloating` + the `overlayMiddleware` preset (offset/flip/
   shift/**size** → caps height to the viewport, so a tall popover scrolls
   instead of overflowing) + `useDismiss` + `useRole`. `anchor` accepts an
   `HTMLElement | DOMRect | { x, y }`. Returns `setFloating` (a callback ref:
   spread `ref={setFloating}`), `floatingStyles`, `context`, `getFloatingProps`.
3. **Curated primitives** (`floating.ts`): `useFloating`, `useListNavigation`,
   `useHover`/`safePolygon`, `FloatingPortal`, `FloatingFocusManager`,
   `FloatingTree`, the middleware, etc., for bespoke composition.

**Drag bounds** (Floating UI only does anchored positioning): `clampOffscreen`
(pure) + `useDragBounds({ targetRef, handleSelector, active })` keep a
free-dragged modal at least `1 - MAX_OFFSCREEN_RATIO` (20%) on screen, and
re-clamp on resize / re-show so a modal can never be lost off-screen. `Dialog`'s
draggable variant uses it.

## Design rules

- **No state management library**: purely presentational, ready for any React app.
- **Pointer Events API** everywhere, not Mouse API. Multi-touch works without extra glue.
- **Pointer capture** on drag so tracking continues outside the element bounds.
- **Granular exports**: tree-shakeable, imports mirror folder structure.
- **No domain imports**: ui-kit depends on `@repo/paint` for color types; never on `@repo/engine` or higher.

## Testing

```bash
pnpm ui-kit:test
pnpm --filter @repo/ui-kit test:watch
```
