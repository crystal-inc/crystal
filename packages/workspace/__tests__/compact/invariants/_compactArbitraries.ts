import fc from 'fast-check';
import type { Action, Edit } from './_compactWorlds';

const ref = fc.nat({ max: 40 });
const optionalIndex = fc.option(fc.nat({ max: 4 }), { nil: null });

const addEdit = fc.record({
  kind: fc.constant('add' as const),
  id: fc.integer({ min: 0, max: 30 }).map(String),
  type: fc.constantFrom('rect' as const, 'frame' as const, 'text' as const),
  parent: fc.option(ref, { nil: null }),
  index: optionalIndex,
  fill: fc.boolean(),
});

const leafEdit: fc.Arbitrary<Edit> = fc.oneof(
  {
    arbitrary: fc.record({
      kind: fc.constant('add' as const),
      id: fc.integer({ min: 0, max: 30 }).map(String),
      type: fc.constantFrom('rect' as const, 'frame' as const, 'text' as const),
      parent: fc.option(ref, { nil: null }),
      index: optionalIndex,
      fill: fc.boolean(),
    }),
    weight: 10,
  },
  {
    arbitrary: fc.record({ kind: fc.constant('remove' as const), target: ref }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeLeaf' as const),
      target: ref,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('move' as const),
      target: ref,
      parent: fc.option(ref, { nil: null }),
      index: optionalIndex,
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('reorder' as const),
      parent: fc.option(ref, { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('position' as const),
      target: ref,
      x: fc.integer({ min: -50, max: 50 }),
      y: fc.option(fc.integer({ min: -50, max: 50 }), { nil: null }),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('size' as const),
      target: ref,
      width: fc.integer({ min: 1, max: 300 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('rotate' as const),
      target: ref,
      rotation: fc.integer({ min: -90, max: 90 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('opacity' as const),
      target: ref,
      value: fc.constantFrom(0, 0.25, 0.5, 1),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('visible' as const),
      target: ref,
      value: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('rename' as const),
      target: ref,
      name: fc.constantFrom('a', 'b', 'c'),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('cornerRadius' as const),
      target: ref,
      value: fc.integer({ min: 0, max: 20 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeCornerRadius' as const),
      target: ref,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('prototype' as const),
      target: ref,
      frame: ref,
      flow: fc.option(fc.constantFrom('Main', 'Onboarding'), { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removePrototype' as const),
      target: ref,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('addFill' as const),
      target: ref,
      color: fc.integer({ min: 0, max: 10 }),
      index: optionalIndex,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('updateFill' as const),
      target: ref,
      opacity: fc.constantFrom(0.1, 0.6),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeFill' as const),
      target: ref,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('replaceFills' as const),
      target: ref,
      color: fc.integer({ min: 0, max: 10 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('clearFillBlend' as const),
      target: ref,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('valueSource' as const),
      target: ref,
      path: fc.option(fc.constantFrom('x.a', 'x.b'), { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('themeOverride' as const),
      target: ref,
      mode: fc.option(fc.constantFrom('m1', 'm2'), { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('componentProperty' as const),
      target: ref,
      defId: fc.constantFrom('d1', 'd2'),
      value: fc.option(fc.constantFrom('v1', 'v2'), { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('text' as const),
      target: ref,
      text: fc.constantFrom('', 'hi', 'hello world'),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('type' as const),
      target: ref,
      chars: fc.constantFrom('x', 'yz'),
      at: fc.nat({ max: 6 }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('bold' as const),
      target: ref,
      bold: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('autoResize' as const),
      target: ref,
      value: fc.constantFrom(
        'auto-both' as const,
        'auto-height' as const,
        'fixed' as const,
      ),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('removeText' as const),
      target: ref,
    }),
    weight: 1,
  },
);

export const edit: fc.Arbitrary<Edit> = fc.oneof(
  { arbitrary: leafEdit, weight: 8 },
  {
    arbitrary: fc.record({
      kind: fc.constant('batch' as const),
      edits: fc.array(leafEdit, { minLength: 1, maxLength: 4 }),
    }),
    weight: 2,
  },
);

/** Remote peers only add, place and edit their own nodes (never remove or
 * move one under a node the local peer may delete). */
const remoteEdit: fc.Arbitrary<Edit> = leafEdit.filter((e) =>
  [
    'add',
    'position',
    'opacity',
    'rename',
    'addFill',
    'updateFill',
    'text',
    'type',
    'bold',
    'cornerRadius',
    'prototype',
  ].includes(e.kind),
);

export const action: fc.Arbitrary<Action> = fc.oneof(
  {
    arbitrary: fc.record({ kind: fc.constant('local' as const), edit }),
    weight: 10,
  },
  {
    arbitrary: fc.record({ kind: fc.constant('burst' as const), edit }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant('remote' as const),
      edit: remoteEdit,
    }),
    weight: 3,
  },
  { arbitrary: fc.constant({ kind: 'undo' as const }), weight: 3 },
  { arbitrary: fc.constant({ kind: 'redo' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'sync' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'deliverRemote' as const }), weight: 1 },
);

/** A scenario: a few nodes on each peer, then a random action sequence. */
export const scenario: fc.Arbitrary<Action[]> = fc
  .tuple(
    fc.array(
      addEdit.map((edit) => ({ kind: 'local' as const, edit }) as Action),
      { minLength: 2, maxLength: 8 },
    ),
    fc.array(
      addEdit.map((edit) => ({ kind: 'remote' as const, edit }) as Action),
      { maxLength: 3 },
    ),
    fc.array(action, { minLength: 5, maxLength: 40 }),
  )
  .map(([local, remote, rest]) => [
    ...local,
    ...remote,
    { kind: 'sync' } as Action,
    ...rest,
  ]);
