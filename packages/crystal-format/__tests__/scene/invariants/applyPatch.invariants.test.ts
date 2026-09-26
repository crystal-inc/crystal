import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { diff } from '../../../src/diff/diff';
import { documentEquals } from '../../../src/model/document';
import { applyPatch } from '../../../src/scene/applyPatch';
import { fromWorkspace } from '../../../src/scene/fromWorkspace';
import { documentArb } from '../../text/invariants/_arbitraries';

let counter = 0;

it.prop([documentArb, documentArb], { numRuns: 40 })('applyPatch(diff) reaches the target from an empty workspace and then from another document', async (first, second) => {
  const doc = await WorkspaceTesting.open({ workspaceId: `ap-inv-${counter++}` });
  try {
    const r1 = await applyPatch(doc, diff(fromWorkspace(doc), first), { label: 'first' });
    expect(r1.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), first)).toBe(true);
    const r2 = await applyPatch(doc, diff(fromWorkspace(doc), second), { label: 'second' });
    expect(r2.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), second)).toBe(true);
  } finally {
    await doc.destroy();
  }
});
