import { readPlainText } from '@repo/engine/nodes';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { describe, expect, it } from 'vitest';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
} from '../../../src/operations/candidate/applyCandidateOperations';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_CONTEXT, variableSetFromPaths } from './_fixtures';

describe('applyCandidateOperations — canonical atomic Property sources', () => {
  it.each([
    ['disabled', 'enabled', false],
    ['enabled', 'disabled', true],
  ] as const)(
    'projects candidate Theme status %s over existing manual status %s',
    async (themeStatus, manualStatus, accepted) => {
      const workspace = await WorkspaceTesting.open({
        workspaceId: `candidate-existing-${themeStatus}`,
      });
      try {
        const page = workspace.getPages()[0]!;
        const definition = {
          name: 'copy', type: 'string' as const,
          value: { type: 'string' as const, source: 'After' },
        };
        workspace.variableStore.addSet(variableSetFromPaths('existing', 'Existing', { copy: definition }));
        workspace.variableStore.setTokenSetStatus('existing', manualStatus);
        const resources = createCandidateImmutableResourceContext({
          snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
          resources: createNativeSceneResourceBundle({
            schemaVersion: 2,
            fonts: [], images: [],
            tokenSets: [{ id: 'existing', name: 'Existing', tokens: { copy: definition } }],
            tokenSetStatuses: { existing: manualStatus },
            themes: [], themeGroups: [], activeThemes: [],
          }),
        });
        const result = await applyCandidateOperations({
          workspace, page, resources,
          operations: [
            { kind: 'insertNode', node: candidateNode('copy', 'text') },
            { kind: 'setTextContent', nodeId: 'copy', document: { paragraphs: [{ id: 'p-1', text: 'Before' }] } },
            { kind: 'createVariableCollection', collection: { id: 'group', name: 'Group' } },
            { kind: 'addVariableMode', collectionId: 'group', mode: {
              id: 'theme', name: 'Theme', group: 'group',
              selectedSets: [{ setId: 'existing', status: themeStatus }],
            } },
            { kind: 'setActiveVariableMode', collectionId: 'group', modeId: 'theme' },
            { kind: 'applyVariable', nodeId: 'copy', binding: {
              setId: 'existing', path: 'copy', target: { kind: 'text', field: 'content' },
            } },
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
    const workspace = await WorkspaceTesting.open({ workspaceId: 'candidate-disabled-theme' });
    try {
      const page = workspace.getPages()[0]!;
      const before = workspace.undo.undoStackLength;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          { kind: 'setTextContent', nodeId: 'copy', document: { paragraphs: [{ id: 'p-1', text: 'Before' }] } },
          { kind: 'createVariableSet', set: { id: 'set', name: 'Set' } },
          { kind: 'setVariable', variable: { setId: 'set', path: 'copy', definition: {
            name: 'copy', type: 'string', value: { type: 'string', source: 'After' },
          } } },
          { kind: 'createVariableCollection', collection: { id: 'group', name: 'Group' } },
          { kind: 'addVariableMode', collectionId: 'group', mode: {
            id: 'theme', name: 'Theme', group: 'group',
            selectedSets: [{ setId: 'set', status: 'disabled' }],
          } },
          { kind: 'setActiveVariableMode', collectionId: 'group', modeId: 'theme' },
          { kind: 'applyVariable', nodeId: 'copy', binding: {
            setId: 'set', path: 'copy', target: { kind: 'text', field: 'content' },
          } },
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
    const workspace = await WorkspaceTesting.open({ workspaceId: 'candidate-disabled-reference' });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace, page, resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          { kind: 'setTextContent', nodeId: 'copy', document: { paragraphs: [{ id: 'p-1', text: 'Before' }] } },
          { kind: 'createVariableSet', set: { id: 'base', name: 'Base' } },
          { kind: 'setVariable', variable: { setId: 'base', path: 'base', definition: {
            name: 'base', type: 'string', value: { type: 'string', source: 'After' },
          } } },
          { kind: 'createVariableSet', set: { id: 'consumer', name: 'Consumer' } },
          { kind: 'setVariable', variable: { setId: 'consumer', path: 'copy', definition: {
            name: 'copy', type: 'string', value: { type: 'string', source: '{base}' },
          } } },
          { kind: 'createVariableCollection', collection: { id: 'group', name: 'Group' } },
          { kind: 'addVariableMode', collectionId: 'group', mode: {
            id: 'theme', name: 'Theme', group: 'group',
            selectedSets: [
              { setId: 'base', status: 'disabled' },
              { setId: 'consumer', status: 'enabled' },
            ],
          } },
          { kind: 'setActiveVariableMode', collectionId: 'group', modeId: 'theme' },
          { kind: 'applyVariable', nodeId: 'copy', binding: {
            setId: 'consumer', path: 'copy', target: { kind: 'text', field: 'content' },
          } },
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
    const workspace = await WorkspaceTesting.open({ workspaceId: 'candidate-final-theme-order' });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace, page, resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('copy', 'text') },
          { kind: 'setTextContent', nodeId: 'copy', document: { paragraphs: [{ id: 'p-1', text: 'Before' }] } },
          { kind: 'createVariableSet', set: { id: 'set', name: 'Set' } },
          { kind: 'setVariable', variable: { setId: 'set', path: 'copy', definition: {
            name: 'copy', type: 'string', value: { type: 'string', source: 'After' },
          } } },
          { kind: 'createVariableCollection', collection: { id: 'group', name: 'Group' } },
          { kind: 'addVariableMode', collectionId: 'group', mode: {
            id: 'enabled', name: 'Enabled', group: 'group',
            selectedSets: [{ setId: 'set', status: 'enabled' }],
          } },
          { kind: 'addVariableMode', collectionId: 'group', mode: {
            id: 'disabled', name: 'Disabled', group: 'group',
            selectedSets: [{ setId: 'set', status: 'disabled' }],
          } },
          { kind: 'setActiveVariableMode', collectionId: 'group', modeId: 'enabled' },
          { kind: 'applyVariable', nodeId: 'copy', binding: {
            setId: 'set', path: 'copy', target: { kind: 'text', field: 'content' },
          } },
          { kind: 'setActiveVariableMode', collectionId: 'group', modeId: 'disabled' },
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

  it('applies owned String content and Boolean visibility with restorable source metadata', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-atomic-property-sources',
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
          { kind: 'createVariableSet', set: { id: 'atomic', name: 'Atomic' } },
          {
            kind: 'setVariable',
            variable: {
              setId: 'atomic',
              path: 'copy.value',
              definition: {
                name: 'copy.value',
                type: 'string',
                value: { type: 'string', source: 'After' },
              },
            },
          },
          {
            kind: 'setVariable',
            variable: {
              setId: 'atomic',
              path: 'copy.visible',
              definition: {
                name: 'copy.visible',
                type: 'boolean',
                value: { type: 'boolean', source: 'false' },
              },
            },
          },
          {
            kind: 'applyVariable',
            nodeId: 'copy',
            binding: {
              setId: 'atomic',
              path: 'copy.value',
              target: { kind: 'text', field: 'content' },
            },
          },
          {
            kind: 'applyVariable',
            nodeId: 'copy',
            binding: {
              setId: 'atomic',
              path: 'copy.visible',
              target: { kind: 'appearance-visibility' },
            },
          },
        ],
      });

      if (!result.ok) throw new Error(result.diagnostics[0]?.message);
      const node = page.sceneGraph.getNode('copy')!;
      expect(readPlainText(node.components.text?.doc)).toBe('After');
      expect(node.components.appearance.visible).toBe(false);
      expect(node.components.valueSources?.sources).toMatchObject({
        'text:content': { source: '{copy.value}' },
        'appearance-visibility': { source: '{copy.visible}' },
      });
    } finally {
      await workspace.destroy();
    }
  });
});
