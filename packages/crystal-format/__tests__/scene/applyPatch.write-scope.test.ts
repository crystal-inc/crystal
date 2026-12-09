import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const node = (
  id: string,
  pageId: string,
  parentId: string | null,
  type: CrystalNode['type'] = 'frame',
): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 100, h: 100 },
  text: null,
});
const scoped = { kind: 'agent', scopeRootId: 'variant-a' } as const;

async function seeded(name: string): Promise<string> {
  doc = await WorkspaceTesting.open({ workspaceId: name });
  const page = doc.getPages()[0]!.id;
  const seed = await applyPatch(
    doc,
    [
      {
        op: 'tokenSet',
        action: 'add',
        set: { id: 'core', name: 'Core', status: 'enabled', tokens: [] },
        index: 0,
      },
      { op: 'add', node: node('variant-a', page, null), index: 0 },
      { op: 'add', node: node('variant-b', page, null), index: 1 },
      { op: 'add', node: node('card', page, 'variant-a', 'rect'), index: 0 },
    ],
    { label: 'Seed' },
  );
  expect(seed.rejected).toEqual([]);
  return page;
}

describe('applyPatch agent write scope', () => {
  it('authorizes cross-frame descendants and protects all assigned roots', async () => {
    const page = await seeded('multi-scope');
    const result = await applyPatch(
      doc,
      [
        {
          op: 'set',
          id: 'variant-a',
          attrs: { name: 'Calm', w: 240 },
          unset: [],
        },
        {
          op: 'set',
          id: 'variant-b',
          attrs: { name: 'Bold', h: 300 },
          unset: [],
        },
        {
          op: 'move',
          id: 'card',
          pageId: page,
          parentId: 'variant-b',
          index: 0,
        },
        { op: 'set', id: 'card', attrs: { x: 42 }, unset: [] },
        { op: 'remove', id: 'variant-a' },
        { op: 'set', id: 'variant-b', attrs: { x: 999 }, unset: [] },
        {
          op: 'move',
          id: 'variant-b',
          pageId: page,
          parentId: 'variant-a',
          index: 0,
        },
        { op: 'tokenSet', action: 'update', id: 'core', name: 'Unauthorized' },
      ],
      {
        label: 'Agent',
        authority: { kind: 'agent', scopeRootIds: ['variant-a', 'variant-b'] },
      },
    );
    expect(result.applied).toBe(4);
    expect(result.rejected.map((rejection) => rejection.reason)).toEqual(
      Array(4).fill('outside-scope'),
    );
    const after = fromWorkspace(doc);
    expect(after.nodes.get('variant-a')?.attrs).toMatchObject({
      name: 'Calm',
      w: 240,
    });
    expect(after.nodes.get('variant-b')?.attrs).toMatchObject({
      name: 'Bold',
      h: 300,
      x: 0,
    });
    expect(after.nodes.get('card')).toMatchObject({
      parentId: 'variant-b',
      attrs: { x: 42 },
    });
    expect(doc.tokenStore.getSet('core')?.name).toBe('Core');
  });

  it('keeps the target position parent-owned while allowing a resize and descendant movement', async () => {
    await seeded('scope-position');
    const result = await applyPatch(
      doc,
      [
        { op: 'set', id: 'variant-a', attrs: { x: 600 }, unset: [] },
        { op: 'set', id: 'variant-a', attrs: { w: 1200 }, unset: [] },
        { op: 'set', id: 'card', attrs: { x: 40 }, unset: [] },
      ],
      { label: 'Agent', authority: scoped },
    );
    expect(
      result.rejected.map((rejection) => [rejection.reason, rejection.id]),
    ).toEqual([['outside-scope', 'variant-a']]);
    const after = fromWorkspace(doc);
    expect(after.nodes.get('variant-a')?.attrs.x).toBe(0);
    expect(after.nodes.get('variant-a')?.attrs.w).toBe(1200);
    expect(after.nodes.get('card')?.attrs.x).toBe(40);
  });

  it('applies safe ops and refuses outside ops, including a token rename pre-pass', async () => {
    const page = await seeded('scope-1');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('title', page, 'variant-a', 'rect'), index: 1 },
        { op: 'set', id: 'variant-a', attrs: { h: 640 }, unset: [] },
        { op: 'set', id: 'variant-b', attrs: { h: 640 }, unset: [] },
        { op: 'remove', id: 'variant-a' },
        { op: 'page', action: 'add', id: 'p2', name: 'Two', index: 1 },
        { op: 'tokenSet', action: 'update', id: 'core', name: 'Renamed' },
      ],
      { label: 'Agent', authority: scoped },
    );
    expect(result.applied).toBe(2);
    expect(
      result.rejected.map((rejection) => [rejection.reason, rejection.id]),
    ).toEqual([
      ['outside-scope', 'variant-b'],
      ['outside-scope', 'variant-a'],
      ['outside-scope', 'p2'],
      ['outside-scope', 'core'],
    ]);
    const after = fromWorkspace(doc);
    expect(after.nodes.get('title')?.parentId).toBe('variant-a');
    expect(after.nodes.get('variant-a')?.attrs.h).toBe(640);
    expect(after.nodes.get('variant-b')?.attrs.h).toBe(100);
    expect(after.pages).toHaveLength(1);
    expect(doc.tokenStore.getSet('core')?.name).toBe('Core');
  });

  it('checks live parents when a user moves a node between agent read and write', async () => {
    const page = await seeded('scope-2');
    await applyPatch(
      doc,
      [
        {
          op: 'move',
          id: 'card',
          pageId: page,
          parentId: 'variant-b',
          index: 0,
        },
      ],
      { label: 'User move' },
    );
    const result = await applyPatch(
      doc,
      [
        { op: 'set', id: 'card', attrs: { x: 40 }, unset: [] },
        { op: 'set', id: 'variant-a', attrs: { name: 'Calm' }, unset: [] },
      ],
      { label: 'Agent', authority: scoped },
    );
    expect(
      result.rejected.map((rejection) => [rejection.reason, rejection.id]),
    ).toEqual([['outside-scope', 'card']]);
    expect(fromWorkspace(doc).nodes.get('card')?.attrs.x).toBe(0);
    expect(fromWorkspace(doc).nodes.get('variant-a')?.attrs.name).toBe('Calm');
  });

  it('accepts an add below a node added earlier in the same patch', async () => {
    const page = await seeded('scope-3');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('stack', page, 'variant-a'), index: 1 },
        { op: 'add', node: node('label', page, 'stack', 'rect'), index: 0 },
      ],
      { label: 'Agent', authority: scoped },
    );
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).nodes.get('label')?.parentId).toBe('stack');
  });

  it('leaves an unscoped agent unrestricted', async () => {
    await seeded('scope-4');
    const result = await applyPatch(
      doc,
      [{ op: 'set', id: 'variant-b', attrs: { h: 300 }, unset: [] }],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
  });
});
