import { expect, it, vi } from 'vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { plan } from '../../interactions/_translationReadoutFixtures';
import { getPreparedTranslationTransport } from '../../../src/core/PreparedRootTranslation';
import { createPresenceModifierBridge } from '../../../src/render-core/preview/PresenceModifierBridge';

/** Rect and path round their writes; line and arrow keep exact geometry. */
function setup(
  count: number,
  types: readonly [NodeType, NodeType] = ['rect', 'path'],
) {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const node = createNode(types[i % 2]!, {
        transform: {
          x: (i % 100) * 37,
          y: Math.floor(i / 100) * 29,
          width: 20,
          height: 10,
        },
      });
      node.id = `n${i}`;
      graph.addNode(node);
    }
  });
  const nodes = [...graph.getAllNodes().values()];
  return { graph, nodes, ...plan(graph, nodes) };
}

it('sends stable 6400-node membership once and reads no node boxes on later scalar frames', () => {
  const { graph, prepared, start } = setup(6400);
  const sink = {
    setModifier: vi.fn(),
    setModifierGroup: vi.fn(),
    updateModifierGroup: vi.fn(),
    setModifierBox: vi.fn(),
    setModifierCorner: vi.fn(),
    cleanModifiers: vi.fn(),
  };
  const ids = vi.fn((id: string) => Number(id.slice(1)) + 1);
  const boxes = vi.fn((id: string) => {
    const t = graph.getNode(id)!.components.transform;
    return {
      ...t,
      skew: t.skew ?? 0,
      flipHorizontal: t.flipHorizontal ?? false,
    };
  });
  const bridge = createPresenceModifierBridge(
    sink,
    ids,
    boxes,
    undefined,
    undefined,
    undefined,
    (presence) => getPreparedTranslationTransport(graph, presence),
  );
  try {
    const first = prepared.project({
      x: start.x + 20.173,
      y: start.y - 10.211,
    });
    bridge.apply({
      gestureId: 'one-operation',
      kind: 'drag',
      ...first.presence,
    });
    expect(sink.setModifierGroup).toHaveBeenCalledTimes(1);
    expect(ids).toHaveBeenCalledTimes(6400);
    expect(boxes).not.toHaveBeenCalled();
    ids.mockClear();
    const second = prepared.project({
      x: start.x + 21.346,
      y: start.y - 11.422,
    });
    bridge.apply({
      gestureId: 'one-operation',
      kind: 'drag',
      ...second.presence,
    });
    expect(ids).not.toHaveBeenCalled();
    expect(boxes).not.toHaveBeenCalled();
    // The layers write whole pixels, so the shared delta is a whole pixel.
    expect(sink.updateModifierGroup).toHaveBeenCalledExactlyOnceWith(21, -11);
    expect(sink.cleanModifiers).toHaveBeenCalledTimes(1);
    bridge.apply(null);
    expect(sink.cleanModifiers).toHaveBeenCalledTimes(2);
    bridge.apply(null);
    expect(sink.cleanModifiers).toHaveBeenCalledTimes(2);
  } finally {
    prepared.dispose();
    graph.destroy();
  }
});

it('revokes transport capability on copied membership/maps, graph edits and disposal, preserving old values', () => {
  const { graph, prepared, start } = setup(2);
  try {
    const first = {
      gestureId: 'g',
      kind: 'drag' as const,
      ...prepared.project({ x: start.x + 10.173, y: start.y - 10.211 })
        .presence,
    };
    const old = new Map(first.overrides);
    const source = Reflect.get(
      Reflect.get(prepared, 'rootTranslation'),
      'sourceGraph',
    );
    expect(source.current).toBe(graph);
    expect(getPreparedTranslationTransport(graph, first)).not.toBeNull();
    expect(
      getPreparedTranslationTransport(graph, {
        ...first,
        nodeIds: [...first.nodeIds],
      }),
    ).toBeNull();
    expect(
      getPreparedTranslationTransport(graph, {
        ...first,
        overrides: new Map(first.overrides),
      }),
    ).toBeNull();
    expect(
      getPreparedTranslationTransport(graph, { ...first, kind: 'resize' }),
    ).toBeNull();
    graph.updateComponent('n0', 'transform', { x: 90 });
    expect(getPreparedTranslationTransport(graph, first)).toBeNull();
    prepared.dispose();
    expect(source.current).toBeNull();
    expect(getPreparedTranslationTransport(graph, first)).toBeNull();
    expect(new Map(first.overrides)).toEqual(old);
  } finally {
    prepared.dispose();
    graph.destroy();
  }
});

it('uses exact ordinary bridge resolution near a f32 boundary and after operation switch', () => {
  // Exact-geometry layers move by the raw delta, which can straddle f32 values.
  const { graph, prepared, start } = setup(2, ['line', 'arrow']);
  const sink = {
    setModifier: vi.fn(),
    setModifierGroup: vi.fn(),
    updateModifierGroup: vi.fn(),
    setModifierBox: vi.fn(),
    setModifierCorner: vi.fn(),
    cleanModifiers: vi.fn(),
  };
  const boxes = vi.fn((id: string) => {
    const t = graph.getNode(id)!.components.transform;
    return {
      ...t,
      skew: t.skew ?? 0,
      flipHorizontal: t.flipHorizontal ?? false,
    };
  });
  const bridge = createPresenceModifierBridge(
    sink,
    (id) => Number(id.slice(1)) + 1,
    boxes,
    undefined,
    undefined,
    undefined,
    (presence) => getPreparedTranslationTransport(graph, presence),
  );
  try {
    const apply = (delta: number, id = 'g') => {
      const p = {
        gestureId: id,
        kind: 'drag' as const,
        ...prepared.project({ x: start.x + delta, y: start.y + delta })
          .presence,
      };
      bridge.apply(p);
      return p;
    };
    apply(10.173);
    const boundary = 1 + 2 ** -24;
    const p = apply(boundary);
    expect(getPreparedTranslationTransport(graph, p)).toBeNull();
    expect(boxes).toHaveBeenCalledTimes(2);
    apply(20.173);
    apply(21.173, 'new-gesture');
    expect(sink.setModifierGroup).toHaveBeenCalledTimes(4);
    bridge.dispose();
    expect(() => apply(22.173)).toThrow(/disposed/i);
  } finally {
    prepared.dispose();
    graph.destroy();
  }
});

it('re-interns prepared membership after its host baseline is invalidated', () => {
  const { graph, prepared, start } = setup(2);
  const sink = {
    setModifier: vi.fn(),
    setModifierGroup: vi.fn(),
    updateModifierGroup: vi.fn(),
    setModifierBox: vi.fn(),
    setModifierCorner: vi.fn(),
    cleanModifiers: vi.fn(),
  };
  let generation = 0;
  const bridge = createPresenceModifierBridge(
    sink,
    (id) => Number(id.slice(1)) + 1 + generation,
    (id) => {
      const t = graph.getNode(id)!.components.transform;
      return {
        ...t,
        skew: t.skew ?? 0,
        flipHorizontal: t.flipHorizontal ?? false,
      };
    },
    undefined,
    undefined,
    undefined,
    (p) => getPreparedTranslationTransport(graph, p),
  );
  const frame = {
    gestureId: 'same',
    kind: 'drag' as const,
    ...prepared.project({ x: start.x + 10.173, y: start.y + 20.173 }).presence,
  };
  try {
    bridge.apply(frame);
    expect([...sink.setModifierGroup.mock.calls[0]![0]]).toEqual([1, 2]);
    generation = 10;
    bridge.invalidateBaseline();
    bridge.apply(frame);
    expect(sink.setModifierGroup).toHaveBeenCalledTimes(2);
    expect([...sink.setModifierGroup.mock.calls[1]![0]]).toEqual([11, 12]);
    expect(sink.updateModifierGroup).not.toHaveBeenCalled();
    bridge.apply(frame);
    expect(sink.setModifierGroup).toHaveBeenCalledTimes(2);
  } finally {
    bridge.dispose();
    prepared.dispose();
    graph.destroy();
  }
});

it('does not certify a negative-zero delta as one exact f32 value for every member', () => {
  const { graph, prepared } = setup(2);
  prepared.dispose();
  graph.batchUpdate(() => {
    for (const id of ['n0', 'n1'])
      graph.updateComponent(id, 'transform', { x: 0, y: 0 });
  });
  const next = plan(graph, [...graph.getAllNodes().values()]).prepared;
  try {
    const frame = {
      gestureId: 'zero',
      kind: 'drag' as const,
      ...next.project({ x: -0, y: 0 }).presence,
    };
    expect(getPreparedTranslationTransport(graph, frame)).toBeNull();
  } finally {
    next.dispose();
    graph.destroy();
  }
});

it('offers one scalar transport only when every layer moves by the same delta', () => {
  for (const [types, expected] of [
    [['rect', 'path'], { tx: 10, ty: -10 }],
    [['line', 'arrow'], { tx: Math.fround(10.173), ty: Math.fround(-10.211) }],
    // A rounding layer and an exact one move by round(d) and d: no one delta.
    [['rect', 'line'], null],
  ] as const) {
    const { graph, prepared, start } = setup(2, types);
    try {
      const frame = prepared.project({
        x: start.x + 10.173,
        y: start.y - 10.211,
      });
      const transport = getPreparedTranslationTransport(graph, {
        gestureId: 'g',
        kind: 'drag',
        ...frame.presence,
      });
      if (expected === null) expect(transport, types.join()).toBeNull();
      else expect(transport, types.join()).toMatchObject(expected);
    } finally {
      prepared.dispose();
      graph.destroy();
    }
  }
});
