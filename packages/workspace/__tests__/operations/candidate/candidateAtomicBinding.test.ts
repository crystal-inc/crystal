import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from '../../../src/operations/candidate/applyCandidateOperations';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_CONTEXT, tokenSetFromPaths } from './_fixtures';

describe('applyCandidateOperations — canonical atomic Property sources', () => {
  it('rejects an ambiguous multi-family fallback bundle at candidate decode', () => {
    const oneFallback = (id: string, family: string) =>
      createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [
          {
            id,
            family,
            weight: 400,
            style: 'normal',
            bytes: [1],
            isFallback: true,
          },
        ],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      });
    const a = oneFallback('a', 'A');
    const b = oneFallback('b', 'B');

    expect(() =>
      createCandidateImmutableResourceContext({
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: { ...a, fonts: [...a.fonts, ...b.fonts] },
      }),
    ).toThrow(/fallback.*logical family/i);
  });

  it.each([
    ['disabled', 'enabled', false],
    ['enabled', 'disabled', true],
  ] as const)(
    'projects candidate Theme status %s over existing manual status %s',
    async (tokenThemeStatus, manualStatus, accepted) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-existing-${tokenThemeStatus}`,
      });
      try {
        const page = workspace.getPages()[0]!;
        const definition = {
          name: 'copy',
          type: 'fontFamily' as const,
          value: { type: 'fontFamily' as const, source: 'After' },
        };
        workspace.tokenStore.addSet(
          tokenSetFromPaths('existing', 'Existing', { copy: definition }),
        );
        workspace.tokenStore.setTokenSetStatus('existing', manualStatus);
        const resources = createCandidateImmutableResourceContext({
          snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
          resources: createNativeSceneResourceBundle({
            schemaVersion: 2,
            fonts: [],
            images: [],
            tokenSets: [
              {
                id: 'existing',
                name: 'Existing',
                tokens: { copy: definition },
              },
            ],
            tokenSetStatuses: { existing: manualStatus },
            themes: [],
            themeGroups: [],
            activeThemes: [],
          }),
        });
        const result = await applyCandidateOperations({
          workspace,
          page,
          resources,
          operations: [
            { kind: 'insertNode', node: candidateNode('copy', 'text') },
            {
              kind: 'setTextContent',
              nodeId: 'copy',
              document: { paragraphs: [{ id: 'p-1', text: 'Before' }] },
            },
            {
              kind: 'createThemeGroup',
              themeGroup: { id: 'group', name: 'Group' },
            },
            {
              kind: 'addTheme',
              themeGroupId: 'group',
              theme: {
                id: 'theme',
                name: 'Theme',
                groupId: 'group',
                sets: [{ setId: 'existing', status: tokenThemeStatus }],
              },
            },
            { kind: 'setActiveTheme', themeGroupId: 'group', themeId: 'theme' },
            {
              kind: 'applyToken',
              nodeId: 'copy',
              binding: {
                setId: 'existing',
                path: 'copy',
                target: { kind: 'text', field: 'fontFamily' },
              },
            },
          ],
        });

        expect(result.ok).toBe(accepted);
        expect(page.sceneGraph.getNode('copy') !== undefined).toBe(accepted);
      } finally {
        await workspace.destroy();
      }
    },
  );

  it('rejects initial binding when a candidate-active Theme disables its candidate Set', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-disabled-theme',
    });
    try {
      const page = workspace.getPages()[0]!;
      const before = workspace.undo.undoStackLength;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          {
            kind: 'setTextContent',
            nodeId: 'copy',
            document: { paragraphs: [{ id: 'p-1', text: 'Before' }] },
          },
          { kind: 'createTokenSet', set: { id: 'set', name: 'Set' } },
          {
            kind: 'setToken',
            token: {
              setId: 'set',
              path: 'copy',
              definition: {
                name: 'copy',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: 'After' },
              },
            },
          },
          {
            kind: 'createThemeGroup',
            themeGroup: { id: 'group', name: 'Group' },
          },
          {
            kind: 'addTheme',
            themeGroupId: 'group',
            theme: {
              id: 'theme',
              name: 'Theme',
              groupId: 'group',
              sets: [{ setId: 'set', status: 'disabled' }],
            },
          },
          { kind: 'setActiveTheme', themeGroupId: 'group', themeId: 'theme' },
          {
            kind: 'applyToken',
            nodeId: 'copy',
            binding: {
              setId: 'set',
              path: 'copy',
              target: { kind: 'text', field: 'fontFamily' },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-operation', operationIndex: 7 }],
      });
      expect(page.sceneGraph.getNode('copy')).toBeUndefined();
      expect(workspace.undo.undoStackLength).toBe(before);
    } finally {
      await workspace.destroy();
    }
  });

  it('does not resolve an enabled candidate Token through a disabled candidate Set', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-disabled-reference',
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          {
            kind: 'setTextContent',
            nodeId: 'copy',
            document: { paragraphs: [{ id: 'p-1', text: 'Before' }] },
          },
          { kind: 'createTokenSet', set: { id: 'base', name: 'Base' } },
          {
            kind: 'setToken',
            token: {
              setId: 'base',
              path: 'base',
              definition: {
                name: 'base',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: 'After' },
              },
            },
          },
          { kind: 'createTokenSet', set: { id: 'consumer', name: 'Consumer' } },
          {
            kind: 'setToken',
            token: {
              setId: 'consumer',
              path: 'copy',
              definition: {
                name: 'copy',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: '{base}' },
              },
            },
          },
          {
            kind: 'createThemeGroup',
            themeGroup: { id: 'group', name: 'Group' },
          },
          {
            kind: 'addTheme',
            themeGroupId: 'group',
            theme: {
              id: 'theme',
              name: 'Theme',
              groupId: 'group',
              sets: [
                { setId: 'base', status: 'disabled' },
                { setId: 'consumer', status: 'enabled' },
              ],
            },
          },
          { kind: 'setActiveTheme', themeGroupId: 'group', themeId: 'theme' },
          {
            kind: 'applyToken',
            nodeId: 'copy',
            binding: {
              setId: 'consumer',
              path: 'copy',
              target: { kind: 'text', field: 'fontFamily' },
            },
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-operation', operationIndex: 9 }],
      });
      expect(page.sceneGraph.getNode('copy')).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });

  it('validates binding against the batch-final Theme selected after the binding', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-final-theme-order',
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          {
            kind: 'setTextContent',
            nodeId: 'copy',
            document: { paragraphs: [{ id: 'p-1', text: 'Before' }] },
          },
          { kind: 'createTokenSet', set: { id: 'set', name: 'Set' } },
          {
            kind: 'setToken',
            token: {
              setId: 'set',
              path: 'copy',
              definition: {
                name: 'copy',
                type: 'fontFamily',
                value: { type: 'fontFamily', source: 'After' },
              },
            },
          },
          {
            kind: 'createThemeGroup',
            themeGroup: { id: 'group', name: 'Group' },
          },
          {
            kind: 'addTheme',
            themeGroupId: 'group',
            theme: {
              id: 'enabled',
              name: 'Enabled',
              groupId: 'group',
              sets: [{ setId: 'set', status: 'enabled' }],
            },
          },
          {
            kind: 'addTheme',
            themeGroupId: 'group',
            theme: {
              id: 'disabled',
              name: 'Disabled',
              groupId: 'group',
              sets: [{ setId: 'set', status: 'disabled' }],
            },
          },
          { kind: 'setActiveTheme', themeGroupId: 'group', themeId: 'enabled' },
          {
            kind: 'applyToken',
            nodeId: 'copy',
            binding: {
              setId: 'set',
              path: 'copy',
              target: { kind: 'text', field: 'fontFamily' },
            },
          },
          {
            kind: 'setActiveTheme',
            themeGroupId: 'group',
            themeId: 'disabled',
          },
        ],
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'invalid-operation', operationIndex: 8 }],
      });
      expect(page.sceneGraph.getNode('copy')).toBeUndefined();
    } finally {
      await workspace.destroy();
    }
  });
});
