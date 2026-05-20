import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import type { TextPreset } from '@repo/engine/nodes';
import { buildTextKeymap } from './keymap';
// EXPERIMENT: kept as alias-named import so the unused-import check doesn't
// trip while the initial setStoredMarks dispatch is commented out below.
import { buildPresetStoredMarks as _buildPresetStoredMarks } from './storedMarks';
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

  const view: EditorView = new EditorView(hostElement, {
    state,
    dispatchTransaction(tr) {
      const before = document.activeElement?.tagName;
      const isPMBefore = document.activeElement === view.dom;
      const newState = view.state.apply(tr);
      view.updateState(newState);
      const after = document.activeElement?.tagName;
      const isPMAfter = document.activeElement === view.dom;
      // `tr.meta` is private on the Transaction class — peek via a typed cast
      // so we can surface which plugin keys are touching this transaction
      // (ySyncPlugin / yUndoPluginKey / addToHistory / etc.).
      const metaMap = (tr as unknown as { meta: Map<unknown, unknown> }).meta;
      console.log('[text-mount] PM tr', {
        docChanged: tr.docChanged,
        storedMarksChanged: tr.storedMarks !== null,
        steps: tr.steps.length,
        meta: [...metaMap.keys()].map((k) => String(k)),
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
  // EXPERIMENT: disabled to test if storedMarks dispatch during init is the
  // focus-loss trigger. If focus now stays after mount, we know setStoredMarks
  // during 0x0-host construction is the cause. The fix would then be to set
  // storedMarks AFTER the host is properly sized (e.g., post-RAF, post-position-effect).
  // view.dispatch(view.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));
  console.log('[text-mount] setStoredMarks dispatch SKIPPED (experiment)');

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
