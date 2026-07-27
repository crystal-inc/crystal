# Zoom Inspector Stack

## Goal

Turn the passive zoom percentage above the right inspector into a functional
zoom control that opens a black zoom module above Properties. The right rail
must use normal flex layout so opening this module reduces the available height
of Properties instead of overlapping it or manually changing offsets.

## Control Row

The existing controls remain inside the 42 px band above the right inspector.
They are split into two surfaces with an 8 px gap:

1. A 30 px-high zoom capsule containing the live percentage on the left and a
   sliders/settings icon on the right.
2. The existing 30 px inspector visibility button.

The entire zoom capsule is the trigger. It exposes an expanded state through
`aria-expanded` and identifies the zoom module through `aria-controls`.
The inspector visibility button keeps its current behavior and remains
independent from the zoom module.

## Right Inspector Stack

The right inspector becomes one fixed rail positioned by the existing panel
width, `topOffset`, right offset, and bottom offset. Inside that rail:

- layout direction is vertical
- modules are separated by 8 px
- the optional zoom module is a non-growing, content-height card
- Properties uses the remaining height with `flex: 1` and `min-height: 0`

When the zoom module opens, Properties moves down and becomes shorter. Closing
the zoom module restores the space automatically. No module computes or writes
a new top offset.

The stack seam must be reusable for future inspector modules. It should not
change the docked left panel or require the left panel to participate in the
stack.

## Zoom Module

The zoom module is a compact black card with 16 px rounding, white primary text,
subdued secondary labels/shortcuts, and the shared editor surface shadow. Its
width matches Properties.

It contains five actions:

- Zoom in
- Zoom out
- Zoom to 100%
- Fit canvas
- Fit selection

`Fit selection` is disabled when there is no selected node. The other actions
are available whenever the module is open. Triggering an action keeps the zoom
module open so Zoom in and Zoom out can be pressed repeatedly.

## Zoom Behavior

Zoom in, Zoom out, and Zoom to 100% preserve the world point currently at the
center of the visible canvas. They use the same discrete zoom ladder and
viewport math as the existing keyboard shortcuts.

Fit canvas frames the active page's root nodes. Fit selection frames the current
selected node IDs. Both use the existing `focusNodes`/fit-bounds path, including
its no-op behavior for empty or degenerate bounds and an unmeasured canvas.

UI and keyboard zoom actions must share one action module so their behavior
cannot drift.

## State and Component Boundaries

A primary-inspector composition component owns the zoom-module open state. It
renders:

- the control row
- the fixed right inspector stack
- the optional zoom module
- the existing Properties panel

The control row receives the open state and toggle callback as props. The zoom
module owns only its presentation and action buttons. Viewport changes continue
through existing Zustand stores and action helpers; no React effect is needed.

Closing Properties through the inspector visibility button does not implicitly
close the zoom module. If Properties is hidden while the zoom module is open,
the zoom module remains available in the right rail. Closing the zoom module
does not affect Properties visibility.

## Accessibility and Dismissal

- The zoom capsule is a real button with `aria-expanded` and `aria-controls`.
- The zoom module is a labelled region associated with the trigger.
- Each action is a button with a direct accessible name.
- `Fit selection` uses the native disabled state when unavailable.
- The module closes only by toggling the capsule again; zoom actions do not
  dismiss it.

## Verification

Focused tests should prove:

- the capsule contains the live percentage and settings icon
- clicking anywhere on the capsule opens and closes the zoom module
- the zoom module and Properties are siblings in a vertical flex stack
- Properties uses remaining height rather than a computed offset
- each zoom action updates the viewport through the shared action path
- Fit canvas frames root nodes
- Fit selection frames selected nodes and is disabled without selection
- the inspector visibility button remains independent
- the 30 px control height and existing right/top positioning remain unchanged

## Implemented deviation (2026-07-27)

The zoom module ships as a POPOVER anchored to the capsule, not as a sibling
card inside the inspector stack — opening it therefore overlays the canvas
instead of shortening Properties. Everything else holds: the capsule is the
trigger with `aria-expanded` / `aria-controls`, the module is a labelled region,
actions route through the shared `core/operations/viewport/zoomActions` module,
and the visibility toggle stays independent.

`Panel.Stack` is still the seam described above and Properties still takes the
remaining height through it, so moving the module into the stack later is a
change of parent, not a rewrite.
