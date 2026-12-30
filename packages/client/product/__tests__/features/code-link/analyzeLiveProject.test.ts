import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import {
  linkPrefix,
  analyzeLiveProject,
} from '@/features/code-link/application/analyzeLiveProject';
import {
  CONTRACT_PATH,
  DESIGN_PATH,
} from '@/features/code-link/application/savedLink';
import { fakeProject } from './_fakeProject';

describe('analyzeLiveProject', () => {
  it('puts the running project on its own page, ties it to the code and saves the contract in the project', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    const linked = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });

    expect(linked.pageId).toBe(`${linkPrefix('p1')}live`);
    const page = doc.getPage(linked.pageId);
    expect(page?.name).toBe('Pricing — live');
    expect(page!.sceneGraph.getAllNodes().size).toBeGreaterThan(3);
    expect(linked.summary.components).toHaveLength(1);
    expect(linked.contract.tokens.map((t) => t.path).sort()).toEqual([
      'color.accent',
      'color.surface',
      'size.radius',
    ]);
    // the design and the contract live next to the code
    expect(project.files.get(DESIGN_PATH)).toContain(
      `<Page id="${linked.pageId}"`,
    );
    expect(JSON.parse(project.files.get(CONTRACT_PATH)!).nodes).toEqual(
      linked.contract.nodes,
    );
    // one action, one undo step
    expect(doc.undo.peekUndoLabel()).toBe('Analyze running project');
  });

  it('replaces its page when opened again instead of adding another', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    const pages = doc.getPages().length;
    await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    expect(doc.getPages()).toHaveLength(pages);
  });

  it('tells a person who may only view the file before anything is run for it', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    bindWorkspaceEditAuthority(
      doc,
      createWorkspaceEditAuthority({
        authorizationVersion: '1',
        capabilities: { canView: true, canEdit: false },
      }),
    );
    const project = fakeProject();
    const start = vi.spyOn(project, 'start');
    await expect(
      analyzeLiveProject({
        doc,
        projectId: 'p1',
        name: 'Pricing',
        link: project,
      }),
    ).rejects.toThrow('read only');
    expect(start).not.toHaveBeenCalled();
  });
});
