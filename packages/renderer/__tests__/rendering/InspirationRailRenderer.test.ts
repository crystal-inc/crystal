import { describe, it, expect, vi, beforeEach } from 'vitest';

// Shared recorders — hoisted so the vi.mock factories below can push into them.
const { sprites, textures } = vi.hoisted(() => ({
  sprites: [] as StubSprite[],
  textures: [] as StubTexture[],
}));

interface StubTexture {
  image: string;
  destroyed: boolean;
  destroy(arg?: unknown): void;
}
interface StubSprite {
  texture: StubTexture;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  destroyed: boolean;
  destroy(): void;
}

// Mock pixi.js — the renderer constructs a Container (root) + `new Sprite(tex)`
// per loaded thumbnail. Stub Sprite records the fields the renderer sets.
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
  class Sprite {
    texture: StubTexture;
    x = 0;
    y = 0;
    width = 0;
    height = 0;
    label = '';
    destroyed = false;
    constructor(texture: StubTexture) {
      this.texture = texture;
      sprites.push(this as unknown as StubSprite);
    }
    destroy(): void {
      this.destroyed = true;
    }
  }
  return { Container, Sprite };
});

// Mock the async texture loader to resolve a stub texture per image.
vi.mock('../../src/rendering/helpers/loadThumbnailTexture', () => ({
  loadThumbnailTexture: vi.fn(async (image: string): Promise<StubTexture> => {
    const t: StubTexture = {
      image,
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    };
    textures.push(t);
    return t;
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

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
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

/** First draw kicks off async texture loads (sprites skipped); after they
 *  resolve, a second draw renders the sprites from the now-loaded textures. */
async function renderRail(h: Harness): Promise<void> {
  h.renderer.update(makeDirty({ presence: true }));
  await flush();
  h.renderer.update(makeDirty({ presence: true }));
}

describe('InspirationRailRenderer', () => {
  beforeEach(() => {
    sprites.length = 0;
    textures.length = 0;
  });

  it('does NOT create a sprite before the texture has loaded (no Infinity-scale crash)', async () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    // First draw: textures not decoded yet → zero sprites built, nothing sized.
    h.renderer.update(makeDirty({ presence: true }));
    expect(sprites).toHaveLength(0);
    expect(h.railChildren()).toHaveLength(0);
  });

  it('lays out a valid 3-item marker as a world-space vertical rail once textures load', async () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    await renderRail(h);

    const children = h.railChildren();
    expect(children).toHaveLength(3);

    const expectedX = BOUNDS.x + BOUNDS.width + GAP;
    const expectedW = WIDTH_RATIO * BOUNDS.width;
    const expectedH = expectedW * (BOUNDS.height / BOUNDS.width);

    for (const c of children) {
      expect(c.x).toBe(expectedX);
      expect(c.width).toBe(expectedW);
      expect(c.height).toBeCloseTo(expectedH);
      // every sprite is built from a real (loaded) texture
      expect(c.texture).toBeDefined();
    }

    expect(children[1]!.y).toBeGreaterThan(children[0]!.y);
    expect(children[2]!.y).toBeGreaterThan(children[1]!.y);
    expect(children[0]!.y).toBe(BOUNDS.y);
    expect(children.map((c) => c.label)).toEqual(['a', 'b', 'c']);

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

  it('tears down the rail (sprites + textures) on a null marker', async () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    await renderRail(h);
    expect(h.renderer.getRailRects()).toHaveLength(3);
    const drawnSprites = sprites.slice();
    const drawnTextures = textures.slice();

    h.deliver('ai/inspiration/rail', null);
    h.renderer.update(makeDirty({ presence: true }));

    expect(h.renderer.getRailRects()).toHaveLength(0);
    expect(drawnSprites.every((s) => s.destroyed)).toBe(true);
    expect(drawnTextures.every((t) => t.destroyed)).toBe(true);
  });

  it('keeps the live rail when a malformed marker arrives after a valid one', async () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    await renderRail(h);
    expect(h.renderer.getRailRects()).toHaveLength(3);

    h.deliver('ai/inspiration/rail', { items: 'nope' });
    h.renderer.update(makeDirty({ presence: true }));

    expect(h.renderer.getRailRects()).toHaveLength(3);
    expect(h.railChildren()).toHaveLength(3);
  });

  it('shouldUpdate gates on presence + the main frame node', () => {
    const h = makeHarness();
    expect(h.renderer.shouldUpdate(makeDirty())).toBe(false);
    expect(h.renderer.shouldUpdate(makeDirty({ presence: true }))).toBe(true);

    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    expect(h.renderer.shouldUpdate(makeDirty({ viewport: true, selection: true }))).toBe(false);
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

  it('clears the rail when the main frame node is gone', async () => {
    const h = makeHarness();
    h.deliver('ai/inspiration/rail', validMarker(h.mainFrameId));
    await renderRail(h);
    expect(h.renderer.getRailRects()).toHaveLength(3);

    h.graph.removeNode(h.mainFrameId);
    h.renderer.update(makeDirty({ nodes: new Set([h.mainFrameId]) }));
    expect(h.renderer.getRailRects()).toHaveLength(0);
  });
});
