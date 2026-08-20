# Compact Canvas Settings Design

**Status:** Approved for implementation

**Date:** 2026-08-13

## Summary

Replace the oversized default inspector shown when nothing is selected with a compact module. The module keeps the existing `Preferences` section and adds a clear `Canvas settings` launcher. The launcher opens a popover containing only the canvas background pattern and color controls.

Selecting content, editing a path, or activating the frame tool replaces the compact module with the existing full inspector.

## Problem

The current default inspector reserves the full right-hand column for two collapsed rows. Most of the surface is empty, so the panel appears heavier and more permanent than the small amount of available content warrants.

## Goals

- Make the no-selection state compact and visually consistent with the editor's floating module language.
- Keep canvas background settings discoverable through a labeled launcher.
- Keep the existing `Preferences` section and its current controls and behavior.
- Preserve the existing full inspector for selectable or tool-specific content.
- Preserve canvas background persistence and live color-preview behavior.

## Non-goals

- Do not move theme, base font size, or accessibility preferences into the canvas popover.
- Do not change the contents or behavior of selection, path-editing, or frame-preset inspectors.
- Do not change stored canvas preference data or persistence keys.
- Do not change the globally collapsed editor-chrome behavior: when the outer panels are collapsed and there is no inspectable content, the default inspector remains absent.

## User experience

### Default state

When no node is selected, no path is being edited, and the frame tool is inactive:

1. The zoom and inspector visibility controls remain unchanged.
2. A short, non-resizable floating module appears beneath those controls when the inspector is visible.
3. The first row is a `Canvas settings` button with a canvas-related icon and trailing chevron.
4. The second row is the existing collapsed `Preferences` section.
5. The module is content-height by default. Its height is capped to the available viewport space and its body scrolls when expanded preferences exceed that cap, but the module does not expose a resize handle.

### Canvas settings popover

Activating `Canvas settings` opens a compact `left-start` popover beside the module, using the existing editor popover and floating-surface vocabulary. Shared collision handling repositions it when viewport space is limited.

The popover contains only:

- the existing dotted/plain background pattern segmented control;
- the existing background color control and color picker.

The trigger exposes its expanded state to assistive technology. Escape or an outside press closes the popover. Changing inspector content unmounts the compact state and therefore also closes the popover.

### Transition to inspectable content

The compact module is replaced by the existing full, resizable inspector when `useInspectorContent` resolves to:

- `selection`;
- `path`;
- `frame-presets`.

Clearing the selection or leaving those modes returns to the compact module. The inspector's existing user-controlled collapsed state remains authoritative.

## Component design

`useInspectorContent` remains the single source of truth for the inspector mode.

`Inspector` owns the visual shell decision:

- `default` renders a dedicated compact floating module without `Panel.ResizeHandle`;
- all other modes render the existing flex-filling, resizable inspector module.

The default module contains:

- a focused `CanvasSettingsLauncher` responsible only for its trigger and local popover-open state;
- the existing `PreferencesSection` rendered with its current inline disclosure behavior.

The background controls currently embedded in `PageSection` move into a focused `CanvasBackgroundControls` component. The popover composes this component without a second accordion header. Because `PageSection` has no other runtime consumer, its obsolete wrapper and section-specific test are removed; coverage moves to the launcher and background-controls tests.

`PrimaryPropertiesPanel` continues to own only full inspector content. It no longer needs to represent the `default` state visually.

## State and data flow

No new domain or persistent state is introduced.

- Popover visibility is local UI state in `CanvasSettingsLauncher`.
- Background reads and discrete writes continue through `useCanvasPreferences`.
- Pattern changes continue to persist immediately.
- Color-picker drags continue through `useOwnedCanvasBackgroundLiveEditSession`: begin, preview, commit on interaction end, and cancel on dismissal.
- The current canvas background store shape and storage key remain unchanged.

Because the launcher belongs exclusively to the `default` render branch, switching inspector mode destroys its local open state without cross-component synchronization.

## Edge cases

- Closing the popover during an unfinished color interaction cancels the preview so no transient background remains.
- If the inspector itself is hidden, neither the compact module nor its popover remains visible.
- Reopening the compact state reads the latest persisted canvas background values.
- Narrow or short viewports rely on the shared overlay collision handling and a capped, scrollable module body rather than overflowing the editor shell.

## Testing and verification

Automated DOM tests should verify:

- the default inspector renders the compact module and no resize handle;
- `Canvas settings` opens a popover containing pattern and background color controls;
- the canvas popover does not contain theme, base font size, or accessibility controls;
- Escape and outside interaction close the popover;
- changing from `default` to selection, path editing, or frame presets removes the compact module and renders the existing full inspector;
- returning to `default` restores the compact module;
- `Preferences` retains its existing disclosure and contents;
- existing canvas background live-edit and persistence tests continue to pass.

Manual visual verification should cover light and dark themes, the normal desktop editor width, a narrow inspector width, a short viewport with expanded preferences, and the transition between empty and selected states.

## Acceptance criteria

- The no-selection state no longer displays a tall, mostly empty inspector card.
- The compact module matches the existing floating editor surfaces in radius, spacing, typography, hover, focus, and shadow treatment.
- Canvas background controls are reachable from the labeled launcher in one click.
- Preferences remain available and behave as before.
- Selecting or otherwise inspecting content restores the full inspector without changing its existing behavior.
