/**
 * Activation-gate tests for `TextEditOverlayRenderer`.
 *
 * The renderer is mostly a scaffold for upcoming caret + selection drawing
 * (filled in by follow-up tasks). The only behavior worth pinning down here
 * is the activation logic: the overlay must be visible exactly when the
 * editing state points at a text-editable node.
 *
 * We mock `pixi.js` so the test runs under node without a real renderer,
 * matching the convention from `InstanceRenderer.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  interface RectCall { x: number; y: number; w: number; h: number }
  class Container {
    children: Container[] = [];
    visible = true;
    interactive = false;
    addChild(child: Container): void {
      this.children.push(child);
    }
    removeChildren(): Container[] {
      const removed = this.children.slice();
      this.children.length = 0;
      return removed;
    }
    destroy(_opts?: { children?: boolean }): void {
      this.children.length = 0;
    }
  }
  class Graphics extends Container {
    alpha = 1;
    rects: RectCall[] = [];
    fillCalls: { color: number; alpha?: number }[] = [];
    clear(): this {
      this.rects = [];
      this.fillCalls = [];
      return this;
    }
    rect(x: number, y: number, w: number, h: number): this {
      this.rects.push({ x, y, w, h });
      return this;
    }
    fill(opts: { color: number; alpha?: number }): this {
      this.fillCalls.push(opts);
      return this;
    }
  }
  return { Container, Graphics };
});

import { Container, Graphics } from 'pixi.js';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { TextEditOverlayRenderer } from '../../src/rendering/TextEditOverlayRenderer';
import type { EngineContext } from '../../src/core/EnginePlugin';
import type { TextLayoutSnapshot } from '../../src/shapes/text/TextShape';
import type { DirtyFlags, EditingState } from '../../src/types';

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
    ...overrides,
  };
}

interface ContextOpts {
  editing: EditingState;
  nodes: Map<string, BaseNode>;
  /** Stub snapshot returned by the fake nodeSync plugin's `getShape`. */
  snapshot?: TextLayoutSnapshot | null;
  /** Theme override (defaults to a fixed selection color for assertions). */
  selectionColor?: number;
}

function makeContext(opts: ContextOpts): EngineContext {
  const uiLayer = new Container();
  const fakeShape = { getLayoutSnapshot: () => opts.snapshot ?? null };
  const nodeSync = { getShape: (_id: string) => fakeShape };
  const selectionColor = opts.selectionColor ?? 0x336699;
  return {
    layers: { background: new Container(), content: new Container(), ui: uiLayer },
    state: {
      getEditingState: () => opts.editing,
      getGraph: () => ({
        getNode: (id: string) => opts.nodes.get(id),
      }),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getTheme: () => ({
        theme: 'light',
        dotColor: 0,
        background: 0xffffff,
        primaryColor: 0,
        selectionColor,
        backgroundPattern: 'dots',
        canvasColor: '#ffffff',
      }),
    },
    presence: { getLocalPresence: () => null },
    worldTransformCache: {
      get: (_graph: unknown, _id: string) => ({ x: 0, y: 0, rotation: 0 }),
    },
    getPlugin: <T,>(name: string) => (name === 'nodeSync' ? (nodeSync as unknown as T) : undefined),
    requestRender: () => {},
  } as unknown as EngineContext;
}

type StubLine = TextLayoutSnapshot['layout']['lines'][number];
type StubRun = StubLine['runs'][number];

function makeRun(overrides: Partial<StubRun> & Pick<StubRun, 'text' | 'width' | 'pmStart' | 'pmEnd'>): StubRun {
  return {
    fontSize: 16,
    fontFamily: 'Inter',
    fontWeight: 400,
    fontStyle: 'normal',
    color: '#000000',
    letterSpacing: 0,
    textDecoration: 'none',
    textCase: 'none',
    height: 19.2,
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
    hyperlink: null,
    ...overrides,
  };
}

function makeLine(overrides: Partial<StubLine> & Pick<StubLine, 'runs' | 'y' | 'pmStart' | 'pmEnd'>): StubLine {
  return {
    width: overrides.runs.reduce((sum, r) => sum + r.width, 0),
    height: 19.2,
    baseline: 15.36,
    paragraphIndex: 0,
    isFirstLineOfParagraph: true,
    isLastLineOfParagraph: true,
    listPrefix: null,
    paragraphIndent: 0,
    listIndent: 0,
    textAlign: 'left',
    justifySlack: 0,
    spacingAbove: 0,
    isTruncated: false,
    ...overrides,
  };
}

/** Build a 1-line layout snapshot with one black 16px run for caret tests. */
function makeStubSnapshot(): TextLayoutSnapshot {
  const run = makeRun({ text: 'hi', width: 20, pmStart: 1, pmEnd: 3 });
  const line = makeLine({ runs: [run], y: 0, pmStart: 1, pmEnd: 3 });
  return {
    fragment: {} as TextLayoutSnapshot['fragment'],
    boxWidth: 200,
    layout: { width: 50, height: 20, truncated: false, lines: [line] },
  };
}

/**
 * Two-line snapshot — "hello" on line 0 (pm 1–6), "world" on line 1 (pm 7–12).
 * A selection that straddles the line boundary produces two rectangles.
 */
function makeMultiLineStubSnapshot(): TextLayoutSnapshot {
  const line0 = makeLine({
    runs: [makeRun({ text: 'hello', width: 50, pmStart: 1, pmEnd: 6 })],
    y: 0,
    pmStart: 1,
    pmEnd: 6,
    isLastLineOfParagraph: false,
  });
  const line1 = makeLine({
    runs: [makeRun({ text: 'world', width: 50, pmStart: 7, pmEnd: 12 })],
    y: 19.2,
    pmStart: 7,
    pmEnd: 12,
    isFirstLineOfParagraph: false,
  });
  return {
    fragment: {} as TextLayoutSnapshot['fragment'],
    boxWidth: 200,
    layout: { width: 50, height: 38.4, truncated: false, lines: [line0, line1] },
  };
}

describe('TextEditOverlayRenderer', () => {
  it('hides overlay when nothing is being edited', () => {
    const renderer = new TextEditOverlayRenderer();
    const ctx = makeContext({
      editing: { nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map(),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(false);
  });

  it('shows overlay when editing a text-editable node', () => {
    const renderer = new TextEditOverlayRenderer();
    const textNode = createNode('text');
    const ctx = makeContext({
      editing: { nodeId: textNode.id, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map([[textNode.id, textNode]]),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(true);
  });

  it('hides overlay when editing state points at a non-text node', () => {
    const renderer = new TextEditOverlayRenderer();
    const rectNode = createNode('rect');
    const ctx = makeContext({
      editing: { nodeId: rectNode.id, cursorPos: 0, selectionStart: null, selectionEnd: null },
      nodes: new Map([[rectNode.id, rectNode]]),
    });
    renderer.init(ctx);
    renderer.update(makeDirty({ editing: true }));

    const overlay = ctx.layers.ui.children[0] as { visible: boolean };
    expect(overlay.visible).toBe(false);
  });

  it('shouldUpdate reacts to editing, node, and viewport changes only', () => {
    const renderer = new TextEditOverlayRenderer();
    expect(renderer.shouldUpdate(makeDirty({ editing: true }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ nodes: new Set(['n1']) }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ viewport: true }))).toBe(true);
    expect(renderer.shouldUpdate(makeDirty({ selection: true, background: true, cursor: true }))).toBe(false);
  });

  describe('drawCaret', () => {
    function getCaret(ctx: EngineContext): Graphics {
      const overlay = ctx.layers.ui.children[0] as Container;
      // overlay: [selectionLayer, caret]
      return overlay.children[1] as unknown as Graphics;
    }

    it('leaves caret empty when nothing is being edited', () => {
      const renderer = new TextEditOverlayRenderer();
      const ctx = makeContext({
        editing: { nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null },
        nodes: new Map(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));
      const caret = getCaret(ctx);
      expect((caret as unknown as { rects: unknown[] }).rects).toEqual([]);
    });

    it('draws a single-rect caret when editing a text node with a collapsed selection', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 1, selectionStart: null, selectionEnd: null },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeStubSnapshot(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      const caret = getCaret(ctx) as unknown as {
        rects: { x: number; y: number; w: number; h: number }[];
        fillCalls: { color: number }[];
      };
      expect(caret.rects).toHaveLength(1);
      const [rect] = caret.rects;
      expect(rect!.w).toBe(1);
      expect(rect!.h).toBeCloseTo(19.2, 5); // run height * scale=1
      expect(rect!.x).toBe(0); // node-local x=0 + world=0 * scale=1
      expect(rect!.y).toBe(0);
      expect(caret.fillCalls).toEqual([{ color: 0x000000 }]);
    });

    it('skips caret drawing when selection has a range', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 2, selectionStart: 1, selectionEnd: 3 },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeStubSnapshot(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));
      const caret = getCaret(ctx);
      expect((caret as unknown as { rects: unknown[] }).rects).toEqual([]);
    });

    it('leaves caret empty when the text shape has no layout snapshot yet', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 0, selectionStart: null, selectionEnd: null },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: null,
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));
      const caret = getCaret(ctx);
      expect((caret as unknown as { rects: unknown[] }).rects).toEqual([]);
    });
  });

  describe('drawSelection', () => {
    function getSelectionLayer(ctx: EngineContext): Container {
      const overlay = ctx.layers.ui.children[0] as Container;
      // overlay: [selectionLayer, caret]
      return overlay.children[0] as Container;
    }

    it('leaves selection layer empty when the range is collapsed', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 1, selectionStart: null, selectionEnd: null },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeStubSnapshot(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      expect(getSelectionLayer(ctx).children).toHaveLength(0);
    });

    it('leaves selection layer empty when nothing is being edited', () => {
      const renderer = new TextEditOverlayRenderer();
      const ctx = makeContext({
        editing: { nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null },
        nodes: new Map(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      expect(getSelectionLayer(ctx).children).toHaveLength(0);
    });

    it('leaves selection layer empty when the text shape has no layout snapshot yet', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 2, selectionStart: 1, selectionEnd: 3 },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: null,
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      expect(getSelectionLayer(ctx).children).toHaveLength(0);
    });

    it('draws one graphics with one rect for a single-line range', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 3, selectionStart: 1, selectionEnd: 3 },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeStubSnapshot(),
        selectionColor: 0x336699,
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      const layer = getSelectionLayer(ctx);
      expect(layer.children).toHaveLength(1);
      const g = layer.children[0] as unknown as {
        rects: { x: number; y: number; w: number; h: number }[];
        fillCalls: { color: number; alpha?: number }[];
      };
      expect(g.rects).toHaveLength(1);
      const [rect] = g.rects;
      expect(rect!.x).toBe(0);
      expect(rect!.y).toBe(0);
      expect(rect!.w).toBeCloseTo(20, 5);
      expect(rect!.h).toBeCloseTo(19.2, 5);
      expect(g.fillCalls).toHaveLength(1);
      expect(g.fillCalls[0]!.color).toBe(0x336699);
      expect(g.fillCalls[0]!.alpha).toBeCloseTo(0.3, 5);
    });

    it('draws one rect per line touched for a multi-line range', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        // "hello" line covers pm 1-6, "world" line covers pm 7-12. Range
        // pm 3 → pm 10 straddles both lines → 2 rects.
        editing: { nodeId: textNode.id, cursorPos: 10, selectionStart: 3, selectionEnd: 10 },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeMultiLineStubSnapshot(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));

      const layer = getSelectionLayer(ctx);
      expect(layer.children).toHaveLength(1);
      const g = layer.children[0] as unknown as {
        rects: { x: number; y: number; w: number; h: number }[];
        fillCalls: { color: number; alpha?: number }[];
      };
      expect(g.rects).toHaveLength(2);
      // Lines sit at y=0 and y=19.2 (height of line 0).
      expect(g.rects[0]!.y).toBeCloseTo(0, 5);
      expect(g.rects[1]!.y).toBeCloseTo(19.2, 5);
      // Both rects share the single graphics' fill calls — one per rect.
      expect(g.fillCalls).toHaveLength(2);
      for (const call of g.fillCalls) {
        expect(call.alpha).toBeCloseTo(0.3, 5);
      }
    });

    it('rebuilds the selection layer on each update (no leftover rects)', () => {
      const renderer = new TextEditOverlayRenderer();
      const textNode = createNode('text');
      const ctx = makeContext({
        editing: { nodeId: textNode.id, cursorPos: 3, selectionStart: 1, selectionEnd: 3 },
        nodes: new Map([[textNode.id, textNode]]),
        snapshot: makeStubSnapshot(),
      });
      renderer.init(ctx);
      renderer.update(makeDirty({ editing: true }));
      expect(getSelectionLayer(ctx).children).toHaveLength(1);

      // Same renderer, different editing state — selection cleared.
      (ctx.state as unknown as { getEditingState: () => EditingState }).getEditingState = () => ({
        nodeId: textNode.id,
        cursorPos: 1,
        selectionStart: null,
        selectionEnd: null,
      });
      renderer.update(makeDirty({ editing: true }));
      expect(getSelectionLayer(ctx).children).toHaveLength(0);
    });
  });
});
