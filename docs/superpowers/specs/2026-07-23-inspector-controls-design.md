# Inspector Controls Design

## Goal

Add a compact control cluster above the floating right inspector. It must match
the supplied reference while using the editor's existing white floating-surface
system.

## Scope

The cluster contains exactly two controls:

1. A read-only canvas zoom indicator, rendered as the current rounded percentage
   (for example `100%`).
2. A button that hides or shows the right inspector.

No zoom menu, zoom buttons, inspector settings, or persistence are included.
The reserved space above the inspector remains available for future controls.

## Visual Design

- Render two separate adjacent tiles, not one enclosing pill.
- Each tile is white with the shared `--editor-surface-shadow` and no border.
- Tiles use a compact rounded-square treatment matching the supplied reference.
- The zoom tile may be slightly wider to fit a three-digit percentage.
- The controls sit in the reserved strip above the inspector, aligned `12px`
  from the viewport's right edge.
- The gap between tiles is small and deliberate.
- The inspector toggle uses a right-panel icon and changes its accessible label
  based on visibility.
- Hover and pressed states use the existing neutral surface colors.

## Layout

- The controls are rendered inside the right `Panel.Provider` but outside
  `Panel.Root`.
- They use the same `right` offset as the inspector.
- Their vertical position fits between the `42px` desktop top bar and the
  inspector's existing `84px` top offset.
- The controls remain visible while the inspector is collapsed so the user can
  restore it.

## State and Data Flow

- `useViewport()` supplies the current canvas scale.
- The displayed value is derived during render as
  `Math.round(scale * 100) + "%"`.
- No effect or mirrored zoom state is introduced.
- `usePanelContext()` supplies `state.collapsed` and `actions.toggle`.
- The toggle button calls `actions.toggle` directly.
- Collapsing affects only the right inspector; the left panel and canvas remain
  unchanged.

## Component Boundary

Create a small template-local `InspectorControls` component. It owns only the
presentation and wiring of the two controls. `Layout.tsx` remains responsible
for placing it with the right panel provider.

## Accessibility

- The zoom value uses an accessible label such as `Canvas zoom`.
- The toggle is a native `button`.
- Its label is `Hide inspector` while open and `Show inspector` while hidden.
- The button has visible hover, pressed, and keyboard focus states.

## Verification

- Zoom percentage follows wheel, pinch, and keyboard zoom changes.
- Toggle hides the inspector while leaving the control tiles visible.
- A second toggle restores the inspector at its previous width.
- Controls align with the inspector's `12px` right offset and do not overlap its
  content.
- Formatting and `git diff --check` pass for touched files.
