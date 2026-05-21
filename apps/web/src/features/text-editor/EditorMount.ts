import { EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import type { TextPreset } from '@repo/engine/nodes';
import { buildTextKeymap } from './keymap';
import { buildPresetStoredMarks } from './storedMarks';
import { selectionDecorationPlugin } from './selectionDecoration';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { useEditingStore } from '@/features/editor/core/stores/editing';

export interface MountedEditor {
  view: EditorView;
  destroy: () => void;
}

export interface MountTextEditorOptions {
  fragment: Y.XmlFragment;
  preset: TextPreset;
  hostElement: HTMLElement;
  onExit: () => void;
}

// Inject CSS once per document for the PM contenteditable inside the editor
// overlay. Two rules:
//   1. Suppress the browser's native `::selection` paint — we render the
//      selection band ourselves via `selectionDecorationPlugin`, so the
//      native pseudo-element would double-paint over our styled span.
//   2. Style `.glaze-text-selection` (the class added by the decoration
//      plugin). Uses `color-mix` to give the theme's `--selection` a 30%
//      alpha — the PixiJS-rendered glyphs underneath stay visible through
//      the translucent band. `border-radius` rounds the corners — something
//      `::selection` itself ignores on most browsers.
let pmStylesInjected = false;
function injectPMStyles(): void {
  if (pmStylesInjected || typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.textContent =
    `.ProseMirror::selection,.ProseMirror *::selection{background:transparent;}` +
    `.glaze-text-selection{` +
      `background-color:color-mix(in srgb,var(--selection) 30%,transparent);` +
      `border-radius:2px;` +
    `}`;
  document.head.appendChild(style);
  pmStylesInjected = true;
}

export function mountTextEditor(options: MountTextEditorOptions): MountedEditor {
  injectPMStyles();
  const { fragment, preset, hostElement, onExit } = options;

  const plugins: Plugin[] = [
    ySyncPlugin(fragment),
    selectionDecorationPlugin(),
    ...buildTextKeymap(fragment),
    keymap({
      Escape: (_state, _dispatch, view) => {
        view?.dom.blur();
        onExit();
        return true;
      },
    }),
  ];

  const state = EditorState.create({ schema: textSchema, plugins });

  const view: EditorView = new EditorView(hostElement, {
    state,
    // `function` syntax (NOT arrow) + explicit `this: EditorView` annotation
    // so PM binds `this` to the EditorView instance — including during the
    // constructor itself, when the outer `view` const is still in TDZ
    // (ySyncPlugin _forceRerender dispatches a transaction from inside
    // `new EditorView(...)`).
    dispatchTransaction(this: EditorView, tr: Transaction) {
      const next = this.state.apply(tr);
      this.updateState(next);
      // Push the new PM selection into the editing store so caret/selection
      // consumers (renderers, scrub labels, …) reflect the live cursor.
      // Collapsed → null range; expanded → numeric range.
      const { from, to } = next.selection;
      useEditingStore.getState().updateCursor(
        from,
        from === to ? null : from,
        from === to ? null : to,
      );
    },
  });

  // The contenteditable inside is transparent — the PixiJS canvas is the
  // visible surface. We keep it in the DOM so the browser handles IME,
  // selection, and keyboard events natively.
  const editable = view.dom as HTMLElement;
  editable.style.color = 'transparent';
  editable.style.caretColor = 'transparent';
  editable.style.outline = 'none';
  editable.style.minHeight = '100%';
  editable.style.width = '100%';
  // Required by PM for correct line-break measurement. We don't load the
  // full prosemirror.css (our editable is transparent and PixiJS renders
  // the glyphs) — just this one critical rule.
  editable.style.whiteSpace = 'pre-wrap';

  // Set initial stored marks immediately so the very first character inherits
  // preset attrs even before the focus event fires.
  view.dispatch(view.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));

  return {
    view,
    destroy: () => {
      view.destroy();
    },
  };
}
