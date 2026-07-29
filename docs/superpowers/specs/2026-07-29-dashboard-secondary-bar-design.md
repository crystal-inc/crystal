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
only a titlebar, because it governs both levels.

## Composition

### Shared AppShell

The outer AppShell grid remains unchanged. A global third grid row would impose
dashboard structure on the editor and require editor-specific overrides.

AppShell continues to provide the shared bar-height metric. Existing titlebar,
right-control, and inspector offsets derive from it.

### Dashboard

The dashboard work surface contains a reusable `WorkspacePageHeader` as its
first child. It has the shared AppShell bar height, aligns the page title
vertically, and leaves page content below it.

Each page remains responsible for its own title. This preserves feature
ownership and lets a project page render its fetched project name without a
second query in the router or shell.

The right-side collapse control remains outside the floating panel and is
vertically centered in the same second bar. The right track uses the same work
surface background as the main area. The floating AI-history panel begins
exactly after the shared second-bar height, while its `AI history` heading stays
inside the floating panel.

### Editor

The editor keeps its current composition:

- full-width titlebar in the first bar;
- zoom and collapse controls in a right-only second bar;
- floating inspector below those controls;
- canvas visible behind the right-only second bar.

Only the shared AppShell metric is used to calculate these heights and offsets.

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
- the floating AI-history panel begins after the secondary bar;
- the AI-history heading remains inside the floating panel;
- the editor's titlebar, right controls, and inspector offsets still derive
  from the same metric.

Playwright MCP verifies the rendered dashboard and editor geometries at runtime,
including the vertical positions of both bars, the collapse control, and the
floating panel.
