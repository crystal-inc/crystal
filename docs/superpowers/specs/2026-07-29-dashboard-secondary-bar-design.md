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

## Composition

### Shared AppShell

The outer AppShell grid remains unchanged. A global third grid row would impose
dashboard structure on the editor and require editor-specific overrides.

AppShell continues to provide the shared bar-height metric. Existing titlebar,
right-control, and inspector offsets derive from it.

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

The right-side collapse control remains outside the floating panel and is
vertically centered in the same second bar. No editor zoom control appears in
this dashboard bar. The right track begins at viewport `y = H`; it uses the same
work surface background as the main area. Its floating `Panel.Root` uses local
`top = H`, producing viewport `y = 2H`, while its `AI history` heading stays
inside the floating panel. This local coordinate is intentional because the
dashboard panel is absolutely positioned inside the row-two right track.

When AI history is collapsed, the second bar and its toggle remain mounted and
the main page header keeps the same height. Expanding it restores the panel at
the same `y = 2H` boundary.

### Editor

The editor keeps its current composition:

- full-width titlebar in the first bar;
- zoom and collapse controls in a right-only second bar;
- floating inspector below those controls;
- canvas visible behind the right-only second bar.

The shared AppShell constant is the only bar-height metric. Other AppShell
metrics may participate in formulas for control and horizontal offsets.
`RightControls` starts at `H + (H - controlHeight) / 2`; the editor inspector,
which is positioned against the frame, starts directly at `2H`. The canvas
frame continues at `y = H`, so the canvas stays visible underneath the
right-only second control bar.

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

DOM tests verify:

- one shared AppShell bar-height metric controls the titlebar and secondary bar;
- the dashboard page header uses that height;
- the dashboard second bar contains the page title on the left and only the
  AI-history toggle on the right;
- no editor zoom control appears in the dashboard;
- the floating AI-history panel begins at viewport `y = 2H` in expanded state
  and returns to that boundary after collapse/expand;
- the AI-history heading remains inside the floating panel;
- every dashboard route has exactly one `h1`; the Agent prompt uses `h2`;
- project headers preserve the breadcrumb and do not introduce additional
  project-query calls;
- the editor's titlebar, right controls, and inspector offsets derive from the
  same bar metric while the canvas frame remains visible from `y = H`.

Playwright MCP verifies the rendered dashboard and editor geometries at runtime,
including the vertical positions of both bars, the collapse control, and the
floating panel.
