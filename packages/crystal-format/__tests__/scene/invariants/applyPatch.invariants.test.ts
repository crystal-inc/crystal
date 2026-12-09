import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { diff } from '../../../src/diff/diff';
import { documentEquals } from '../../../src/model/document';
import { applyPatch } from '../../../src/scene/applyPatch';
import { fromWorkspace } from '../../../src/scene/fromWorkspace';
import {
  PROPERTY_TIMEOUT_MS,
  documentArb,
  mutatedDocumentArb,
} from '../../text/invariants/_arbitraries';

let counter = 0;

it.prop([documentArb, documentArb], { numRuns: 40 })(
  'applyPatch(diff) reaches the target from an empty workspace and then from another document',
  async (first, second) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `ap-inv-${counter++}`,
    });
    try {
      const r1 = await applyPatch(doc, diff(fromWorkspace(doc), first), {
        label: 'first',
      });
      expect(r1.rejected).toEqual([]);
      expect(documentEquals(fromWorkspace(doc), first)).toBe(true);
      const r2 = await applyPatch(doc, diff(fromWorkspace(doc), second), {
        label: 'second',
      });
      expect(r2.rejected).toEqual([]);
      expect(documentEquals(fromWorkspace(doc), second)).toBe(true);
    } finally {
      await doc.destroy();
    }
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop(
  [documentArb.chain((a) => fc.tuple(fc.constant(a), mutatedDocumentArb(a)))],
  { numRuns: 120 },
)(
  'applyPatch(diff) reaches a document DERIVED from the current one (shared ids: sets, moves, reorders, retypes, token edits)',
  async ([first, second]) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `ap-inv-${counter++}`,
    });
    try {
      expect(
        (
          await applyPatch(doc, diff(fromWorkspace(doc), first), {
            label: 'first',
          })
        ).rejected,
      ).toEqual([]);
      expect(documentEquals(fromWorkspace(doc), first)).toBe(true);
      expect(
        (
          await applyPatch(doc, diff(fromWorkspace(doc), second), {
            label: 'second',
          })
        ).rejected,
      ).toEqual([]);
      expect(documentEquals(fromWorkspace(doc), second)).toBe(true);
    } finally {
      await doc.destroy();
    }
  },
  PROPERTY_TIMEOUT_MS,
);
