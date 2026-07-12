import { describe, expectTypeOf, it } from 'vitest';
import { createHeadlessDocument, type HeadlessDocument } from '@repo/engine/headless';

describe('HeadlessDocument type', () => {
  it('exposes readonly adapters and disposal status', () => {
    expectTypeOf(createHeadlessDocument()).toEqualTypeOf<HeadlessDocument>();

    const assertReadonly = (
      document: HeadlessDocument,
      graph: HeadlessDocument['graph'],
      variables: HeadlessDocument['variables'],
    ) => {
      // @ts-expect-error HeadlessDocument owns its graph adapter.
      document.graph = graph;
      // @ts-expect-error HeadlessDocument owns its variable adapter.
      document.variables = variables;
      // @ts-expect-error Disposal status is controlled by dispose().
      document.disposed = false;
    };

    expectTypeOf(assertReadonly).toBeFunction();
  });
});
