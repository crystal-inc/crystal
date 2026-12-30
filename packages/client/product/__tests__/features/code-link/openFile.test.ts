import { afterEach, expect, it, vi } from 'vitest';
import type { CodeProjectLocalInput } from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as platform from '@/platform';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useCodeLinkStore } from '@/features/code-link/core/codeLinkStore';
import { currentOpenFile } from '@/features/code-link/core/openFile';

afterEach(() => {
  setCurrentDoc(null);
  vi.restoreAllMocks();
});

async function openWithProjects() {
  const calls: { workspaceId: string; input: CodeProjectLocalInput }[] = [];
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    localAi: {
      codeProject: async (
        workspaceId: string,
        input: CodeProjectLocalInput,
      ) => {
        calls.push({ workspaceId, input });
        return {};
      },
    },
    browser: { maxCaptureSessions: 2, openFrameSession: vi.fn() },
  } as never);
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  return { doc, calls };
}

it('ends the runs, the private copies and the state of a file the editor leaves', async () => {
  const { doc, calls } = await openWithProjects();
  const file = currentOpenFile(doc.id)!;
  const run = file.startRun('p1');
  run.link();
  file.startRun('p2'); // never reached the project: nothing to stop
  useCodeLinkStore.getState().update(`${doc.id}/p1`, { work: 'checking' });
  useCodeLinkStore.getState().update('another-file/p1', { step: 'kept' });

  const next = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
  setCurrentDoc(next);
  expect(run.signal.aborted).toBe(true);
  expect(calls).toEqual([
    {
      workspaceId: doc.id,
      input: { action: 'stop_link_preview', projectId: 'p1' },
    },
  ]);
  expect(Object.keys(useCodeLinkStore.getState().links)).toEqual([
    'another-file/p1',
  ]);
  expect(currentOpenFile(doc.id)).toBeNull();
  // and the file that is open now has a hold of its own
  expect(currentOpenFile(next.id)!.signal.aborted).toBe(false);
});

it('cancels one project’s run and keeps its copy and the others', async () => {
  const { doc, calls } = await openWithProjects();
  const file = currentOpenFile(doc.id)!;
  const run = file.startRun('p1');
  run.link();
  const other = file.startRun('p2');
  file.cancelRun('p1');
  expect(run.signal.aborted).toBe(true);
  expect(other.signal.aborted).toBe(false);
  expect(file.signal.aborted).toBe(false);
  expect(calls).toEqual([]);
});
