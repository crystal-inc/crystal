import { Plugin, PluginKey } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import {
  computeCaretRect,
  computeFlowingRects,
  dropContainerRects,
  mergeSameLineRects,
  type PositionedRect,
  type Rect,
} from './selectionGeometry';

/**
 * TODO(engine-driven-text-selection): this whole DOM-overlay approach is the
 * "stage 1" implementation slated for replacement by the engine-driven
 * selection refactor. Design lives at
 * `docs/superpowers/specs/2026-05-21-engine-driven-text-selection-design.md`.
 *
 * Why the rewrite: the current path relies on `coordsAtPos` + the browser's
 * DOM `Range.getClientRects()`, which is metric-faithful only when the PM
 * editable's CSS-styled glyphs match the PixiJS-painted glyphs exactly. The
 * mark `toDOM` in `packages/engine/src/nodes/text/schema.ts` already does
 * heroic CSS-replication work to keep these in sync; even so we hit drift
 * on viewport zoom, on `letterSpacing.percent`, on `small-caps`, and
 * anywhere the browser's font-fallback chain diverges from PixiJS's.
 *
 * Replacement reads caret + per-line selection rects from the engine's
 * laid-out text geometry (`shapes/text/layout.ts` → `caretPosition.ts` /
 * `selectionRects.ts`), so the overlay is pixel-perfect with the painted
 * glyphs by construction — same source of truth, no parallel layout math.
 */

/**
 * PM view-plugin that renders the active text selection and caret as DOM
 * elements positioned by PM itself. Both share an absolutely-positioned
 * overlay sibling of the PM editable.
 *
 * Two cases:
 *
 *   - Range selection — stack of styled rectangles, one per visible line,
 *     with "flowing" extension to the editable's edges on the lines between
 *     the first and last:
 *
 *       [helo·world——————→ ]   first  line: selection-start → editable.right
 *       [←————foo·bar·baz——→]   middle line: editable.left → editable.right
 *       [←————quux         ]   last   line: editable.left  → selection-end
 *
 *     Per-line rects come from a DOM `Range` built from `selection.from/to`
 *     (via `view.domAtPos`) and `Range.getClientRects()`. Browser already
 *     accounts for line-wrap correctly; we just adjust x-extents.
 *
 *   - Caret (collapsed selection) — single 1px-wide div positioned via
 *     `view.coordsAtPos(selection.from)`, height = `coords.bottom - coords.top`.
 *     PM provides DOM-accurate coordinates that match what the browser would
 *     paint a native caret at, so the caret stays on the visible glyphs at
 *     all zoom/font/letter-spacing settings — no parallel layout math.
 *
 * Why not `Decoration.inline` for the range: that approach wraps the selected
 * text in a single styled `<span>` and the browser draws its background per
 * inline line-box — each line-box is sized exactly to its text glyphs and
 * does NOT extend to the right edge of the container. A multi-line selection
 * therefore renders as a staircase clipped to each line's text bounds, which
 * doesn't match the continuous-flow look the design tool needs.
 *
 * Why not browser's native `::selection` + native caret: limited CSS surface
 * (no per-line extension, no animation control), inconsistent paint between
 * engines, and the OS overrides our theme.
 *
 * The PixiJS glyphs render underneath the overlay (z-order: canvas <
 * selection-overlay < editable). The editable's text is `color: transparent`
 * so we only see the canvas glyphs through the translucent selection band
 * and through the caret strip.
 *
 * Reflow optimisation: `Range.getClientRects()` triggers layout; doc-change
 * transactions don't need a re-render unless selection moved. We cache
 * `from/to` from the previous render and short-circuit when unchanged.
 *
 * Viewport resize handling: a `ResizeObserver` on the editable re-renders so
 * a window-resize mid-selection doesn't leave stale rects pinned to the old
 * line-wrap positions.
 *
 * Mark-boundary safety: when the selection crosses styled marks, the browser
 * may return multiple `DOMRect`s on the same line (one per mark span). We
 * merge adjacent same-line rects before applying the flowing-extension rules
 * so the per-line accounting stays correct.
 *
 * Blink reset on cursor-move: re-rendering creates a fresh caret div each
 * time, so the CSS animation restarts from `opacity: 1`. Typing or arrow-key
 * navigation therefore keeps the caret solid for one blink cycle before
 * fading — matches the standard "active typing" UX.
 */
const key = new PluginKey('glaze-selection-overlay');

export function selectionDecorationPlugin(): Plugin {
  return new Plugin({
    key,
    view(view) {
      const overlay = document.createElement('div');
      overlay.className = 'glaze-selection-overlay';
      // Position behind the editable; absolutely-positioned divs inside this
      // overlay are placed in editable-relative coordinates.
      overlay.style.cssText =
        'position:absolute;inset:0;pointer-events:none;z-index:0;';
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

      let lastFrom = -1;
      let lastTo = -1;
      let lastEditableWidth = -1;

      const render = (force = false): void => {
        const { from, to } = view.state.selection;
        const editableWidth = view.dom.getBoundingClientRect().width;
        // Skip when selection AND viewport width are unchanged — typing on a
        // collapsed caret hits this path every keystroke and would otherwise
        // pay for `getClientRects` (a layout-flushing call) on every frame.
        if (
          !force &&
          from === lastFrom &&
          to === lastTo &&
          editableWidth === lastEditableWidth
        ) {
          return;
        }
        lastFrom = from;
        lastTo = to;
        lastEditableWidth = editableWidth;
        renderSelectionRects(view, overlay);
      };

      render();

      // ResizeObserver is widely supported (Safari 13.1+, Chromium, FF).
      // Falls back silently when absent (e.g. very old jsdom environments).
      const resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => render(true))
          : null;
      resizeObserver?.observe(view.dom);

      return {
        update(): void {
          render();
        },
        destroy(): void {
          resizeObserver?.disconnect();
          overlay.remove();
        },
      };
    },
  });
}

function renderSelectionRects(view: EditorView, overlay: HTMLElement): void {
  overlay.replaceChildren();

  const sel = view.state.selection;
  if (sel.empty) {
    renderCaret(view, overlay);
    return;
  }

  const from = view.domAtPos(sel.from);
  const to = view.domAtPos(sel.to);
  const range = document.createRange();
  try {
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
  } catch {
    // PM positions can briefly point at DOM nodes that don't accept the
    // setStart/setEnd offsets during structural transitions (e.g. mark
    // boundary insertions). Skipping the frame is harmless — the next PM
    // update will fire `view.update` again with consistent DOM state.
    return;
  }

  // `Range.getClientRects` returns a `DOMRectList` in browsers. jsdom (used
  // by the web app's DOM test env) stubs it loosely — may return `undefined`
  // or a non-iterable list — so we feature-check before iterating.
  const list: DOMRectList | undefined = range.getClientRects?.() ?? undefined;
  if (!list || typeof list.length !== 'number' || list.length === 0) return;

  const editableRect = view.dom.getBoundingClientRect();
  const scale = readHostScale(view.dom, editableRect);

  // Convert each rect from viewport coords (post-CSS-transform) into the
  // editable's native (pre-transform) coord space. The overlay div sits
  // inside the transformed host, so CSS transform re-applies `scale`
  // visually — emitting native coords means the painted rect lands on the
  // canvas glyphs without double-scaling.
  const raw: Rect[] = [];
  for (let i = 0; i < list.length; i++) {
    const r = list.item(i);
    if (r) {
      raw.push({
        left: (r.left - editableRect.left) / scale,
        top: (r.top - editableRect.top) / scale,
        width: r.width / scale,
        height: r.height / scale,
      });
    }
  }
  if (raw.length === 0) return;

  const lineOnly = dropContainerRects(raw);
  const merged = mergeSameLineRects(lineOnly);
  // After scale-normalisation, the editable is rooted at (0, 0) in native
  // coords with `rect.width / scale` as its native width. Deriving from the
  // already-divided rect (instead of `offsetWidth`) keeps jsdom tests sound
  // since jsdom doesn't compute offsetWidth without a full layout pass.
  const nativeEditableWidth = editableRect.width / scale;
  const positioned = computeFlowingRects(merged, {
    left: 0,
    right: nativeEditableWidth,
    top: 0,
    width: nativeEditableWidth,
  });
  for (const p of positioned) {
    overlay.appendChild(makeOverlayDiv('glaze-text-selection', p));
  }
}

/**
 * Render the caret for a collapsed selection. Uses PM's `view.coordsAtPos`
 * for DOM-accurate screen coordinates; geometry math lives in
 * `computeCaretRect`. CSS handles the blink; the overlay-wipe-and-rebuild
 * pattern means each new caret div restarts the animation at `opacity: 1`,
 * so typing/arrow-nav keeps the caret solid for the first blink cycle.
 *
 * `coordsAtPos` can throw mid-IME or during structural transactions; we
 * catch and bail rather than render garbage. Empty-paragraph edge: some
 * jsdom/PM combos return `top === bottom` (degenerate); we fall back to
 * the editable's computed line-height so the caret stays visible on
 * empty-doc / first-keystroke states.
 */
function renderCaret(view: EditorView, overlay: HTMLElement): void {
  const pos = view.state.selection.from;
  let coords: { left: number; right: number; top: number; bottom: number };
  try {
    coords = view.coordsAtPos(pos);
  } catch {
    return;
  }
  const editableRect = view.dom.getBoundingClientRect();
  const scale = readHostScale(view.dom, editableRect);
  // Convert viewport coords (post-CSS-transform on the host) into native
  // (pre-transform) editable-local coords. The caret div is positioned
  // inside the transformed host so CSS will re-apply `scale` visually.
  const nativeCoords = {
    left: (coords.left - editableRect.left) / scale,
    top: (coords.top - editableRect.top) / scale,
    bottom: (coords.bottom - editableRect.top) / scale,
  };
  const caret = computeCaretRect({
    coords: nativeCoords,
    editableRect: { left: 0, top: 0 },
    fallbackHeight: readEditableLineHeight(view.dom),
  });
  if (!caret) return;
  overlay.appendChild(makeOverlayDiv('glaze-caret', caret));
}

function makeOverlayDiv(className: string, rect: PositionedRect): HTMLElement {
  const div = document.createElement('div');
  div.className = className;
  div.style.cssText =
    `position:absolute;left:${rect.left}px;top:${rect.top}px;` +
    `width:${rect.width}px;height:${rect.height}px;`;
  return div;
}

/**
 * Determine the host's CSS-transform scale (uniform). The host applies
 * `transform: scale(viewport.scale)` so positions read from `getBoundingClientRect`
 * and `coordsAtPos` arrive in scaled viewport pixels — we need to undo that
 * scaling before emitting CSS coords on the overlay's children (the children
 * sit INSIDE the transformed host and would otherwise be double-scaled).
 *
 * Ratio = transformed width / native offsetWidth. Falls back to 1 when the
 * editable has no layout box yet (briefly during mount).
 */
function readHostScale(dom: HTMLElement, rect: DOMRect): number {
  const native = dom.offsetWidth;
  if (native <= 0) return 1;
  const scale = rect.width / native;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * Pull a sensible line-height fallback from the editable's computed style.
 * Used when `coordsAtPos` returns a zero-height range (empty paragraph in
 * a freshly-mounted editor before the browser has settled layout).
 */
function readEditableLineHeight(dom: HTMLElement): number {
  const style = window.getComputedStyle(dom);
  const lh = parseFloat(style.lineHeight);
  if (Number.isFinite(lh) && lh > 0) return lh;
  const fs = parseFloat(style.fontSize);
  if (Number.isFinite(fs) && fs > 0) return fs * 1.2;
  return 16 * 1.2;
}
