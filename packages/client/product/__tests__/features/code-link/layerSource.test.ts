import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import { attributeSources } from '@/features/code-link/core/useLayerSource';
import { fakeProject } from './_fakeProject';

describe('attributeSources', () => {
  it('says for every attribute of a linked layer which line decides it and how far a change reaches', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    const { contract } = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: fakeProject(),
    });
    const button = Object.keys(contract.nodes).find((id) =>
      id.includes('button'),
    )!;
    const fill = attributeSources(contract, button).find(
      (s) => s.attr === 'fill',
    );
    expect(fill).toMatchObject({
      reach: 'token',
      token: 'color.accent',
      where: 'src/app.js:1',
    });
    // a title's text is decided by its own record in the list: a constant of its own
    const title = Object.keys(contract.nodes).find((id) =>
      id.includes('starter'),
    )!;
    expect(
      attributeSources(contract, title).find((s) => s.attr === 'text'),
    ).toMatchObject({ reach: 'constant', raw: 'Starter' });
  });
});
