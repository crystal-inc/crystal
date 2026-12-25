import { expect, it, vi } from 'vitest';
import { parse } from '@repo/crystal-format';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  importSourceWebProject,
  type ImportedSourcePage,
} from '@/features/code-link/application/importSourceWebProject';
import { openInDesign } from '@/features/code-link/application/openInDesign';
import {
  readProjectSources,
  type ProjectExecute,
} from '@/features/code-link/application/projectSources';
import {
  decodeLayerLocation,
  pageSourceProject,
  readLayerLocation,
} from '@/features/code-link/application/sourceLocations';

vi.mock('@/features/code-link/application/importSourceWebProject', () => ({
  importSourceWebProject: vi.fn(),
}));

const project = {
  name: 'Storefront',
  projectId: 'store',
  origin: 'attached',
} as const;
const text = '<main>Hello</main>';
const firstId = 'source-index';
function page(pageId: string): ImportedSourcePage {
  const parsed = parse(
    `<Crystal version="1"><Page id="${pageId}" name="Home"><Frame id="${pageId}-main" name="Main" w={100} h={40} /></Page></Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(parsed.diagnostics[0]?.message);
  return {
    pageId,
    title: 'Home',
    document: parsed.doc,
    locations: {
      [`${pageId}-main`]: {
        file: 'index.html',
        line: 1,
        start: 0,
        end: text.length,
      },
    },
  };
}

it('uses only read_sources, keeps existing design edits on reopen, and restores source links after reload', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
    backend: 'yjs',
  });
  const legacy = doc.addPage('Existing live design');
  const execute = vi.fn<ProjectExecute>(async () => ({
    sources: [{ path: 'index.html', text }],
    truncated: true,
  }));
  const input = {
    doc,
    project,
    isCurrent: () => true,
    readSources: () =>
      readProjectSources(
        { workspaceId: doc.id, projectId: project.projectId },
        execute,
      ),
  };
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [page(firstId)],
    diagnostics: ['A runtime expression is unresolved.'],
  });
  const opened = await openInDesign(input);
  expect(execute.mock.calls.map(([, request]) => request.action)).toEqual([
    'read_sources',
  ]);
  expect(opened.diagnostics).toEqual([
    expect.stringContaining('limits'),
    'A runtime expression is unresolved.',
  ]);
  expect(doc.undo.peekUndoLabel()).toBe('Open project in design');
  const nodeId = `${firstId}-main`;
  const layer = decodeLayerLocation(readLayerLocation(doc, nodeId));
  expect(layer).toMatchObject({
    ...project,
    file: 'index.html',
    line: 1,
    start: 0,
    end: text.length,
  });

  const reload = await WorkspaceTesting.openFromUpdate(
    { workspaceId: doc.id },
    doc.captureSnapshot().update,
  );
  expect(pageSourceProject(reload, firstId)).toEqual(project);
  expect(decodeLayerLocation(readLayerLocation(reload, nodeId))).toEqual(layer);
  await reload.destroy();

  await doc.atomic('Rename imported page', () =>
    doc.renamePage(firstId, 'My design'),
  );
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [page(firstId), page('source-about')],
    diagnostics: [],
  });
  const again = await openInDesign(input);
  expect(again.pages.map((p) => p.title)).toEqual(['My design', 'Home']);
  expect(doc.getPage(legacy)?.name).toBe('Existing live design');
  expect(doc.getPage(firstId)?.name).toBe('My design');
  expect(doc.getPage('source-about')?.sceneGraph.getRootIds()).toEqual([
    'source-about-main',
  ]);
  await doc.undo.undo();
  expect(doc.getPage('source-about')).toBeUndefined();
  expect(readLayerLocation(doc, 'source-about-main')).toBe('');
  expect(doc.getPage(firstId)?.name).toBe('My design');
  await doc.destroy();
});

it('refuses to place pages after the requesting document is no longer current', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const before = doc.getPages().length;
  let current = true;
  const readSources = async () => {
    current = false;
    return { sources: new Map([['index.html', text]]), truncated: false };
  };
  await expect(
    openInDesign({ doc, project, readSources, isCurrent: () => current }),
  ).rejects.toThrow('active document changed');
  expect(doc.getPages()).toHaveLength(before);
  await doc.destroy();
});

it('refreshes a source screen, asks before replacing an edited page and fences a later edit during confirmation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const input = {
    doc,
    project,
    isCurrent: () => true,
    readSources: async () => ({
      sources: new Map([['index.html', text]]),
      truncated: false,
    }),
  };
  const home = page(firstId);
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [home],
    diagnostics: [],
  });
  await openInDesign(input);
  const changed = {
    ...home,
    document: {
      ...home.document,
      pages: [{ id: firstId, name: 'Updated from source' }],
    },
  };
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [changed],
    diagnostics: [],
  });
  const confirm = vi.fn(async () => false);
  await openInDesign({ ...input, confirmRefresh: confirm });
  expect(doc.getPage(firstId)?.name).toBe('Updated from source');
  expect(confirm).not.toHaveBeenCalled();

  await doc.atomic('Rename', () => doc.renamePage(firstId, 'My edits'));
  await openInDesign({ ...input, confirmRefresh: confirm });
  expect(confirm).toHaveBeenCalledWith(['My edits']);
  expect(doc.getPage(firstId)?.name).toBe('My edits');
  await expect(
    openInDesign({
      ...input,
      confirmRefresh: async () => {
        await doc.atomic('Rename again', () =>
          doc.renamePage(firstId, 'Later edits'),
        );
        return true;
      },
    }),
  ).rejects.toThrow('changed while refreshing');
  expect(doc.getPage(firstId)?.name).toBe('Later edits');

  await openInDesign({ ...input, confirmRefresh: async () => true });
  expect(doc.getPage(firstId)?.name).toBe('Updated from source');
  await doc.undo.undo();
  expect(doc.getPage(firstId)?.name).toBe('Later edits');
  await doc.destroy();
});

it('asks before substituting a reselected same-name browser folder even when its pages have no canvas edits', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const input = {
    doc,
    project: { ...project, origin: 'folder' } as const,
    isCurrent: () => true,
    readSources: async () => ({
      sources: new Map([['index.html', text]]),
      truncated: false,
    }),
  };
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [page(firstId)],
    diagnostics: [],
  });
  await openInDesign(input);
  const next = page(firstId);
  vi.mocked(importSourceWebProject).mockResolvedValue({
    pages: [
      {
        ...next,
        document: {
          ...next.document,
          pages: [{ id: firstId, name: 'Other folder' }],
        },
      },
    ],
    diagnostics: [],
  });
  const confirm = vi.fn(async () => false);
  await openInDesign({ ...input, confirmRefresh: confirm });
  expect(confirm).toHaveBeenCalledWith([]);
  expect(doc.getPage(firstId)?.name).toBe('Home');
  await doc.destroy();
});
