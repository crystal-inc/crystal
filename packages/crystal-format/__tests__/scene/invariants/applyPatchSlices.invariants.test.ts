import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { diff } from '../../../src/diff/diff';
import { documentEquals } from '../../../src/model/document';
import type { CrystalDocument } from '../../../src/model/types';
import { applyPatch, type ApplyResult } from '../../../src/scene/applyPatch';
import { fromWorkspace } from '../../../src/scene/fromWorkspace';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
  mutatedDocumentArb,
} from '../../text/invariants/_arbitraries';

let counter = 0;

/**
 * Applies `first`, then a patch from `patchBase` to `second` (a base other than
 * the document's own makes collisions and missing parents: rejections), and
 * answers what the document became and what the second apply reported.
 */
async function applyBoth(
  first: CrystalDocument,
  patchBase: (doc: CrystalDocument) => CrystalDocument,
  second: CrystalDocument,
  budgetMs: number | null,
): Promise<{ doc: CrystalDocument; result: ApplyResult; yields: number }> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `ap-slices-${counter++}`,
  });
  let yields = 0;
  const slices =
    budgetMs === null
      ? undefined
      : {
          budgetMs,
          yield: async () => {
            yields += 1;
          },
        };
  try {
    await applyPatch(workspace, diff(fromWorkspace(workspace), first), {
      label: 'first',
      slices,
    });
    const result = await applyPatch(
      workspace,
      diff(patchBase(fromWorkspace(workspace)), second),
      { label: 'second', slices },
    );
    return { doc: fromWorkspace(workspace), result, yields };
  } finally {
    await workspace.destroy();
  }
}

const caseArb = documentArb.chain((first) =>
  fc.tuple(
    fc.constant(first),
    fc.oneof(mutatedDocumentArb(first), documentArb),
    fc.boolean(),
    fc.oneof(fc.constant(0), fc.double({ min: 0, max: 2, noNaN: true })),
  ),
);

it.prop([caseArb], { numRuns: 60 })(
  'a sliced apply writes the same document and reports the same result as an unsliced one',
  async ([first, second, fromEmpty, budgetMs]) => {
    // From an empty base, the second patch re-adds what the document holds: collisions.
    const base = (doc: CrystalDocument) =>
      fromEmpty ? { ...doc, nodes: new Map(), childOrder: new Map() } : doc;
    const whole = await applyBoth(first, base, second, null);
    const sliced = await applyBoth(first, base, second, budgetMs);
    expect(documentEquals(sliced.doc, whole.doc)).toBe(true);
    expect(sliced.result).toEqual(whole.result);
  },
  PROPERTY_TIMEOUT_MS,
);
