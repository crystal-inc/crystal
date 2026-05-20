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

  // Guard: set to true before programmatic view.destroy() so the blur event
  // that the browser fires when the contenteditable is removed from the DOM
  // does not trigger a double-exit via onExit().
  let destroying = false;

  const view = new EditorView(hostElement, {
    state,
    handleDOMEvents: {
      focus: (v) => {
        console.log('[text-mount] focus event START', { activeBefore: document.activeElement?.tagName, docTextLen: v.state.doc.textContent.length });
        // NOTE: removed in-focus setStoredMarks dispatch — it was dispatching a
        // PM transaction synchronously inside the focus event, causing view.update()
        // to potentially rebuild the contenteditable DOM. The freshly focused
        // element would become orphaned and the browser would emit a spurious blur,
        // triggering onExit before the user typed anything.
        // The initial dispatch at construction time (below) already handles the
        // "empty editor first-typed-char inherits preset" case.
        console.log('[text-mount] focus event END', { activeAfter: document.activeElement?.tagName, isPMFocused: document.activeElement === v.dom });
        return false;
      },
      blur: (v, event) => {
        const fe = event as FocusEvent;
        console.log('[text-mount] blur event', { destroying, relatedTarget: (fe.relatedTarget as HTMLElement)?.tagName, isInDom: v.dom.isConnected });
        if (destroying) return false;
        // Skip if focus moved to a child of the editable itself (defensive
        // check for nested contenteditable scenarios — shouldn't happen in
        // our setup but guards against spurious exits).
        const next = fe.relatedTarget as Node | null;
        if (next && v.dom.contains(next)) return false;
        console.log('[text-mount] blur → calling onExit');
        onExit();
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
  // Required by PM for correct line-break measurement. We don't load the
  // full prosemirror.css (our editable is transparent and PixiJS renders
  // the glyphs) — just this one critical rule.
  editable.style.whiteSpace = 'pre-wrap';

  // Set initial stored marks immediately so the very first character inherits
  // preset attrs even before the focus event fires.
  view.dispatch(view.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));

  console.log('[text-mount] view ready');
  return {
    view,
    destroy: () => {
      destroying = true;
      view.destroy();
    },
  };
}
