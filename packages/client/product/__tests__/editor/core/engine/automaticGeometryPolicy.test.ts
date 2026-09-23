import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  canCommitAutomaticGeometry,
  suspendAutomaticGeometry,
} from '@/features/editor/core/engine/automaticGeometryPolicy';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';

const docs: WorkspaceDoc[] = [];
const leases: Array<() => void> = [];

afterEach(async () => {
  for (const release of leases.splice(0)) release();
  publishCurrentCanvasEngine(null);
  setCurrentDoc(null);
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

async function mount(documentId: string) {
  const doc = await WorkspaceTesting.open({ workspaceId: documentId });
  docs.push(doc);
  setCurrentDoc(doc);
  const resync = vi.fn();
  publishCurrentCanvasEngine({
    id: documentId,
    resync,
    beginReset: async () => {},
    endReset() {},
    settleApplied: async () => true,
  });
  return { doc, resync };
}

function hold(documentId: string) {
  const release = suspendAutomaticGeometry(documentId);
  leases.push(release);
  return release;
}

it('resumes a document only after its final application owner releases, exactly once', async () => {
  const { doc, resync } = await mount('document-1');
  const first = hold(doc.id);
  const second = hold(doc.id);
  expect(canCommitAutomaticGeometry(doc.id)).toBe(false);
  expect(canCommitAutomaticGeometry('document-2')).toBe(true);
  first();
  first();
  expect(canCommitAutomaticGeometry(doc.id)).toBe(false);
  expect(resync).not.toHaveBeenCalled();
  second();
  second();
  expect(canCommitAutomaticGeometry(doc.id)).toBe(true);
  expect(resync).toHaveBeenCalledOnce();
});

it('retains the document lease across a canvas replacement and wakes only that document', async () => {
  const first = await mount('document-1');
  const release = hold(first.doc.id);
  const second = await mount('document-2');
  expect(canCommitAutomaticGeometry(first.doc.id)).toBe(false);
  expect(canCommitAutomaticGeometry(second.doc.id)).toBe(true);
  release();
  expect(first.resync).not.toHaveBeenCalled();
  expect(second.resync).not.toHaveBeenCalled();
});
