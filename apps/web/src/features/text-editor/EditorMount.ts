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
// overlay. Three rules:
//   1. Suppress the browser's native `::selection` paint and `caretColor` —
//      `selectionDecorationPlugin` renders both selection band and caret as
//      DOM overlays; the natives would double-paint with browser defaults.
//   2. `.glaze-text-selection` — per-line rects emitted by the plugin.
//      `color-mix` gives `--selection` 30% alpha so the PixiJS-rendered
//      glyphs underneath stay visible through the translucent band.
//   3. `.glaze-caret` + `@keyframes glaze-caret-blink` — 1px-wide vertical
//      strip positioned by PM via `coordsAtPos`. The 1.06s step-end animation
//      matches the platform-standard caret blink rate. Restart-on-move is
//      automatic — the overlay wipes and rebuilds on every PM transaction,
//      so each new caret element starts the animation fresh at `opacity: 1`.
let pmStylesInjected = false;
function injectPMStyles(): void {
  if (pmStylesInjected || typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.textContent =
    `.ProseMirror::selection,.ProseMirror *::selection{background:transparent;}` +
    `.glaze-text-selection{` +
      `background-color:color-mix(in srgb,var(--selection) 30%,transparent);` +
    `}` +
    `.glaze-caret{` +
      `width:1px;` +
      `background-color:var(--foreground,#000);` +
      `animation:glaze-caret-blink 1.06s step-end infinite;` +
    `}` +
    `@keyframes glaze-caret-blink{` +
      `0%,50%{opacity:1;}` +
      `50.01%,100%{opacity:0;}` +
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
