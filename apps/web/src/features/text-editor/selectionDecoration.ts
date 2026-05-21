import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

/**
 * PM plugin that renders the active text-selection band as a styled DOM span,
 * positioned by PM itself. Decouples us from browser `::selection` (limited
 * CSS surface, OS-dependent painting) and from a parallel canvas-side
 * positioning pipeline (would double-paint and drift from PM's DOM model).
 *
 * Mechanism: `Decoration.inline(from, to, { class: 'glaze-text-selection' })`
 * wraps the selected range in a span that the browser renders at the exact
 * PM-managed positions — same source-of-truth PM uses for the (now suppressed)
 * native `::selection`. CSS for `.glaze-text-selection` lives next to the
 * `::selection { background: transparent }` suppression in `EditorMount`.
 *
 * Collapsed selection produces no decoration — the caret overlay
 * (`TextEditOverlayRenderer.drawCaret`) handles that case in PixiJS.
 */
const key = new PluginKey('glaze-selection-decoration');

export function selectionDecorationPlugin(): Plugin {
  return new Plugin({
    key,
    props: {
      decorations(state) {
        const sel = state.selection;
        if (sel.empty) return DecorationSet.empty;
        return DecorationSet.create(state.doc, [
          Decoration.inline(sel.from, sel.to, { class: 'glaze-text-selection' }),
        ]);
      },
    },
  });
}
