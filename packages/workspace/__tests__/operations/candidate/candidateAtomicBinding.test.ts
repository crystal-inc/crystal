import { readPlainText } from '@repo/engine/nodes';
import { describe, expect, it } from 'vitest';
import { applyCandidateOperations } from '../../../src/operations/candidate/applyCandidateOperations';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_CONTEXT } from './_fixtures';

describe('applyCandidateOperations — canonical atomic Property sources', () => {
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
