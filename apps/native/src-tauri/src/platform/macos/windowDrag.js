// Installed by the native shell at document start, before React, routes or HMR.
// The permanent top strip must not depend on a screen drawing a drag-region div.
(function () {
  // Matches APP_SHELL_BAR_HEIGHT; the behavioral test checks its lower boundary.
  const TITLEBAR_HEIGHT = 42;
  const controls = new Set([
    'A',
    'BUTTON',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'LABEL',
    'SUMMARY',
  ]);
  const controlRoles = new Set([
    'button',
    'link',
    'menu',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'tab',
    'checkbox',
    'radio',
    'switch',
    'option',
    'slider',
    'separator',
    'combobox',
    'listbox',
    'textbox',
    'spinbutton',
    'treeitem',
  ]);
  let doubleClick = null;

  function isDragArea(event) {
    if (event.clientY < 0) return false;
    const path = event.composedPath().filter((node) => node instanceof Element);
    if (
      path.some(
        (node) =>
          controls.has(node.tagName) ||
          controlRoles.has(node.getAttribute('role')) ||
          node.getAttribute('data-tauri-drag-region') === 'false' ||
          node.getAttribute('draggable') === 'true' ||
          (node.hasAttribute('contenteditable') &&
            node.getAttribute('contenteditable') !== 'false') ||
          (node.hasAttribute('tabindex') &&
            node.getAttribute('tabindex') !== '-1'),
      )
    )
      return false;

    if (event.clientY < TITLEBAR_HEIGHT) return true;
    // A taller shell header can extend the strip without making its existence
    // a prerequisite for window dragging (e.g. the 56px dashboard titlebar).
    return path.some((node) => {
      if (!node.hasAttribute('data-native-window-titlebar')) return false;
      const bounds = node.getBoundingClientRect();
      return bounds.top <= 0 && event.clientY < bounds.bottom;
    });
  }

  function invokeWindow(command) {
    void window.__TAURI_INTERNALS__
      .invoke(`plugin:window|${command}`)
      .catch((error) => {
        console.error('Native window gesture failed', error);
      });
  }

  // Capture on window: portals, covering layers and route-specific handlers
  // cannot swallow this gesture. Controls keep their own events unchanged.
  window.addEventListener(
    'mousedown',
    (event) => {
      doubleClick = null;
      if (
        event.button !== 0 ||
        event.ctrlKey ||
        (event.detail !== 1 && event.detail !== 2) ||
        !isDragArea(event)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.detail === 2) {
        doubleClick = { x: event.clientX, y: event.clientY, cancelled: false };
      } else {
        invokeWindow('start_dragging');
      }
    },
    true,
  );

  window.addEventListener(
    'mousemove',
    (event) => {
      if (
        doubleClick &&
        (event.clientX !== doubleClick.x || event.clientY !== doubleClick.y)
      ) {
        doubleClick.cancelled = true;
      }
    },
    true,
  );

  // macOS zoom commits on release and can be canceled by moving the pointer.
  window.addEventListener(
    'mouseup',
    (event) => {
      const pending = doubleClick;
      doubleClick = null;
      if (!pending || event.button !== 0 || event.detail !== 2) return;
      // Own the release even after cancellation so Tauri's legacy drag-region
      // listener cannot commit a second, unrelated zoom gesture.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (
        pending.cancelled ||
        event.clientX !== pending.x ||
        event.clientY !== pending.y ||
        !isDragArea(event)
      )
        return;
      invokeWindow('internal_toggle_maximize');
    },
    true,
  );
})();
