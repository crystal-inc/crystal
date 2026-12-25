import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import { connectToPage } from '@/features/code-link/application/connectToPage';
import { compareProject } from '@/features/code-link/application/projectChanges';
import { readContract } from '@/features/code-link/application/savedLink';
import { fakeProject } from './_fakeProject';

/** The project keeps no design of its own, so there is nothing to ask. */
const never = () => Promise.reject(new Error('Nothing would be replaced.'));

describe('connect a project to a page that came first', () => {
  it('asks for what the project misses, then binds the page as it is and agrees', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    // a page of the file: the design that came first
    const { pageId } = await analyzeLiveProject({
      doc,
      projectId: 'origin',
      name: 'Pricing',
      link: fakeProject(),
    });
    const before = JSON.stringify([
      ...doc.getPage(pageId)!.sceneGraph.getAllNodes().values(),
    ]);

    // a new project, written in another accent
    const project = fakeProject();
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace('#5b3df5', '#1c7ed6'),
    );
    const missing = await connectToPage({
      doc,
      pageId,
      projectId: 'p2',
      projectName: 'Pricing site',
      link: project,
      confirmReplace: never,
    });
    expect(missing.kind).toBe('missing');
    if (missing.kind !== 'missing') return;
    expect(
      missing.match.unmet.some(
        (u) => u.design === '#5b3df5' && u.code === '#1c7ed6',
      ),
    ).toBe(true);
    expect(missing.brief).toContain('Pricing site');
    expect(missing.brief).toContain('Fix exactly these');
    expect(await readContract(project)).toBeNull();

    // the code now shows the page
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace('#1c7ed6', '#5b3df5'),
    );
    const connected = await connectToPage({
      doc,
      pageId,
      projectId: 'p2',
      projectName: 'Pricing site',
      link: project,
      confirmReplace: never,
    });
    expect(connected.kind).toBe('connected');
    if (connected.kind !== 'connected') return;
    const contract = await readContract(project);
    expect(contract?.link).toEqual({ pageId, projectId: 'p2' });
    expect(contract?.bindings.length).toBeGreaterThan(0);
    // the page itself was not touched, and the canvas and the code agree on it
    expect(
      JSON.stringify([
        ...doc.getPage(pageId)!.sceneGraph.getAllNodes().values(),
      ]),
    ).toBe(before);
    expect(
      (await compareProject(doc, project, contract!)).report.violations,
    ).toEqual([]);
  });
});
