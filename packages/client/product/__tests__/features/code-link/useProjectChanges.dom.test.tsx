import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProjectLocalInput } from '@repo/api-contracts';
import { applyPatch, diff, fromWorkspace } from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as platform from '@/platform';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useProjectChanges } from '@/features/code-link/core/useProjectChanges';
import { fakeProject } from './_fakeProject';

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  vi.restoreAllMocks();
});

/** A device whose helper and hidden pages run `project`. */
function installDevice(project: ReturnType<typeof fakeProject>) {
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: {
      async codeProject(_workspaceId: string, input: CodeProjectLocalInput) {
        switch (input.action) {
          case 'read_sources': {
            const { sources, truncated } = await project.readSources();
            return {
              sources: [...sources].map(([path, text]) => ({ path, text })),
              truncated,
            };
          }
          case 'write_sources':
            return project.writeSources(input.files);
          case 'start_link_preview': {
            const files = new Map(input.files?.map((f) => [f.path, f.text]));
            return {
              link: { phase: 'ready', url: await project.start(files) },
            };
          }
          default:
            return {};
        }
      },
    } as never,
    browser: {
      ...host.browser,
      maxCaptureSessions: 2,
      openFrameSession: async (request: {
        url: string;
        pageScript?: string;
      }) => ({
        ok: true,
        session: {
          evaluate: () =>
            project.capture(request.url, request.pageScript ?? ''),
          close: async () => {},
        },
      }),
    } as never,
  });
}

async function openFile(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  return doc;
}

const projectOf = (doc: WorkspaceDoc) =>
  renderHook(() =>
    useProjectChanges({
      workspaceId: doc.id,
      projectId: 'p1',
      name: 'Pricing',
    }),
  ).result;

/** The designer and a developer give the accent, which paints two buttons, different colours. */
async function accentConflict() {
  const project = fakeProject();
  installDevice(project);
  const doc = await openFile();
  const hook = projectOf(doc);
  await act(() => hook.current.check());
  const before = fromWorkspace(doc);
  const after = {
    ...before,
    tokenSets: before.tokenSets.map((set) => ({
      ...set,
      tokens: set.tokens.map((t) =>
        t.path === 'color.accent'
          ? { ...t, value: { ...t.value, source: '#e8590c' } as typeof t.value }
          : t,
      ),
    })),
  };
  await applyPatch(doc, diff(before, after), {
    label: 'Edit token',
    authority: { kind: 'user' },
  });
  const code = () => project.files.get('src/app.js')!;
  project.files.set('src/app.js', code().replace('#5b3df5', '#1c7ed6'));
  await act(() => hook.current.check());
  const conflicts = hook.current.changes!.report.violations;
  expect(conflicts.map((c) => c.verdict)).toEqual(['conflict', 'conflict']);
  return { hook, conflicts, code, project, doc };
}

describe('settling a conflict on a constant two layers share', () => {
  it('waits for the second layer, showing the first as work for an agent, then writes the constant', async () => {
    const { hook, conflicts, code } = await accentConflict();
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    expect(code()).toContain('#1c7ed6');
    expect(hook.current.agentTasks.map((t) => t.node)).toEqual([
      conflicts[0]!.node,
    ]);

    await act(() => hook.current.resolve(conflicts[1]!, 'design'));
    expect(code()).toContain('#e8590c');
    expect(hook.current.agentTasks).toEqual([]);
    expect(hook.current.changes!.report.violations).toEqual([]);
  });

  it('forgets a decision for the design when the person then keeps the code', async () => {
    const { hook, conflicts, code } = await accentConflict();
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    await act(() => hook.current.resolve(conflicts[0]!, 'code'));
    expect(code()).toContain('#1c7ed6');
    expect(hook.current.agentTasks).toEqual([]);
    expect(hook.current.keptDesign).toEqual([]);
  });
});

it('offers to connect the project here when its linked page is in another file', async () => {
  const { project } = await accentConflict();
  const other = projectOf(await openFile());
  await act(() => other.current.check());
  expect(other.current.error).toContain('not in this file');
  expect(other.current.contract).toBeNull();
  expect(project.files.has('.crystal/contract.json')).toBe(true);
});

it('returns to rest without an error when a run is cancelled', async () => {
  const project = fakeProject();
  installDevice(project);
  let refuse = (_error: Error) => {};
  const start = vi
    .spyOn(project, 'start')
    .mockReturnValue(new Promise((_, reject) => (refuse = reject)));
  const hook = projectOf(await openFile());
  await act(async () => {
    const checking = hook.current.check();
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    hook.current.cancel();
    refuse(new Error('The helper stopped the copy.'));
    await checking;
  });
  expect(start).toHaveBeenCalledOnce();
  expect(hook.current.work).toBeNull();
  expect(hook.current.error).toBeNull();
  expect(project.files.has('.crystal/contract.json')).toBe(false);
});
