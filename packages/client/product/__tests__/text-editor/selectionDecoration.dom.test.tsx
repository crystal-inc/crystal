import { textFills } from '@test/_textFills';
/**
 * Integration tests for `selectionDecorationPlugin`.
 *
 * The plugin reads geometry from the engine's `layoutTextDoc` rather than
 * from PM's `view.coordsAtPos`, so tests build a real `Y.XmlFragment` +
 * `TextComponent` snapshot and feed it via the new `getNode` callback.
 * We still stub `EditorView` at the surface the plugin touches
 * (`dom`, `state.selection`, `state.storedMarks`) — no need to spin up a
 * full `EditorView` under jsdom just to verify the overlay's DOM output.
 *
 * Geometry correctness for the selection rects (per-line splits, flow
 * extension, empty-paragraph markers) lives in
 * `packages/renderer/__tests__/shapes/text/selectionRects.test.ts`. These
 * plugin-level tests assert that the plugin INVOKES the helper correctly
 * and emits one DOM div per produced rect.
 */
/** @jest-environment jsdom */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { EditorView } from 'prosemirror-view';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes';
import type { TextComponent, TransformComponent } from '@repo/engine/nodes';
import {
  selectionDecorationPlugin,
  type EditingNodeSnapshot,
} from '@/features/text-editor/selectionDecoration';
import {
  layoutTextDoc,
  type LayoutResult,
} from '@repo/renderer/shapes/text/layout';
import { mapPMPosToLayout } from '@repo/renderer/shapes/text/caretPosition';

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
  storedMarks?:
    | readonly { type: { name: string }; attrs: Record<string, unknown> }[]
    | null;
  /** Effective-scene invalidation source used by LocalScene previews. */
  subscribeNodeChanges?: (listener: () => void) => () => void;
  subscribeLayoutSnapshots?: (listener: () => void) => () => void;
  getLayoutSnapshot?: () => LayoutResult | null;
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

/**
 * Multi-paragraph fragment. An empty string between paragraphs produces an
 * empty paragraph node — the shape `buildSelectionRects` emits an
 * `isEmptyMarker` rect for.
 */
function makeMultiParagraphFragment(paragraphs: string[]): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const nodes = paragraphs.map((text) => {
    const content = text.length === 0 ? [] : [textSchema.text(text)];
    return textSchema.nodes.paragraph!.create(null, content);
  });
  const docNode = textSchema.nodes.doc!.create(null, nodes);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeSnapshot(
  text: string,
  overrides?: {
    transform?: Partial<TransformComponent>;
    text?: Partial<TextComponent>;
  },
): EditingNodeSnapshot {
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

  const currentLayout = (): LayoutResult | null => {
    if (snapshot === null) return null;
    const { text, transform } = snapshot.components;
    return layoutTextDoc(text.doc, {
      boxWidth: transform.width,
      boxHeight: transform.height,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
    });
  };
  const plugin = selectionDecorationPlugin({
    getNode: () => snapshot,
    getNodeId: () => 'node-1',
    getLayoutSnapshot: inputs.getLayoutSnapshot ?? currentLayout,
    subscribeNodeChanges: inputs.subscribeNodeChanges ?? (() => () => {}),
    subscribeLayoutSnapshots: inputs.subscribeLayoutSnapshots,
  });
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
    '.crystal-selection-overlay',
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
  it('retries a failed-closed miss when a canonical snapshot generation becomes current and unsubscribes on destroy', () => {
    const snapshot = makeSnapshot('hello');
    const { text, transform } = snapshot.components;
    const canonical = layoutTextDoc(text.doc, {
      boxWidth: transform.width,
      boxHeight: transform.height,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
    });
    let current = false;
    let publish: (() => void) | undefined;
    let unsubscribeCount = 0;
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
      snapshot,
      getLayoutSnapshot: () => (current ? canonical : null),
      subscribeLayoutSnapshots: (listener) => {
        publish = listener;
        return () => {
          unsubscribeCount += 1;
          publish = undefined;
        };
      },
    });

    expect(overlayChildren(view)).toHaveLength(0);
    current = true;
    publish?.();
    expect(overlayChildren(view)[0]?.className).toBe('crystal-caret');

    cleanup();
    expect(unsubscribeCount).toBe(1);
  });

  it('rebuilds from the effective node when a LocalScene preview changes without a PM transaction', () => {
    let invalidate: (() => void) | undefined;
    const snapshot = makeSnapshot('hello', {
      text: {
        doc: makeFragment('hello'),
      },
    });
    const { view, setSnapshot, cleanup } = makeStubView({
      selection: { from: 5, to: 5, empty: true },
      snapshot,
      subscribeNodeChanges: (listener) => {
        invalidate = listener;
        return () => {
          invalidate = undefined;
        };
      },
    });
    activeCleanup = cleanup;
    const before = pxNumber(overlayChildren(view)[0]!.style.left);

    const large = textSchema.marks.fontSize.create({
      value: 48,
      tokenRef: null,
    });
    const marked = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, [
        textSchema.text('hello', [large]),
      ]),
    ]);
    const doc = new Y.Doc();
    const fragment = doc.get('preview', Y.XmlFragment);
    prosemirrorJSONToYXmlFragment(textSchema, marked.toJSON(), fragment);
    setSnapshot(makeSnapshot('hello', { text: { doc: fragment } }));
    // The callback is the only event: selection and PM document stay unchanged.
    invalidate?.();

    expect(pxNumber(overlayChildren(view)[0]!.style.left)).toBeGreaterThan(
      before,
    );
  });

  it('renders a single .crystal-caret div when selection is collapsed', () => {
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    expect(children[0]!.className).toBe('crystal-caret');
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
    const { view, setSnapshot, triggerUpdate, setSelection, cleanup } =
      makeStubView({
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
      tokenRef: null,
    });
    const colorMark = textSchema.marks.fills.create({
      value: textFills('#ff0000'),
      tokenRef: null,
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
      getNodeId: () => null,
      subscribeNodeChanges: () => () => {},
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

describe('selectionDecorationPlugin — selection band', () => {
  it('single-line range → one .crystal-text-selection div with positive width/height', () => {
    // pmPos 1..6 covers "hello" entirely on one line.
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 6, empty: false },
    });
    activeCleanup = cleanup;

    const children = overlayChildren(view);
    expect(children).toHaveLength(1);
    expect(children[0]!.className).toBe('crystal-text-selection');
    expect(pxNumber(children[0]!.style.width)).toBeGreaterThan(0);
    expect(pxNumber(children[0]!.style.height)).toBeGreaterThan(0);
    // Not an empty-paragraph marker — runs are present on this line.
    expect(children[0]!.dataset.crystalEmptyMarker).toBeUndefined();
  });

  it('two-paragraph range → one rect per line, both .crystal-text-selection', () => {
    // ["first", "second"]: p1 closes at 7, full doc end at 15.
    // Select from start (pos 1) to end of paragraph 2 (pos 14).
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 14, empty: false },
      snapshot: makeSnapshot('first', {
        text: { doc: makeMultiParagraphFragment(['first', 'second']) },
      }),
    });
    activeCleanup = cleanup;

    const children = overlayChildren(view);
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(child.className).toBe('crystal-text-selection');
      expect(child.dataset.crystalEmptyMarker).toBeUndefined();
    }
  });

  it('range crossing an empty paragraph emits a marker div with data-crystal-empty-marker', () => {
    // ["first", "", "third"]: select start-to-end across all three paragraphs.
    const fragment = makeMultiParagraphFragment(['first', '', 'third']);
    const { view, cleanup } = makeStubView({
      selection: { from: 1, to: 14, empty: false },
      snapshot: makeSnapshot('', { text: { doc: fragment } }),
    });
    activeCleanup = cleanup;

    const children = overlayChildren(view);
    // Three rects: line 1, empty marker, line 3.
    expect(children).toHaveLength(3);
    const markerDivs = children.filter(
      (c) => c.dataset.crystalEmptyMarker === 'true',
    );
    expect(markerDivs).toHaveLength(1);
    // The empty-paragraph marker is between the two real-content rects.
    expect(children[1]!.dataset.crystalEmptyMarker).toBe('true');
    // Surrounding rects are NOT markers.
    expect(children[0]!.dataset.crystalEmptyMarker).toBeUndefined();
    expect(children[2]!.dataset.crystalEmptyMarker).toBeUndefined();
  });

  it('switching from collapsed to range → caret div replaced with selection divs', () => {
    const { view, setSelection, triggerUpdate, cleanup } = makeStubView({
      selection: { from: 1, to: 1, empty: true },
    });
    activeCleanup = cleanup;

    expect(overlayChildren(view)).toHaveLength(1);
    expect(overlayChildren(view)[0]!.className).toBe('crystal-caret');

    setSelection({ from: 1, to: 6, empty: false });
    triggerUpdate();

    const after = overlayChildren(view);
    expect(after).toHaveLength(1);
    expect(after[0]!.className).toBe('crystal-text-selection');
  });

  it('switching from range back to collapsed → selection divs replaced with caret', () => {
    const { view, setSelection, triggerUpdate, cleanup } = makeStubView({
      selection: { from: 1, to: 6, empty: false },
    });
    activeCleanup = cleanup;

    expect(overlayChildren(view)).toHaveLength(1);
    expect(overlayChildren(view)[0]!.className).toBe('crystal-text-selection');

    setSelection({ from: 3, to: 3, empty: true });
    triggerUpdate();

    const after = overlayChildren(view);
    expect(after).toHaveLength(1);
    expect(after[0]!.className).toBe('crystal-caret');
  });

  it('range cleared when getNode returns null', () => {
    const { view, setSnapshot, setSelection, triggerUpdate, cleanup } =
      makeStubView({
        selection: { from: 1, to: 6, empty: false },
      });
    activeCleanup = cleanup;

    expect(overlayChildren(view)).toHaveLength(1);

    setSnapshot(null);
    // Flip the cache key so render runs.
    setSelection({ from: 1, to: 5, empty: false });
    triggerUpdate();
    expect(overlayChildren(view)).toHaveLength(0);
  });
});

describe('selectionDecorationPlugin — read-back-first layout source (9d.2)', () => {
  /**
   * Build the in-thread layout for the editing node — used both as the
   * "render-core snapshot" a hitting source returns AND as the oracle the
   * read-back caret is compared against (9b.8 guarantees they agree).
   */
  function inThreadLayout(snapshot: EditingNodeSnapshot): LayoutResult {
    const { text, transform } = snapshot.components;
    return layoutTextDoc(text.doc, {
      boxWidth: transform.width,
      boxHeight: transform.height,
      autoResize: text.autoResize,
      verticalAlign: text.verticalAlign,
      textTruncation: text.textTruncation,
      maxLines: text.maxLines,
    });
  }

  function buildView(opts: {
    getLayoutSnapshot: (nodeId: string) => LayoutResult | null;
    snapshot: EditingNodeSnapshot;
    selection: StubSelection;
  }): { children: HTMLElement[]; cleanup: () => void } {
    const dom = document.createElement('div');
    dom.className = 'ProseMirror';
    const host = document.createElement('div');
    host.style.position = 'absolute';
    host.appendChild(dom);
    document.body.appendChild(host);

    const fakeView = {
      dom,
      state: { selection: opts.selection, storedMarks: null },
    } as unknown as EditorView;

    const plugin = selectionDecorationPlugin({
      getNode: () => opts.snapshot,
      getNodeId: () => 'node-1',
      getLayoutSnapshot: opts.getLayoutSnapshot,
      subscribeNodeChanges: () => () => {},
    });
    const pluginView = plugin.spec.view!(fakeView);
    const overlay = host.querySelector(
      '.crystal-selection-overlay',
    ) as HTMLElement;
    return {
      children: Array.from(overlay.children) as HTMLElement[],
      cleanup: () => {
        pluginView.destroy?.();
        host.remove();
      },
    };
  }

  it('uses the read-back snapshot when it HITS (caret matches in-thread within 0.5px)', () => {
    const snapshot = makeSnapshot('hello world');
    const oracle = inThreadLayout(snapshot);
    // In-thread caret left for pmPos 6 (after "hello").
    const oracleCaret = mapPMPosToLayout({
      pmPos: 6,
      layout: oracle,
      containerInlineSize: 200,
      storedMarks: null,
    });

    const { children, cleanup } = buildView({
      // Source HITS — returns the same layout the canvas paints from.
      getLayoutSnapshot: () => oracle,
      snapshot,
      selection: { from: 6, to: 6, empty: true },
    });
    activeCleanup = cleanup;

    expect(children).toHaveLength(1);
    expect(children[0]!.className).toBe('crystal-caret');
    // The caret left from the read-back path matches the in-thread oracle.
    expect(pxNumber(children[0]!.style.left)).toBeCloseTo(
      oracleCaret.inlineStart,
      1,
    );
  });

  it('suppresses the custom caret when the canonical source misses', () => {
    const snapshot = makeSnapshot('hello world');
    let snapshotCalls = 0;
    const { children, cleanup } = buildView({
      // The first-edit-frame race: render-core hasn't laid the node out yet →
      // null. The plugin MUST fall back to in-thread so the caret still paints.
      getLayoutSnapshot: () => {
        snapshotCalls += 1;
        return null;
      },
      snapshot,
      selection: { from: 6, to: 6, empty: true },
    });
    activeCleanup = cleanup;

    // The read-back was consulted (proving read-back-FIRST) ...
    expect(snapshotCalls).toBeGreaterThan(0);
    // ... and no approximate custom caret is fabricated.
    expect(children).toHaveLength(0);
  });

  it('suppresses custom selection rects on a source miss', () => {
    const snapshot = makeSnapshot('hello');
    const { children, cleanup } = buildView({
      getLayoutSnapshot: () => null,
      snapshot,
      selection: { from: 1, to: 6, empty: false },
    });
    activeCleanup = cleanup;

    expect(children).toHaveLength(0);
  });
});

describe('selectionDecorationPlugin — readback error containment', () => {
  it('source throw is contained — overlay clears, no exception propagates', () => {
    // Pin existing render so the overlay starts populated.
    const { view, setSnapshot, setSelection, triggerUpdate, cleanup } =
      makeStubView({
        selection: { from: 1, to: 6, empty: false },
      });
    activeCleanup = cleanup;

    expect(overlayChildren(view)).toHaveLength(1);

    // Suppress dev-warn so the test output stays clean.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // Build a malformed snapshot whose `doc` is not a Y.XmlFragment —
    // `layoutTextDoc` calls `yXmlFragmentToProsemirrorJSON(doc)` which
    // throws on an unrecognized value.
    const badSnapshot: EditingNodeSnapshot = {
      components: {
        transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
        // Cast through unknown — the intent is a controlled throw at the
        // layout boundary, not a real TextComponent.
        text: {
          autoResize: 'fixed',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: {} as unknown as Y.XmlFragment,
        } as TextComponent,
      },
    };

    setSnapshot(badSnapshot);
    // Flip cache key so render() actually runs.
    setSelection({ from: 1, to: 5, empty: false });

    // The render path must NOT throw — the try/catch contains it.
    expect(() => triggerUpdate()).not.toThrow();
    // Overlay was cleared to avoid stale paint over a failed layout.
    expect(overlayChildren(view)).toHaveLength(0);
    // Dev-warn surfaced the failure.
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });
});
