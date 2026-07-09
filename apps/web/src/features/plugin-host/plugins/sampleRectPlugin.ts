/**
 * The v1 bundled sample plugin — a real, runnable figma plugin the Plugins panel
 * ships so the two-context model (MAIN ↔ iframe UI ↔ scene) has something to
 * demonstrate end-to-end BEFORE any install-from-URL / manifest registry exists.
 *
 * It's an ORDINARY figma plugin: `main` runs in the glaze session (scene access,
 * no DOM), calls `figma.showUI(html)` to mount its own iframe UI (DOM, no scene),
 * and reacts to the UI's `{ pluginMessage }` posts by creating a rectangle. The
 * figma façade owns the `{ pluginMessage }` envelope on both sides, so this is
 * exactly the code an unmodified figma plugin would contain.
 *
 * TODO(phase: plugin-registry): replace the bundled list with a real
 * install-from-URL / manifest registry (fetch + validate a manifest, persist the
 * user's installed plugins). This sample is a stand-in, not a marketplace.
 */

import type { PluginModule } from '@glaze/universal-plugin/session';
import type { FigmaSessionLike } from '@glaze/universal-plugin/session';

/**
 * The plugin's UI, mounted as an inline-HTML `srcdoc` iframe (figma's model). The
 * button posts the figma `{ pluginMessage }` envelope to `parent`; the figma
 * façade unwraps it before the plugin's `onmessage` sees `{ type: 'create-rect' }`.
 */
const SAMPLE_UI_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      body { margin: 0; font: 13px system-ui, sans-serif; color: #111; padding: 12px; }
      button { width: 100%; padding: 8px 12px; font: inherit; cursor: pointer; border-radius: 6px; border: 1px solid #ccc; background: #f5f5f5; }
      button:hover { background: #ececec; }
    </style>
  </head>
  <body>
    <button id="add" type="button">Add rectangle</button>
    <script>
      document.getElementById('add').addEventListener('click', function () {
        parent.postMessage({ pluginMessage: { type: 'create-rect' } }, '*');
      });
    </script>
  </body>
</html>`;

/** A UI→main message shape this plugin understands. */
interface SampleUiMessage {
  type?: string;
}

export const sampleRectPlugin: PluginModule = {
  main(api) {
    const figma = api as FigmaSessionLike;
    figma.showUI(SAMPLE_UI_HTML, { width: 240, height: 140, title: 'Sample plugin' });
    figma.ui.onmessage = (message) => {
      const msg = message as SampleUiMessage | null;
      if (msg && msg.type === 'create-rect') {
        // Runs inside its own 'plugin: message' action → one undo entry per click.
        figma.createRectangle();
      }
    };
  },
};
