import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import type { PresenceProvider } from '@repo/renderer';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import {
  AllSelection,
  EditorState,
  TextSelection,
  type Plugin,
  type Transaction,
} from 'prosemirror-state';
import { Fragment, Slice, type Mark } from 'prosemirror-model';
import { EditorView } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import {
  ySyncPlugin,
  ySyncPluginKey,
  getRelativeSelection,
} from 'y-prosemirror';
import * as Y from 'yjs';
import {
  textSchema,
  type TextBodyEditor,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
  type TextCreationProperties,
  type TextPreset,
} from '@repo/engine/nodes';
import { fontFamilyWithFallback } from '@repo/renderer';
import type { TextEditingEntrySelection } from '@repo/renderer';
import {
  resolveLayoutSnapshotFromSource,
  subscribeTextLayoutSnapshots,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { buildNavigationKeymap, buildTextKeymap } from './keymap';
import { buildTextStoredMarks } from './storedMarks';
import type { EmptyTextStyle } from './emptyTextStyle';
import {
  selectionDecorationPlugin,
  resolveTextHitAtScreenPoint,
  TEXT_POINTER_SELECTION_CAPTURE_META,
  shouldDeferTextPointerSelectionCapture,
  type EditingNodeSnapshot,
  type SelectionDecorationPluginContext,
} from './selectionDecoration';
import { yUndoBridge } from './yUndoBridge';
import {
  FIRST_PARAGRAPH_CSS,
  paragraphSpacingDecorationPlugin,
} from './paragraphSpacingDecoration';
import type { UndoEventSource } from '@repo/workspace';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import {
  getCurrentEffectiveNode,
  subscribeEffectiveSceneNode,
} from '@/features/editor/core/engine/currentLocalScene';
import { captureActiveTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties';
import { notifyActiveTextEditingContextChanged } from './activeContext';
import { resolveActiveTextEditorMarks } from '@/features/editor/core/text-creation-properties/textValueReader';
import {
  TEXT_EDITOR_BOOTSTRAP_TRANSACTION_META,
  type TextEditingSession,
} from './TextEditingSession';

export interface MountedEditor {
  readonly resumed: boolean;
  view: EditorView;
  destroy: () => void;
}

export interface MountTextEditorOptions {
  /**
   * Scene-graph id of the node being edited. The selection-decoration plugin
   * reads the live `TextComponent` + `TransformComponent` through this id on
   * every render, keeping geometry in sync with the canvas.
   */
  nodeId: string;
  presence?: PresenceProvider;
  canvasContext?: {
    getEffectiveNode: typeof getCurrentEffectiveNode;
    subscribeNode: typeof subscribeEffectiveSceneNode;
    getLayoutSnapshot: typeof resolveLayoutSnapshotFromSource;
    editing: Pick<
      ReturnType<typeof useEditingStore.getState>,
      'updateCursor' | 'claimEditingOwnership'
    >;
    captureProperties(): void;
  };
  /** The live body this editor binds to (`SceneGraphLike.textBodyFragment`). */
  fragment: Y.XmlFragment;
  /** Edits that same body through its graph (`SceneGraphLike.editTextBody`). */
  editTextBody: TextBodyEditor;
  editingSession?: TextEditingSession;
  preset: TextPreset;
  /**
   * One-shot snapshot sampled when a new text gesture began. Existing text
   * entry omits it and derives editor typography from its ordinary node data.
   */
  initialTextCreationProperties?: TextCreationProperties;
  /** What the text was last typed in while it was empty. */
  emptyStyle?: EmptyTextStyle;
  /** One-shot caret placement for a Text-tool click on existing text. */
  entrySelection?: TextEditingEntrySelection;
  /** Node-level autoResize: drives PM's wrap mode (canvas-matching). */
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  hostElement: HTMLElement;
  onExit: () => void;
  /** Cmd+Z handler. Routes to workspace undo (`doc.undo`). */
  onUndo: () => void;
  /** Cmd+Shift+Z / Cmd+Y handler. */
  onRedo: () => void;
  /**
   * The workspace's undo history (`doc.undo`). When provided, `yUndoBridge`
   * attaches PM cursor-restore meta to its entries so cmd+z after a typing
   * burst lands the caret at the start of the burst. `null` only in edge
   * cases where the editor mounts before a `WorkspaceDoc` is available:
   * typing still works but cmd+z doesn't restore the pre-burst caret.
   */
  undoManager: UndoEventSource | null;
  /**
   * User entry selects the whole document and chooses a new sticky-property
   * source. A Yjs-driven mount restores editing/history context without
   * behaving like a fresh user selection.
   */
  entrySource: 'user' | 'yjs';
}

function isPassiveYjsTransaction(transaction: Transaction): boolean {
  const metadata: unknown = transaction.getMeta(ySyncPluginKey);
  if (typeof metadata !== 'object' || metadata === null) return false;
  return 'isChangeOrigin' in metadata && metadata.isChangeOrigin === true;
}

/**
 * Pointer down/move transactions are intermediate states of one selection
 * gesture. The pointer plugin labels them explicitly and labels pointerup as
 * the final local transition. Keyboard selection, cursor movement, typing,
 * stored marks, and document edits remain immediate live-capture boundaries.
 */
export function shouldCaptureTextCreationPropertiesForTransaction(
  transaction: Transaction,
): boolean {
  return (
    !isPassiveYjsTransaction(transaction) &&
    transaction.getMeta(TEXT_POINTER_SELECTION_CAPTURE_META) !== 'transient'
  );
}

export function shouldClaimTextEditingOwnershipForTransaction(
  transaction: Transaction,
): boolean {
  return (
    !isPassiveYjsTransaction(transaction) &&
    transaction.getMeta(TEXT_EDITOR_BOOTSTRAP_TRANSACTION_META) !== true &&
    (transaction.docChanged || transaction.storedMarksSet)
  );
}

function uniformSelectedMarks(state: EditorState): readonly Mark[] | null {
  if (state.selection.empty) return null;
  let accepted: readonly Mark[] | null = null;
  let mixed = false;

  state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
    if (!node.isText || mixed) return;
    if (accepted === null) {
      accepted = node.marks;
      return;
    }
    if (
      accepted.length !== node.marks.length ||
      accepted.some((mark, index) => !mark.eq(node.marks[index]!))
    ) {
      mixed = true;
    }
  });

  return mixed ? null : accepted;
}

function uniformSelectedHorizontalAlignment(
  state: EditorState,
): 'left' | 'center' | 'right' | null {
  let accepted: 'left' | 'center' | 'right' | null = null;
  let mixed = false;

  state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
    if (node.type !== textSchema.nodes.paragraph || mixed) return;
    const alignment = node.attrs.textAlign;
    if (
      alignment !== 'left' &&
      alignment !== 'center' &&
      alignment !== 'right'
    ) {
      mixed = true;
      return;
    }
    if (accepted === null) {
      accepted = alignment;
    } else if (accepted !== alignment) {
      mixed = true;
    }
  });

  return mixed ? null : accepted;
}

function replacementRange(
  state: EditorState,
  transaction: Transaction,
): { from: number; to: number } | null {
  if (state.selection.empty || isPassiveYjsTransaction(transaction)) {
    return null;
  }

  let replacesWithContent = false;
  for (const step of transaction.steps) {
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (oldEnd > oldStart && newEnd > newStart) {
        replacesWithContent = true;
      }
    });
  }
  if (!replacesWithContent) return null;

  const from = transaction.mapping.map(state.selection.from, -1);
  const to = transaction.mapping.map(state.selection.to, 1);
  if (
    to <= from ||
    transaction.doc.textBetween(from, to, '', '').length === 0
  ) {
    return null;
  }
  return { from, to };
}

function applyHorizontalAlignment(
  transaction: Transaction,
  from: number,
  to: number,
  alignment: 'left' | 'center' | 'right',
): void {
  const paragraphPositions: number[] = [];
  transaction.doc.nodesBetween(from, to, (node, position) => {
    if (
      node.type === textSchema.nodes.paragraph &&
      node.attrs.textAlign !== alignment
    ) {
      paragraphPositions.push(position);
    }
  });
  for (const position of paragraphPositions) {
    const paragraph = transaction.doc.nodeAt(position);
    if (paragraph?.type !== textSchema.nodes.paragraph) continue;
    transaction.setNodeMarkup(position, undefined, {
      ...paragraph.attrs,
      textAlign: alignment,
    });
  }
}

function plainTextFromPaste(event: ClipboardEvent): string | null {
  const clipboard = event.clipboardData;
  if (!clipboard) return null;
  const plain = clipboard.getData('text/plain');
  if (plain.length > 0) return plain;
  const html = clipboard.getData('text/html');
  if (html.length === 0) return null;
  return new DOMParser().parseFromString(html, 'text/html').body.textContent;
}

function plainTextPasteSlice(state: EditorState, text: string): Slice {
  const marks = state.storedMarks ?? state.selection.$from.marks();
  const alignment = state.selection.$from.parent.attrs.textAlign;
  const paragraphs = text.split(/\r\n?|\n/).map((line) =>
    textSchema.nodes.paragraph!.create(
      {
        textAlign:
          alignment === 'center' || alignment === 'right' ? alignment : 'left',
      },
      line.length === 0 ? undefined : textSchema.text(line, marks),
    ),
  );
  return new Slice(Fragment.fromArray(paragraphs), 0, 0);
}

// Inject CSS once per document for the PM contenteditable inside the editor
// overlay. Three rules (plus the first paragraph's zero gap):
//   1. Suppress the browser's native `::selection` paint and `caretColor`:
//      `selectionDecorationPlugin` renders both selection band and caret as
//      DOM overlays; the natives would double-paint with browser defaults.
//   2. `.crystal-text-selection`: per-line rects emitted by the plugin.
//      `color-mix` gives `--selection` 30% alpha so the canvas-rendered
//      glyphs underneath stay visible through the translucent band.
//   3. `.crystal-caret` + `@keyframes crystal-caret-blink`: 1px-wide vertical
//      strip positioned from the engine's text layout (see
//      `selectionDecoration.ts`). The 1.06s step-end animation matches the
//      platform-standard caret blink rate. Restart-on-move is automatic:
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
    // Nothing is painted above the first paragraph (`paragraphSpacingDecoration`).
    FIRST_PARAGRAPH_CSS +
    `.crystal-text-selection{` +
    `background-color:var(--selection);` +
    `opacity:0.35;` +
    `}` +
    `.crystal-caret{` +
    `width:1px;` +
    `background-color:var(--foreground,#000);` +
    `animation:crystal-caret-blink 1.06s step-end infinite;` +
    `}` +
    `@keyframes crystal-caret-blink{` +
    `0%,50%{opacity:1;}` +
    `50.01%,100%{opacity:0;}` +
    `}` +
    // Respect user's reduced-motion preference: disable caret blink.
    // WCAG 2.3.3 (Animation from Interactions).
    `@media (prefers-reduced-motion: reduce){` +
    `.crystal-caret{animation:none;opacity:1;}` +
    `}` +
    // Windows High Contrast / forced-colors: use system colors so caret
    // and selection remain visible. Without this, the inline
    // background-color from the plugin gets coerced to Canvas (invisible).
    `@media (forced-colors: active){` +
    `.crystal-caret{forced-color-adjust:none;background-color:CanvasText!important;}` +
    `.crystal-text-selection{forced-color-adjust:none;background-color:Highlight!important;opacity:1!important;}` +
    `}`;
  document.head.appendChild(style);
  pmStylesInjected = true;
}

export function mountTextEditor(
  options: MountTextEditorOptions,
): MountedEditor {
  injectPMStyles();
  const {
    nodeId,
    fragment,
    editTextBody,
    preset,
    initialTextCreationProperties,
    autoResize,
    hostElement,
    onExit,
    onUndo,
    onRedo,
    undoManager,
  } = options;

  // The selection-decoration plugin needs a live snapshot of the editing
  // node's text + transform components on every render so the engine layout
  // it computes matches what the canvas paints. The effective scene is the
  // only source here: owner-scoped previews and canonical nodes share one
  // projection, so decoration geometry cannot drift during a scrub.
  const getEditingNode = (): EditingNodeSnapshot | null => {
    const node = (
      options.canvasContext?.getEffectiveNode ?? getCurrentEffectiveNode
    )(nodeId);
    if (!node?.components.text) return null;
    return {
      components: {
        text: node.components.text,
        transform: node.components.transform,
      },
    };
  };

  const selectionContext: SelectionDecorationPluginContext = {
    getNode: getEditingNode,
    // `nodeId` is needed to build the rotation-aware `screenToLocal`
    // callback that inverts the host's CSS transform (the engine's world
    // transform + viewport state give us the screen-space origin and
    // rotation we need to undo). See `selectionDecoration.ts`.
    getNodeId: () => nodeId,
    subscribeNodeChanges: (listener) =>
      (options.canvasContext?.subscribeNode ?? subscribeEffectiveSceneNode)(
        nodeId,
        listener,
      ),
    // Canonical revision-gated readback. Miss/stale suppresses the custom
    // overlay until render-core has laid out the exact current payload.
    getLayoutSnapshot:
      options.canvasContext?.getLayoutSnapshot ??
      resolveLayoutSnapshotFromSource,
    subscribeLayoutSnapshots: subscribeTextLayoutSnapshots,
  };

  const plugins: Plugin[] = [
    ySyncPlugin(fragment),
    ...(undoManager ? [yUndoBridge(undoManager)] : []),
    selectionDecorationPlugin(selectionContext),
    paragraphSpacingDecorationPlugin(),
    // Navigation keymap sits BEFORE `buildTextKeymap` (which trails in
    // `keymap(baseKeymap)`) so engine-driven ArrowUp/Down/Home/End win over
    // PM's DOM-driven defaults. PM tries plugins in array order; the first
    // command that returns `true` wins. Out-of-range moves return `false`
    // and fall through to `baseKeymap` (so e.g. ArrowDown at the last line
    // still gets PM's "leave the editor / no-op" semantics).
    buildNavigationKeymap(
      getEditingNode,
      () => nodeId,
      options.canvasContext?.getLayoutSnapshot ??
        resolveLayoutSnapshotFromSource,
    ),
    ...buildTextKeymap(editTextBody, onUndo, onRedo),
    keymap({
      Escape: (_state, _dispatch, view) => {
        // Capture and leave while the live PM range still describes what the
        // user selected. WebKit may synchronously collapse the selection when
        // the contenteditable blurs; blurring first would let that cursor
        // overwrite a deliberately preserved mixed-range creation snapshot.
        onExit();
        view?.dom.blur();
        return true;
      },
    }),
  ];

  const state = EditorState.create({ schema: textSchema, plugins });

  const workspaceDocument = getCurrentDoc();
  const documentPresence = workspaceDocument
    ? getDocumentPresence(workspaceDocument)
    : null;
  const collaborationPresence =
    options.presence ??
    (workspaceDocument ? getDocumentPresence(workspaceDocument) : null);
  const canEdit = () =>
    workspaceDocument === null || isWorkspaceEditable(workspaceDocument);
  const view: EditorView = new EditorView(hostElement, {
    editable: canEdit,
    state,
    handlePaste(view, event) {
      const text = plainTextFromPaste(event);
      if (text === null) return false;
      event.preventDefault();
      const transaction = view.state.tr;
      if (/\r|\n/.test(text)) {
        transaction.replaceSelection(plainTextPasteSlice(view.state, text));
      } else if (text.length > 0) {
        transaction.replaceSelectionWith(
          textSchema.text(
            text,
            view.state.storedMarks ?? view.state.selection.$from.marks(),
          ),
          false,
        );
      }
      view.dispatch(transaction.scrollIntoView());
      return true;
    },
    // `function` syntax (NOT arrow) + explicit `this: EditorView` annotation
    // so PM binds `this` to the EditorView instance, including during the
    // constructor itself, when the outer `view` const is still in TDZ
    // (ySyncPlugin _forceRerender dispatches a transaction from inside
    // `new EditorView(...)`).
    dispatchTransaction(this: EditorView, tr: Transaction) {
      if (tr.docChanged && !isPassiveYjsTransaction(tr)) {
        if (!canEdit()) return;
        try {
          getCurrentDoc()?.assertPersistenceCapacity(
            tr.steps.reduce(
              (size, step) => size + JSON.stringify(step.toJSON()).length * 3,
              0,
            ),
          );
        } catch {
          return;
        }
      }
      const marks = uniformSelectedMarks(this.state);
      const horizontalAlignment = uniformSelectedHorizontalAlignment(
        this.state,
      );
      if (this.state.doc.textContent.length > 0) {
        const insertedRange = replacementRange(this.state, tr);
        if (insertedRange) {
          if (marks) {
            for (const mark of marks) {
              tr.addMark(insertedRange.from, insertedRange.to, mark);
            }
          }
          if (horizontalAlignment !== null) {
            applyHorizontalAlignment(
              tr,
              insertedRange.from,
              insertedRange.to,
              horizontalAlignment,
            );
          }
        } else if (tr.doc.textContent.length === 0) {
          const emptyParagraph = tr.doc.firstChild;
          if (
            horizontalAlignment !== null &&
            emptyParagraph?.type === textSchema.nodes.paragraph
          ) {
            tr.setNodeMarkup(0, undefined, {
              ...emptyParagraph.attrs,
              textAlign: horizontalAlignment,
            });
          }
          if (marks) tr.setStoredMarks([...marks]);
          // Undo took the words: the text stays in the style they had.
          else if (isPassiveYjsTransaction(tr))
            tr.setStoredMarks([...resolveActiveTextEditorMarks(this.state)]);
        }
      }
      const next = this.state.apply(tr);
      this.updateState(next);
      if (next.storedMarks && next.doc.textContent.length === 0)
        options.emptyStyle?.keep(next.storedMarks);
      // Push the new PM selection into the editing store so caret/selection
      // consumers (renderers, scrub labels, …) reflect the live cursor.
      // Collapsed → null range; expanded → numeric range.
      const { from, to } = next.selection;
      (
        options.canvasContext?.editing ?? useEditingStore.getState()
      ).updateCursor(from, from === to ? null : from, from === to ? null : to);
      if (!options.presence && documentPresence) {
        // Reuse the live CRDT mapping rather than rebuilding text per pointer tick.
        const sync:
          { binding?: Parameters<typeof getRelativeSelection>[0] } | undefined =
          ySyncPluginKey.getState(next);
        if (sync?.binding) {
          const range = getRelativeSelection(sync.binding, next);
          documentPresence.publishRelativeTextSelection({
            nodeId,
            anchor: Y.relativePositionToJSON(range.anchor),
            head: Y.relativePositionToJSON(range.head),
          });
        }
      } else
        collaborationPresence?.publishLocalTextSelection?.({
          nodeId,
          from,
          to,
        });
      notifyActiveTextEditingContextChanged();
      if (shouldClaimTextEditingOwnershipForTransaction(tr)) {
        (
          options.canvasContext?.editing ?? useEditingStore.getState()
        ).claimEditingOwnership(options.nodeId);
      }
      // y-prosemirror marks document replays originating in Yjs. Those
      // include remote peers and future AI writes, so they update the live
      // editor without becoming this user's sticky creation properties. Local
      // PM transactions (typing, cursor/range moves, stored marks, paste,
      // delete) are semantic capture opportunities.
      if (
        shouldCaptureTextCreationPropertiesForTransaction(tr) &&
        !shouldDeferTextPointerSelectionCapture(this, tr)
      ) {
        (
          options.canvasContext?.captureProperties ??
          captureActiveTextCreationProperties
        )();
      }
    },
  });

  const presentation = options.editingSession?.mount(view);

  // The contenteditable inside is transparent: the render-core canvas is the
  // visible surface. We keep it in the DOM so the browser handles IME,
  // selection, and keyboard events natively.
  const editable = view.dom as HTMLElement;
  editable.setAttribute('data-canvas-text-editor', '');
  // Surface the editable as a multi-line text input to assistive tech: PM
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
  // points line up with rendered text; otherwise `coordsAtPos`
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
  // measurement matches the canvas. Without this, PM inherits the
  // page's default sans-serif at the browser-default ~1.5 line-height,
  // while the canvas paints Inter at lineHeight × 1.2: caret coordinates from
  // `coordsAtPos` then point at PM's measured x, which falls inside the
  // canvas-rendered glyph rather than at its trailing edge.
  // Canvas measurement uses `${weight} ${size}px ${family}` (see
  // `buildCanvasFontString`). These CSS rules produce the same font
  // shorthand and therefore the same per-character widths. `auto`
  // line-height collapses to the unitless multiplier 1.2, matching
  // `APPROXIMATE_LINE_HEIGHT_RATIO` in `shapes/text/measure.ts`, which is the
  // in-thread APPROXIMATION, not the document's line height. Real Auto line
  // height is per-font and comes from the canonical layout, so the shim drifts
  // from the canvas by that difference (Inter at 100px: 121 vs 120).
  const initialRuns = initialTextCreationProperties ?? preset.runs;
  const isEmpty = view.state.doc.textContent.length === 0;
  const keptMarks =
    isEmpty && !initialTextCreationProperties
      ? options.emptyStyle?.read()
      : undefined;
  const marks = presentation?.resumed
    ? resolveActiveTextEditorMarks(view.state)
    : keptMarks;
  const value = (name: string) =>
    marks?.find((mark) => mark.type.name === name)?.attrs.value;
  const fields = TEXT_CREATION_PROPERTY_FIELD_CONFIG;
  const runs = marks
    ? {
        fontFamily:
          fields.fontFamily.parse(value('fontFamily')) ??
          preset.runs.fontFamily,
        fontSize:
          fields.fontSize.parse(value('fontSize')) ?? preset.runs.fontSize,
        fontWeight:
          fields.fontWeight.parse(value('fontWeight')) ??
          preset.runs.fontWeight,
        lineHeight:
          fields.lineHeight.parse(value('lineHeight')) ??
          preset.runs.lineHeight,
        letterSpacing:
          fields.letterSpacing.parse(value('letterSpacing')) ??
          preset.runs.letterSpacing,
      }
    : initialRuns;
  // Mirror the EXACT fallback chain `buildCanvasFontString` uses for canvas
  // measurement (see `shapes/text/fontString.ts`). Without this, PM's DOM
  // measurement falls back to system serif when the font isn't loaded yet,
  // while the canvas falls back to Inter: caret coords from `coordsAtPos`
  // then land at PM's serif x-position which is many pixels off the
  // canvas-rendered glyph trailing edge.
  editable.style.fontFamily = fontFamilyWithFallback(runs.fontFamily);
  editable.style.fontSize = `${runs.fontSize}px`;
  editable.style.fontWeight = String(runs.fontWeight);
  editable.style.lineHeight =
    runs.lineHeight.unit === 'auto'
      ? '1.2'
      : runs.lineHeight.unit === 'px'
        ? `${runs.lineHeight.value}px`
        : String(runs.lineHeight.value / 100);
  editable.style.letterSpacing =
    runs.letterSpacing.unit === 'px'
      ? `${runs.letterSpacing.value}px`
      : `${runs.letterSpacing.value / 100}em`;

  // Every mount dispatches once: the sync plugin writes an emptied text to the
  // document only after a transaction has shown it the text. An empty text
  // takes the preset as stored marks, or the style it was last typed in, so its
  // very first character inherits it even before the focus event fires. A text
  // with characters has a style of its own, which stored marks would hide: one
  // an undo reopened would read, and type on, in the preset.
  if (!presentation?.resumed) {
    const bootstrap = view.state.tr.setMeta(
      TEXT_EDITOR_BOOTSTRAP_TRANSACTION_META,
      true,
    );
    if (isEmpty)
      bootstrap.setStoredMarks([
        ...(keptMarks ??
          buildTextStoredMarks(preset, initialTextCreationProperties)),
      ]);
    view.dispatch(bootstrap);
  }

  // User-driven entry: select the whole doc so the first keystroke replaces
  // existing content. Skipped for empty docs. There's nothing to select,
  // and forcing AllSelection on an empty paragraph confuses PM's selection
  // rendering (the synthetic range over a childless block has no client
  // rects to measure). Also skipped for Yjs-driven entries (undo/redo
  // restoring an editing session); yUndoBridge handles per-burst caret
  // restoration from RelativePosition meta, and stomping AllSelection here
  // would override that restore (and confuse the next undo step's caret
  // rendering: PM maps the active AllSelection through the text-revert,
  // ending up with `AllSelection(0, 2)` over the empty paragraph, which
  // `buildSelectionRects` then renders as an empty-paragraph marker
  // instead of a caret).
  if (
    !presentation?.resumed &&
    options.entrySource === 'user' &&
    view.state.doc.textContent.length > 0
  ) {
    const entryHit =
      options.entrySelection?.kind === 'screen-point'
        ? resolveTextHitAtScreenPoint(
            view,
            selectionContext,
            options.entrySelection,
          )
        : null;
    view.dispatch(
      view.state.tr.setSelection(
        options.entrySelection
          ? TextSelection.create(view.state.doc, entryHit?.pmPos ?? 1)
          : new AllSelection(view.state.doc),
      ),
    );
  }

  const releaseAuthority = workspaceDocument
    ? getWorkspaceEditAuthority(workspaceDocument)?.subscribe(() => {
        view.setProps({ editable: canEdit });
      })
    : undefined;
  return {
    resumed: presentation?.resumed ?? false,
    view,
    destroy: () => {
      try {
        presentation?.release(view);
      } finally {
        releaseAuthority?.();
        try {
          collaborationPresence?.publishLocalTextSelection?.(null);
        } finally {
          view.destroy();
        }
      }
    },
  };
}
