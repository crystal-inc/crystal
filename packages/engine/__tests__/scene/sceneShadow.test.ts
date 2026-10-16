import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { uniformValue } from '@repo/shared';
import {
  rebuildShadow,
  rebuildPositionShadow,
  rebuildTransactionShadow,
} from '../../src/scene/shadow';
import { createNode } from '../../src/nodes';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '../../src/layout';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  CORNER_RADIUS,
  FILLS,
  CHILDREN_CLIP,
  CHILDREN_FLEX_LAYOUT,
  LAYOUT_CHILD,
  STROKES,
  SYS_ID,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_HEIGHT,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';

function makeNode(type = 'rect', parentId: string | null = null) {
  const yNode = new Y.Map<unknown>();
  yNode.set(SYS_ID, 'n1');
  yNode.set(SYS_TYPE, type);
  yNode.set(SYS_NAME, 'Rectangle');
  yNode.set(SYS_PARENT_ID, parentId);
  yNode.set(TRANSFORM_X, 10);
  yNode.set(TRANSFORM_Y, 20);
  yNode.set(TRANSFORM_WIDTH, 100);
  yNode.set(TRANSFORM_HEIGHT, 50);
  yNode.set(TRANSFORM_BASIS, { rotation: 0, skew: 0 });
  yNode.set(APPEARANCE_OPACITY, 1);
  yNode.set(APPEARANCE_VISIBLE, true);
  yNode.set(APPEARANCE_LOCKED, false);
  yNode.set(APPEARANCE_BLEND_MODE, 'normal');
  return yNode;
}

describe('rebuildShadow', () => {
  it.each(['get', 'size'] as const)(
    'keeps the read-view backing map private when intrinsic %s is instrumented',
    (method) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      doc.transact(() => nodes.set('n1', makeNode()));
      const graph = new SceneGraph(doc, nodes, 'map-view');
      const all = graph.getAllNodes();
      const expected = graph.getNode('n1');
      const get = Map.prototype.get;
      const size = Object.getOwnPropertyDescriptor(Map.prototype, 'size')!;
      const recordLeak = vi.fn();
      try {
        if (method === 'get') {
          Object.defineProperty(get, 'call', {
            configurable: true,
            value(receiver: Map<unknown, unknown>, key: unknown) {
              recordLeak(receiver);
              return Reflect.apply(get, receiver, [key]);
            },
          });
          expect(all.get('n1')).toBe(expected);
        } else {
          Object.defineProperty(Map.prototype, 'size', {
            ...size,
            get() {
              recordLeak(this);
              return Reflect.apply(size.get!, this, []);
            },
          });
          expect(all.size).toBe(1);
        }
        expect(recordLeak).not.toHaveBeenCalled();
      } finally {
        Reflect.deleteProperty(get, 'call');
        Object.defineProperty(Map.prototype, 'size', size);
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it('builds a BaseNode POJO with identity/transform/appearance fields', () => {
    // Must attach to a doc for Y types to integrate
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => nodes.set('n1', makeNode()));

    const node = rebuildShadow(nodes.get('n1')!)!;
    expect(node.id).toBe('n1');
    expect(node.type).toBe('rect');
    expect(node.name).toBe('Rectangle');
    expect(node.parentId).toBeNull();
    expect(node.components.transform).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 0,
    });
    expect(node.components.appearance).toEqual({
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    });
  });

  it('publishes read-only geometry; scene operations replace it without changing retained reads', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => nodes.set('n1', makeNode()));

    const graph = new SceneGraph(doc, nodes, 'snapshot-test');
    const node = graph.getNode('n1')!;
    const placement = graph.getNodePlacement('n1')!;
    const roots = graph.getRootIds();
    const all = graph.getAllNodes();
    expect(Reflect.set(roots, '0', 'foreign')).toBe(false);
    expect(Reflect.get(all, 'set')).toBeUndefined();
    all.forEach((_value, _key, receiver) => expect(receiver).toBe(all));
    const receiver = {};
    const callback = vi.fn(function (
      this: object,
      _node: unknown,
      key: string,
      map: unknown,
    ) {
      expect(this).toBe(receiver);
      expect(key).toBe('n1');
      expect(map).toBe(all);
    });
    Object.defineProperty(callback, 'call', {
      get() {
        throw new Error('Unexpected callback property read');
      },
    });
    all.forEach(callback, receiver);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(Reflect.set(node.components.transform, 'x', 999)).toBe(false);
    expect(
      Reflect.set(node.components, 'transform', {
        ...node.components.transform,
        x: 999,
      }),
    ).toBe(false);
    expect(Reflect.set(node, 'parentId', 'foreign')).toBe(false);
    expect(Reflect.set(node.components.appearance, 'visible', false)).toBe(
      false,
    );
    graph.updateComponent('n1', 'transform', { x: 30 });
    expect(graph.getNode('n1')!.components.transform.x).toBe(30);
    expect(node.components.transform.x).toBe(10);
    expect(placement.transform.x).toBe(10);
    expect(all.get('n1')!.components.transform.x).toBe(10);
    graph.batchUpdate(() => {
      graph.updateComponent('n1', 'transform', { x: 40 });
      const live = graph.getNodeLive('n1')!;
      expect(live.components.transform.x).toBe(40);
      expect(Reflect.set(live.components.transform, 'x', 999)).toBe(false);
      expect(
        Reflect.set(graph.getNodePlacement('n1')!.transform, 'x', 999),
      ).toBe(false);
    });
    expect(graph.getNode('n1')!.components.transform.x).toBe(40);
    graph.destroy();
    const emptyGraph = new SceneGraph(
      doc,
      doc.getMap<Y.Map<unknown>>('empty'),
      null,
    );
    expect(() =>
      Reflect.apply(
        emptyGraph.getAllNodes().forEach,
        emptyGraph.getAllNodes(),
        [undefined],
      ),
    ).toThrow(TypeError);
    emptyGraph.destroy();
    doc.destroy();
  });

  it('detaches and protects nested layout inputs from both readers and raw Yjs JSON aliases', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const layout = structuredClone(DEFAULT_FLEX_LAYOUT);
    const item = structuredClone(DEFAULT_FLEX_ITEM_LAYOUT);
    doc.transact(() => {
      const yNode = makeNode('frame');
      yNode.set(CHILDREN_CLIP, false);
      yNode.set(CHILDREN_FLEX_LAYOUT, layout);
      yNode.set(LAYOUT_CHILD, item);
      nodes.set('n1', yNode);
    });
    const graph = new SceneGraph(doc, nodes, 'layout-snapshot-test');
    const node = graph.getNode('n1')!;
    const readLayout = node.components.children!.flexLayout!;
    expect(readLayout).toEqual(layout);
    expect(readLayout).not.toBe(layout);
    expect(Reflect.set(readLayout.padding, 'left', 999)).toBe(false);
    expect(
      Reflect.set(node.components.layoutChild!.bounds.horizontal, 'max', 999),
    ).toBe(false);
    layout.padding.left = 999;
    item.bounds.horizontal.max = 999;
    expect(readLayout.padding.left).toBe(DEFAULT_FLEX_LAYOUT.padding.left);
    expect(node.components.layoutChild!.bounds.horizontal.max).toBeUndefined();
    graph.updateComponent('n1', 'children', {
      flexLayout: {
        ...readLayout,
        padding: { ...readLayout.padding, left: 17 },
      },
    });
    expect(
      graph.getNode('n1')!.components.children!.flexLayout!.padding.left,
    ).toBe(17);
    expect(readLayout.padding.left).toBe(DEFAULT_FLEX_LAYOUT.padding.left);
    graph.destroy();
    doc.destroy();
  });

  it.each(['partial', 'position', 'transaction'] as const)(
    'detaches untouched geometry from an unowned previous draft in a %s rebuild',
    (mode) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      doc.transact(() => nodes.set('n1', makeNode('frame')));
      const draft = createNode('frame');
      draft.id = 'n1';
      draft.components.transform = {
        ...draft.components.transform,
        x: 10,
        y: 20,
        width: 100,
        height: 50,
      };
      draft.components.children = {
        clipContent: false,
        flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
      };
      draft.components.layoutChild = structuredClone(DEFAULT_FLEX_ITEM_LAYOUT);
      try {
        const read =
          mode === 'transaction'
            ? doc.transact((transaction) =>
                rebuildTransactionShadow(nodes.get('n1')!, draft, transaction),
              )!
            : mode === 'position'
              ? rebuildPositionShadow(nodes.get('n1')!, draft)
              : rebuildShadow(nodes.get('n1')!, draft, new Set(['transform']))!;
        expect(read.components.transform.x).toBe(10);
        expect(Reflect.set(draft.components.appearance, 'visible', false)).toBe(
          true,
        );
        draft.components.children.flexLayout!.padding.left = 19;
        draft.components.layoutChild.bounds.horizontal.max = 23;
        expect(read.components.appearance.visible).toBe(true);
        expect(read.components.children!.flexLayout!.padding.left).toBe(
          DEFAULT_FLEX_LAYOUT.padding.left,
        );
        expect(
          read.components.layoutChild!.bounds.horizontal.max,
        ).toBeUndefined();
        expect(
          Reflect.set(
            read.components.children!.flexLayout!.padding,
            'left',
            29,
          ),
        ).toBe(false);
        expect(
          Reflect.set(
            read.components.layoutChild!.bounds.horizontal,
            'max',
            29,
          ),
        ).toBe(false);
      } finally {
        doc.destroy();
      }
    },
  );

  it('reads optional cornerRadius when present', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => {
      const n = makeNode();
      n.set(CORNER_RADIUS, uniformValue(8));
      nodes.set('n1', n);
    });

    const node = rebuildShadow(nodes.get('n1')!)!;
    expect(node.components.cornerRadius).toEqual({
      cornerRadius: uniformValue(8),
    });
  });

  it('omits cornerRadius when absent', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => nodes.set('n1', makeNode()));

    const node = rebuildShadow(nodes.get('n1')!)!;
    expect(node.components.cornerRadius).toBeUndefined();
  });

  it('structural sharing — untouched components reuse prev references', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => {
      const n = makeNode();
      n.set(CORNER_RADIUS, uniformValue(8));
      // fills: empty Y.Array<Y.Map>
      const fillsArr = new Y.Array<Y.Map<unknown>>();
      n.set(FILLS, fillsArr);
      nodes.set('n1', n);
    });

    const first = rebuildShadow(nodes.get('n1')!)!;
    const second = rebuildShadow(
      nodes.get('n1')!,
      first,
      new Set(['transform']),
    )!;

    // Top-level object swapped
    expect(Object.is(first, second)).toBe(false);
    // transform was touched — new reference
    expect(
      Object.is(first.components.transform, second.components.transform),
    ).toBe(false);
    // cornerRadius NOT touched — reused
    expect(
      Object.is(first.components.cornerRadius, second.components.cornerRadius),
    ).toBe(true);
    // fills NOT touched — reused
    expect(Object.is(first.components.fills, second.components.fills)).toBe(
      true,
    );
  });

  it('removes a component slot when touched and now absent', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => {
      const n = makeNode();
      n.set(CORNER_RADIUS, uniformValue(8));
      nodes.set('n1', n);
    });

    const withCR = rebuildShadow(nodes.get('n1')!)!;
    expect(withCR.components.cornerRadius).toBeDefined();

    // Remove the cornerRadius key from Y.Map
    doc.transact(() => nodes.get('n1')!.delete(CORNER_RADIUS));

    const withoutCR = rebuildShadow(
      nodes.get('n1')!,
      withCR,
      new Set(['cornerRadius']),
    )!;
    expect(withoutCR.components.cornerRadius).toBeUndefined();
  });

  it('does not inspect an unchanged paint payload while publishing new geometry', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => {
      const node = makeNode();
      const stroke = new Y.Map<unknown>();
      stroke.set('weight', uniformValue(2));
      const strokes = new Y.Array<Y.Map<unknown>>();
      strokes.push([stroke]);
      node.set(STROKES, strokes);
      nodes.set('n1', node);
    });
    const graph = new SceneGraph(doc, nodes, 'paint-snapshot-test');
    const paint = graph.getNode('n1')!.components.strokes!;
    const getter = vi.fn(() => {
      throw new Error('Paint read during geometry publication');
    });
    Object.defineProperty(paint, 'strokes', { get: getter });
    graph.updateComponent('n1', 'transform', { width: 80 });
    expect(graph.getNode('n1')!.components.transform.width).toBe(80);
    expect(graph.getNode('n1')!.components.strokes).toBe(paint);
    expect(graph.hasCompleteShadowProjection()).toBe(true);
    expect(getter).not.toHaveBeenCalled();
    graph.destroy();
    doc.destroy();
  });
});
