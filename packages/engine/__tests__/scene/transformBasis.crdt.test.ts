import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { TransformComponent } from '../../src/nodes/types';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import {
  decodeCanonicalSkew,
  decodeCanonicalTransformBasis,
  type TransformBasis,
} from '../../src/scene/transformBasisSchema';
import { MAX_ABS_SKEW_DEG } from '../../src/geometry/affine';
import { SceneSchemaError } from '../../src/scene/errors';

const ORIGIN = Symbol('transform-basis-crdt-test');

function peers() {
  const leftDoc = new Y.Doc();
  const leftNodes = leftDoc.getMap<Y.Map<unknown>>('nodes');
  const left = new SceneGraph(leftDoc, leftNodes, ORIGIN);
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  left.addNode(node);

  const rightDoc = new Y.Doc();
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
  const right = new SceneGraph(rightDoc, rightNodes, ORIGIN);

  return { id: node.id, leftDoc, left, rightDoc, right };
}

function sync(leftDoc: Y.Doc, rightDoc: Y.Doc): void {
  const leftUpdate = Y.encodeStateAsUpdate(leftDoc);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
}

const basisOf = (transform: TransformComponent): TransformBasis => ({
  rotation: transform.rotation,
  skew: transform.skew ?? 0,
});

function transformIssueFields(run: () => unknown): readonly ('rotation' | 'skew')[] {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(SceneSchemaError);
  const issue = (thrown as SceneSchemaError).issue;
  expect(issue).toMatchObject({
    kind: 'InvalidComponentFields',
    component: 'transform',
  });
  if (!('fields' in issue)) throw new Error('expected component fields issue');
  return issue.fields as readonly ('rotation' | 'skew')[];
}

describe('transform basis CRDT representation', () => {
  it('converges concurrent rotation and skew edits to one authored basis', () => {
    const p = peers();
    p.left.updateComponent(p.id, 'transform', { rotation: 37 });
    p.right.updateComponent(p.id, 'transform', { skew: 21 });

    sync(p.leftDoc, p.rightDoc);

    const leftBasis = basisOf(p.left.getNode(p.id)!.components.transform);
    const rightBasis = basisOf(p.right.getNode(p.id)!.components.transform);
    expect([
      { rotation: 37, skew: 0 },
      { rotation: 0, skew: 21 },
    ]).toContainEqual(leftBasis);
    expect(leftBasis).toEqual(rightBasis);
  });
});

describe('decodeCanonicalTransformBasis', () => {
  it.each([
    ['absent', undefined],
    ['null', null],
    ['number', 12],
    ['array', [0, 0]],
  ])('fails closed for an %s basis', (_label, raw) => {
    expect(transformIssueFields(() => decodeCanonicalTransformBasis(raw))).toEqual([
      'rotation',
      'skew',
    ]);
  });

  it.each([
    ['rotation', { skew: 0 }, ['rotation']],
    ['skew', { rotation: 0 }, ['skew']],
    ['skew value', { rotation: 0, skew: undefined }, ['skew']],
  ] as const)('fails closed when %s is missing', (_field, raw, fields) => {
    expect(transformIssueFields(() => decodeCanonicalTransformBasis(raw))).toEqual(fields);
  });

  it.each([
    ['rotation', Number.NaN],
    ['rotation', Number.POSITIVE_INFINITY],
    ['rotation', Number.NEGATIVE_INFINITY],
    ['skew', Number.NaN],
    ['skew', Number.POSITIVE_INFINITY],
    ['skew', Number.NEGATIVE_INFINITY],
  ] as const)('rejects non-finite %s', (field, value) => {
    expect(
      transformIssueFields(() =>
        decodeCanonicalTransformBasis({ rotation: 0, skew: 0, [field]: value }),
      ),
    ).toEqual([field]);
  });

  it('reports both invalid fields in stable basis order', () => {
    expect(
      transformIssueFields(() =>
        decodeCanonicalTransformBasis({ rotation: Number.NaN, skew: Number.POSITIVE_INFINITY }),
      ),
    ).toEqual(['rotation', 'skew']);
  });

  it.each([-180.0000001, 180, 540])(
    'rejects rotation outside the canonical range: %s',
    (rotation) => {
      expect(
        transformIssueFields(() => decodeCanonicalTransformBasis({ rotation, skew: 0 })),
      ).toEqual(['rotation']);
    },
  );

  it('rejects a singular skew', () => {
    expect(
      transformIssueFields(() =>
        decodeCanonicalTransformBasis({ rotation: 0, skew: MAX_ABS_SKEW_DEG }),
      ),
    ).toEqual(['skew']);
  });

  it('keeps the standalone skew decoder error skew-only', () => {
    expect(
      transformIssueFields(() => decodeCanonicalSkew(Number.POSITIVE_INFINITY)),
    ).toEqual(['skew']);
  });

  it('accepts the inclusive lower rotation boundary', () => {
    expect(decodeCanonicalTransformBasis({ rotation: -180, skew: 0 })).toEqual({
      rotation: -180,
      skew: 0,
    });
  });

  it.each([
    { rotation: 23, skew: 12 },
    { rotation: 0, skew: 0 },
    { rotation: -0, skew: 0 },
    { rotation: 0, skew: -0 },
  ])('isolates the immutable basis from remote mutation: %o', (remote) => {
    const expected = { ...remote };
    const decoded = decodeCanonicalTransformBasis(remote);

    expect(decoded).toEqual(expected);
    expect(decoded).not.toBe(remote);
    expect(Object.isFrozen(decoded)).toBe(true);
    expect(Reflect.set(decoded, 'rotation', 42)).toBe(false);
    remote.rotation = 45;
    remote.skew = 12;
    expect(decoded).toEqual(expected);
  });

  it('validates a changing skew getter before accepting a zero basis', () => {
    let reads = 0;
    const failure = new Error('Skew changed while decoding');
    const remote = {
      rotation: 0,
      get skew() {
        reads += 1;
        if (reads === 2) throw failure;
        return 0;
      },
    };
    expect(() => decodeCanonicalTransformBasis(remote)).toThrow(failure);
    expect(reads).toBe(2);
  });
});
