import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { diff } from '../../src/diff/diff';
import { applyPatch, type ApplyAuthority } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';

let doc: WorkspaceDoc;
let sequence = 0;
afterEach(async () => {
  await doc?.destroy();
});

const token = (
  setId: string,
  path: string,
  source: string,
): CrystalPatchOp => ({
  op: 'token',
  action: 'set',
  setId,
  token: { path, type: 'spacing', value: { type: 'spacing', source } },
});
const authority = (allowChanges = false): ApplyAuthority => ({
  kind: 'agent',
  scopeRootIds: ['owned'],
  scopeTokenSets: [{ id: 'brand', allowChanges }],
});
const source = (setId: string, path: string) =>
  fromWorkspace(doc)
    .tokenSets.find((set) => set.id === setId)
    ?.tokens.find((item) => item.path === path)?.value;

async function seed(themes = ''): Promise<void> {
  doc = await WorkspaceTesting.open({
    workspaceId: `token-scope-${sequence++}`,
  });
  const parsed = parse(
    `<Crystal version="1"><Tokens id="core" name="Core">space.base: spacing = "8"</Tokens><Tokens id="brand" name="Brand" status="disabled">space.base: spacing = "24"</Tokens>${themes}<Page id="p" name="Page"><Frame id="owned" w={200} h={100} layout="column" gap={8} bind={{"layout:gap":{"source":"{space.base}"}}}/><Frame id="outside" w={200} h={100}/></Page></Crystal>`,
    { mode: 'strict' },
  );
  expect(parsed.diagnostics).toEqual([]);
  expect(
    (
      await applyPatch(doc, diff(fromWorkspace(doc), parsed.doc), {
        label: 'Seed',
      })
    ).rejected,
  ).toEqual([]);
}

describe('authoritative token set grants', () => {
  it('adds new sets and paths to any set while retaining frame boundaries in the same atomic write', async () => {
    await seed();
    const result = await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'new', name: 'New', status: 'enabled', tokens: [] },
          index: 2,
        },
        token('new', 'space.large', '32'),
        token('brand', 'space.small', '4'),
        token('core', 'space.small', '2'),
        { op: 'set', id: 'owned', attrs: { h: 180 }, unset: [] },
        { op: 'set', id: 'outside', attrs: { h: 180 }, unset: [] },
      ],
      {
        label: 'Granted mixed edit',
        authority: { kind: 'agent', scopeRootIds: ['owned'] },
      },
    );
    expect(result.rejected.map((item) => [item.reason, item.id])).toEqual([
      ['outside-scope', 'outside'],
    ]);
    expect(source('new', 'space.large')).toEqual({
      type: 'spacing',
      source: '32',
    });
    expect(source('brand', 'space.small')).toEqual({
      type: 'spacing',
      source: '4',
    });
    expect(source('core', 'space.small')).toEqual({
      type: 'spacing',
      source: '2',
    });
    expect(fromWorkspace(doc).nodes.get('owned')?.attrs.h).toBe(180);
    expect(fromWorkspace(doc).nodes.get('outside')?.attrs.h).toBe(100);
    doc.undo.undo();
    expect(doc.tokenStore.getSet('new')).toBeUndefined();
    expect(source('brand', 'space.small')).toBeUndefined();
    expect(fromWorkspace(doc).nodes.get('owned')?.attrs.h).toBe(100);
    doc.undo.redo();
    expect(source('new', 'space.large')).toEqual({
      type: 'spacing',
      source: '32',
    });
  });

  it('denies replacements, removals, and set metadata under an additive grant', async () => {
    await seed();
    const before = fromWorkspace(doc);
    const result = await applyPatch(
      doc,
      [
        token('brand', 'space.base', '99'),
        { op: 'token', action: 'remove', setId: 'brand', path: 'space.base' },
        {
          op: 'tokenSet',
          action: 'update',
          id: 'brand',
          name: 'Changed',
          status: 'enabled',
        },
        { op: 'tokenSet', action: 'remove', id: 'brand' },
        {
          op: 'tokenSet',
          action: 'add',
          set: {
            id: 'brand',
            name: 'Changed',
            status: 'enabled',
            tokens: [
              {
                path: 'space.base',
                type: 'spacing',
                value: { type: 'spacing', source: '99' },
              },
            ],
          },
          index: 0,
        },
      ],
      { label: 'Deny overwrites', authority: authority() },
    );
    expect(result.rejected.map((item) => item.reason)).toEqual(
      Array(5).fill('outside-scope'),
    );
    expect(fromWorkspace(doc)).toEqual(before);
  });

  it('allows changes only in the granted set and never global token operations', async () => {
    await seed();
    const result = await applyPatch(
      doc,
      [
        token('brand', 'space.base', '40'),
        {
          op: 'tokenSet',
          action: 'update',
          id: 'brand',
          name: 'Brand updated',
          status: 'enabled',
        },
        token('core', 'space.base', '99'),
        { op: 'tokenSet', action: 'reorder', order: ['brand', 'core'] },
        { op: 'themes', groups: [] },
        { op: 'baseFontSize', value: 32 },
        {
          op: 'tokenSet',
          action: 'add',
          set: {
            id: 'brand',
            name: 'Brand updated',
            status: 'enabled',
            tokens: [],
          },
          index: 0,
        },
      ],
      { label: 'Change granted set', authority: authority(true) },
    );
    expect(result.rejected.map((item) => item.reason)).toEqual(
      Array(5).fill('outside-scope'),
    );
    expect(source('brand', 'space.base')).toEqual({
      type: 'spacing',
      source: '40',
    });
    expect(doc.tokenStore.getSet('brand')?.name).toBe('Brand updated');
    expect(doc.tokenStore.getSetOrder()).toEqual(['core', 'brand']);
    expect(source('core', 'space.base')).toEqual({
      type: 'spacing',
      source: '8',
    });
    const removed = await applyPatch(
      doc,
      [
        { op: 'token', action: 'remove', setId: 'brand', path: 'space.base' },
        { op: 'tokenSet', action: 'remove', id: 'brand' },
      ],
      { label: 'Remove granted data', authority: authority(true) },
    );
    expect(removed.rejected).toEqual([]);
    expect(doc.tokenStore.getSet('brand')).toBeUndefined();
  });

  it.each([undefined, []])(
    'keeps token-only grants scoped when frame roots are %j',
    async (scopeRootIds) => {
      await seed();
      const result = await applyPatch(
        doc,
        [
          token('brand', 'space.new', '12'),
          { op: 'set', id: 'owned', attrs: { h: 999 }, unset: [] },
        ],
        {
          label: 'Token-only edit',
          authority: {
            kind: 'agent',
            ...(scopeRootIds ? { scopeRootIds } : {}),
            scopeTokenSets: [{ id: 'brand' }],
          },
        },
      );
      expect(result.rejected.map((item) => [item.reason, item.id])).toEqual([
        ['outside-scope', 'owned'],
      ]);
      expect(source('brand', 'space.new')).toEqual({
        type: 'spacing',
        source: '12',
      });
      expect(fromWorkspace(doc).nodes.get('owned')?.attrs.h).toBe(100);
    },
  );

  it('checks actual token paths and sets after every earlier op and between writes', async () => {
    await seed();
    const result = await applyPatch(
      doc,
      [token('brand', 'space.new', '12'), token('brand', 'space.new', '99')],
      { label: 'Sequential paths', authority: authority() },
    );
    expect(result.rejected.map((item) => item.reason)).toEqual([
      'outside-scope',
    ]);
    expect(source('brand', 'space.new')).toEqual({
      type: 'spacing',
      source: '12',
    });
    await applyPatch(doc, [token('brand', 'space.concurrent', '16')], {
      label: 'Parent edit',
    });
    const later = await applyPatch(
      doc,
      [token('brand', 'space.concurrent', '99')],
      { label: 'Stale agent edit', authority: authority() },
    );
    expect(later.rejected.map((item) => item.reason)).toEqual([
      'outside-scope',
    ]);
    const add = {
      op: 'tokenSet',
      action: 'add',
      set: { id: 'new', name: 'New', status: 'enabled', tokens: [] },
      index: 2,
    } as const;
    const sets = await applyPatch(doc, [add, add], {
      label: 'Sequential sets',
      authority: {
        kind: 'agent',
        scopeRootIds: [],
        scopeTokenSets: [{ id: 'new' }],
      },
    });
    expect(sets.rejected.map((item) => item.reason)).toEqual(['outside-scope']);
  });

  it('denies duplicate embedded paths before an additive set creation can overwrite one', async () => {
    await seed();
    const result = await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          index: 2,
          set: {
            id: 'new',
            name: 'New',
            status: 'enabled',
            tokens: [
              {
                path: 'space.base',
                type: 'spacing',
                value: { type: 'spacing', source: '8' },
              },
              {
                path: 'space.base',
                type: 'spacing',
                value: { type: 'spacing', source: '99' },
              },
            ],
          },
        },
      ],
      {
        label: 'Duplicate embedded paths',
        authority: {
          kind: 'agent',
          scopeRootIds: [],
          scopeTokenSets: [{ id: 'new' }],
        },
      },
    );
    expect(result.rejected.map((item) => item.reason)).toEqual([
      'outside-scope',
    ]);
    expect(doc.tokenStore.getSet('new')).toBeUndefined();
  });

  it('preserves active themes and resolves approved token changes through them', async () => {
    await seed(
      '<Themes><ThemeGroup id="mode" name="Mode" active="dark"><Theme id="dark" name="Dark" sets={{"core":"enabled","brand":"enabled"}}/></ThemeGroup></Themes>',
    );
    expect(fromWorkspace(doc).nodes.get('owned')?.attrs.gap).toBe(24);
    const beforeThemes = fromWorkspace(doc).themeGroups;
    const result = await applyPatch(
      doc,
      [
        token('brand', 'space.base', '36'),
        { op: 'tokenSet', action: 'update', id: 'brand', status: 'disabled' },
      ],
      { label: 'Approved themed change', authority: authority(true) },
    );
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).themeGroups).toEqual(beforeThemes);
    expect(doc.tokenStore.getManualTokenSetStatus('core')).toBe('enabled');
    expect(fromWorkspace(doc).nodes.get('owned')?.attrs.gap).toBe(36);
    expect(doc.tokenStore.getActiveTokenThemes().get('mode')).toBe('dark');
  });
});
