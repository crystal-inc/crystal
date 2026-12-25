import { describe, expect, it, vi } from 'vitest';
import {
  applyPatch,
  diff,
  fromWorkspace,
  withNode,
} from '@repo/crystal-format';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import {
  isVariantOf,
  makeLive,
  variantIds,
} from '@/features/code-link/application/makeLive';
import { compareProject } from '@/features/code-link/application/compareProject';
import { readContract } from '@/features/code-link/application/savedLink';
import { fakeProject } from './_fakeProject';

describe('variants and Make live', () => {
  it.each([
    ['the component’s own card', 'Starter'],
    ['a card that is only an instance of it', 'Studio'],
  ])(
    'turns a variant of the linked page into the code, and the linked page follows it: %s',
    async (_, plan) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `code-link-${crypto.randomUUID()}`,
      });
      const project = fakeProject();
      const opened = await analyzeLiveProject({
        doc,
        projectId: 'p1',
        name: 'Pricing',
        link: project,
      });
      const linked = doc.getPage(opened.pageId)!.sceneGraph;

      // the designer works on a copy of the page
      const variantId = doc.duplicatePage(
        opened.pageId,
        'Pricing — renamed plan',
      );
      const variant = doc.getPage(variantId)!.sceneGraph;
      expect(isVariantOf(doc, opened.pageId, variantId)).toBe(true);
      const pairs = variantIds(linked, variant);
      // a plan card is an instance; its name is the instance's own property
      const before = fromWorkspace(doc);
      const card = [...before.nodes.values()].find(
        (n) =>
          n.pageId === opened.pageId &&
          (n.attrs.props as { name?: string } | undefined)?.name === plan,
      )!;
      expect(pairs.has(card.id)).toBe(true);
      const node = before.nodes.get(pairs.get(card.id)!)!;
      const after = withNode(before, {
        ...node,
        attrs: { ...node.attrs, props: { name: 'Solo' } },
      });
      await applyPatch(doc, diff(before, after), {
        label: 'Rename plan',
        authority: { kind: 'user' },
      });

      const outcome = await makeLive(
        doc,
        project,
        (await readContract(project))!,
        variantId,
      );
      expect(outcome.plan.conflicts).toEqual([]);
      // the code is the variant now
      expect(project.files.get('src/app.js')).toContain("'Solo'");
      // the linked page followed, the variant stays, and everything agrees
      expect(fromWorkspace(doc).nodes.get(card.id)?.attrs.props).toEqual({
        name: 'Solo',
      });
      expect(doc.getPage(variantId)).toBeDefined();
      const saved = await readContract(project);
      expect(saved?.link?.pageId).toBe(opened.pageId);
      expect(
        (await compareProject(doc, project, saved!)).report.violations,
      ).toEqual([]);
    },
  );

  it('writes nothing while the code changed the same value as the variant', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    const opened = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    const variantId = doc.duplicatePage(opened.pageId, 'Pricing, renamed');
    const before = fromWorkspace(doc);
    const cards = [...before.nodes.values()].filter(
      (n) =>
        n.pageId === variantId &&
        ['Starter', 'Studio'].includes(
          (n.attrs.props as { name?: string } | undefined)?.name ?? '',
        ),
    );
    expect(cards).toHaveLength(2);
    const after = cards.reduce(
      (d, card, i) =>
        withNode(d, {
          ...card,
          attrs: { ...card.attrs, props: { name: ['Solo', 'Team'][i] } },
        }),
      before,
    );
    await applyPatch(doc, diff(before, after), {
      label: 'Rename plans',
      authority: { kind: 'user' },
    });
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace("'Starter'", "'Basic'"),
    );
    const code = project.files.get('src/app.js');

    const outcome = await makeLive(
      doc,
      project,
      (await readContract(project))!,
      variantId,
    );
    expect(outcome.plan.conflicts).toHaveLength(1);
    expect(project.files.get('src/app.js')).toBe(code);
  });

  it('leaves the project linked to its page when it stops after the code was written', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const project = fakeProject();
    const opened = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    const variantId = doc.duplicatePage(opened.pageId, 'Pricing, renamed');
    const before = fromWorkspace(doc);
    const card = [...before.nodes.values()].find(
      (n) =>
        n.pageId === variantId &&
        (n.attrs.props as { name?: string } | undefined)?.name === 'Studio',
    )!;
    await applyPatch(
      doc,
      diff(
        before,
        withNode(before, {
          ...card,
          attrs: { ...card.attrs, props: { name: 'Solo' } },
        }),
      ),
      { label: 'Rename plan', authority: { kind: 'user' } },
    );
    const contract = (await readContract(project))!;
    const patches = vi
      .spyOn(doc, 'atomic')
      .mockRejectedValue(new Error('The file was left.'));

    // the canvas follows only after the code was written
    await expect(makeLive(doc, project, contract, variantId)).rejects.toThrow(
      'The file was left.',
    );
    patches.mockRestore();
    expect(project.files.get('src/app.js')).toContain("'Solo'");
    const saved = (await readContract(project))!;
    expect(saved.link?.pageId).toBe(opened.pageId);
    // and what is left to do reads as the code being ahead
    const { report } = await compareProject(doc, project, saved);
    expect(report.violations.map((v) => v.verdict)).toEqual(['code-ahead']);
  });
});
