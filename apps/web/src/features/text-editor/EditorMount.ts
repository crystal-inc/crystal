import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import type { TextPreset } from '@repo/engine/nodes';
import { buildTextKeymap } from './keymap';
import { buildPresetStoredMarks } from './storedMarks';
import { textSchema } from '@repo/engine/nodes/text/schema';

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

export function mountTextEditor(options: MountTextEditorOptions): MountedEditor {
  const { fragment, preset, hostElement, onExit } = options;

  const plugins: Plugin[] = [
    ySyncPlugin(fragment),
    ...buildTextKeymap(),
    keymap({
      Escape: (_state, _dispatch, view) => {
        view?.dom.blur();
        onExit();
        return true;
      },
    }),
  ];

  const state = EditorState.create({ schema: textSchema, plugins });
  const view = new EditorView(hostElement, {
    state,
    // Apply stored marks on focus so the first typed character inherits
    // preset run attrs. Re-applied on each focus in case the user clicks
    // away and back into an empty editor.
    handleDOMEvents: {
      focus: (v) => {
        if (v.state.doc.textContent.trim() === '') {
          v.dispatch(v.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));
        }
        return false;
      },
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

  // Set initial stored marks immediately so the very first character inherits
  // preset attrs even before the focus event fires.
  view.dispatch(view.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));

  return {
    view,
    destroy: () => view.destroy(),
  };
}
