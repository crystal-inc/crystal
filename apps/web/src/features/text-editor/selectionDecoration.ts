import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import { layoutTextDoc, type LayoutResult } from '@repo/renderer/shapes/text/layout';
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
import { screenPosToPMPos } from '@repo/renderer/shapes/text/hitTest';
import { env } from '@/env';

/**
 * PM view-plugin that paints the caret and the selection range as DOM
 * overlays positioned by engine-computed text layout rather than the
 * browser's DOM `Range.getClientRects` / `view.coordsAtPos` pair.
 *
 * Why the rewrite: PM's DOM coords are CSS-driven — accurate only when the
 * editable's painted glyphs match the PixiJS-painted glyphs exactly. The
 * mark `toDOM` in `packages/engine/src/nodes/text/schema.ts` does heroic
 * CSS-replication to keep these in sync, but they drift on letterSpacing
 * percent units, `small-caps`, viewport zoom, and anywhere the browser's
 * font-fallback chain diverges from PixiJS's. Reading the same layout the
 * canvas uses (`shapes/text/layout.ts`) makes the overlay pixel-perfect
 * with the painted glyphs by construction.
 *
 * Painting stays on DOM (overlay divs with `.glaze-caret` / `.glaze-text-selection`
 * classes); only the geometry source changed.
 *
 * Caret (collapsed selection) — single 1px-wide div positioned via
 * `mapPMPosToLayout` against the engine layout. CSS handles the blink; the
 * overlay-wipe-and-rebuild pattern means each new caret div restarts the
 * animation at `opacity: 1`, so typing/arrow-nav keeps the caret solid for
 * the first blink cycle.
 *
 * Selection range — one `.glaze-text-selection` div per line touched by the
 * range, geometry from `buildSelectionRects` against the same engine layout.
 * Non-last lines get flow extension to the container's inline-end so wrapped
 * selections visually flow to the editable edge. Empty paragraphs the range
 * crosses receive a thin marker rect tagged with `data-glaze-empty-marker`.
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
}

const key = new PluginKey('glaze-selection-overlay');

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
          // On Chromium, `pointerdown` fires BEFORE the compatibility
          // `mousedown`, so PM's click-counter (`view.input.lastClick.type`)
          // still holds the PREVIOUS click's classification when our handler
          // runs. PM updates it to `'doubleClick'` / `'tripleClick'` on the
          // NEXT mousedown, and `handleDoubleClick` / `handleTripleClick`
          // (registered below) own those gestures. Our pointerdown's
          // single-position dispatch is intentionally a no-op when the prior
          // click was a doubleClick (i.e. this is the third click in a
          // triple-click sequence) — letting it through would collapse the
          // expansion PM is about to compute on the upcoming mousedown.
          const lastClickType = (
            view as unknown as { input?: { lastClick?: { type?: string } } }
          ).input?.lastClick?.type;
          if (lastClickType === 'doubleClick') {
            return false;
          }

          const node = ctx.getNode();
          if (node === null) return false;

          const host = view.dom.parentElement;
          if (host === null) return false;

          const instance = VIEW_INSTANCES.get(view);
          if (instance === undefined) return false;

          const hostRect = host.getBoundingClientRect();
          const scale =
            view.dom.offsetWidth > 0 ? hostRect.width / view.dom.offsetWidth : 1;

          const { text, transform } = node.components;
          const layout = layoutTextDoc(text.doc, {
            boxWidth: transform.width,
            boxHeight: transform.height,
            autoResize: text.autoResize,
            verticalAlign: text.verticalAlign,
            textTruncation: text.textTruncation,
            maxLines: text.maxLines,
          });

          const anchor = screenPosToPMPos({
            screenX: event.clientX,
            screenY: event.clientY,
            layout,
            hostRect,
            scale,
            containerInlineSize: transform.width,
          });

          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, anchor),
            ),
          );

          const pointerId = event.pointerId;
          const onMove = (ev: PointerEvent): void => {
            if (ev.pointerId !== pointerId) return;
            if (view.composing) return;
            const liveNode = ctx.getNode();
            if (liveNode === null) return;
            const liveRect = host.getBoundingClientRect();
            const liveScale =
              view.dom.offsetWidth > 0
                ? liveRect.width / view.dom.offsetWidth
                : 1;
            const liveLayout = layoutTextDoc(liveNode.components.text.doc, {
              boxWidth: liveNode.components.transform.width,
              boxHeight: liveNode.components.transform.height,
              autoResize: liveNode.components.text.autoResize,
              verticalAlign: liveNode.components.text.verticalAlign,
              textTruncation: liveNode.components.text.textTruncation,
              maxLines: liveNode.components.text.maxLines,
            });
            const head = screenPosToPMPos({
              screenX: ev.clientX,
              screenY: ev.clientY,
              layout: liveLayout,
              hostRect: liveRect,
              scale: liveScale,
              containerInlineSize: liveNode.components.transform.width,
            });
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.create(view.state.doc, anchor, head),
              ),
            );
          };
          const onUp = (ev: PointerEvent): void => {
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
            host.removeEventListener('pointercancel', onUp);
            instance.unregisterPointer(pointerId);
          };
          try {
            host.setPointerCapture(pointerId);
          } catch {
            /* unsupported in test env */
          }
          host.addEventListener('pointermove', onMove);
          host.addEventListener('pointerup', onUp);
          host.addEventListener('pointercancel', onUp);
          instance.registerPointer(pointerId, cleanup);

          // NOTE: we intentionally do NOT call `event.preventDefault()` here.
          // On Chromium, preventDefault on a `pointerdown` suppresses the
          // compatibility `mousedown` event — which is what PM listens to for
          // its click-counter (single → double → triple). Suppressing it
          // breaks `handleDoubleClick` / `handleTripleClick`.
          //
          // Instead we let mousedown propagate to PM's handler. PM dispatches
          // its own selection on mouseup, but our engine-derived selection
          // dispatched two lines above wins because we update again from
          // `pointermove` if any, and because PM's MouseDown only finalizes
          // on the up-event when the click was a singleClick. The race is
          // benign: in pure-click cases the two selections agree (engine
          // helper and PM both round to the same glyph boundary).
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
  expand: (opts: { pmPos: number; layout: LayoutResult }) => { from: number; to: number },
): boolean {
  const node = ctx.getNode();
  if (node === null) return false;
  const host = view.dom.parentElement;
  if (host === null) return false;

  const hostRect = host.getBoundingClientRect();
  const scale = view.dom.offsetWidth > 0 ? hostRect.width / view.dom.offsetWidth : 1;
  const { text, transform } = node.components;
  const layout = layoutTextDoc(text.doc, {
    boxWidth: transform.width,
    boxHeight: transform.height,
    autoResize: text.autoResize,
    verticalAlign: text.verticalAlign,
    textTruncation: text.textTruncation,
    maxLines: text.maxLines,
  });

  const pmPos = screenPosToPMPos({
    screenX: event.clientX,
    screenY: event.clientY,
    layout,
    hostRect,
    scale,
    containerInlineSize: transform.width,
  });
  const range = expand({ pmPos, layout });
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)),
  );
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
  /**
   * Active pointer drags. Populated by `pointerdown` in the plugin's DOM
   * handler and drained in `destroy()` so abandoning the edit session mid-
   * drag (user hits Escape, page swap, etc.) doesn't leak pointermove/up/cancel
   * listeners on the host.
   */
  private activePointers = new Map<number, () => void>();

  constructor(view: EditorView, ctx: SelectionDecorationPluginContext) {
    this.view = view;
    this.ctx = ctx;

    const overlay = document.createElement('div');
    overlay.className = 'glaze-selection-overlay';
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

    this.render(true);
  }

  update(view: EditorView): void {
    if (this.view !== view) this.view = view;
    this.render(false);
  }

  destroy(): void {
    // Drain any active pointer drags so abandoning the edit session mid-drag
    // (user exits text editing while dragging) doesn't leak event listeners.
    for (const cleanup of this.activePointers.values()) {
      cleanup();
    }
    this.activePointers.clear();
    VIEW_INSTANCES.delete(this.view);
    this.resizeObserver?.disconnect();
    this.overlay.remove();
  }

  registerPointer(pointerId: number, cleanup: () => void): void {
    this.activePointers.set(pointerId, cleanup);
  }

  unregisterPointer(pointerId: number): void {
    this.activePointers.delete(pointerId);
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

    const { text, transform } = node.components;
    let layout: LayoutResult;
    try {
      layout = layoutTextDoc(text.doc, {
        boxWidth: transform.width,
        boxHeight: transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
    } catch (err) {
      // Containment boundary: a malformed fragment, NaN dimensions, or mark
      // schema mismatch must not bubble up through PM's update cycle. Clear
      // the overlay so the previous caret/selection paint doesn't linger
      // over stale geometry, dev-warn so the failure is visible, then bail.
      if (env.MODE !== 'production') {
        // eslint-disable-next-line no-console
        console.warn('[selectionDecoration] layoutTextDoc failed:', err);
      }
      this.overlay.replaceChildren();
      return;
    }

    this.overlay.replaceChildren();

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
    div.className = 'glaze-caret';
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
    div.className = 'glaze-text-selection';
    div.style.position = 'absolute';
    div.style.left = `${physical.x}px`;
    div.style.top = `${physical.y}px`;
    div.style.width = `${physical.width}px`;
    div.style.height = `${physical.height}px`;
    if (rect.isEmptyMarker) {
      div.dataset.glazeEmptyMarker = 'true';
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
