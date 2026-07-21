# Native Canvas Live Resize

## Problem

During continuous macOS window resizing, the editor's native canvas visibly lags behind the window. The web build does not expose the same gap because its DOM canvas has `width: 100%` and `height: 100%`: CSS stretches the last rendered frame immediately while `ResizeObserver` updates the backing store.

The native build uses a transparent DOM canvas only for layout and input. The visible Metal layer is sized separately through `set_canvas_rect`, and its drawable is rebuilt separately through `resize_surface`. Both updates currently originate from `ResizeObserver`, so the native layer can keep its previous bounds until the observer and IPC path run.

## Goal

While the user drags a desktop window edge, the visible native canvas must follow every browser `window.resize` event delivered by the webview without leaving a stale or empty strip. The operating system's event frequency is outside this change's control. The final canvas geometry and device-pixel backing size must remain accurate after layout settles.

## Non-goals

- Changing editor panel layout or sizing rules.
- Changing canvas pan or zoom behavior.
- Replacing the Metal renderer or Tauri IPC boundary.
- Adding a desktop-only dependency to the shared renderer package.
- Changing browser behavior beyond using the same resize signal it already exposes.

## Design

### Resize sources

The canvas geometry and density watchers will listen to both:

1. `window.resize`, which supplies the immediate live-resize signal; and
2. `ResizeObserver`, which remains the authoritative signal for element-level layout changes such as panel resizing or collapsing.

The existing device-pixel-ratio media query remains unchanged.

### Native layer geometry

`wireCanvasRect` will push the current `getBoundingClientRect()` to `setCanvasRect` on every delivered `window.resize` event. The existing `ResizeObserver` callback will continue to push the settled element rect. Duplicate equal-size notifications are acceptable because `set_canvas_rect` is idempotent and geometry-only.

This mirrors the web build's perceptual behavior: the visible surface follows the viewport immediately, while the exact layout observer still reconciles the final result.

### Renderer backing surface

`installCanvasDensityWatcher` will treat `window.resize` as another density-application trigger. Window resize events will be coalesced through `requestAnimationFrame`, so continuous dragging can schedule at most one backing-surface application per frame. The existing engine callback already re-reads `container.clientWidth`, `container.clientHeight`, and `devicePixelRatio`, skips the backing-store rebuild when dimensions are unchanged, invalidates rendering, and repaints. `ResizeObserver` remains a direct authoritative reconciliation after layout changes; if it fires while a window-resize animation frame is pending, it cancels that frame before applying the exact observed layout once.

No extra native/Tauri event abstraction is introduced. This keeps web and native on one shared resize path and avoids coupling the renderer package to the desktop shell.

### Lifecycle

Both watchers will remove their `window.resize` listeners in their existing teardown paths. The density watcher will also cancel a pending animation frame. After teardown, later resize events and previously scheduled frame callbacks must not call the host or renderer.

## Testing

- Extend `wireCanvasRect` tests to prove that a window resize immediately pushes the latest canvas rect.
- Prove that teardown removes the window listener and prevents later geometry pushes.
- Add focused tests for `installCanvasDensityWatcher` proving that window resize schedules the supplied apply callback at most once per animation frame, that `ResizeObserver` supersedes pending scheduled work, and that destroy removes the listener and cancels pending work.
- Preserve existing tests for `ResizeObserver`, DPR changes, and final zero-rect cleanup.
- Run targeted product and renderer tests, type checks, and lint for changed packages.

## Success criteria

- Dragging a macOS window edge no longer leaves the native canvas at its previous size while the window grows.
- Element-only layout changes still update through `ResizeObserver`.
- Moving between displays with different DPR still resizes correctly.
- No resize callbacks fire after canvas teardown.
- Existing user changes in the working tree remain untouched.
