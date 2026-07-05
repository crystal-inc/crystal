import { AllSelection, EditorState, type Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { ySyncPlugin } from 'y-prosemirror';
import type * as Y from 'yjs';
import { textSchema, type TextPreset } from '@repo/engine/nodes';
import { fontFamilyWithFallback } from '@repo/renderer';
import { resolveLayoutSnapshotFromSource } from '@repo/renderer/render-core/activeTextLayoutSource';
import { buildNavigationKeymap, buildTextKeymap } from './keymap';
import { buildPresetStoredMarks } from './storedMarks';
import {
  selectionDecorationPlugin,
  type EditingNodeSnapshot,
} from './selectionDecoration';
import { yUndoBridge } from './yUndoBridge';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { env } from '@/env';

export interface MountedEditor {
  view: EditorView;
  destroy: () => void;
}

export interface MountTextEditorOptions {
  /**
   * Scene-graph id of the node being edited. The selection-decoration plugin
   * reads the live `TextComponent` + `TransformComponent` through this id on
   * every render — keeping geometry in sync with the canvas.
   */
  nodeId: string;
  fragment: Y.XmlFragment;
  preset: TextPreset;
  /** Node-level autoResize — drives PM's wrap mode (canvas-matching). */
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  hostElement: HTMLElement;
  onExit: () => void;
  /** Cmd+Z handler. Routes to workspace undo (Yjs UndoManager). */
  onUndo: () => void;
  /** Cmd+Shift+Z / Cmd+Y handler. */
  onRedo: () => void;
  /**
   * Shared workspace `Y.UndoManager`. When provided, `yUndoBridge` attaches
   * PM cursor-restore meta to the manager's stack items so cmd+z after a
   * typing burst lands the caret at the start of the burst. `null` only in
   * edge cases where the editor mounts before a `WorkspaceDoc` is available
   * — typing still works but cmd+z doesn't restore the pre-burst caret.
   */
  undoManager: Y.UndoManager | null;
  /**
   * What selection to set after mount. `'all'` (default) selects the entire
   * doc — the text-tool "replace existing content with first keystroke" UX.
   * `'preserve'` leaves PM's default selection in place — used when re-mount
   * is driven by undo, where yUndoBridge restores the typing-time selection.
   */
  initialSelection?: 'all' | 'preserve';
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
//      strip positioned from the engine's text layout (see
//      `selectionDecoration.ts`). The 1.06s step-end animation matches the
//      platform-standard caret blink rate. Restart-on-move is automatic —
//      the overlay wipes and rebuilds on every PM transaction, so each new
//      caret element starts the animation fresh at `opacity: 1`. The inline
//      `background-color` from the plugin overrides this rule's
//      `var(--foreground)` default so the caret matches the engine-sampled
//      run / storedMarks color.
let pmStylesInjected = false;
function injectPMStyles(): void {
  if (pmStylesInjected || typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.textContent =
    `.ProseMirror::selection,.ProseMirror *::selection{background:transparent;}` +
    `.glaze-text-selection{` +
      `background-color:var(--selection);` +
      `opacity:0.35;` +
    `}` +
    `.glaze-caret{` +
      `width:1px;` +
      `background-color:var(--foreground,#000);` +
      `animation:glaze-caret-blink 1.06s step-end infinite;` +
    `}` +
    `@keyframes glaze-caret-blink{` +
      `0%,50%{opacity:1;}` +
      `50.01%,100%{opacity:0;}` +
    `}` +
    // Respect user's reduced-motion preference — disable caret blink.
    // WCAG 2.3.3 (Animation from Interactions).
    `@media (prefers-reduced-motion: reduce){` +
      `.glaze-caret{animation:none;opacity:1;}` +
    `}` +
    // Windows High Contrast / forced-colors: use system colors so caret
    // and selection remain visible. Without this, the inline
    // background-color from the plugin gets coerced to Canvas (invisible).
    `@media (forced-colors: active){` +
      `.glaze-caret{forced-color-adjust:none;background-color:CanvasText!important;}` +
      `.glaze-text-selection{forced-color-adjust:none;background-color:Highlight!important;opacity:1!important;}` +
    `}`;
  document.head.appendChild(style);
  pmStylesInjected = true;
}

export function mountTextEditor(options: MountTextEditorOptions): MountedEditor {
  injectPMStyles();
  const { nodeId, fragment, preset, autoResize, hostElement, onExit, onUndo, onRedo, undoManager } = options;
  const initialSelection = options.initialSelection ?? 'all';

  // The selection-decoration plugin needs a live snapshot of the editing
  // node's text + transform components on every render so the engine layout
  // it computes matches what the canvas paints. `requireGraph()` throws when
  // there's no active page (e.g. mid page-swap teardown) — surface that as
  // `null` so the plugin clears its overlay instead of crashing PM's update
  // cycle.
  const getEditingNode = (): EditingNodeSnapshot | null => {
    try {
      const node = requireGraph().getNode(nodeId);
      if (!node?.components.text) return null;
      return {
        components: {
          text: node.components.text,
          transform: node.components.transform,
        },
      };
    } catch (err) {
      // Dev-only surface so a silent fallback doesn't hide a real teardown
      // race / scene-shim misconfiguration. In production we still swallow —
      // the plugin clears its overlay and PM keeps running.
      if (env.MODE !== 'production') {
        // eslint-disable-next-line no-console
        console.warn('[selectionDecoration] getNode failed:', err);
      }
      return null;
    }
  };

  const plugins: Plugin[] = [
    ySyncPlugin(fragment),
    ...(undoManager ? [yUndoBridge(undoManager)] : []),
    selectionDecorationPlugin({
      getNode: getEditingNode,
      // `nodeId` is needed to build the rotation-aware `screenToLocal`
      // callback that inverts the host's CSS transform (the engine's world
      // transform + viewport state give us the screen-space origin and
      // rotation we need to undo). See `selectionDecoration.ts`.
      getNodeId: () => nodeId,
      // READ-BACK-FIRST layout source (9d.2). Under the forked render-core
      // engine this returns render-core's glyph-complete layout snapshot; under
      // PixiJS (no source registered) it returns `null` so the plugin uses the
      // in-thread `layoutTextDoc` exactly as before. The plugin falls back to
      // in-thread on a `null` MISS either way, so the first-frame race is
      // covered without a missing caret.
      getLayoutSnapshot: resolveLayoutSnapshotFromSource,
    }),
    // Navigation keymap sits BEFORE `buildTextKeymap` (which trails in
    // `keymap(baseKeymap)`) so engine-driven ArrowUp/Down/Home/End win over
    // PM's DOM-driven defaults. PM tries plugins in array order; the first
    // command that returns `true` wins. Out-of-range moves return `false`
    // and fall through to `baseKeymap` (so e.g. ArrowDown at the last line
    // still gets PM's "leave the editor / no-op" semantics).
    buildNavigationKeymap(getEditingNode),
    ...buildTextKeymap(fragment, onUndo, onRedo),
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
  // Surface the editable as a multi-line text input to assistive tech — PM
  // is the only focusable DOM the user can interact with during text
  // editing, so it needs to announce itself as such. `aria-label` is a
  // generic fallback so the editor is at least identifiable; consumers that
  // want a node-name-aware label can override after mount.
  editable.setAttribute('role', 'textbox');
  editable.setAttribute('aria-multiline', 'true');
  editable.setAttribute('aria-label', 'Text editor');
  // Browser spellcheck would paint red squigglies through the transparent
  // editable on top of the canvas-painted glyphs. Disable via attribute so
  // jsdom + the live browser both observe it (the IDL property is reflected,
  // but jsdom's reflection is incomplete in some versions).
  editable.setAttribute('spellcheck', 'false');
  editable.style.color = 'transparent';
  editable.style.caretColor = 'transparent';
  editable.style.outline = 'none';
  editable.style.minHeight = '100%';
  editable.style.width = '100%';
  // Whitespace mode must mirror the canvas's wrap behavior so PM's wrap
  // points line up with what PixiJS paints — otherwise `coordsAtPos`
  // returns a position on a PM-only second line (the host is exactly as
  // wide as the canvas's measured single line, and contenteditable's
  // default wrap quirk breaks even at non-whitespace boundaries when the
  // measured text overflows by a subpixel).
  //   auto-width / auto-both → canvas keeps everything on one line; PM
  //     uses `pre` so it does the same (newlines preserved, no soft wrap).
  //   auto-height / fixed   → canvas wraps at boxWidth; PM uses
  //     `pre-wrap` so it wraps at the same width (host CSS width).
  const wrapsOnCanvas = autoResize === 'fixed' || autoResize === 'auto-height';
  editable.style.whiteSpace = wrapsOnCanvas ? 'pre-wrap' : 'pre';

  // Mirror the preset's run-level typography on the editable so PM's glyph
  // measurement matches the PixiJS canvas. Without this, PM inherits the
  // page's default sans-serif at the browser-default ~1.5 line-height,
  // while PixiJS paints Inter at lineHeight × 1.2 — caret coordinates from
  // `coordsAtPos` then point at PM's measured x, which falls inside the
  // canvas-rendered glyph rather than at its trailing edge.
  // Canvas measurement uses `${weight} ${size}px ${family}` (see
  // `buildCanvasFontString`) — these CSS rules produce the same font
  // shorthand and therefore the same per-character widths. `auto`
  // line-height collapses to the unitless multiplier 1.2 to match
  // `AUTO_LINE_HEIGHT_MULTIPLIER` in `shapes/text/measure.ts`.
  const { runs } = preset;
  // Mirror the EXACT fallback chain `buildCanvasFontString` uses for canvas
  // measurement (see `shapes/text/fontString.ts`). Without this, PM's DOM
  // measurement falls back to system serif when the font isn't loaded yet,
  // while the canvas falls back to Inter — caret coords from `coordsAtPos`
  // then land at PM's serif x-position which is many pixels off the
  // canvas-rendered glyph trailing edge.
  editable.style.fontFamily = fontFamilyWithFallback(runs.fontFamily);
  editable.style.fontSize = `${runs.fontSize}px`;
  editable.style.fontWeight = String(runs.fontWeight);
  editable.style.lineHeight =
    runs.lineHeight === 'auto' ? '1.2' : `${runs.lineHeight}px`;
  editable.style.letterSpacing = `${runs.letterSpacing}px`;

  // Set initial stored marks immediately so the very first character inherits
  // preset attrs even before the focus event fires.
  view.dispatch(view.state.tr.setStoredMarks(buildPresetStoredMarks(preset)));

  // User-driven entry: select the whole doc so the first keystroke replaces
  // existing content. Skipped for empty docs — there's nothing to select,
  // and forcing AllSelection on an empty paragraph confuses PM's selection
  // rendering (the synthetic range over a childless block has no client
  // rects to measure). Also skipped for Yjs-driven entries (undo/redo
  // restoring an editing session) — yUndoBridge handles per-burst caret
  // restoration from RelativePosition meta, and stomping AllSelection here
  // would override that restore (and confuse the next undo step's caret
  // rendering: PM maps the active AllSelection through the text-revert,
  // ending up with `AllSelection(0, 2)` over the empty paragraph, which
  // `buildSelectionRects` then renders as an empty-paragraph marker
  // instead of a caret).
  if (initialSelection === 'all' && view.state.doc.textContent.length > 0) {
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
  }

  return {
    view,
    destroy: () => {
      view.destroy();
    },
  };
}
