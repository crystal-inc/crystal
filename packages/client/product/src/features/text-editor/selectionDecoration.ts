import {
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import type { LayoutResult } from '@repo/renderer/shapes/text/layout';
import {
  mapPMPosToLayout,
  expandSelectionToWord,
  expandSelectionToParagraph,
  type CaretMarkLike,
  type CaretPosition,
} from '@repo/renderer/shapes/text/caretPosition';
import { logicalToPhysical } from '@repo/renderer/shapes/text/logicalToPhysical';
import {
  buildSelectionRects,
  type SelectionRect,
} from '@repo/renderer/shapes/text/selectionRects';
import {
  screenPosToPMPos,
  type ScreenToLocal,
} from '@repo/renderer/shapes/text/hitTest';
import { getWorldTransform } from '@repo/engine/geometry';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { requireGraph } from '@/features/editor/core/stores/scene';

/**
 * PM view-plugin that paints the caret and the selection range as DOM
 * overlays positioned by engine-computed text layout rather than the
 * browser's DOM `Range.getClientRects` / `view.coordsAtPos` pair.
 *
 * PM's DOM coords are CSS-driven and accurate only when the editable's painted
 * glyphs match the canvas-painted glyphs. The
 * mark `toDOM` in `packages/engine/src/nodes/text/schema.ts` does heroic
 * CSS-replication to keep these in sync, but they drift on letterSpacing
 * percent units, `small-caps`, viewport zoom, and anywhere the browser's
 * font-fallback chain diverges from render-core's. Reading the same layout the
 * canvas uses (`shapes/text/layout.ts`) makes the overlay pixel-perfect
 * with the painted glyphs by construction.
 *
 * Painting stays on DOM (overlay divs with `.crystal-caret` / `.crystal-text-selection`
 * classes); only the geometry source changed.
 *
 * Caret (collapsed selection) — single 1px-wide div positioned via
 * `mapPMPosToLayout` against the engine layout. CSS handles the blink; the
 * overlay-wipe-and-rebuild pattern means each new caret div restarts the
 * animation at `opacity: 1`, so typing/arrow-nav keeps the caret solid for
 * the first blink cycle.
 *
 * Selection range — one `.crystal-text-selection` div per line touched by the
 * range, geometry from `buildSelectionRects` against the same engine layout.
 * Non-last lines get flow extension to the container's inline-end so wrapped
 * selections visually flow to the editable edge. Empty paragraphs the range
 * crosses receive a thin marker rect tagged with `data-crystal-empty-marker`.
 *
 * Reflow optimisation: cache `from/to` from the previous render and
 * short-circuit when unchanged; PM fires `update` on every transaction
 * (including pure doc edits that don't move the cursor).
 */

/**
 * Subset of the editing node that this plugin needs. Threaded through a
 * callback so the plugin doesn't depend on the editor store — `EditorMount`
 * owns the `nodeId` and reads from the live scene graph each frame.
 */
export interface EditingNodeSnapshot {
  components: {
    text: TextComponent;
    transform: TransformComponent;
  };
}

export interface SelectionDecorationPluginContext {
  /**
   * Returns a snapshot of the currently-edited node, or null if no node is
   * available (transition mid-unmount, page swap, etc.). Called on every
   * render — DO NOT cache; always read from the live graph.
   */
  getNode(): EditingNodeSnapshot | null;
  /**
   * Stable id of the editing node. Required by hit-testing handlers to look
   * up the node's world transform (position + rotation) from the live scene
   * graph each time the pointer moves, so the rotation-aware
   * `screenToLocal` callback inverts the host's CSS transform correctly.
   *
   * Returns `null` when no node is being edited (matching {@link getNode}).
   */
  getNodeId(): string | null;
  /**
   * Invalidates geometry when the effective scene changes without a
   * ProseMirror transaction, for example during an owner-scoped text-style
   * preview. The callback returns the current node through {@link getNode};
   * the plugin never caches a canonical snapshot.
   */
  subscribeNodeChanges(listener: () => void): () => void;
  /**
   * Read-back-first layout source. Caret and selection geometry comes from
   * render-core's glyph-complete layout snapshot. Returns the snapshot when
   * render-core has laid out the exact current revision, or `null` on missing
   * source, cache miss, or stale content. Null deliberately suppresses custom
   * geometry until the canonical renderer catches up.
   */
  getLayoutSnapshot?(nodeId: string): LayoutResult | null;
  /** Re-run geometry when render-core publishes a newer snapshot generation. */
  subscribeLayoutSnapshots?(listener: () => void): () => void;
}

/**
 * Canonical layout for the editing node. Missing, cache-missed, and stale
 * revisions all return `null`; callers remove/defer their custom geometry.
 * This makes the brief edit→render gap visible as absence rather than a caret
 * positioned by a second shaping authority.
 */
function resolveEditingLayout(
  ctx: SelectionDecorationPluginContext,
  nodeId: string | null,
): LayoutResult | null {
  return nodeId === null ? null : (ctx.getLayoutSnapshot?.(nodeId) ?? null);
}

/**
 * Build the inverse of the editor host's CSS transform.
 *
 * The text-editor overlay host carries `scale(viewport.scale)
 * rotate(rotation deg) translate(world)` with `transform-origin: 0 0`. To
 * map a screen-space pointer position back to node-local coordinates we
 * need:
 *
 *   1. The screen-space position of the node's local (0, 0), recovered from
 *      the transformed host AABB plus the known scale/rotation.
 *   2. The inverse rotation matrix (engine rotation is degrees, CW).
 *   3. The inverse viewport scale (uniform).
 *
 * PointerEvent.clientX/Y are window-relative, while viewport x/y are relative
 * to the canvas wrapper. Reading the real host AABB includes the editor-shell
 * offset introduced by side panels. For rotated nodes the AABB's minimum
 * transformed corner is subtracted analytically, so `.left/.top` are never
 * mistaken for the rotated node's local origin.
 *
 * Throws when the scene graph isn't bootstrapped yet (`requireGraph`)
 * or when the node has been removed from under us — callers wrap in
 * try/catch and fall back to `return false` so PM defaults run.
 */
function buildScreenToLocal(nodeId: string, host: HTMLElement): ScreenToLocal {
  const viewport = useViewportStore.getState();
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) throw new Error(`Missing text node ${nodeId}`);
  const worldTransform = getWorldTransform(graph, nodeId);
  const rad = -((worldTransform.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const safeScale =
    viewport.scale > 0 && Number.isFinite(viewport.scale) ? viewport.scale : 1;
  const forwardRad = -rad;
  const forwardCos = Math.cos(forwardRad);
  const forwardSin = Math.sin(forwardRad);
  const { width, height } = node.components.transform;
  const transformedCorners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: 0, y: height },
    { x: width, y: height },
  ].map(({ x, y }) => ({
    x: safeScale * (forwardCos * x - forwardSin * y),
    y: safeScale * (forwardSin * x + forwardCos * y),
  }));
  const minX = Math.min(...transformedCorners.map((corner) => corner.x));
  const minY = Math.min(...transformedCorners.map((corner) => corner.y));
  const hostRect = host.getBoundingClientRect();
  const originX = hostRect.left - minX;
  const originY = hostRect.top - minY;
  return (screenX: number, screenY: number) => {
    const dx = (screenX - originX) / safeScale;
    const dy = (screenY - originY) / safeScale;
    return {
      localX: cos * dx - sin * dy,
      localY: sin * dx + cos * dy,
    };
  };
}

export function resolveTextHitAtScreenPoint(
  view: EditorView,
  ctx: SelectionDecorationPluginContext,
  point: Readonly<{ x: number; y: number }>,
): Readonly<{ pmPos: number; layout: LayoutResult }> | null {
  const node = ctx.getNode();
  const nodeId = ctx.getNodeId();
  const host = view.dom.parentElement;
  if (node === null || nodeId === null || host === null) return null;

  let screenToLocal: ScreenToLocal;
  try {
    screenToLocal = buildScreenToLocal(nodeId, host);
  } catch {
    return null;
  }

  const { transform } = node.components;
  const layout = resolveEditingLayout(ctx, nodeId);
  if (layout === null) return null;
  return {
    pmPos: screenPosToPMPos({
      screenX: point.x,
      screenY: point.y,
      layout,
      screenToLocal,
      containerInlineSize: transform.width,
    }),
    layout,
  };
}

const key = new PluginKey('crystal-selection-overlay');

/**
 * Module-scope handle on the active `SelectionDecorationView` instance so the
 * pointerdown DOM handler can register active pointer drags on the view for
 * cleanup-on-destroy. PM only ever instantiates one view per editor; the
 * `view()` lifecycle hook publishes the instance here on `view.state` of the
 * EditorView.
 *
 * We can't reach the view from PluginSpec's `props.handleDOMEvents` directly
 * because the handler's `view` argument is the EditorView, not our plugin
 * view. We stash the instance through a per-EditorView WeakMap.
 */
const VIEW_INSTANCES = new WeakMap<EditorView, SelectionDecorationView>();
export const TEXT_POINTER_SELECTION_CAPTURE_META =
  'crystalTextPointerSelectionCapture';
type TextPointerSelectionCapturePhase = 'transient' | 'final';

/** Native DOM selection belongs to the same gesture even on a canonical miss. */
export function shouldDeferTextPointerSelectionCapture(
  view: EditorView,
  transaction: Transaction,
): boolean {
  return (
    VIEW_INSTANCES.get(view)?.deferNativePointerSelectionCapture(transaction) ??
    false
  );
}

export function selectionDecorationPlugin(
  ctx: SelectionDecorationPluginContext,
): Plugin {
  return new Plugin({
    key,
    view(view) {
      const instance = new SelectionDecorationView(view, ctx);
      VIEW_INSTANCES.set(view, instance);
      return instance;
    },
    props: {
      handleDOMEvents: {
        pointerdown(view, event) {
          // Only primary mouse-button drag-select. Right-click, middle-click,
          // and non-primary fingers fall through to PM defaults.
          if (event.button !== 0 || !event.isPrimary) return false;
          // Never interrupt an IME composition.
          if (view.composing) return false;

          const node = ctx.getNode();
          const nodeId = ctx.getNodeId();
          if (node === null || nodeId === null) return false;

          const host = view.dom.parentElement;
          if (host === null) return false;

          const instance = VIEW_INSTANCES.get(view);
          if (instance === undefined) return false;
          instance.cancelNativePointerSelection();

          // This plugin owns pointer selection end-to-end. Preventing the
          // compatibility mouse sequence keeps ProseMirror's DOM geometry
          // from replacing the engine-derived result on mouseup. PointerEvent
          // inherits UIEvent.detail, so double/triple-click expansion can use
          // the browser's click count without reaching into PM's private
          // click-tracker state.
          if (event.detail === 2) {
            const handled = expandAndDispatch(
              view,
              ctx,
              event,
              expandSelectionToWord,
              'final',
            );
            if (handled) {
              event.preventDefault();
              view.focus();
            } else {
              instance.beginNativePointerSelection(event.pointerId);
            }
            return handled;
          }
          if (event.detail >= 3) {
            const handled = expandAndDispatch(
              view,
              ctx,
              event,
              expandSelectionToParagraph,
              'final',
            );
            if (handled) {
              event.preventDefault();
              view.focus();
            } else {
              instance.beginNativePointerSelection(event.pointerId);
            }
            return handled;
          }

          const hit = resolveTextHitAtScreenPoint(view, ctx, {
            x: event.clientX,
            y: event.clientY,
          });
          if (hit === null) {
            instance.beginNativePointerSelection(event.pointerId);
            return false;
          }
          event.preventDefault();
          const anchor = hit.pmPos;

          view.dispatch(
            view.state.tr
              .setSelection(TextSelection.create(view.state.doc, anchor))
              .setMeta(TEXT_POINTER_SELECTION_CAPTURE_META, 'transient'),
          );
          view.focus();

          const pointerId = event.pointerId;
          let head = anchor;
          const updateHead = (
            ev: PointerEvent,
            phase: TextPointerSelectionCapturePhase,
          ): void => {
            if (ev.pointerId !== pointerId) return;
            if (view.composing) return;
            const liveNode = ctx.getNode();
            const liveNodeId = ctx.getNodeId();
            if (liveNode === null || liveNodeId === null) return;
            // Re-derive screenToLocal each move — viewport (pan/zoom) AND
            // the node's world transform (parent rotation, etc.) can change
            // mid-drag, so a cached callback would drift.
            let liveScreenToLocal: ScreenToLocal;
            try {
              liveScreenToLocal = buildScreenToLocal(liveNodeId, host);
            } catch {
              return;
            }
            const liveLayout = resolveEditingLayout(ctx, liveNodeId);
            if (liveLayout === null) return;
            head = screenPosToPMPos({
              screenX: ev.clientX,
              screenY: ev.clientY,
              layout: liveLayout,
              screenToLocal: liveScreenToLocal,
              containerInlineSize: liveNode.components.transform.width,
            });
            view.dispatch(
              view.state.tr
                .setSelection(
                  TextSelection.create(view.state.doc, anchor, head),
                )
                .setMeta(TEXT_POINTER_SELECTION_CAPTURE_META, phase),
            );
          };
          const onMove = (ev: PointerEvent): void => {
            updateHead(ev, 'transient');
          };
          const onUp = (ev: PointerEvent): void => {
            if (ev.pointerId !== pointerId) return;
            updateHead(ev, 'final');
            cleanup();
          };
          const onCancel = (ev: PointerEvent): void => {
            if (ev.pointerId !== pointerId) return;
            cleanup();
          };
          const cleanup = (): void => {
            try {
              host.releasePointerCapture(pointerId);
            } catch {
              /* already released or unsupported */
            }
            host.removeEventListener('pointermove', onMove);
            host.removeEventListener('pointerup', onUp);
            host.removeEventListener('pointercancel', onCancel);
            instance.unregisterPointer(pointerId);
          };
          try {
            host.setPointerCapture(pointerId);
          } catch {
            /* unsupported in test env */
          }
          host.addEventListener('pointermove', onMove);
          host.addEventListener('pointerup', onUp);
          host.addEventListener('pointercancel', onCancel);
          instance.registerPointer(pointerId, cleanup);

          return true;
        },
      },
      handleDoubleClick(view, _pos, event) {
        if (view.composing) return false;
        return expandAndDispatch(view, ctx, event, expandSelectionToWord);
      },
      handleTripleClick(view, _pos, event) {
        if (view.composing) return false;
        return expandAndDispatch(view, ctx, event, expandSelectionToParagraph);
      },
    },
  });
}

/**
 * Shared helper for double/triple-click handlers: re-runs the engine layout
 * for the editing node, maps the click to a PM position, expands via the
 * caller-supplied helper, and dispatches the resulting selection. Returns
 * `true` when handled (so PM's default click-selection is suppressed),
 * `false` when there's no editing node and the event should fall through.
 */
function expandAndDispatch(
  view: EditorView,
  ctx: SelectionDecorationPluginContext,
  event: MouseEvent,
  expand: (opts: { pmPos: number; layout: LayoutResult }) => {
    from: number;
    to: number;
  },
  capturePhase?: TextPointerSelectionCapturePhase,
): boolean {
  const hit = resolveTextHitAtScreenPoint(view, ctx, {
    x: event.clientX,
    y: event.clientY,
  });
  if (hit === null) return false;
  const range = expand({ pmPos: hit.pmPos, layout: hit.layout });
  const transaction = view.state.tr.setSelection(
    TextSelection.create(view.state.doc, range.from, range.to),
  );
  if (capturePhase !== undefined) {
    transaction.setMeta(TEXT_POINTER_SELECTION_CAPTURE_META, capturePhase);
  }
  view.dispatch(transaction);
  return true;
}

class SelectionDecorationView {
  private view: EditorView;
  private ctx: SelectionDecorationPluginContext;
  private overlay: HTMLDivElement;
  private lastFrom = -1;
  private lastTo = -1;
  /**
   * Last rendered doc identity. PM allocates a fresh `Node` for every
   * doc-changing transaction, so identity comparison correctly detects
   * content changes. Tracking this alongside `lastFrom/lastTo` invalidates
   * the cache when the doc mutates without moving the cursor — e.g. an IME
   * composition end that lands at the same offset, or a remote/undo edit
   * that rewrites text under the caret. Without this, the overlay would
   * paint stale geometry against the new layout.
   */
  private lastDoc: ProseMirrorNode | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeNodeChanges: (() => void) | null = null;
  private unsubscribeLayoutSnapshots: (() => void) | null = null;
  /**
   * Active pointer drags. Populated by `pointerdown` in the plugin's DOM
   * handler and drained in `destroy()` so abandoning the edit session mid-
   * drag (user hits Escape, page swap, etc.) doesn't leak pointermove/up/cancel
   * listeners on the host.
   */
  private activePointers = new Map<number, () => void>();
  private nativePointerSelection: {
    readonly pointerId: number;
    released: boolean;
    cleanup(): void;
  } | null = null;

  constructor(view: EditorView, ctx: SelectionDecorationPluginContext) {
    this.view = view;
    this.ctx = ctx;

    const overlay = document.createElement('div');
    overlay.className = 'crystal-selection-overlay';
    // Position behind the editable; absolutely-positioned divs inside this
    // overlay are placed in editable-relative coordinates.
    overlay.style.cssText =
      'position:absolute;inset:0;pointer-events:none;z-index:0;';
    this.overlay = overlay;

    const parent = view.dom.parentElement;
    if (parent) {
      // Ensure the parent establishes a containing block for the overlay's
      // absolute children. The mount-site host div in `TextEditorOverlay`
      // is already `position: absolute`, so this is a no-op there; falls
      // back to relative for other contexts.
      const computed = getComputedStyle(parent);
      if (computed.position === 'static') {
        parent.style.position = 'relative';
      }
      parent.insertBefore(overlay, view.dom);
    }

    // Re-render on viewport resize so the overlay tracks line-wrap
    // changes mid-selection. ResizeObserver is widely supported (Safari
    // 13.1+, Chromium, FF); falls back silently when absent.
    this.resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => this.render(true))
        : null;
    this.resizeObserver?.observe(view.dom);
    this.unsubscribeNodeChanges = ctx.subscribeNodeChanges(() =>
      this.render(true),
    );
    this.unsubscribeLayoutSnapshots =
      ctx.subscribeLayoutSnapshots?.(() => this.render(true)) ?? null;

    this.render(true);
  }

  update(view: EditorView): void {
    if (this.view !== view) this.view = view;
    this.render(false);
  }

  destroy(): void {
    this.cancelNativePointerSelection();
    // Drain any active pointer drags so abandoning the edit session mid-drag
    // (user exits text editing while dragging) doesn't leak event listeners.
    for (const cleanup of this.activePointers.values()) {
      cleanup();
    }
    this.activePointers.clear();
    VIEW_INSTANCES.delete(this.view);
    this.resizeObserver?.disconnect();
    this.unsubscribeNodeChanges?.();
    this.unsubscribeNodeChanges = null;
    this.unsubscribeLayoutSnapshots?.();
    this.unsubscribeLayoutSnapshots = null;
    this.overlay.remove();
  }

  registerPointer(pointerId: number, cleanup: () => void): void {
    this.activePointers.set(pointerId, cleanup);
  }

  unregisterPointer(pointerId: number): void {
    this.activePointers.delete(pointerId);
  }

  beginNativePointerSelection(pointerId: number): void {
    this.cancelNativePointerSelection();
    const editable = this.view.dom;
    const ownerDocument = editable.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (ownerWindow === null) return;

    const interaction = {
      pointerId,
      released: false,
      cleanup: () => {
        ownerWindow.removeEventListener('mouseup', onMouseUp);
        ownerDocument.removeEventListener('selectionchange', onSelectionChange);
        ownerDocument.removeEventListener('pointercancel', onCancel);
        editable.removeEventListener('keydown', onKeyDown, true);
        editable.removeEventListener('blur', onBlur);
        ownerWindow.removeEventListener('blur', onBlur);
      },
    };
    const finish = (): void => {
      if (this.nativePointerSelection !== interaction || !interaction.released)
        return;
      if (!this.completeNativePointerSelection()) return;
      this.view.dispatch(
        this.view.state.tr.setMeta(
          TEXT_POINTER_SELECTION_CAPTURE_META,
          'final',
        ),
      );
    };
    const onMouseUp = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      interaction.released = true;
      // Window bubbling follows PM's document mouseup handler. If WebKit's
      // final DOM selection has not reached PM yet, selectionchange completes it.
      finish();
    };
    const onSelectionChange = (): void => finish();
    const onCancel = (event: PointerEvent): void => {
      if (
        this.nativePointerSelection === interaction &&
        event.pointerId === interaction.pointerId
      ) {
        this.cancelNativePointerSelection();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        this.nativePointerSelection === interaction &&
        !['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)
      ) {
        this.cancelNativePointerSelection();
      }
    };
    const onBlur = (): void => {
      if (this.nativePointerSelection === interaction)
        this.cancelNativePointerSelection();
    };
    this.nativePointerSelection = interaction;
    ownerWindow.addEventListener('mouseup', onMouseUp);
    ownerDocument.addEventListener('selectionchange', onSelectionChange);
    ownerDocument.addEventListener('pointercancel', onCancel);
    editable.addEventListener('keydown', onKeyDown, true);
    editable.addEventListener('blur', onBlur);
    ownerWindow.addEventListener('blur', onBlur);
  }

  cancelNativePointerSelection(): void {
    const interaction = this.nativePointerSelection;
    this.nativePointerSelection = null;
    interaction?.cleanup();
  }

  deferNativePointerSelectionCapture(transaction: Transaction): boolean {
    const interaction = this.nativePointerSelection;
    if (
      interaction === null ||
      transaction.docChanged ||
      transaction.storedMarksSet
    )
      return false;
    return !this.completeNativePointerSelection();
  }

  private completeNativePointerSelection(): boolean {
    if (!this.nativePointerSelection?.released) return false;
    const native = this.readNativeSelection();
    if (native === null) {
      this.cancelNativePointerSelection();
      return false;
    }
    if (
      native.anchor !== this.view.state.selection.anchor ||
      native.head !== this.view.state.selection.head
    )
      return false;
    this.cancelNativePointerSelection();
    return true;
  }

  private readNativeSelection(): { anchor: number; head: number } | null {
    const native = this.view.dom.ownerDocument.getSelection();
    if (!native?.anchorNode || !native.focusNode) return null;
    if (
      !this.view.dom.contains(native.anchorNode) ||
      !this.view.dom.contains(native.focusNode)
    )
      return null;
    return {
      anchor: this.view.posAtDOM(native.anchorNode, native.anchorOffset),
      head: this.view.posAtDOM(native.focusNode, native.focusOffset),
    };
  }

  private render(force: boolean): void {
    const { from, to } = this.view.state.selection;
    const doc = this.view.state.doc;
    if (
      !force &&
      from === this.lastFrom &&
      to === this.lastTo &&
      doc === this.lastDoc
    ) {
      return;
    }
    this.lastFrom = from;
    this.lastTo = to;
    this.lastDoc = doc;

    const node = this.ctx.getNode();
    if (node === null) {
      this.overlay.replaceChildren();
      return;
    }

    const { transform } = node.components;
    const nodeId = this.ctx.getNodeId();
    let layout: LayoutResult | null;
    try {
      layout = resolveEditingLayout(this.ctx, nodeId);
    } catch (err) {
      // Containment boundary: a malformed fragment, NaN dimensions, or mark
      // schema mismatch must not bubble up through PM's update cycle. Clear
      // the overlay so the previous caret/selection paint doesn't linger
      // over stale geometry, dev-warn so the failure is visible, then bail.
      if (import.meta.env.DEV) {
        console.warn(
          '[selectionDecoration] canonical layout readback failed:',
          err,
        );
      }
      this.overlay.replaceChildren();
      return;
    }

    this.overlay.replaceChildren();
    if (layout === null) return;

    if (from === to) {
      const caret = mapPMPosToLayout({
        pmPos: from,
        layout,
        containerInlineSize: transform.width,
        storedMarks: toCaretMarks(this.view.state.storedMarks),
      });
      this.overlay.appendChild(
        this.buildCaretDiv(caret, layout, transform.width),
      );
      return;
    }

    const rects = buildSelectionRects({
      from,
      to,
      layout,
      containerInlineSize: transform.width,
      flowExtension: true,
    });
    for (const rect of rects) {
      this.overlay.appendChild(
        this.buildSelectionDiv(rect, layout, transform.width),
      );
    }
  }

  private buildCaretDiv(
    caret: CaretPosition,
    layout: LayoutResult,
    containerInlineSize: number,
  ): HTMLDivElement {
    const physical = logicalToPhysical({
      inlineStart: caret.inlineStart,
      blockStart: caret.blockStart,
      inlineSize: 1,
      blockSize: caret.blockSize,
      writingMode: layout.writingMode,
      containerInlineSize,
    });

    const div = document.createElement('div');
    div.className = 'crystal-caret';
    div.style.cssText =
      `position:absolute;left:${physical.x}px;top:${physical.y}px;` +
      `width:${physical.width}px;height:${physical.height}px;` +
      // CSS rules from EditorMount.ts paint `background-color:var(--foreground)`
      // by default; the engine-sampled caret color (run color or storedMarks
      // color) overrides it so the caret matches the typed-character color.
      `background-color:${caret.color};`;
    return div;
  }

  private buildSelectionDiv(
    rect: SelectionRect,
    layout: LayoutResult,
    containerInlineSize: number,
  ): HTMLDivElement {
    const physical = logicalToPhysical({
      inlineStart: rect.inlineStart,
      blockStart: rect.blockStart,
      inlineSize: rect.inlineSize,
      blockSize: rect.blockSize,
      writingMode: layout.writingMode,
      containerInlineSize,
    });
    const div = document.createElement('div');
    div.className = 'crystal-text-selection';
    div.style.position = 'absolute';
    div.style.left = `${physical.x}px`;
    div.style.top = `${physical.y}px`;
    div.style.width = `${physical.width}px`;
    div.style.height = `${physical.height}px`;
    if (rect.isEmptyMarker) {
      div.dataset.crystalEmptyMarker = 'true';
    }
    return div;
  }
}

/**
 * PM's `EditorState.storedMarks` is `readonly Mark[] | null`. The renderer's
 * caret mapper accepts the structural subset {@link CaretMarkLike} so it
 * doesn't grow a `prosemirror-model` dependency. The structural fields
 * (`type.name`, `attrs`) match PM's `Mark` shape exactly, so this is a
 * widening — no `as any` / `as unknown as`.
 */
function toCaretMarks(
  marks: readonly Mark[] | null,
): readonly CaretMarkLike[] | null {
  return marks;
}
