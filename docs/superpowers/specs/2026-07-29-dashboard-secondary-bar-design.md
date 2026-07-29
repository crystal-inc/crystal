# Dashboard Secondary Bar Design

## Goal

Align the dashboard chrome with the editor's established vertical rhythm:

- the window titlebar occupies the first shell bar;
- the dashboard page title and AI-history collapse control occupy a second bar
  of exactly the same height;
- the floating AI-history panel starts below the second bar;
- the editor keeps its canvas-specific composition, where the second bar exists
  only over the inspector controls.

## Shared Metric

AppShell owns one semantic bar-height constant. Both the first titlebar and the
second control/header bar consume that same constant. Dashboard and editor code
must not repeat the pixel value or introduce a feature-local equivalent.

The metric remains `42px`. Its name must describe an AppShell bar rather than
only a titlebar, because it governs both levels. It is the sole bar-height
metric; control height, horizontal panel offset, and canvas gutter remain
separate AppShell metrics that may participate in derived positions.

All vertical geometry is defined in viewport coordinates from this value `H`:

- first bar: `y = 0..H`;
- second bar: `y = H..2H`;
- dashboard AI-history panel and editor inspector: start at `y = 2H`.

The right controls are vertically centered inside the second bar:
`top = H + (H - controlHeight) / 2`.

## Global Naming

The shell primitives started in the editor, but they are product-wide UI. Shared
code must not expose editor- or canvas-specific names for these concepts.

The AppShell metric vocabulary becomes:

- `TITLEBAR_HEIGHT` → `APP_SHELL_BAR_HEIGHT`;
- `CANVAS_CORNER_RADIUS` → `WORK_SURFACE_CORNER_RADIUS`;
- `CANVAS_GUTTER` → `WORK_SURFACE_GUTTER`;
- `INSPECTOR_WIDTH` → `RIGHT_PANEL_WIDTH`;
- `INSPECTOR_OFFSET` → `RIGHT_PANEL_OFFSET`;
- `INSPECTOR_MODULE_RADIUS` → `RIGHT_PANEL_MODULE_RADIUS`;
- `INSPECTOR_CONTROLS_TOP` → `RIGHT_CONTROLS_TOP`;
- `INSPECTOR_TOP_OFFSET` → `RIGHT_PANEL_TOP`.

The opaque chrome token family becomes product-wide as well:

- `editor-shell` → `app-shell`;
- `editor-surface` → `app-surface`;
- `editor-control` → `app-control`;
- `editor-control-hover` → `app-control-hover`;
- `editor-row-hover` → `app-row-hover`;
- `editor-inverted` → `app-inverted`;
- `editor-inverted-foreground` → `app-inverted-foreground`;
- `editor-ink` → `app-ink`;
- `editor-label-muted` → `app-label-muted`;
- `editor-surface-shadow` → `app-surface-shadow`;
- `editor-toolbar-active` → `app-toolbar-active`.

Each mapping applies both to the source custom property
(`--editor-shell-bg` → `--app-shell-bg`) and its Tailwind theme utility
(`--color-editor-shell` / `bg-editor-shell` → `--color-app-shell` /
`bg-app-shell`). The same rule covers foreground and non-background values.

The existing `floating-*` semantic tokens remain valid but point only to the
new global sources:

- `--floating-bg: var(--app-surface-bg)`;
- `--floating-inverted-bg: var(--app-inverted-bg)`;
- `--floating-inverted-fg: var(--app-inverted-foreground)`;
- `--floating-shadow: var(--app-surface-shadow)`.

This applies to CSS custom properties, Tailwind color utilities, shared
components, and their tests. Because the application is not in production, the
old `editor-*`, `CANVAS_*`, and shared `INSPECTOR_*` names are replaced rather
than retained as aliases. Canvas-specific names remain valid only inside the
editor adapter that integrates with the renderer.

### Migration Rule

This is a complete migration, not a compatibility transition. The final tree
must look as though the global architecture existed from day zero:

- “migration” describes only the branch-level change process; no migration
  mechanism exists in the final runtime or source architecture;
- no deprecated exports or aliases preserve the old metric/token names;
- no compatibility adapter, fallback token, dual-read path, temporary wrapper,
  or migration-only comment remains;
- no wrapper component preserves `CanvasShellFrame`;
- no old CSS custom properties or Tailwind utilities remain;
- `CanvasShellFrame.tsx` and the editor `shell/metrics.ts` re-export module are
  deleted;
- every production callsite and test moves to the new global vocabulary in the
  same change;
- old tests are rewritten around the new ownership boundaries instead of being
  duplicated beside new tests.

Repository searches for the retired shared names must return no results after
the migration, except historical design documents that intentionally discuss
the migration.

## Composition

### Shared AppShell

The outer AppShell grid remains unchanged. A global third grid row would impose
dashboard structure on the editor and require editor-specific overrides.

AppShell continues to provide the shared bar-height metric. Existing titlebar,
right-control, and inspector offsets derive from it.

AppShell also owns one `WorkSurfaceFrame` component. It is the sole source of
the visual boundary shared by dashboard content and the editor canvas:

- work-surface gutter on the right and bottom;
- optional left gutter when no docked sidebar already supplies that separation;
- the shared corner radius and inverse corner masks;
- `app-surface-shadow` between the work surface and the left/top shell chrome;
- a surface box that can either contain ordinary DOM content or mark the
  visible region of a renderer mounted elsewhere.

This component is named after the product-wide work surface, not the canvas.
It does not import editor stores or renderer code.

Its concrete API is:

```tsx
<AppShell.WorkSurfaceFrame
  leftInset={number}
  surfaceRef={ref}
  surfaceClassName={string}
>
  {children}
</AppShell.WorkSurfaceFrame>
```

The component renders:

1. a relative, flexing, `pointer-events-none` frame root;
2. one absolutely positioned inner surface box, receiving `surfaceRef` and
   `children`, with `top: 0`, `left: leftInset`,
   `right: WORK_SURFACE_GUTTER`, `bottom: WORK_SURFACE_GUTTER`, the shared
   radius, `overflow: hidden`, and `app-surface-shadow`;
3. pointer-transparent shell-colored gutter strips and inverse corner masks.

The inner surface is transparent by default. Dashboard code composes
`AppShell.WorkSurface` as its child to provide background, theme scope, and
interactive DOM content. The dashboard `WorkSurface` opts back into
`pointer-events-auto`. Editor code leaves the inner surface empty so the
full-window renderer remains visible and receives input beneath it.

`leftInset` is `0` while a docked left panel is expanded because that panel
already supplies the boundary. It is `WORK_SURFACE_GUTTER` after the left panel
collapses. Dashboard and editor use this same rule.

### Dashboard

The dashboard work surface contains a reusable `WorkspacePageHeader` as its
first child. Route page components render this header; the shell and router stay
title- and data-agnostic. It has the shared AppShell bar height, aligns the page
title vertically, and leaves page content below it.

Each page remains responsible for its own title. This preserves feature
ownership and lets a project page render its fetched project name without a
second query in the router or shell. The header accepts ordinary composed
children so the project page retains its existing Projects/project breadcrumb,
including its link behavior. Loading, error, and not-found project states keep
their existing `Project` title.

The dashboard has one `AppShell.WorkSurface` inside one
`AppShell.WorkSurfaceFrame`. That surface is a flex composition of the
route-owned page column and the AI-history track. The track is therefore a
child of the same background and framed boundary, not a third outer AppShell
grid column and not a separately painted surface. Opening or resizing the track
reduces the page column's available width; collapsing it returns that width.
The page grid and centered content consequently reflow around AI history
instead of being covered by it.

The right-side collapse control remains outside the floating card but inside
the shared dashboard work surface. It is vertically centered in the second bar.
No editor zoom control appears in this dashboard bar. The shared work surface
begins at viewport `y = H`; the floating `Panel.Root` uses local `top = H`,
producing viewport `y = 2H`, while its `AI history` heading stays inside the
floating card. The track reserves the card width and its internal offset, so
the card remains floating without becoming an overlay over page content.

When AI history is collapsed, the second bar and its toggle remain mounted and
the main page header keeps the same height. Expanding it restores the panel at
the same `y = 2H` boundary.

The main dashboard work surface is rendered inside
`AppShell.WorkSurfaceFrame`. It therefore has the same right/bottom floating
gap, rounded boundary, and subtle shadow against the sidebar and top chrome as
the editor work surface. Dashboard code does not set its own radius, gutter, or
shadow.

### Editor

The editor deliberately keeps a different composition:

- full-width titlebar in the first bar;
- zoom and collapse controls in a right-only second bar;
- floating inspector below those controls;
- canvas visible behind the right-only second bar.

Its inspector remains `AppShell.RightOverlay`, positioned against the outer
shell rather than nested in the canvas work surface. Opening, resizing, or
closing it does not change the canvas layout width. Dashboard and editor share
surface primitives and metrics, but their explicit compositions preserve these
different layout semantics without a boolean mode prop.

The shared AppShell constant is the only bar-height metric. Other AppShell
metrics may participate in formulas for control and horizontal offsets.
`RightControls` starts at `H + (H - controlHeight) / 2`; the editor inspector,
which is positioned against the frame, starts directly at `2H`. The canvas
frame continues at `y = H`, so the canvas stays visible underneath the
right-only second control bar.

The current `CanvasShellFrame` is removed and its responsibilities are split:

- editor `Layout` composes `AppShell.WorkSurfaceFrame` directly;
- an editor-local `usePublishCanvasViewportRect` hook supplies the `surfaceRef`,
  observes that shared frame's inner surface box, publishes its rect to
  `canvasViewportSizeStore`, and clears it on teardown.

The editor hook does not render or compose UI and owns no corner, gutter,
background, or shadow styling. Y.doc, renderer, viewport-store, and
canvas-measurement dependencies never enter the shared AppShell.

## Page Layout

Collection pages reuse the new dashboard page header and remove their previous
top padding around the title. Their toolbars and scrollable content retain the
existing horizontal and vertical spacing below the header.

The Agent page uses the same page header for the `Agent` title while retaining
its centered prompt heading and prompt content in the remaining work surface.

## Accessibility

- Every dashboard page keeps one `h1`.
- The Agent page's centered prompt heading becomes an `h2`, because `Agent` is
  the page title.
- The AI-history toggle retains its existing accessible expanded/collapsed
  labels.
- The floating panel remains a complementary landmark.

## Testing

Unit tests verify the metric formulas and global vocabulary. DOM tests verify
semantic output, ownership boundaries, and user-visible behavior:

- no shared AppShell metric or chrome token retains an editor/canvas-specific
  name;
- repository searches confirm that legacy components, exports, aliases, CSS
  tokens, and utilities are absent from production and test code;
- dashboard and editor both compose that shared frame;
- dashboard page content and AI history belong to the same work surface;
- the editor inspector remains an overlay outside the canvas work surface;
- the editor hook publishes and clears the measured visible rect without
  rendering or owning visual styles;
- the dashboard renders its page title, AI-history toggle, history landmark,
  and history content;
- collapse/expand preserves the page and resized panel state;
- no editor zoom control appears in the dashboard;
- the AI-history heading remains inside the floating panel;
- every dashboard route has exactly one `h1`; the Agent prompt uses `h2`;
- project headers preserve the breadcrumb and do not introduce additional
  project-query calls.

Playwright MCP verifies the rendered dashboard and editor geometries at runtime,
including the vertical positions of both bars, the collapse control, and the
floating panel. It verifies the continuous dashboard background, page reflow
when AI history opens/resizes, equal work-surface right/bottom gutters, the same
computed shadow at the dashboard and editor boundaries, and that the editor
inspector remains an overlay which does not resize the canvas layout.

Structural verification also asserts that `CanvasShellFrame.tsx` and the editor
`shell/metrics.ts` module no longer exist. Searches across production and test
sources reject `CanvasShellFrame`, shared `CANVAS_*` / `INSPECTOR_*` metrics,
`editor-*` chrome custom properties and utilities, and compatibility
re-exports.
