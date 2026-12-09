import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { uniformValue } from '@repo/shared';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  CORNER_RADIUS,
  FILLS,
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

  it('returns a plain POJO (no runtime freeze)', () => {
    // Shallow freeze was removed: it didn't guard nested mutations
    // (`node.components.transform.x = 5` still worked) and dev/prod freeze
    // divergence created behavior drift. Consumers go through SceneGraph
    // mutations; direct shadow mutations aren't an API path we defend.
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    doc.transact(() => nodes.set('n1', makeNode()));

    const node = rebuildShadow(nodes.get('n1')!)!;
    expect(Object.isFrozen(node)).toBe(false);
  });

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
});
