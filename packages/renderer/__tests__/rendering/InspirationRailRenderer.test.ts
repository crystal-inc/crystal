import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js — the renderer only constructs a Container (root) and reads/adds
// sprites built by the mocked `spriteFromDataUrl`. The fake Container records
// its children so the test can inspect what was added.
vi.mock('pixi.js', () => {
  class Container {
    children: unknown[] = [];
    interactive = false;
    addChild(child: unknown): unknown {
      this.children.push(child);
      return child;
    }
    destroy(): void {
      this.children.length = 0;
    }
  }
  return { Container };
});

// Mock spriteFromDataUrl to return inspectable stub sprites carrying the fields
// the renderer sets (x/y/width/height/label) + a destroy spy.
const { sprites } = vi.hoisted(() => ({ sprites: [] as StubSprite[] }));
interface StubSprite {
  image: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  destroyed: boolean;
  destroy(): void;
}
vi.mock('../../src/rendering/helpers/spriteFromDataUrl', () => ({
  spriteFromDataUrl: vi.fn((image: string): StubSprite | null => {
    const s: StubSprite = {
      image,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      label: '',
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    };
    sprites.push(s);
    return s;
  }),
}));

import { Container } from 'pixi.js';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { InspirationRailRenderer } from '../../src/rendering/InspirationRailRenderer';
import type { DirtyFlags } from '../../src/types';
import type { EngineContext } from '../../src/core/EnginePlugin';

const GAP = 48;
const WIDTH_RATIO = 0.22;
const BOUNDS = { x: 0, y: 0, width: 1000, height: 800 };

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

interface Harness {
  renderer: InspirationRailRenderer;
  content: { children: unknown[] };
  /** The renderer's root container (sole child of content), holding the sprites. */
  railChildren: () => StubSprite[];
  graph: ReturnType<typeof createStandaloneSceneGraph>;
  mainFrameId: string;
  deliver: (key: string, value: unknown) => void;
}

function makeHarness(): Harness {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', { transform: { ...BOUNDS } });
  graph.addNode(frame);

  let keyedCb: ((userId: string, key: string, value: unknown) => void) | null = null;
  const content = new Container() as unknown as { children: unknown[] };

  const ctx = {
    layers: { content },
    presence: {
      subscribeKeyed: vi.fn(
        (_pattern: string, cb: (userId: string, key: string, value: unknown) => void) => {
          keyedCb = cb;
          return () => {
            keyedCb = null;
          };
        },
      ),
    },
    state: { getGraph: () => graph },
    requestRender: vi.fn(),
    getPlugin: vi.fn(),
  } as unknown as EngineContext;

  const renderer = new InspirationRailRenderer();
  renderer.init(ctx);

  return {
    renderer,
    content,
    railChildren: () =>
      ((content.children[0] as { children: StubSprite[] } | undefined)?.children ?? []),
    graph,
    mainFrameId: frame.id,
    deliver: (key, value) => keyedCb?.('local', key, value),
  };
}

function validMarker(mainFrameId: string) {
  return {
    mainFrameId,
    current: 'a',
    items: [
      { layoutId: 'a', image: 'data:image/png;base64,AAA' },
      { layoutId: 'b', image: 'data:image/png;base64,BBB' },
      { layoutId: 'c', image: 'data:image/png;base64,CCC' },
    ],
  };
}

describe('InspirationRailRenderer', () => {
  beforeEach(() => {
    sprites.length = 0;
  });

  it('lays out a valid 3-item marker as a world-space vertical rail', () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    h.renderer.update(makeDirty({ presence: true }));

    const children = h.railChildren();
    expect(children).toHaveLength(3);

    const expectedX = BOUNDS.x + BOUNDS.width + GAP;
    const expectedW = WIDTH_RATIO * BOUNDS.width;
    const expectedH = expectedW * (BOUNDS.height / BOUNDS.width);

    for (const c of children) {
      expect(c.x).toBe(expectedX);
      expect(c.width).toBe(expectedW);
      expect(c.height).toBeCloseTo(expectedH);
    }

    // y strictly increasing
    expect(children[1]!.y).toBeGreaterThan(children[0]!.y);
    expect(children[2]!.y).toBeGreaterThan(children[1]!.y);
    expect(children[0]!.y).toBe(BOUNDS.y);

    // labels match layoutIds
    expect(children.map((c) => c.label)).toEqual(['a', 'b', 'c']);

    // getRailRects mirrors what was drawn
    const rects = h.renderer.getRailRects();
    expect(rects).toHaveLength(3);
    expect(rects.map((r) => r.layoutId)).toEqual(['a', 'b', 'c']);
    expect(rects[0]!.world).toEqual({
      x: expectedX,
      y: BOUNDS.y,
      width: expectedW,
      height: expectedH,
    });
  });

  it('tears down the rail on a null marker', () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    h.renderer.update(makeDirty({ presence: true }));
    expect(h.renderer.getRailRects()).toHaveLength(3);
    const drawn = sprites.slice();

    h.deliver('ai/inspiration/rail', null);
    h.renderer.update(makeDirty({ presence: true }));

    expect(h.renderer.getRailRects()).toHaveLength(0);
    expect(drawn.every((s) => s.destroyed)).toBe(true);
  });

  it('keeps the live rail when a malformed marker arrives after a valid one', () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    h.renderer.update(makeDirty({ presence: true }));
    expect(h.renderer.getRailRects()).toHaveLength(3);

    // Malformed: items is not an array.
    h.deliver('ai/inspiration/rail', { items: 'nope' });
    h.renderer.update(makeDirty({ presence: true }));

    expect(h.renderer.getRailRects()).toHaveLength(3);
    expect(h.railChildren()).toHaveLength(3);
  });

  it('shouldUpdate gates on presence + the main frame node', () => {
    const h = makeHarness();
    // No marker yet → only presence wakes it.
    expect(h.renderer.shouldUpdate(makeDirty())).toBe(false);
    expect(h.renderer.shouldUpdate(makeDirty({ presence: true }))).toBe(true);

    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    // Unrelated dirt → false.
    expect(h.renderer.shouldUpdate(makeDirty({ viewport: true, selection: true }))).toBe(false);
    // Main frame dirty → true.
    expect(h.renderer.shouldUpdate(makeDirty({ nodes: new Set([h.mainFrameId]) }))).toBe(true);
    expect(h.renderer.shouldUpdate(makeDirty({ nodes: new Set(['__all__']) }))).toBe(true);
    expect(h.renderer.shouldUpdate(makeDirty({ presence: true }))).toBe(true);
  });

  it('ignores keys that are not the rail key', () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/other', validMarker(h.mainFrameId));
    h.renderer.update(makeDirty({ presence: true }));
    expect(h.renderer.getRailRects()).toHaveLength(0);
  });

  it('clears the rail when the main frame node is gone', () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    h.renderer.update(makeDirty({ presence: true }));
    expect(h.renderer.getRailRects()).toHaveLength(3);

    h.graph.removeNode(h.mainFrameId);
    h.renderer.update(makeDirty({ nodes: new Set([h.mainFrameId]) }));
    expect(h.renderer.getRailRects()).toHaveLength(0);
  });
});
