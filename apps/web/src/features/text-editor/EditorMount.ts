import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import type { TextPreset } from '@repo/engine/nodes';
import { buildTextKeymap } from './keymap';
import { buildPresetStoredMarks } from './storedMarks';
import { textSchema } from '@repo/engine/nodes/text/schema';

if (typeof window !== 'undefined' && !(window as unknown as Record<string, unknown>).__textFocusLoggerInstalled) {
  (window as unknown as Record<string, unknown>).__textFocusLoggerInstalled = true;
  document.addEventListener('focusin', (e) => {
    console.log('[text-focus] focusin →', (e.target as HTMLElement)?.tagName, (e.target as HTMLElement)?.className?.slice?.(0, 80) ?? '');
  });
  document.addEventListener('focusout', (e) => {
    console.log('[text-focus] focusout ←', (e.target as HTMLElement)?.tagName, (e.target as HTMLElement)?.className?.slice?.(0, 80) ?? '');
  });
}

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
  console.log('[text-mount] mountTextEditor', { hasFragment: !!fragment, hostTag: hostElement?.tagName, preset: preset.id });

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
        const willSetStoredMarks = v.state.doc.textContent.trim() === '';
        console.log('[text-mount] focus event fired', { phase: 'focus event fired', docTextLen: v.state.doc.textContent.length, willSetStoredMarks });
        if (willSetStoredMarks) {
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

  console.log('[text-mount] view ready');
  return {
    view,
    destroy: () => view.destroy(),
  };
}
