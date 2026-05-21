/**
 * Integration tests for `selectionDecorationPlugin`. The PM `EditorView`
 * is stubbed at the methods the plugin actually calls (`coordsAtPos`,
 * `domAtPos`, `state.selection`, `dom.getBoundingClientRect`) so we can
 * exercise the DOM-emission path end-to-end without standing up a real
 * editor under jsdom (which doesn't implement font metrics correctly).
 *
 * What we verify here is structural: with input X (selection + coords),
 * the overlay holds Y elements with Z computed positions. Position math
 * is covered separately in `selectionGeometry.test.ts`.
 */
/** @jest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { EditorView } from 'prosemirror-view';
import { selectionDecorationPlugin } from '@/features/text-editor/selectionDecoration';

interface StubSelection {
  from: number;
  to: number;
  empty: boolean;
}

interface StubViewInputs {
  selection: StubSelection;
  /** Editable's bounding rect (viewport coords). */
  editableRect: { left: number; top: number; width: number; height: number };
  /** Per-pmPos coordsAtPos return values. Keyed by `from`. */
  caretCoords?: Record<number, { left: number; right: number; top: number; bottom: number }>;
  /** Multi-line range output (browser DOMRect[]) for the selection. */
  rangeRects?: { left: number; top: number; width: number; height: number }[];
  /** Force coordsAtPos to throw — covers IME/transition edge. */
  coordsThrows?: boolean;
}

function makeStubView(inputs: StubViewInputs): {
  view: EditorView;
  setSelection: (s: StubSelection) => void;
  triggerUpdate: () => void;
} {
  const dom = document.createElement('div');
  dom.className = 'ProseMirror';
  const editableRect = inputs.editableRect;
  dom.getBoundingClientRect = (() => ({
    left: editableRect.left,
    top: editableRect.top,
    right: editableRect.left + editableRect.width,
    bottom: editableRect.top + editableRect.height,
    width: editableRect.width,
    height: editableRect.height,
    x: editableRect.left,
    y: editableRect.top,
    toJSON: () => ({}),
  })) as HTMLElement['getBoundingClientRect'];

  // Range needs a setStart/setEnd that won't reject our fake DOM tree. Place
  // a text node in the editable so the range is valid.
  const textNode = document.createTextNode('hello world');
  dom.appendChild(textNode);

  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.appendChild(dom);
  document.body.appendChild(host);

  // Stub Range.getClientRects: vitest's jsdom returns an empty list. We
  // patch the prototype so any range created in the plugin gets our fixture
  // rects regardless of which DOM nodes it spans.
  const originalRangeRects = Range.prototype.getClientRects;
  const rangeRects = inputs.rangeRects ?? [];
  Range.prototype.getClientRects = function getClientRectsStub() {
    return {
      length: rangeRects.length,
      item(i: number) {
        const r = rangeRects[i];
        if (!r) return null;
        return {
          left: r.left,
          top: r.top,
          right: r.left + r.width,
          bottom: r.top + r.height,
          width: r.width,
          height: r.height,
          x: r.left,
          y: r.top,
          toJSON: () => ({}),
        } as DOMRect;
      },
      [Symbol.iterator]() {
        let i = 0;
        return {
          next: () =>
            i < rangeRects.length
              ? { value: this.item(i++)!, done: false }
              : { value: undefined as unknown as DOMRect, done: true },
        };
      },
    } as unknown as DOMRectList;
  };

  let selection = inputs.selection;
  const fakeView = {
    dom,
    state: { selection },
    coordsAtPos: (pos: number) => {
      if (inputs.coordsThrows) throw new Error('coordsAtPos boom');
      const c = inputs.caretCoords?.[pos];
      if (c) return c;
      return { left: 0, right: 0, top: 0, bottom: 0 };
    },
    domAtPos: (_pos: number) => ({ node: textNode, offset: 0 }),
  } as unknown as EditorView;

  let cleanup: { update: () => void; destroy: () => void } | undefined;
  const plugin = selectionDecorationPlugin();
  // PluginSpec.view is the constructor that returns the lifecycle hooks.
  // We invoke it directly here; the real `EditorView` does the same.
  cleanup = plugin.spec.view!(fakeView);

  // Restore Range prototype on teardown so we don't poison other tests.
  // The originalRangeRects might be undefined under jsdom — restore either
  // way (delete brings back the prototype's own default).
  afterEach(() => {
    if (originalRangeRects) {
      Range.prototype.getClientRects = originalRangeRects;
    } else {
      delete (Range.prototype as Partial<Range>).getClientRects;
    }
    cleanup?.destroy();
    host.remove();
  });

  return {
    view: fakeView,
    setSelection: (s) => {
      selection = s;
      (fakeView.state as { selection: StubSelection }).selection = s;
    },
    triggerUpdate: () => cleanup!.update(),
  };
}

function overlayChildren(view: EditorView): HTMLElement[] {
  const overlay = view.dom.parentElement!.querySelector(
    '.glaze-selection-overlay',
  ) as HTMLElement;
  return Array.from(overlay.children) as HTMLElement[];
}

function pxNumber(value: string): number {
  return parseFloat(value);
}

beforeEach(() => {
  // jsdom doesn't paint, but our plugin still queries computed style for
  // line-height fallback. Default to a sane value.
  const css = document.createElement('style');
  css.textContent = `.ProseMirror{font-size:16px;line-height:19.2px;}`;
  document.head.appendChild(css);
});

afterEach(() => {
  // Wipe injected style + any leftover overlay
  document.querySelectorAll('style').forEach((s) => s.remove());
});

describe('selectionDecorationPlugin — caret', () => {
  it('renders a caret div when selection is collapsed', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      editableRect: { left: 50, top: 100, width: 200, height: 19.2 },
      caretCoords: {
        1: { left: 50, right: 50, top: 100, bottom: 119.2 },
      },
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    const caret = children[0]!;
    expect(caret.className).toBe('glaze-caret');
    expect(pxNumber(caret.style.left)).toBe(0);
    expect(pxNumber(caret.style.top)).toBe(0);
    expect(pxNumber(caret.style.width)).toBe(1);
    expect(pxNumber(caret.style.height)).toBeCloseTo(19.2, 5);
  });

  it('caret height falls back to CSS line-height when coords are degenerate (empty doc)', () => {
    // PM/jsdom can return top===bottom on freshly-mounted empty editor —
    // without the fallback, the caret would be invisible. The plugin reads
    // `getComputedStyle(view.dom).lineHeight` and uses it as the floor.
    const { view } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      editableRect: { left: 0, top: 0, width: 0, height: 0 },
      caretCoords: {
        1: { left: 0, right: 0, top: 0, bottom: 0 },
      },
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    const caret = children[0]!;
    expect(pxNumber(caret.style.height)).toBeCloseTo(19.2, 5);
  });

  it('caret position uses editable-relative coordinates', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      editableRect: { left: 100, top: 50, width: 200, height: 19.2 },
      caretCoords: {
        1: { left: 148, right: 148, top: 50, bottom: 69.2 },
      },
    });
    const caret = overlayChildren(view)[0]!;
    expect(pxNumber(caret.style.left)).toBe(48); // 148 - 100
    expect(pxNumber(caret.style.top)).toBe(0); // 50 - 50
  });

  it('caret skipped (no DOM) when coordsAtPos throws', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      coordsThrows: true,
    });
    expect(overlayChildren(view)).toHaveLength(0);
  });

  it('caret updates position when selection moves (different `from`)', () => {
    const { view, setSelection, triggerUpdate } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      caretCoords: {
        1: { left: 0, right: 0, top: 0, bottom: 19.2 },
        5: { left: 40, right: 40, top: 0, bottom: 19.2 },
      },
    });
    expect(pxNumber(overlayChildren(view)[0]!.style.left)).toBe(0);

    setSelection({ from: 5, to: 5, empty: true });
    triggerUpdate();
    expect(pxNumber(overlayChildren(view)[0]!.style.left)).toBe(40);
  });
});

describe('selectionDecorationPlugin — selection band', () => {
  it('single-line selection → one rect at natural bounds', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 4, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      rangeRects: [{ left: 16, top: 0, width: 40, height: 19.2 }],
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    expect(children[0]!.className).toBe('glaze-text-selection');
    expect(pxNumber(children[0]!.style.left)).toBe(16);
    expect(pxNumber(children[0]!.style.width)).toBe(40);
  });

  it('two-line wrapped selection → first flows to right edge, last starts at left', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 20, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 38.4 },
      rangeRects: [
        { left: 30, top: 0, width: 150, height: 19.2 }, // first line: 30→180
        { left: 0, top: 19.2, width: 70, height: 19.2 }, // last line: 0→70
      ],
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(2);
    // First line: starts at 30, extends to editable.right (200) → width = 170.
    expect(pxNumber(children[0]!.style.left)).toBe(30);
    expect(pxNumber(children[0]!.style.width)).toBe(170);
    // Last line: 0 → 70.
    expect(pxNumber(children[1]!.style.left)).toBe(0);
    expect(pxNumber(children[1]!.style.width)).toBe(70);
  });

  it('three-line selection → middle rect is full editable width', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 40, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 57.6 },
      rangeRects: [
        { left: 30, top: 0, width: 120, height: 19.2 },
        { left: 0, top: 19.2, width: 180, height: 19.2 },
        { left: 0, top: 38.4, width: 50, height: 19.2 },
      ],
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(3);
    expect(pxNumber(children[1]!.style.left)).toBe(0);
    expect(pxNumber(children[1]!.style.width)).toBe(200);
  });

  it('mark-boundary split on one line → merged into a single rect', () => {
    // Selection through bold text in the middle of a sentence: browser emits
    // three rects (pre-bold, bold, post-bold) on the same line.
    const { view } = makeStubView({
      selection: { from: 1, to: 10, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      rangeRects: [
        { left: 10, top: 0, width: 20, height: 19.2 },
        { left: 30, top: 0, width: 30, height: 19.2 },
        { left: 60, top: 0, width: 15, height: 19.2 },
      ],
    });
    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    expect(pxNumber(children[0]!.style.left)).toBe(10);
    expect(pxNumber(children[0]!.style.width)).toBe(65); // 75 - 10
  });

  it('switching from range to collapsed → selection band replaced with caret', () => {
    const { view, setSelection, triggerUpdate } = makeStubView({
      selection: { from: 1, to: 5, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      rangeRects: [{ left: 0, top: 0, width: 80, height: 19.2 }],
      caretCoords: {
        3: { left: 30, right: 30, top: 0, bottom: 19.2 },
      },
    });
    expect(overlayChildren(view)[0]!.className).toBe('glaze-text-selection');

    setSelection({ from: 3, to: 3, empty: true });
    triggerUpdate();
    const after = overlayChildren(view);
    expect(after).toHaveLength(1);
    expect(after[0]!.className).toBe('glaze-caret');
  });

  it('no rangeRects (empty list) → no children rendered', () => {
    const { view } = makeStubView({
      selection: { from: 1, to: 5, empty: false },
      editableRect: { left: 0, top: 0, width: 200, height: 19.2 },
      rangeRects: [],
    });
    expect(overlayChildren(view)).toHaveLength(0);
  });
});

describe('selectionDecorationPlugin — caching', () => {
  it('repeated update with identical selection + width does NOT re-fetch coordsAtPos', () => {
    let coordsCalls = 0;
    const dom = document.createElement('div');
    dom.className = 'ProseMirror';
    dom.appendChild(document.createTextNode('hello'));
    dom.getBoundingClientRect = (() => ({
      left: 0,
      top: 0,
      right: 200,
      bottom: 19.2,
      width: 200,
      height: 19.2,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })) as HTMLElement['getBoundingClientRect'];
    const host = document.createElement('div');
    host.style.position = 'absolute';
    host.appendChild(dom);
    document.body.appendChild(host);

    const selection: StubSelection = { from: 1, to: 1, empty: true };
    const fakeView = {
      dom,
      state: { selection },
      coordsAtPos: () => {
        coordsCalls += 1;
        return { left: 0, right: 0, top: 0, bottom: 19.2 };
      },
      domAtPos: () => ({ node: dom.firstChild!, offset: 0 }),
    } as unknown as EditorView;

    const cleanup = selectionDecorationPlugin().spec.view!(fakeView);
    // Initial render fires coordsAtPos once.
    expect(coordsCalls).toBe(1);

    // Three update() calls with no state change → still 1 call (cached skip).
    cleanup.update!();
    cleanup.update!();
    cleanup.update!();
    expect(coordsCalls).toBe(1);

    cleanup.destroy!();
    host.remove();
  });
});
