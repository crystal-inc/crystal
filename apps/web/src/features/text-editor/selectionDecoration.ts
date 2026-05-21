import { Plugin, PluginKey } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

/**
 * PM view-plugin that renders the active text selection as a stack of styled
 * DOM rectangles, one per visible line, with "flowing" extension to the
 * editable's edges on the lines between the first and last.
 *
 * Why not `Decoration.inline`: that approach wraps the selected text in a
 * single styled `<span>` and the browser draws the span's background per
 * inline line-box — each line-box is sized exactly to its text glyphs and
 * does NOT extend to the right edge of the container. A multi-line selection
 * therefore renders as a staircase clipped to each line's text bounds, which
 * doesn't match the continuous-flow look the design tool needs.
 *
 * What we do instead: build a real DOM `Range` from PM's `selection.from/to`
 * (using `view.domAtPos`), call `Range.getClientRects()` to get one
 * `DOMRect` per visible line-box (the browser already does this correctly),
 * and render each rect as an absolutely-positioned `<div>` inside an overlay
 * sibling of the PM editable. The first/last/middle rects get x-extent
 * adjustments so they flow:
 *
 *   line layout for a 3-line selection of `..hello world\nfoo bar baz\nquux..`:
 *
 *     [helo·world——————→ ]   first  line: selection-start → editable.right
 *     [←————foo·bar·baz——→]   middle line: editable.left → editable.right
 *     [←————quux         ]   last   line: editable.left  → selection-end
 *
 * The PixiJS glyphs render underneath the overlay (z-order: canvas <
 * selection-overlay < editable). The editable's text is `color: transparent`
 * so we only see the canvas glyphs through the translucent selection band.
 *
 * Caret rendering is unaffected — `TextEditOverlayRenderer.drawCaret` handles
 * the collapsed case in PixiJS.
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
  if (sel.empty) return;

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
  const raw: DOMRect[] = [];
  for (let i = 0; i < list.length; i++) {
    const r = list.item(i);
    if (r) raw.push(r);
  }
  if (raw.length === 0) return;

  const rects = mergeSameLineRects(raw);
  const editableRect = view.dom.getBoundingClientRect();
  // Adjustments are relative to `editableRect`, which is what the overlay
  // is sized to via `inset: 0` on the parent host.
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    const isFirst = i === 0;
    const isLast = i === rects.length - 1;

    let left: number;
    let width: number;
    if (rects.length === 1) {
      // Single-line selection — natural bounds.
      left = r.left - editableRect.left;
      width = r.right - r.left;
    } else if (isFirst) {
      // Multi-line, first line: from selection start to editable's right edge.
      left = r.left - editableRect.left;
      width = editableRect.right - r.left;
    } else if (isLast) {
      // Multi-line, last line: from editable's left edge to selection end.
      left = 0;
      width = r.right - editableRect.left;
    } else {
      // Middle line: full editable width.
      left = 0;
      width = editableRect.width;
    }

    const top = r.top - editableRect.top;
    const div = document.createElement('div');
    div.className = 'glaze-text-selection';
    div.style.cssText =
      `position:absolute;left:${left}px;top:${top}px;` +
      `width:${width}px;height:${r.height}px;`;
    overlay.appendChild(div);
  }
}

interface LineRect {
  left: number;
  right: number;
  top: number;
  height: number;
}

/**
 * Merge rects that sit on the same line into a single span (left = min,
 * right = max). When a selection crosses mark boundaries the browser may
 * emit multiple rects per line — without merging, the per-line first/last
 * accounting in the flowing-extension loop would treat each fragment as a
 * standalone line and apply edge-extension rules in the wrong places.
 *
 * Two rects are "on the same line" when their `top` matches to within a
 * pixel and their `height` is identical. The tolerance covers subpixel
 * rounding without losing real line separation (line heights for adjacent
 * styled runs would still match exactly because they share the line-box).
 */
function mergeSameLineRects(rects: DOMRect[]): LineRect[] {
  const merged: LineRect[] = [];
  for (const r of rects) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.top - r.top) < 1 && last.height === r.height) {
      last.left = Math.min(last.left, r.left);
      last.right = Math.max(last.right, r.right);
      continue;
    }
    merged.push({ left: r.left, right: r.right, top: r.top, height: r.height });
  }
  return merged;
}
