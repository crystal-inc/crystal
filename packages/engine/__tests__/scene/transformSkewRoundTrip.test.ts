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
function withReopened(ydoc: Y.Doc, inspect: (graph: SceneGraph) => void): void {
  const clone = new Y.Doc();
  Y.applyUpdate(clone, Y.encodeStateAsUpdate(ydoc));
  const graph = new SceneGraph(
    clone,
    clone.getMap<Y.Map<unknown>>('nodes'),
    ORIGIN,
  );
  try {
    inspect(graph);
  } finally {
    graph.destroy();
    clone.destroy();
  }
}

describe('transform skew — Yjs round-trip', () => {
  it('persists creation skew, keeps fractional angles, and omits the zero default on cold read', () => {
    const { ydoc, yNodes, graph } = freshGraph();
    try {
      const integer = rectWith(30);
      const fractional = rectWith(30.5);
      const unsheared = rectWith();
      graph.addNode(integer);
      expect(graph.getNode(integer.id)?.components.transform.skew).toBe(30);
      expect(yNodes.get(integer.id)?.get(TRANSFORM_BASIS)).toEqual({
        rotation: 0,
        skew: 30,
      });
      graph.addNode(fractional);
      graph.addNode(unsheared);

      withReopened(ydoc, (reloaded) => {
        expect(reloaded.getNode(integer.id)?.components.transform.skew).toBe(
          30,
        );
        // Unlike a rect's authored position and size, skew is not pixel-snapped.
        expect(reloaded.getNode(fractional.id)?.components.transform.skew).toBe(
          30.5,
        );
        const read = reloaded.getNode(unsheared.id)?.components.transform;
        expect(read).not.toHaveProperty('skew');
        expect(read).toEqual({
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
        });
      });
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  });

  it('writes skew, preserves the other basis angle, and preserves skew on an unrelated edit', () => {
    const { ydoc, graph } = freshGraph();
    try {
      const plain = rectWith();
      const rotates = rectWith(30);
      const shears = rectWith(30);
      const moves = rectWith(30);
      for (const node of [plain, rotates, shears, moves]) graph.addNode(node);

      graph.updateComponent(plain.id, 'transform', { skew: 12 });
      expect(graph.getNode(plain.id)?.components.transform.skew).toBe(12);
      graph.updateComponent(rotates.id, 'transform', { rotation: 23 });
      graph.updateComponent(shears.id, 'transform', { rotation: 23 });
      graph.updateComponent(shears.id, 'transform', { skew: 12 });
      graph.updateComponent(moves.id, 'transform', { x: 40 });
      expect(graph.getNode(moves.id)?.components.transform).toMatchObject({
        x: 40,
        skew: 30,
      });

      withReopened(ydoc, (reloaded) => {
        expect(reloaded.getNode(plain.id)?.components.transform.skew).toBe(12);
        expect(
          reloaded.getNode(rotates.id)?.components.transform,
        ).toMatchObject({ rotation: 23, skew: 30 });
        expect(reloaded.getNode(shears.id)?.components.transform).toMatchObject(
          { rotation: 23, skew: 12 },
        );
      });
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  });
});

describe('transform rotation — canonical write boundary', () => {
  it('writes every rotation as its expected canonical angle on an unrotated node', () => {
    const { ydoc, graph } = freshGraph();
    try {
      for (const [input, expected] of [
        [180, -180],
        [540, -180],
        [-180, -180],
        [-540, -180],
        [330, -30],
        [-30, -30],
        [360, 0],
        [-0, 0],
      ] as const) {
        const node = rectWith();
        graph.addNode(node);
        graph.updateComponent(node.id, 'transform', { rotation: input });
        expect(
          graph.getNode(node.id)?.components.transform.rotation,
          `rotation ${Object.is(input, -0) ? '-0' : input}`,
        ).toBe(expected);
      }
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  });

  it('rejects every non-finite rotation before persistence', () => {
    const { ydoc, graph } = freshGraph();
    try {
      const node = rectWith();
      graph.addNode(node);
      const before = Y.encodeStateVector(ydoc);
      for (const rotation of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        expect(
          () => graph.updateComponent(node.id, 'transform', { rotation }),
          String(rotation),
        ).toThrow();
        expect(Y.encodeStateVector(ydoc), String(rotation)).toEqual(before);
      }
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  });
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

  it('refuses a singular skew before persistence and reports the precise field', () => {
    const { ydoc, graph } = freshGraph();
    try {
      const node = rectWith(30);
      graph.addNode(node);
      const before = Y.encodeStateVector(ydoc);

      // A late shadow-rebuild error would also throw, but would already have written Yjs.
      let error: unknown;
      try {
        graph.updateComponent(node.id, 'transform', { skew: SINGULAR });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(SceneSchemaError);
      expect((error as SceneSchemaError).issue).toMatchObject({
        component: 'transform',
        fields: ['skew'],
      });
      expect(Y.encodeStateVector(ydoc)).toEqual(before);
      expect(graph.getNode(node.id)?.components.transform.skew).toBe(30);
      withReopened(ydoc, (reloaded) => {
        expect(reloaded.getNode(node.id)?.components.transform.skew).toBe(30);
      });
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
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
    withReopened(ydoc, (reloaded) => {
      expect(reloaded.getNode(node.id)?.components.transform.x).toBe(0);
    });
  });

  it('accepts a steep but invertible skew through the partial path', () => {
    const { ydoc, graph } = freshGraph();
    const node = rectWith(30);
    graph.addNode(node);
    const steep = MAX_ABS_SKEW_DEG - 1e-9;

    graph.updateComponent(node.id, 'transform', { skew: steep });

    withReopened(ydoc, (reloaded) => {
      expect(reloaded.getNode(node.id)?.components.transform.skew).toBe(steep);
    });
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
});
