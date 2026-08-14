import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import { SceneSchemaError } from '../../src/scene/errors';
import { MAX_ABS_SKEW_DEG } from '../../src/geometry/affine';
import { createNode } from '../../src/nodes/factory';
import {
  SYS_ID,
  SYS_TYPE,
  TRANSFORM_BASIS,
  TRANSFORM_HEIGHT,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';

/**
 * `skew` has to survive the Yjs boundary, not just the in-memory shadow.
 *
 * Both writers and the shadow reader must agree that rotation/skew live in one
 * persisted basis cell. No exhaustiveness guard covers transform fields, so
 * these reopen assertions make a missing write or read path loud.
 */

const ORIGIN = Symbol('transform-skew-test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

function rectWith(skew?: number) {
  return createNode('rect', {
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      ...(skew === undefined ? {} : { skew }),
    },
  });
}

/** Reopen the persisted state in a second document, the way a collaborator or
 *  a reload would — no shadow from the writing session can mask a lost field. */
function reopen(ydoc: Y.Doc): SceneGraph {
  const clone = new Y.Doc();
  Y.applyUpdate(clone, Y.encodeStateAsUpdate(ydoc));
  return new SceneGraph(clone, clone.getMap<Y.Map<unknown>>('nodes'), ORIGIN);
}

describe('transform skew — Yjs round-trip', () => {
  it('persists skew written at node creation', () => {
    const { graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(graph.getNode(node.id)?.components.transform.skew).toBe(30);
  });

  it('reaches the Y.Map itself, not just the shadow', () => {
    const { yNodes, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(yNodes.get(node.id)?.get(TRANSFORM_BASIS)).toEqual({
      rotation: 0,
      skew: 30,
    });
  });

  it('survives a reopen of the persisted document', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(30);
  });

  it('persists skew written through a component partial update', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { skew: 12 });

    expect(graph.getNode(node.id)?.components.transform.skew).toBe(12);
    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(12);
  });

  it('merges a skew-only partial with the stored rotation', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);
    graph.updateComponent(node.id, 'transform', { rotation: 23 });

    graph.updateComponent(node.id, 'transform', { skew: 12 });

    expect(reopen(ydoc).getNode(node.id)?.components.transform).toMatchObject({
      rotation: 23,
      skew: 12,
    });
  });

  it('merges a rotation-only partial with the stored skew', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { rotation: 23 });

    expect(reopen(ydoc).getNode(node.id)?.components.transform).toMatchObject({
      rotation: 23,
      skew: 30,
    });
  });

  it('keeps skew when an unrelated transform field is updated', () => {
    const { graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { x: 40 });

    expect(graph.getNode(node.id)?.components.transform).toMatchObject({
      x: 40,
      skew: 30,
    });
  });

  it('does not round skew the way it rounds position and size', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30.5);
    graph.addNode(node);

    // A rect's x/y/width/height are pixel-snapped on write; skew is an angle,
    // so the same policy must leave it alone.
    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(30.5);
  });

  it('omits the default from the read-back POJO, so unsheared nodes are unchanged', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    const read = reopen(ydoc).getNode(node.id)?.components.transform;
    expect(read).not.toHaveProperty('skew');
    expect(read).toEqual({ x: 0, y: 0, width: 100, height: 100, rotation: 0 });
  });
});

describe('transform rotation — canonical write boundary', () => {
  it.each([
    [180, -180],
    [540, -180],
    [-180, -180],
    [-540, -180],
    [330, -30],
    [-30, -30],
    [360, 0],
    [-0, 0],
  ])('writes %s as canonical %s', (input, expected) => {
    const { graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    graph.updateComponent(node.id, 'transform', { rotation: input });

    expect(graph.getNode(node.id)?.components.transform.rotation).toBe(expected);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects non-finite rotation %s before persistence',
    (rotation) => {
      const { ydoc, graph } = freshGraph();
      const node = rectWith();
      graph.addNode(node);
      const before = Y.encodeStateVector(ydoc);

      expect(() => graph.updateComponent(node.id, 'transform', { rotation })).toThrow();
      expect(Y.encodeStateVector(ydoc)).toEqual(before);
    },
  );
});

/**
 * `isPersistableSkew` is only an invariant if every path that can put a skew
 * into the document enforces it. These cases cover the paths that do NOT go
 * through `parseTransformGeometry`: the partial update, and bytes that arrive
 * already persisted (a reload, or a remote peer's edit over the CRDT).
 */
describe('transform skew — fail-closed at the Yjs boundary', () => {
  const SINGULAR = MAX_ABS_SKEW_DEG;

  it('createNode rejects a singular skew, so the authoring path never starts', () => {
    expect(() => rectWith(SINGULAR)).toThrow(/skew/);
  });

  // The state-vector check is what makes this test about the WRITE guard.
  // Without it the case still passes with the write guard removed: the bad
  // value lands in the document, and the throw merely arrives later, from the
  // shadow rebuild that the write itself triggers. "It threw" is not the same
  // claim as "it refused".
  it('updateComponent fails closed on a singular skew, before mutating Yjs', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);
    const before = Y.encodeStateVector(ydoc);

    expect(() =>
      graph.updateComponent(node.id, 'transform', { skew: SINGULAR }),
    ).toThrow(SceneSchemaError);
    expect(Y.encodeStateVector(ydoc)).toEqual(before);
  });

  it('leaves the stored skew untouched when a partial update is refused', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(() =>
      graph.updateComponent(node.id, 'transform', { skew: SINGULAR }),
    ).toThrow(SceneSchemaError);

    // The refusal must not have half-written the patch: the previous value
    // survives, in the shadow and in the persisted document alike.
    expect(graph.getNode(node.id)?.components.transform.skew).toBe(30);
    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(30);
  });

  it('refuses a singular skew arriving in the same patch as valid fields', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    expect(() =>
      graph.updateComponent(node.id, 'transform', { x: 42, skew: SINGULAR }),
    ).toThrow(SceneSchemaError);
    // Fail closed means the whole patch is refused, not partly applied — the
    // valid sibling field must not have been written on the way to the throw.
    expect(graph.getNode(node.id)?.components.transform.x).toBe(0);
    expect(reopen(ydoc).getNode(node.id)?.components.transform.x).toBe(0);
  });

  it('accepts a steep but invertible skew through the partial path', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);
    const steep = MAX_ABS_SKEW_DEG - 1e-9;

    graph.updateComponent(node.id, 'transform', { skew: steep });

    expect(reopen(ydoc).getNode(node.id)?.components.transform.skew).toBe(
      steep,
    );
  });

  it('rebuildShadow throws on a singular skew already in the document', () => {
    // Bytes a remote peer or an earlier session could have written: the local
    // write guard never saw them, so the read side is the only thing left.
    const ydoc = new Y.Doc();
    const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    const yNode = new Y.Map<unknown>();
    yNodes.set('a', yNode);
    yNode.set(SYS_ID, 'a');
    yNode.set(SYS_TYPE, 'rect');
    yNode.set(TRANSFORM_X, 0);
    yNode.set(TRANSFORM_Y, 0);
    yNode.set(TRANSFORM_WIDTH, 100);
    yNode.set(TRANSFORM_HEIGHT, 100);
    yNode.set(TRANSFORM_BASIS, { rotation: 0, skew: SINGULAR });

    expect(() => rebuildShadow(yNode)).toThrow(SceneSchemaError);
  });

  it('names the offending component and field in the typed error', () => {
    const { graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);

    try {
      graph.updateComponent(node.id, 'transform', { skew: SINGULAR });
      expect.unreachable('the singular skew should have been refused');
    } catch (err) {
      expect(err).toBeInstanceOf(SceneSchemaError);
      expect((err as SceneSchemaError).issue).toMatchObject({
        component: 'transform',
        fields: ['skew'],
      });
    }
  });

  it('omits zero skew decoded from the complete basis', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith();
    graph.addNode(node);

    expect(
      reopen(ydoc).getNode(node.id)?.components.transform,
    ).not.toHaveProperty('skew');
  });
});
