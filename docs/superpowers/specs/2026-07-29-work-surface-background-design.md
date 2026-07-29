# Shared Work Surface Background Design

**Date:** 2026-07-29
**Status:** Approved for specification

## Context

The editor canvas and the workspace dashboard both represent the application's
central work area. The editor currently gives that area a distinct default
background through `DEFAULT_CANVAS_PREFERENCES`, while the dashboard leaves its
Main track on the shell background.

The editor default was `#f6f7f8`. The approved shared default for both the
editor canvas and dashboard work surface is now `#fcfcfc`. A separate
`--canvas-bg` CSS variable also exists, but the renderer does not consume it.
Keeping that dead, canvas-specific name would make the new shared visual role
misleading and would leave more than one apparent source of truth.

## Goal

Give dashboard routes the same default work-area background as the editor
canvas while:

- setting the editor and dashboard default work surface to `#fcfcfc`,
- keeping sidebar, titlebar, and right-panel chrome unchanged,
- storing the default color in one neutral shared location,
- preserving editor-specific canvas preferences, dots, zoom, rendering, and
  panel behavior,
- exposing the central surface through the existing compound AppShell API.

## Architecture

Add a shared semantic constant:

```ts
export const DEFAULT_WORK_SURFACE_COLOR = '#fcfcfc';
```

The constant lives in a neutral `src/shared` module. It is the only literal
definition of the default central work-area color.

Add `AppShell.WorkSurface` as an explicit compound slot. The component fills
its parent, paints `DEFAULT_WORK_SURFACE_COLOR`, and accepts ordinary `div`
props so callers can compose their own content and layout classes. It does not
read panel state and does not introduce a visual-mode boolean prop.

Because the approved work surface remains light in every application theme,
the component also owns a small light semantic-token scope for content rendered
inside it. It overrides the foreground and dashboard surface/control variables
actually consumed by Main content. The overrides live with the component rather
than on the shell, so dark-mode sidebar, titlebar, and right-panel chrome keep
their normal dark tokens.

The dependency direction is:

```text
shared work-surface constant
  ├─> AppShell.WorkSurface
  └─> editor DEFAULT_CANVAS_PREFERENCES

WorkspaceAppShell
  └─> AppShell.WorkSurface
```

The shared primitive must not import editor or dashboard code.

## Composition

`WorkspaceAppShell` keeps `AppShell.Main` as the Main grid track and places one
`AppShell.WorkSurface` directly inside it. The existing centered content wrapper
stays inside that surface.

This limits the background to the center track below the titlebar:

- the left navigation remains shell chrome,
- the titlebar remains shell chrome,
- AI history and its reserved track remain unchanged,
- collapsing either panel continues to resize the Main track,
- the surface automatically follows the resulting available width.

The editor continues rendering its canvas in the existing full-window renderer
layer. It does not mount `AppShell.WorkSurface`, because doing so would cover the
native/render-core canvas. Its default preference imports the shared constant
instead.

## Theme and Customization

The first version deliberately uses the approved `#fcfcfc` default across
themes. No separate dark-mode work-surface value is introduced.

`AppShell.WorkSurface` therefore establishes a coherent light content scope
even when an ancestor has `.dark`. At minimum this covers the semantic
foreground ramp, editor surface/control backgrounds, and shared hover surface
used by the current dashboard routes. Adding a new semantic color to dashboard
Main content requires either proving it remains legible on this fixed-light
surface or adding it to the owned light scope.

An editor user's locally persisted canvas color continues to override the
default. `canvas-dot` remains editor-specific because dots are renderer
behavior, not a general work-surface concern.

Remove the unused `--canvas-bg` and `--color-canvas-bg` declarations. No renamed
CSS variable replaces them; the neutral TypeScript constant is the single
source consumed by both React layout and editor defaults.

## Error Handling

The surface has no asynchronous behavior or external state. A caller-supplied
`style.backgroundColor` may override the default through normal React style
composition, but the dashboard does not use that escape hatch.

Missing AppShell provider state is irrelevant to `WorkSurface`; it remains a
pure visual composition primitive.

## Testing

Use test-first coverage for:

- `AppShell.WorkSurface` painting `DEFAULT_WORK_SURFACE_COLOR` while preserving
  caller class names and ordinary props,
- `WorkspaceAppShell` placing the work surface inside Main rather than on the
  whole shell,
- editor `DEFAULT_CANVAS_PREFERENCES` consuming the shared color,
- the shared default remaining exactly `#fcfcfc`,
- representative foreground and card content remaining a light semantic scope
  under a `.dark` application ancestor, using computed-style browser coverage
  or an equivalent visual contrast regression,
- an architecture/style contract rejecting the obsolete `canvas-bg` name and
  duplicate `#fcfcfc` literals in product source.

Then run the shared AppShell, dashboard shell, canvas-preferences, editor shell,
and product typecheck/lint suites. Finish with platform-boundary,
production-bundle, and `git diff --check` verification.

## Non-goals

- adding another work-surface color or theme-specific default,
- changing canvas dot/grid rendering,
- changing persisted custom canvas colors,
- changing AppShell panel geometry,
- changing titlebar, sidebar, or AI-history backgrounds,
- introducing a dashboard-specific surface variant,
- adding theme-specific work-surface colors.
