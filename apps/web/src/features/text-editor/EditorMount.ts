import { EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import type { TextPreset } from '@repo/engine/nodes';
import { buildTextKeymap } from './keymap';
import { buildPresetStoredMarks } from './storedMarks';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { useEditingStore } from '@/features/editor/core/stores/editing';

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

  // Guard: set to true before programmatic view.destroy() so the blur event
  // that the browser fires when the contenteditable is removed from the DOM
  // does not trigger a double-exit via onExit().
  let destroying = false;

  const view: EditorView = new EditorView(hostElement, {
    state,
    // `function` syntax (NOT arrow) + explicit `this: EditorView` annotation
    // so PM binds `this` to the EditorView instance — including during the
    // constructor itself, when the outer `view` const is still in TDZ
    // (ySyncPlugin _forceRerender dispatches a transaction from inside
    // `new EditorView(...)`).
    dispatchTransaction(this: EditorView, tr: Transaction) {
      // Capture focus state across apply — apply may rebuild DOM and shift
      // activeElement. Per PM docs, dispatchTransaction is the canonical
      // hook for bracketing transactions; we MUST forward via state.apply +
      // updateState so PM advances normally.
      const before = document.activeElement?.tagName;
      const isPMBefore = document.activeElement === this.dom;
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
      const after = document.activeElement?.tagName;
      const isPMAfter = document.activeElement === this.dom;
      // Transaction.meta is a plain object (`Object.create(null)` in
      // prosemirror-state), keyed by string or PluginKey.key. Public API
      // is getMeta(key) — for diagnostics we read the bag directly via a
      // typed cast and use Object.keys, which is null-safe with the guard.
      const metaObj = (tr as unknown as { meta?: Record<string, unknown> }).meta;
      const metaKeys = metaObj ? Object.keys(metaObj) : [];
      console.log('[text-mount] PM tr', {
        docChanged: tr.docChanged,
        storedMarksChanged: tr.storedMarks !== null,
        steps: tr.steps.length,
        meta: metaKeys,
        activeBefore: before,
        isPMBefore,
        activeAfter: after,
        isPMAfter,
        focusLost: isPMBefore && !isPMAfter,
      });
    },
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
      blur: (_v, event) => {
        // Blur fires whenever focus leaves the contenteditable — including
        // when the user clicks into the property panel, layers panel, or
        // toolbar to interact with widgets while still editing text. We
        // DON'T treat any of those as "exit text edit mode" — only the
        // canvas-area click-outside catcher (TextEditorOverlay) and Esc
        // explicitly exit. Blur is logged for diagnostics only.
        const fe = event as FocusEvent;
        console.log('[text-mount] blur event (diagnostic only)', { destroying, relatedTarget: (fe.relatedTarget as HTMLElement)?.tagName });
        return false;
      },
    },
  });

  // Diagnostic: observe DOM mutations on the host element to surface PM
  // contenteditable rebuilds / attribute churn that could cause focus loss.
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      console.log('[text-mount] host mutation', {
        type: r.type,
        addedNodes: r.addedNodes.length,
        removedNodes: r.removedNodes.length,
        attribute: r.attributeName,
        target: (r.target as HTMLElement).tagName,
      });
    }
  });
  mo.observe(hostElement, { childList: true, subtree: true, attributes: true });

  // Diagnostic: poll document.activeElement for 2s post-mount, logging every
  // transition. Catches sub-event focus shifts not visible via focusin/out.
  let lastActive: Element | null = document.activeElement;
  const pollStart = Date.now();
  const pollId = setInterval(() => {
    const now = document.activeElement;
    if (now !== lastActive) {
      console.log('[text-mount] activeElement changed', {
        from: lastActive?.tagName + ' ' + ((lastActive as HTMLElement | null)?.className?.slice?.(0, 40) ?? ''),
        to: now?.tagName + ' ' + ((now as HTMLElement | null)?.className?.slice?.(0, 40) ?? ''),
        elapsedMs: Date.now() - pollStart,
      });
      lastActive = now;
    }
    if (Date.now() - pollStart > 2000) clearInterval(pollId);
  }, 50);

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
      mo.disconnect();
      clearInterval(pollId);
      view.destroy();
    },
  };
}
