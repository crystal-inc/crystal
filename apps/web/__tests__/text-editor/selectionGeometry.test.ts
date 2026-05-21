/**
 * Pure-function tests for the selection-overlay geometry math. No PM, no
 * DOM — just rect arithmetic. Tests are organised by helper and cover the
 * scenarios the production plugin runs through: empty-doc carets, ASCII
 * runs of various widths, multi-line wraps, mark-boundary splits, RTL-ish
 * negative coords, viewport translation, and degenerate inputs we want to
 * fail gracefully (rather than emit zero-area or negative rects).
 */
import { describe, it, expect } from 'vitest';
import {
  computeCaretRect,
  computeFlowingRects,
  dropContainerRects,
  mergeSameLineRects,
  type Rect,
} from '@/features/text-editor/selectionGeometry';

const ZERO_EDITABLE = { left: 0, right: 200, top: 0, width: 200 };
const FONT_SIZE = 16;
const LINE_H = 19.2; // fontSize * 1.2 (standard auto line-height)

// ---------------------------------------------------------------------------
// computeCaretRect — caret position derivation from PM coordsAtPos output
// ---------------------------------------------------------------------------

describe('computeCaretRect', () => {
  it('caret at editable origin → (0, 0) with measured height', () => {
    const r = computeCaretRect({
      coords: { left: 10, top: 20, bottom: 20 + LINE_H },
      editableRect: { left: 10, top: 20 },
    });
    expect(r).not.toBeNull();
    expect(r!.left).toBe(0);
    expect(r!.top).toBe(0);
    expect(r!.height).toBeCloseTo(LINE_H, 5);
    expect(r!.width).toBe(1);
  });

  it('caret mid-line → editable-relative x preserved', () => {
    const r = computeCaretRect({
      coords: { left: 10 + 48, top: 20, bottom: 20 + LINE_H },
      editableRect: { left: 10, top: 20 },
    });
    expect(r!.left).toBe(48);
  });

  it('caret on second visual line → top reflects line offset', () => {
    const r = computeCaretRect({
      coords: { left: 10, top: 20 + LINE_H, bottom: 20 + 2 * LINE_H },
      editableRect: { left: 10, top: 20 },
    });
    expect(r!.top).toBeCloseTo(LINE_H, 5);
  });

  it('NaN coords → null (skip render)', () => {
    expect(
      computeCaretRect({
        coords: { left: NaN, top: 0, bottom: LINE_H },
        editableRect: { left: 0, top: 0 },
      }),
    ).toBeNull();
    expect(
      computeCaretRect({
        coords: { left: 0, top: NaN, bottom: LINE_H },
        editableRect: { left: 0, top: 0 },
      }),
    ).toBeNull();
  });

  it('zero-height range + no fallback → null', () => {
    const r = computeCaretRect({
      coords: { left: 0, top: 0, bottom: 0 },
      editableRect: { left: 0, top: 0 },
    });
    expect(r).toBeNull();
  });

  it('zero-height range + fallbackHeight → caret with fallback height', () => {
    // Empty-paragraph case: PM/jsdom can return top===bottom on the
    // freshly-mounted empty doc. Without the fallback, the caret would be
    // invisible — caret height 0 → guard returns null.
    const r = computeCaretRect({
      coords: { left: 0, top: 0, bottom: 0 },
      editableRect: { left: 0, top: 0 },
      fallbackHeight: LINE_H,
    });
    expect(r).not.toBeNull();
    expect(r!.height).toBeCloseTo(LINE_H, 5);
    expect(r!.width).toBe(1);
  });

  it('negative measured height + fallbackHeight → fallback used', () => {
    const r = computeCaretRect({
      coords: { left: 5, top: 10, bottom: 8 }, // bottom < top
      editableRect: { left: 0, top: 0 },
      fallbackHeight: LINE_H,
    });
    expect(r).not.toBeNull();
    expect(r!.height).toBeCloseTo(LINE_H, 5);
  });

  it('caret in a scrolled viewport translates correctly', () => {
    // Editable was scrolled down 500px and right 300px (e.g. canvas pan).
    // Caret at (worldX, worldY) yields editable-relative coords that DON'T
    // include the viewport translation, just the offset from editable origin.
    const r = computeCaretRect({
      coords: { left: 320, top: 510, bottom: 510 + LINE_H },
      editableRect: { left: 300, top: 500 },
    });
    expect(r!.left).toBe(20);
    expect(r!.top).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// dropContainerRects — drop block-bounding rects emitted by getClientRects
// when the range crosses a paragraph boundary (PM AllSelection → range on
// the contentEditable container → browser includes the <p> block rect).
// ---------------------------------------------------------------------------

describe('dropContainerRects', () => {
  it('empty input → empty output', () => {
    expect(dropContainerRects([])).toEqual([]);
  });

  it('single line passes through', () => {
    const r: Rect = { left: 0, top: 0, width: 100, height: LINE_H };
    expect(dropContainerRects([r])).toEqual([r]);
  });

  it('two line-rects, no container → both kept', () => {
    const a: Rect = { left: 0, top: 0, width: 100, height: LINE_H };
    const b: Rect = { left: 0, top: LINE_H, width: 80, height: LINE_H };
    expect(dropContainerRects([a, b])).toEqual([a, b]);
  });

  it('block rect spanning two lines → dropped', () => {
    // Real-world reproduction: PM AllSelection emits a (pm, 0)..(pm, 1)
    // range; browser's getClientRects returns the <p> bounding box first,
    // then the two line rects. The block rect's height (48) covers both
    // line rects (19 each at top 2.5 and 26.5).
    const block: Rect = { left: 0, top: 0, width: 200, height: 48 };
    const line1: Rect = { left: 0, top: 2.5, width: 192, height: LINE_H };
    const line2: Rect = { left: 0, top: 26.5, width: 190, height: LINE_H };
    expect(dropContainerRects([block, line1, line2])).toEqual([line1, line2]);
  });

  it('block rect over three lines → dropped, all line-rects kept', () => {
    const block: Rect = { left: 0, top: 0, width: 200, height: 3 * LINE_H };
    const l1: Rect = { left: 0, top: 0, width: 200, height: LINE_H };
    const l2: Rect = { left: 0, top: LINE_H, width: 200, height: LINE_H };
    const l3: Rect = { left: 0, top: 2 * LINE_H, width: 100, height: LINE_H };
    const out = dropContainerRects([block, l1, l2, l3]);
    expect(out).toEqual([l1, l2, l3]);
  });

  it('container only enclosing ONE other rect → kept (not a multi-line container)', () => {
    // A line rect with a same-height sibling on the same line is not a
    // container; the threshold is "encloses 2+ other rects".
    const a: Rect = { left: 0, top: 0, width: 50, height: LINE_H };
    const b: Rect = { left: 50, top: 0, width: 30, height: LINE_H };
    expect(dropContainerRects([a, b])).toEqual([a, b]);
  });

  it('two equal-sized line rects on same line → neither dropped', () => {
    // Equal-height same-top siblings would each "contain" the other
    // geometrically (equal intervals). The strict r.height > o.height
    // guard keeps them.
    const a: Rect = { left: 0, top: 0, width: 50, height: LINE_H };
    const b: Rect = { left: 50, top: 0, width: 30, height: LINE_H };
    expect(dropContainerRects([a, b])).toHaveLength(2);
  });

  it('auto-both + Enter: near-identical block & text rect on line 1 deduped → one survives', () => {
    // Auto-both nodes grow horizontally to fit content, so the engine-measured
    // node width equals the line 1 text glyph extent. Browser then emits two
    // rects for line 1 with widths that differ by <1px (the block rect uses
    // browser default p line-height; the text rect uses the mark CSS
    // line-height). Without dedupe, both render and the translucent band
    // doubles opacity on line 1.
    const p1Block: Rect = { left: 0, top: 0, width: 54, height: 19.2 };
    const p1Text:  Rect = { left: 0, top: -0.5, width: 54.46, height: 19.5 };
    const p2Text:  Rect = { left: 0, top: 18.7, width: 27.2, height: 19.5 };
    const out = dropContainerRects([p1Block, p1Text, p2Text]);
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual(p2Text);
  });

  it('per-paragraph block rects (multi-paragraph AllSelection) → block dropped, text kept', () => {
    // Reproduction of the 2-paragraph case: each paragraph's block bounding
    // (full container width) sits alongside its narrower text rect on the
    // same line. The block heights ~equal the text heights, so vertical
    // containment alone wouldn't catch them — horizontal containment does.
    const p1Block: Rect = { left: 0, top: 0, width: 100, height: 24 };
    const p1Text:  Rect = { left: 0, top: -0.6, width: 34, height: 24.4 };
    const p2Block: Rect = { left: 0, top: 24, width: 100, height: 24 };
    const p2Text:  Rect = { left: 0, top: 23.4, width: 7, height: 24.4 };
    const out = dropContainerRects([p1Block, p1Text, p2Block, p2Text]);
    expect(out).toEqual([p1Text, p2Text]);
  });
});

// ---------------------------------------------------------------------------
// mergeSameLineRects — collapse mark-boundary splits within a line
// ---------------------------------------------------------------------------

describe('mergeSameLineRects', () => {
  it('empty input → empty output', () => {
    expect(mergeSameLineRects([])).toEqual([]);
  });

  it('single rect passes through', () => {
    const r: Rect = { left: 10, top: 0, width: 50, height: LINE_H };
    expect(mergeSameLineRects([r])).toEqual([r]);
  });

  it('two adjacent same-line rects merge to one spanning their union', () => {
    const a: Rect = { left: 10, top: 0, width: 30, height: LINE_H };
    const b: Rect = { left: 40, top: 0, width: 25, height: LINE_H };
    const merged = mergeSameLineRects([a, b]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.left).toBe(10);
    expect(merged[0]!.width).toBe(55); // 65 - 10
  });

  it('three rects on the same line all merge into one', () => {
    const a: Rect = { left: 0, top: 0, width: 10, height: LINE_H };
    const b: Rect = { left: 10, top: 0, width: 10, height: LINE_H };
    const c: Rect = { left: 20, top: 0, width: 10, height: LINE_H };
    const merged = mergeSameLineRects([a, b, c]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.width).toBe(30);
  });

  it('subpixel-different top (<1px) → still merged', () => {
    const a: Rect = { left: 0, top: 0, width: 20, height: LINE_H };
    const b: Rect = { left: 20, top: 0.4, width: 20, height: LINE_H };
    expect(mergeSameLineRects([a, b])).toHaveLength(1);
  });

  it('top diff >= 1px → kept as separate lines', () => {
    const a: Rect = { left: 0, top: 0, width: 20, height: LINE_H };
    const b: Rect = { left: 0, top: LINE_H, width: 20, height: LINE_H };
    expect(mergeSameLineRects([a, b])).toHaveLength(2);
  });

  it('same top but different height → kept separate (line-height mismatch)', () => {
    const a: Rect = { left: 0, top: 0, width: 20, height: 19.2 };
    const b: Rect = { left: 20, top: 0, width: 20, height: 24 };
    expect(mergeSameLineRects([a, b])).toHaveLength(2);
  });

  it('out-of-order rects on same line: take min-left, max-right (union)', () => {
    // The merge logic uses Math.min/Math.max for left/right, so order is
    // immaterial when two rects share a line. Real browsers emit rects in
    // document order so this case is rare in practice, but the math
    // shouldn't depend on monotonic input.
    const a: Rect = { left: 50, top: 0, width: 10, height: LINE_H };
    const b: Rect = { left: 10, top: 0, width: 10, height: LINE_H };
    const merged = mergeSameLineRects([a, b]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.left).toBe(10);
    expect(merged[0]!.width).toBe(50); // 60 - 10 (a's right edge - b's left)
  });

  it('two same-line + one next-line → 2 outputs (merged + separate)', () => {
    const a: Rect = { left: 0, top: 0, width: 20, height: LINE_H };
    const b: Rect = { left: 20, top: 0, width: 30, height: LINE_H };
    const c: Rect = { left: 0, top: LINE_H, width: 40, height: LINE_H };
    const merged = mergeSameLineRects([a, b, c]);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.width).toBe(50); // a+b merged: 0→50
    expect(merged[1]!.left).toBe(0);
    expect(merged[1]!.top).toBeCloseTo(LINE_H, 5);
  });
});

// ---------------------------------------------------------------------------
// computeFlowingRects — first/middle/last flowing extension rules
// ---------------------------------------------------------------------------

describe('computeFlowingRects', () => {
  it('empty input → empty output', () => {
    expect(computeFlowingRects([], ZERO_EDITABLE)).toEqual([]);
  });

  it('single-line selection — natural bounds, no extension', () => {
    const rect: Rect = { left: 30, top: 0, width: 60, height: LINE_H };
    const [out] = computeFlowingRects([rect], ZERO_EDITABLE);
    expect(out!.left).toBe(30);
    expect(out!.width).toBe(60);
    expect(out!.top).toBe(0);
    expect(out!.height).toBeCloseTo(LINE_H, 5);
  });

  it('two-line selection — first extends to editable.right, last from editable.left', () => {
    // First line: "..ello world", starts at x=30, ends at x=180 (text-end).
    // Second line: "foo bar..", starts at x=0, ends at x=70.
    const first: Rect = { left: 30, top: 0, width: 150, height: LINE_H };
    const second: Rect = { left: 0, top: LINE_H, width: 70, height: LINE_H };
    const out = computeFlowingRects([first, second], ZERO_EDITABLE);
    expect(out).toHaveLength(2);
    // First flows to editable.right (200): starts at 30, width = 200 - 30 = 170.
    expect(out[0]!.left).toBe(30);
    expect(out[0]!.width).toBe(170);
    // Last starts at editable.left (0): ends at second.left + second.width = 70.
    expect(out[1]!.left).toBe(0);
    expect(out[1]!.width).toBe(70);
  });

  it('three-line selection — middle is full editable width', () => {
    const first: Rect = { left: 30, top: 0, width: 100, height: LINE_H };
    const middle: Rect = { left: 0, top: LINE_H, width: 180, height: LINE_H };
    const last: Rect = { left: 0, top: 2 * LINE_H, width: 50, height: LINE_H };
    const out = computeFlowingRects([first, middle, last], ZERO_EDITABLE);
    expect(out).toHaveLength(3);
    // First: 30 → editable.right = 200, so width = 170.
    expect(out[0]!.left).toBe(30);
    expect(out[0]!.width).toBe(170);
    // Middle: editable.left → editable.right → width = editable.width = 200.
    expect(out[1]!.left).toBe(0);
    expect(out[1]!.width).toBe(200);
    // Last: 0 → 50.
    expect(out[2]!.left).toBe(0);
    expect(out[2]!.width).toBe(50);
  });

  it('editable not at viewport origin — coords are translated correctly', () => {
    const editableRect = { left: 100, right: 400, top: 50, width: 300 };
    const rect: Rect = { left: 150, top: 60, width: 80, height: LINE_H };
    const [out] = computeFlowingRects([rect], editableRect);
    expect(out!.left).toBe(50); // 150 - 100
    expect(out!.top).toBe(10); // 60 - 50
    expect(out!.width).toBe(80);
  });

  it('selection on the very first line of a wrapped block — middle line is full width regardless of source x', () => {
    // Browser can emit a middle-line rect that starts mid-width because the
    // text it represents begins mid-line (e.g. continuation of a wrap).
    // We should still extend it across the full editable.
    const first: Rect = { left: 0, top: 0, width: 200, height: LINE_H };
    const middle: Rect = { left: 25, top: LINE_H, width: 100, height: LINE_H };
    const last: Rect = { left: 0, top: 2 * LINE_H, width: 30, height: LINE_H };
    const out = computeFlowingRects([first, middle, last], ZERO_EDITABLE);
    expect(out[1]!.left).toBe(0);
    expect(out[1]!.width).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// End-to-end pipeline scenarios — describe how a user-visible "select all"
// should look across realistic doc shapes (lists, mixed blocks, soft-wraps).
// The helper runs the three stages the plugin runs (`dropContainerRects` →
// `mergeSameLineRects` → `computeFlowingRects`) so the assertions are about
// what gets painted on the screen, not internal mechanics. Each test names
// the user-facing scenario and the visual outcome it expects.
//
// Raw-rect inputs mirror what `Range.getClientRects()` produces for the
// scenario: each visible line emits a glyph rect, each block-level wrapper
// (`<p>`, `<li>`, `<ul>`) emits a bounding rect. We mix block widths that
// match the container width (the typical case) with text widths that vary
// per line.
// ---------------------------------------------------------------------------

interface Painted {
  /** Editable-relative left edge in CSS px. */
  left: number;
  /** Editable-relative top edge in CSS px. */
  top: number;
  /** Painted width in CSS px. */
  width: number;
}

function runPipeline(
  rawRects: readonly Rect[],
  editable: { left: number; right: number; top: number; width: number },
): Painted[] {
  const filtered = dropContainerRects(rawRects);
  const merged = mergeSameLineRects(filtered);
  return computeFlowingRects(merged, editable).map((p) => ({
    left: p.left,
    top: p.top,
    width: p.width,
  }));
}

describe('selection pipeline — list scenarios', () => {
  const W = 200;
  const E = { left: 0, right: W, top: 0, width: W };
  // Build a per-line "block rect" (container line) and "text rect" (glyph
  // extent) at a given vertical position. Tests express the doc structure in
  // these primitives, ignoring everything that doesn't show up on screen.
  const blockLine = (top: number) => ({ left: 0, top, width: W, height: LINE_H });
  const textLine = (top: number, width: number) => ({ left: 0, top: top - 0.5, width, height: LINE_H + 0.5 });

  it('3-item bullet list, all selected → one paint per item, last stops at text', () => {
    // <ul><li>apple</li><li>banana</li><li>cherry</li></ul>
    // Browser emits: ul block (3 lines tall), li_n block (1 line), text per
    // item. The painted result should be three bands — first two extend to
    // the right edge (flowing-extension between lines), the last stops at
    // "cherry" so the trailing whitespace stays untinted.
    const ulBlock: Rect = { left: 0, top: 0, width: W, height: 3 * LINE_H };
    const li1 = blockLine(0);
    const li1Text = textLine(0, 38); // "apple"
    const li2 = blockLine(LINE_H);
    const li2Text = textLine(LINE_H, 50); // "banana"
    const li3 = blockLine(2 * LINE_H);
    const li3Text = textLine(2 * LINE_H, 42); // "cherry"
    const out = runPipeline(
      [ulBlock, li1, li1Text, li2, li2Text, li3, li3Text],
      E,
    );
    expect(out).toHaveLength(3);
    // First two items flow to the right edge.
    expect(out[0]!.width).toBe(W);
    expect(out[1]!.width).toBe(W);
    // Last item stops at its glyph extent.
    expect(out[2]!.width).toBe(42);
  });

  it('ordered list with item-1 wrapping to 2 lines → 4 paints, last item stops at text', () => {
    // 1. "longer item that wraps in two lines"  → 2 lines
    // 2. "short"                                 → 1 line
    // The 4 painted rows: line 1 of item 1, line 2 of item 1, item 2.
    const olBlock: Rect = { left: 0, top: 0, width: W, height: 3 * LINE_H };
    const li1 = { left: 0, top: 0, width: W, height: 2 * LINE_H };       // item 1 wraps
    const li1Line1Text = textLine(0, 196); // first wrapped line nearly full
    const li1Line2Text = textLine(LINE_H, 80); // wrap continuation
    const li2 = blockLine(2 * LINE_H);
    const li2Text = textLine(2 * LINE_H, 35);
    const out = runPipeline(
      [olBlock, li1, li1Line1Text, li1Line2Text, li2, li2Text],
      E,
    );
    expect(out).toHaveLength(3);
    // First wrapped line: extended to container right.
    expect(out[0]!.width).toBe(W);
    // Middle line (= the wrap continuation): full container width too.
    expect(out[1]!.left).toBe(0);
    expect(out[1]!.width).toBe(W);
    // Last item: natural text width.
    expect(out[2]!.width).toBe(35);
  });

  it('nested list (outer 1 item containing inner 2 items, all selected) → 3 paints', () => {
    // <ul><li>parent<ul><li>nested-a</li><li>nested-b</li></ul></li></ul>
    // The painted result reads as three lines: "parent", "nested-a",
    // "nested-b". Indents move text right but the flowing band still
    // extends to the right edge between lines.
    const outerUl: Rect = { left: 0, top: 0, width: W, height: 3 * LINE_H };
    const outerLi: Rect = { left: 0, top: 0, width: W, height: 3 * LINE_H };
    const parentText = textLine(0, 50); // "parent"
    const innerUl: Rect = { left: 20, top: LINE_H, width: 180, height: 2 * LINE_H };
    const inner1 = { left: 20, top: LINE_H, width: 180, height: LINE_H };
    const inner1Text = textLine(LINE_H, 60); // indented "nested-a"
    const inner1TextLeft = { ...inner1Text, left: 20 };
    const inner2 = { left: 20, top: 2 * LINE_H, width: 180, height: LINE_H };
    const inner2Text = { ...textLine(2 * LINE_H, 60), left: 20 };
    const out = runPipeline(
      [outerUl, outerLi, parentText, innerUl, inner1, inner1TextLeft, inner2, inner2Text],
      E,
    );
    expect(out).toHaveLength(3);
    expect(out[0]!.left).toBe(0);
    expect(out[0]!.width).toBe(W);     // parent line flows right
    expect(out[1]!.left).toBe(0);      // middle line spans full container
    expect(out[1]!.width).toBe(W);
    expect(out[2]!.left).toBe(0);      // last collapses to editable.left + text end
    expect(out[2]!.width).toBe(80);    // 20 indent + 60 glyph
  });

  it('paragraph followed by a bullet list, all selected → 1 paragraph + N list paints', () => {
    // <p>intro</p><ul><li>one</li><li>two</li></ul>
    // Three visible lines. First flows right (paragraph), middle is full
    // width (between two visible lines), last stops at "two".
    const pBlock = blockLine(0);
    const pText = textLine(0, 60); // "intro"
    const ulBlock: Rect = { left: 0, top: LINE_H, width: W, height: 2 * LINE_H };
    const li1 = blockLine(LINE_H);
    const li1Text = textLine(LINE_H, 40); // "one"
    const li2 = blockLine(2 * LINE_H);
    const li2Text = textLine(2 * LINE_H, 42); // "two"
    const out = runPipeline(
      [pBlock, pText, ulBlock, li1, li1Text, li2, li2Text],
      E,
    );
    expect(out).toHaveLength(3);
    expect(out[0]!.width).toBe(W);   // intro flows right
    expect(out[1]!.width).toBe(W);   // "one" is the middle line, full width
    expect(out[2]!.width).toBe(42);  // "two" — last, natural width
  });

  it('single-item list with one short word → one paint at natural width', () => {
    // <ul><li>hi</li></ul> — degenerate "list of one", same painted result
    // as a single short paragraph.
    const ulBlock = blockLine(0);
    const liBlock = blockLine(0);
    const liText = textLine(0, 14);
    const out = runPipeline([ulBlock, liBlock, liText], E);
    expect(out).toHaveLength(1);
    expect(out[0]!.width).toBe(14);
  });

  it('mixed marks within a list item → bolded fragment merges with the rest of the line', () => {
    // <ul><li>he<b>llo</b></li></ul>
    // The "hello" line has TWO text fragments (pre-bold + bold) plus the
    // block rects. The painted result is ONE merged band covering "hello".
    const ulBlock = blockLine(0);
    const liBlock = blockLine(0);
    const preBold = textLine(0, 14);                                    // "he"
    const bold = { left: 14, top: -0.5, width: 26, height: LINE_H + 0.5 }; // "llo"
    const out = runPipeline([ulBlock, liBlock, preBold, bold], E);
    expect(out).toHaveLength(1);
    expect(out[0]!.left).toBe(0);
    expect(out[0]!.width).toBe(40); // 14 + 26 merged span
  });

  it('partial selection within a single list item → no flowing extension, just glyph extent', () => {
    // User drag-selects "ll" inside "hello" in a single <li>. The browser
    // emits one text rect with `left > 0` and `width < container`. No
    // block-bounding rect is in the range (it's purely a TextSelection).
    // Painted: a single band at natural position, no edge extension.
    const partial: Rect = { left: 18, top: 0, width: 14, height: LINE_H };
    const out = runPipeline([partial], E);
    expect(out).toHaveLength(1);
    expect(out[0]!.left).toBe(18);
    expect(out[0]!.width).toBe(14);
  });

  it('AllSelection on an auto-both 2-paragraph doc → 2 paints, no doubled line', () => {
    // The regression captured in commit `bfb3445f`: the per-paragraph block
    // and its text rect both make the same line, with near-identical
    // widths (engine-measured node width ≈ glyph extent). Without dedupe,
    // both would paint on the same line and double the alpha.
    const p1Block: Rect = { left: 0, top: 0, width: 54, height: LINE_H };
    const p1Text:  Rect = { left: 0, top: -0.5, width: 54.46, height: LINE_H + 0.5 };
    const p2Block: Rect = { left: 0, top: LINE_H, width: 54, height: LINE_H };
    const p2Text:  Rect = { left: 0, top: LINE_H - 0.5, width: 27.2, height: LINE_H + 0.5 };
    const editable = { left: 0, right: 54, top: 0, width: 54 };
    const out = runPipeline([p1Block, p1Text, p2Block, p2Text], editable);
    expect(out).toHaveLength(2);
    // First line — flows to container right, no double.
    expect(out[0]!.left).toBe(0);
    expect(out[0]!.width).toBe(54);
    // Second line — natural text width, never the container width.
    expect(out[1]!.left).toBe(0);
    expect(out[1]!.width).toBe(27.2);
  });
});
