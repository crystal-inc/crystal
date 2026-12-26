import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { CodeProjectLocalInput } from '@repo/api-contracts';
import { applyPatch, diff, fromWorkspace } from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as platform from '@/platform';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useProjectChanges } from '@/features/code-link/core/useProjectChanges';
import type { fakeProject } from './_fakeProject';

/** A device whose helper and hidden pages run `project`. */
export function installDevice(project: ReturnType<typeof fakeProject>) {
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

export async function openFile(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  return doc;
}

export const projectOf = (doc: WorkspaceDoc) =>
  renderHook(() =>
    useProjectChanges({
      workspaceId: doc.id,
      projectId: 'p1',
      name: 'Pricing',
    }),
  ).result;

/** What a designer does on the canvas: gives a token another value. */
export async function setToken(
  doc: WorkspaceDoc,
  path: string,
  source: string,
) {
  const before = fromWorkspace(doc);
  const after = {
    ...before,
    tokenSets: before.tokenSets.map((set) => ({
      ...set,
      tokens: set.tokens.map((t) =>
        t.path === path
          ? { ...t, value: { ...t.value, source } as typeof t.value }
          : t,
      ),
    })),
  };
  await applyPatch(doc, diff(before, after), {
    label: 'Edit token',
    authority: { kind: 'user' },
  });
}
