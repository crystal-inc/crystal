import { describe, expect, it } from 'vitest';
import { applyCandidateOperations } from '../../../src/operations/candidate/applyCandidateOperations';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode, EMPTY_CONTEXT } from './_fixtures';

describe('applyCandidateOperations — canonical composite Property sources', () => {
  it('applies every Box Shadow through candidate validation and CAS', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'candidate-composite-property-sources',
    });
    try {
      const page = workspace.getPages()[0]!;
      const result = await applyCandidateOperations({
        workspace,
        page,
        resources: EMPTY_CONTEXT,
        operations: [
          { kind: 'insertNode', node: candidateNode('card') },
          {
            kind: 'insertCollectionItem',
            nodeId: 'card',
            item: {
              id: 'shadow-a',
              collection: 'effects',
              value: {
                referenceId: 'shadow-a',
                type: 'dropShadow',
                color: { r: 0, g: 0, b: 0, a: 0.2 },
                offset: { x: 0, y: 2 },
                radius: 4,
                spread: 0,
                visible: true,
              },
            },
          },
          { kind: 'createVariableSet', set: { id: 'tokens', name: 'Tokens' } },
          {
            kind: 'setVariable',
            variable: {
              setId: 'tokens',
              path: 'shadow.card',
              definition: {
                name: 'shadow.card',
                type: 'boxShadow',
                value: {
                  type: 'boxShadow',
                  parts: [
                    {
                      type: 'innerShadow',
                      color: '#ff000080',
                      x: '1',
                      y: '2',
                      blur: '3',
                      spread: '-1',
                      blendMode: 'multiply',
                    },
                    {
                      type: 'dropShadow',
                      color: '#0000ffff',
                      x: '4',
                      y: '5',
                      blur: '6',
                      spread: '0',
                    },
                  ],
                },
              },
            },
          },
          {
            kind: 'applyVariable',
            nodeId: 'card',
            binding: {
              setId: 'tokens',
              path: 'shadow.card',
              target: { kind: 'composite', property: 'effect.boxShadow' },
            },
          },
        ],
      });

      if (!result.ok) throw new Error(result.diagnostics[0]?.message);
      const node = page.sceneGraph.getNode('card')!;
      expect(node.components.effects!.effects).toMatchObject([
        {
          referenceId: 'shadow-a',
          type: 'innerShadow',
          radius: 3,
          blendMode: 'multiply',
        },
        {
          referenceId: expect.any(String),
          type: 'dropShadow',
          offset: { x: 4, y: 5 },
          radius: 6,
        },
      ]);
      expect(node.components.valueSources?.sources).toMatchObject({
        'effect:shadow-a:type': { source: '{shadow.card}', subField: '0.type' },
        'effect:shadow-a:blendMode': {
          source: '{shadow.card}',
          subField: '0.blendMode',
        },
      });
      expect(
        Object.values(node.components.valueSources!.sources).filter(
          (source) => source.source === '{shadow.card}',
        ),
      ).toHaveLength(13);
    } finally {
      await workspace.destroy();
    }
  });
});
