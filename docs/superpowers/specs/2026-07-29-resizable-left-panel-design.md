# Resizable Left Panel Design

## Goal

Make resizing the left application panel a default capability of the shared
shell, while keeping editor-only canvas compensation inside the editor feature.

The shared geometry is:

- default width: 240 px;
- minimum width: 180 px;
- maximum width: 400 px.

The width remains available after collapsing and reopening the panel.

## Architecture

`shared/panel` remains the owner of panel interaction state and behavior:

- pointer dragging;
- keyboard resizing;
- min/max clamping;
- collapsed state;
- debounced persistence.

`shared/app-shell` owns how that behavior is composed into the application
layout. `useAppShellLeftPanelController` supplies the shared left-side defaults,
while `AppShell.LeftPanel` reads its width from the surrounding `Panel.Provider`
and includes the shared resize handle by default. Consumers do not repeat
geometry, pass the same width separately, or remember to mount a handle.

Both the editor and workspace dashboard use the same left-panel controller and
only inject their own persistence adapter. They keep separate persistence keys
because the panels display different content and a useful width in one surface
should not silently resize the other.

The editor keeps its existing `CanvasShellFrame`. It measures the visible canvas
rectangle from the resulting DOM layout and publishes it to the canvas viewport
store. No canvas behavior or canvas dependency enters `shared/panel`,
`shared/app-shell`, or the workspace dashboard.

## Component Contract

The composed left panel has the following structure:

```tsx
<Panel.Provider {...leftPanel}>
  <AppShell.LeftPanel aria-label="…">
    <Panel.Root as="div" variant="docked">
      {content}
    </Panel.Root>
  </AppShell.LeftPanel>
</Panel.Provider>
```

`AppShell.LeftPanel`:

- derives expanded width from `Panel.Provider`;
- reads collapsed visibility from the existing `AppShell.Provider`, renders
  width zero, and removes content when collapsed, as it does today;
- exposes one shared `Panel.ResizeHandle` while expanded;
- remains the layout landmark and grid-column owner.

`Panel.Root` continues to own only the visual panel surface. Call sites no
longer mount their own left resize handle.

## Persistence

The editor continues using its editor-scoped sidebar width key.

The workspace dashboard adds
`APP_SHELL_STORAGE_KEYS.workspaceLeftWidth` next to its existing collapsed-state
key. The storage adapter stays local today and remains replaceable by the future
persistence layer without changing components.

Stored values outside 180–400 px are clamped by `usePanelController` when read.

## Failure and Edge Cases

- Corrupt, missing, or unavailable local storage falls back to 240 px.
- Pointer and keyboard resizing cannot exceed 180–400 px.
- Collapsing does not discard the most recent expanded width.
- The resize handle is absent from the accessibility tree while collapsed.
- A dashboard resize changes only layout width; it never calls canvas stores or
  renderer APIs.
- An editor resize causes the existing `CanvasShellFrame` measurement to update
  naturally through layout observation.

## Testing

Tests are behavior-first:

1. A shared AppShell DOM test proves that an expanded left panel gets one
   accessible resize separator by default and derives its width from the panel
   controller.
2. A workspace-dashboard integration test resizes the left panel through the
   separator and verifies the visible width, the 180–400 px limits, and the
   workspace-scoped persisted value.
3. An editor shell test verifies that the refactor leaves exactly one left resize
   separator and keeps canvas viewport compensation editor-local.
4. Existing shared panel tests continue covering pointer direction, keyboard
   controls, clamping, collapse, and debounced persistence.
5. Playwright MCP verifies both dashboard and editor at runtime, including
   resizing, collapsing, reopening, and absence of browser console errors.
