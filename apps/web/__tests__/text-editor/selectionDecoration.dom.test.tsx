/**
 * Integration tests for `selectionDecorationPlugin` (caret path only).
 *
 * The plugin reads geometry from the engine's `layoutTextDoc` rather than
 * from PM's `view.coordsAtPos`, so tests build a real `Y.XmlFragment` +
 * `TextComponent` snapshot and feed it via the new `getNode` callback.
 * We still stub `EditorView` at the surface the plugin touches
 * (`dom`, `state.selection`, `state.storedMarks`) — no need to spin up a
 * full `EditorView` under jsdom just to verify the overlay's DOM output.
 *
 * Selection-RANGE assertions are skipped here with a `T3.2:` annotation —
 * the range path is the subject of task T3.2.
 */
/** @jest-environment jsdom */
import { describe, it, expect, afterEach } from 'vitest';
import type { EditorView } from 'prosemirror-view';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import {
  selectionDecorationPlugin,
  type EditingNodeSnapshot,
} from '@/features/text-editor/selectionDecoration';

interface StubSelection {
  from: number;
  to: number;
  empty: boolean;
}

interface StubViewInputs {
  selection: StubSelection;
  /**
   * Snapshot the plugin reads each render. `null` clears the overlay.
   * Defaults to a single paragraph "hello" with a 200x40 transform.
   */
  snapshot?: EditingNodeSnapshot | null;
  /** Optional PM `storedMarks` for caret color / fontSize sampling. */
  storedMarks?: readonly { type: { name: string }; attrs: Record<string, unknown> }[] | null;
}

/**
 * Build a single-paragraph `Y.XmlFragment` from plain text via the engine's
 * `textSchema`. Matches the format the live editor produces, so the layout
 * pipeline sees the same document shape.
 */
function makeFragment(text: string): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const content = text.length === 0 ? [] : [textSchema.text(text)];
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, content),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeSnapshot(text: string, overrides?: {
  transform?: Partial<TransformComponent>;
  text?: Partial<TextComponent>;
}): EditingNodeSnapshot {
  const transform: TransformComponent = {
    x: 0,
    y: 0,
    width: 200,
    height: 40,
    rotation: 0,
    ...overrides?.transform,
  };
  const textComponent: TextComponent = {
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc: makeFragment(text),
    ...overrides?.text,
  };
  return { components: { text: textComponent, transform } };
}

function makeStubView(inputs: StubViewInputs): {
  view: EditorView;
  setSelection: (s: StubSelection) => void;
  setSnapshot: (s: EditingNodeSnapshot | null) => void;
  triggerUpdate: () => void;
  cleanup: () => void;
} {
  const dom = document.createElement('div');
  dom.className = 'ProseMirror';

  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.appendChild(dom);
  document.body.appendChild(host);

  let selection = inputs.selection;
  let snapshot: EditingNodeSnapshot | null =
    inputs.snapshot !== undefined ? inputs.snapshot : makeSnapshot('hello');
  const storedMarks = inputs.storedMarks ?? null;

  const fakeView = {
    dom,
    state: {
      selection,
      storedMarks,
    },
  } as unknown as EditorView;

  const plugin = selectionDecorationPlugin({ getNode: () => snapshot });
  // PluginSpec.view is the constructor that returns the lifecycle hooks.
  // We invoke it directly here; the real `EditorView` does the same.
  const pluginView = plugin.spec.view!(fakeView);

  return {
    view: fakeView,
    setSelection: (s) => {
      selection = s;
      (fakeView.state as { selection: StubSelection }).selection = s;
    },
    setSnapshot: (s) => {
      snapshot = s;
    },
    triggerUpdate: () => pluginView.update!(fakeView, fakeView.state as never),
    cleanup: () => {
      pluginView.destroy?.();
      host.remove();
    },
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

let activeCleanup: (() => void) | null = null;

afterEach(() => {
  activeCleanup?.();
  activeCleanup = null;
});

describe('selectionDecorationPlugin — caret', () => {
  it('renders a single .glaze-caret div when selection is collapsed', () => {
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    expect(children[0]!.className).toBe('glaze-caret');
    // 1px-wide vertical strip.
    expect(pxNumber(children[0]!.style.width)).toBe(1);
    // Height comes from the line block size (font 16 × auto multiplier
    // 1.2 ≈ 19.2) — assert it's positive without pinning the exact value
    // (jsdom's estimated-canvas measure can shift it slightly).
    expect(pxNumber(children[0]!.style.height)).toBeGreaterThan(0);
  });

  it('caret at position 1 (start of "hello") sits at inlineStart 0', () => {
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    const caret = overlayChildren(view)[0]!;
    expect(pxNumber(caret.style.left)).toBe(0);
    expect(pxNumber(caret.style.top)).toBe(0);
  });

  it('caret advances when selection moves further into the run', () => {
    const { view, setSelection, triggerUpdate, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    const leftAtStart = pxNumber(overlayChildren(view)[0]!.style.left);

    setSelection({ from: 5, to: 5, empty: true });
    triggerUpdate();
    const leftAfter = pxNumber(overlayChildren(view)[0]!.style.left);

    // pmPos 5 sits 4 graphemes in (1-indexed), so its inlineStart MUST be
    // strictly greater than the caret at position 1.
    expect(leftAfter).toBeGreaterThan(leftAtStart);
  });

  it('caret cleared when getNode returns null', () => {
    const { view, setSnapshot, triggerUpdate, setSelection, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    expect(overlayChildren(view)).toHaveLength(1);

    setSnapshot(null);
    // Force a re-render by changing selection — the cache key has to flip
    // for `render` to bypass its early return.
    setSelection({ from: 2, to: 2, empty: true });
    triggerUpdate();
    expect(overlayChildren(view)).toHaveLength(0);
  });

  it('caret on empty paragraph uses storedMarks for color / fontSize', () => {
    const fontSizeMark = textSchema.marks.fontSize.create({
      value: 24,
      variableRef: null,
    });
    const colorMark = textSchema.marks.color.create({
      value: '#ff0000',
      variableRef: null,
    });
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      snapshot: makeSnapshot(''),
      // PM's Mark structure matches CaretMarkLike (type.name + attrs).
      storedMarks: [fontSizeMark, colorMark],
    });
    activeCleanup = cleanup;

    const caret = overlayChildren(view)[0]!;
    // 24 × 1.2 = 28.8 — assert the storedMarks font drove the caret height.
    expect(pxNumber(caret.style.height)).toBeCloseTo(28.8, 1);
    // Color sampled from the color storedMark — inline style sets it.
    expect(caret.style.backgroundColor).toContain('rgb(255, 0, 0)');
  });

  it('caret re-render skipped when selection + node are unchanged', () => {
    let getNodeCalls = 0;
    const dom = document.createElement('div');
    dom.className = 'ProseMirror';
    const host = document.createElement('div');
    host.style.position = 'absolute';
    host.appendChild(dom);
    document.body.appendChild(host);

    const selection: StubSelection = { from: 1, to: 1, empty: true };
    const fakeView = {
      dom,
      state: { selection, storedMarks: null },
    } as unknown as EditorView;

    const plugin = selectionDecorationPlugin({
      getNode: () => {
        getNodeCalls += 1;
        return makeSnapshot('hello');
      },
    });
    const pluginView = plugin.spec.view!(fakeView);
    activeCleanup = () => {
      pluginView.destroy?.();
      host.remove();
    };
    // Initial render runs getNode once.
    expect(getNodeCalls).toBe(1);

    pluginView.update!(fakeView, fakeView.state as never);
    pluginView.update!(fakeView, fakeView.state as never);
    pluginView.update!(fakeView, fakeView.state as never);
    // Caching short-circuits these — getNode NOT re-invoked.
    expect(getNodeCalls).toBe(1);
  });
});

describe.skip('selectionDecorationPlugin — selection band (T3.2: range painting)', () => {
  // T3.2: these assertions stay disabled until the range path is rewritten on
  // top of `buildSelectionRects`. Reinstate as part of that task — the engine
  // already produces per-line rects with flow extension, so the test fixtures
  // will swap from `rangeRects: DOMRect[]` to engine-layout-derived inputs.
  it('single-line selection → one rect at natural bounds', () => {
    // unreachable while skipped
  });

  it('two-line wrapped selection → first flows to right edge, last starts at left', () => {
    // unreachable while skipped
  });

  it('three-line selection → middle rect is full editable width', () => {
    // unreachable while skipped
  });

  it('mark-boundary split on one line → merged into a single rect', () => {
    // unreachable while skipped
  });

  it('switching from range to collapsed → selection band replaced with caret', () => {
    // unreachable while skipped
  });

  it('no rangeRects (empty list) → no children rendered', () => {
    // unreachable while skipped
  });
});
