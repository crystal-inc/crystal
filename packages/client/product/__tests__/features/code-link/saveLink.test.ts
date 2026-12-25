import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import {
  CONTRACT_PATH,
  DESIGN_PATH,
} from '@/features/code-link/application/savedLink';
import { connectToPage } from '@/features/code-link/application/connectToPage';
import { fakeProject } from './_fakeProject';

const OWN = 'the design this project came with';

const openDoc = () =>
  WorkspaceTesting.open({ workspaceId: `code-link-${crypto.randomUUID()}` });

const analyze = (doc: WorkspaceDoc, link: ReturnType<typeof fakeProject>) =>
  analyzeLiveProject({ doc, projectId: 'p1', name: 'Pricing', link });

describe('a design the project already keeps', () => {
  it('is not replaced by analyzing the project, and nothing is run or placed for it', async () => {
    const doc = await openDoc();
    const project = fakeProject();
    project.files.set(DESIGN_PATH, OWN);
    const start = vi.spyOn(project, 'start');
    const pages = doc.getPages().length;

    await expect(analyze(doc, project)).rejects.toThrow('already has a design');
    expect(project.files.get(DESIGN_PATH)).toBe(OWN);
    expect(project.files.has(CONTRACT_PATH)).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(doc.getPages()).toHaveLength(pages);
  });

  it('is not replaced when it was saved while the project was analyzed', async () => {
    const doc = await openDoc();
    const project = fakeProject();
    const capture = project.capture.bind(project);
    vi.spyOn(project, 'capture').mockImplementation(async (url, script) => {
      project.files.set(DESIGN_PATH, OWN);
      return capture(url, script);
    });
    const pages = doc.getPages().length;

    await expect(analyze(doc, project)).rejects.toThrow('already has a design');
    expect(project.files.get(DESIGN_PATH)).toBe(OWN);
    expect(project.files.has(CONTRACT_PATH)).toBe(false);
    expect(doc.getPages()).toHaveLength(pages);
  });

  it.each([
    ['is kept, with no link to the page, when the person says no', false],
    ['is replaced by the connected page only when the person agrees', true],
  ])('%s', async (_, agreed) => {
    const doc = await openDoc();
    const { pageId } = await analyze(doc, fakeProject());
    const project = fakeProject();
    project.files.set(DESIGN_PATH, OWN);
    const confirmReplace = vi.fn(async () => agreed);

    const outcome = await connectToPage({
      doc,
      pageId,
      projectId: 'p2',
      projectName: 'Pricing site',
      link: project,
      confirmReplace,
    });
    expect(confirmReplace).toHaveBeenCalledOnce();
    expect(outcome.kind).toBe(agreed ? 'connected' : 'declined');
    expect(project.files.get(DESIGN_PATH) === OWN).toBe(!agreed);
    expect(project.files.has(CONTRACT_PATH)).toBe(agreed);
  });
});

describe('a link of a version this one cannot read', () => {
  const OLD = '{"version":1,"link":{"pageId":"any"}}';

  it('is not replaced by analyzing the project again', async () => {
    const project = fakeProject();
    project.files.set(DESIGN_PATH, OWN);
    project.files.set(CONTRACT_PATH, OLD);
    await expect(analyze(await openDoc(), project)).rejects.toThrow(
      'already has a design',
    );
    expect(project.files.get(CONTRACT_PATH)).toBe(OLD);
  });

  it.each([false, true])(
    'is made again only when the person agrees: %s',
    async (agreed) => {
      const doc = await openDoc();
      const { pageId } = await analyze(doc, fakeProject());
      const project = fakeProject();
      project.files.set(DESIGN_PATH, OWN);
      project.files.set(CONTRACT_PATH, OLD);
      const confirmReplace = vi.fn(async () => agreed);
      await connectToPage({
        doc,
        pageId,
        projectId: 'p2',
        projectName: 'Pricing site',
        link: project,
        confirmReplace,
      });
      expect(confirmReplace).toHaveBeenCalledOnce();
      expect(project.files.get(CONTRACT_PATH) === OLD).toBe(!agreed);
    },
  );
});

it('does not report a link whose files the project refused', async () => {
  const doc = await openDoc();
  const { pageId } = await analyze(doc, fakeProject());
  const project = fakeProject();
  vi.spyOn(project, 'writeSources').mockImplementation(async (edits) => ({
    written: [],
    stale: edits.map(({ path }) => path),
  }));
  await expect(
    connectToPage({
      doc,
      pageId,
      projectId: 'p2',
      projectName: 'Pricing site',
      link: project,
      confirmReplace: async () => true,
    }),
  ).rejects.toThrow('the link was not saved');
});
