/**
 * Focused tests for `ContainerLabelRenderer`. The full render path needs a
 * real Pixi `Text` to measure widths, so we mock pixi.js (as in
 * InstanceRenderer.test.ts) and verify the dirty-flag contract + observable
 * pool/visibility/style behavior. Pure layout math is covered by
 * `containerLabelLayout.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    children: unknown[] = [];
    interactive = false;
    addChild(c: unknown) { this.children.push(c); }
    removeChild(c: unknown) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
    }
    destroy() {}
  }
  class Text {
    text = '';
    visible = true;
    alpha = 1;
    x = 0;
    y = 0;
    style: any = {};
    anchor = { set: () => {} };
    get width() { return this.text.length; }
    get height() { return 1; }
    destroy() {}
  }
  class TextStyle {
    constructor(fields: Record<string, unknown>) { Object.assign(this, fields); }
  }
  return { Container, Text, TextStyle };
});

import { ContainerLabelRenderer } from '../../src/rendering/ContainerLabelRenderer';
import type { DirtyFlags } from '../../src/types';
import type { CanvasStateProvider } from '../../src/types';
import { Container as MockContainer } from 'pixi.js';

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

describe('ContainerLabelRenderer.shouldUpdate', () => {
  const renderer = new ContainerLabelRenderer();

  it('returns true when nodes change', () => {
    expect(renderer.shouldUpdate(makeDirty({ nodes: new Set(['n1']) }))).toBe(true);
  });

  it('returns true when viewport changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ viewport: true }))).toBe(true);
  });

  it('returns true when selection changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ selection: true }))).toBe(true);
  });

  it('returns true when presence changes', () => {
    expect(renderer.shouldUpdate(makeDirty({ presence: true }))).toBe(true);
  });

  it('returns false when nothing relevant is dirty', () => {
    expect(renderer.shouldUpdate(makeDirty({ background: true, cursor: true, editing: true }))).toBe(false);
  });
});

function makeProvider(nodes: Record<string, any>, viewport = { x: 0, y: 0, scale: 1 }) {
  return {
    getGraph: () => ({
      getNode: (id: string) => nodes[id],
      getParent: (id: string) => {
        const n = nodes[id];
        return n?.parentId ? nodes[n.parentId] ?? null : null;
      },
      getAllNodes: () => new Map(Object.entries(nodes)),
    }),
    getSelection: () => ({ selectedIds: new Set<string>(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => viewport,
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0, background: 0,
      primaryColor: 0, selectionColor: 0x0d99ff,
      backgroundPattern: 'dots' as const, canvasColor: '#fff',
    }),
  } as unknown as CanvasStateProvider;
}

function makeContext(state: CanvasStateProvider) {
  const stub = state as any;
  return {
    layers: { background: new MockContainer(), content: new MockContainer(), ui: new MockContainer() },
    state,
    lodFlags: { showText: true, showShadows: true, solidFills: false, showContainerLabels: true },
    presence: { getLocalPresence: () => null, getRemotePresences: () => new Map() },
    worldTransformCache: {
      get: (_g: unknown, id: string) => {
        const node = stub.getGraph().getNode(id);
        if (!node) return null;
        const t = node.components.transform;
        return { x: t.x, y: t.y, rotation: t.rotation, scaleX: 1, scaleY: 1 };
      },
      set: () => {},
      reset: () => {},
    },
  } as any;
}

function frame(id: string, name: string, partial: Record<string, unknown> = {}) {
  return {
    id, name, type: 'frame', parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
      ...partial,
    },
  };
}

describe('ContainerLabelRenderer reconciliation', () => {
  it('creates one label per eligible frame', () => {
    const renderer = new ContainerLabelRenderer();
    const ctx = makeContext(makeProvider({ a: frame('a', 'Frame A'), b: frame('b', 'Frame B') }));
    renderer.init(ctx);
    renderer.update(makeDirty({ nodes: new Set(['a', 'b']) }));
    expect(renderer.container.children.length).toBe(2);
  });

  it('removes label when node disappears', () => {
    const renderer = new ContainerLabelRenderer();
    const map: Record<string, any> = { a: frame('a', 'Frame A') };
    const ctx = makeContext(makeProvider(map));
    renderer.init(ctx);
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    expect(renderer.container.children.length).toBe(1);

    delete map.a;
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    expect(renderer.container.children.length).toBe(0);
  });

  it('skips primitives (rect, ellipse) — not eligible', () => {
    const renderer = new ContainerLabelRenderer();
    const rect = { id: 'r', name: 'R', type: 'rect', parentId: null, components: { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' } } };
    const ctx = makeContext(makeProvider({ r: rect }));
    renderer.init(ctx);
    renderer.update(makeDirty({ nodes: new Set(['r']) }));
    expect(renderer.container.children.length).toBe(0);
  });

  it('updates label.text when node is renamed between ticks', () => {
    const renderer = new ContainerLabelRenderer();
    const node = frame('a', 'Original');
    const map: Record<string, any> = { a: node };
    const ctx = makeContext(makeProvider(map));
    renderer.init(ctx);
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    const label = renderer.container.children[0] as any;
    expect(label.text).toBe('Original');

    node.name = 'Renamed';
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    expect(label.text).toBe('Renamed');
    // Same Text instance reused (pool hit).
    expect(renderer.container.children[0]).toBe(label);
  });

  it('truncates label.text when frame is narrower than the name', () => {
    const renderer = new ContainerLabelRenderer();
    // mock Text.width = text.length; name 20 chars, frame width 18 px sits
    // above the min-width gate (16) so the label still renders.
    const narrow = frame('a', 'Very long frame name', {
      transform: { x: 0, y: 0, width: 18, height: 30, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ a: narrow })));
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    const label = renderer.container.children[0] as any;
    expect(label.text.endsWith('…')).toBe(true);
    expect(label.text.length).toBeLessThanOrEqual(18);
  });

  it('hides labels for frames narrower than CONTAINER_LABEL_MIN_WIDTH_PX', () => {
    const renderer = new ContainerLabelRenderer();
    const narrow = frame('a', 'A', {
      transform: { x: 0, y: 0, width: 8, height: 100, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ a: narrow })));
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    const label = renderer.container.children[0] as any;
    expect(label.visible).toBe(false);
  });

  it('hitTestLabel returns the id when canvas point is inside a visible label rect', () => {
    const renderer = new ContainerLabelRenderer();
    const f = frame('a', 'Frame A', {
      transform: { x: 50, y: 100, width: 200, height: 200, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ a: f })));
    renderer.update(makeDirty({ nodes: new Set(['a']) }));

    // After update, the label's screen-space rect is known. Read it from the
    // mocked Text to avoid duplicating the layout math.
    const label = renderer.container.children[0] as any;
    const cx = label.x + label.width / 2;
    const cy = label.y - label.height / 2;
    expect(renderer.hitTestLabel(cx, cy)).toBe('a');
  });

  it('hitTestLabel returns null for a point outside every label', () => {
    const renderer = new ContainerLabelRenderer();
    const f = frame('a', 'Frame A', {
      transform: { x: 50, y: 100, width: 200, height: 200, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ a: f })));
    renderer.update(makeDirty({ nodes: new Set(['a']) }));

    expect(renderer.hitTestLabel(-1000, -1000)).toBeNull();
  });

  it('hitTestLabel skips invisible labels', () => {
    const renderer = new ContainerLabelRenderer();
    const narrow = frame('a', 'A', {
      transform: { x: 0, y: 0, width: 8, height: 100, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ a: narrow })));
    renderer.update(makeDirty({ nodes: new Set(['a']) }));
    const label = renderer.container.children[0] as any;
    // Visible was forced false by the min-width gate; even if the cursor
    // lands within the would-be rect, hitTestLabel must skip it.
    expect(label.visible).toBe(false);
    const cx = label.x + 1;
    const cy = label.y - 0.5;
    expect(renderer.hitTestLabel(cx, cy)).toBeNull();
  });

  it('hides smaller label when it overlaps a larger label placed first', () => {
    const renderer = new ContainerLabelRenderer();
    // 'Big frame' (9 chars) at x=0 → label AABB x=[0, 9].
    // 'Small'     (5 chars) at x=2 → label AABB x=[2, 7].
    // X overlap [2, 7] ⊂ [0, 9]; Y overlap total (both labels at y=0-GAP).
    // Big wins (area 40000 > 2500); Small is hidden.
    const big = frame('big', 'Big frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const small = frame('small', 'Small', {
      transform: { x: 2, y: 0, width: 50, height: 50, rotation: 0 },
    });
    renderer.init(makeContext(makeProvider({ big, small })));
    renderer.update(makeDirty({ nodes: new Set(['big', 'small']) }));

    const labels = new Map<string, any>();
    for (const child of renderer.container.children) {
      labels.set((child as any).text, child);
    }
    expect(labels.get('Big frame').visible).toBe(true);
    expect(labels.get('Small').visible).toBe(false);
  });
});
