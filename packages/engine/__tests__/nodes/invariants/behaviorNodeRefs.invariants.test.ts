import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { createNode } from '../../../src/nodes/factory';
import {
  rewriteDuplicateNodeReferences,
  type DuplicateIdentityMaps,
} from '../../../src/nodes/duplicateNodeReferences';

describe('declared behavior reference invariants', () => {
  it.prop([fc.array(fc.boolean(), { maxLength: 32 })], { numRuns: 100 })(
    'only declared targets inside the structural map change, regardless of opaque JavaScript',
    (inside) => {
      const structuralNodeIds = new Map(
        inside.flatMap((copied, i) =>
          copied ? [[`source-${i}`, `copy-${i}`] as const] : [],
        ),
      );
      const nodeRefs = Object.fromEntries(
        inside.map((_, i) => [`control${i}`, `source-${i}`]),
      );
      const js = `const opaque = ${JSON.stringify(nodeRefs)};`;
      const source = createNode('rect', {
        behavior: {
          entries: [
            {
              id: 'entry',
              kind: 'load',
              title: '',
              enabled: true,
              js,
              nodeRefs,
            },
          ],
        },
      });
      const maps: DuplicateIdentityMaps = {
        structuralNodeIds,
        componentSetIds: new Map(),
        componentPropertyTypes: new Map(),
        componentLayerIds: new Map(),
        unscopedComponentLayerIds: new Map(),
      };
      const result = rewriteDuplicateNodeReferences(source, maps);
      expect(result.components.behavior!.entries[0]!.nodeRefs).toEqual(
        Object.fromEntries(
          inside.map((copied, i) => [
            `control${i}`,
            copied ? `copy-${i}` : `source-${i}`,
          ]),
        ),
      );
      expect(result.components.behavior!.entries[0]!.js).toBe(js);
      expect(source.components.behavior!.entries[0]!.nodeRefs).toEqual(
        nodeRefs,
      );
      if (!inside.some(Boolean)) expect(result).toBe(source);
    },
  );
});
