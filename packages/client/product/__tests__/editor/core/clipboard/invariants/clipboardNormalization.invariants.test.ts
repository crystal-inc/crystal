import { expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceDoc } from '@repo/workspace';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

it.prop(
  [
    fc.integer({ min: 10, max: 40 }),
    fc.integer({ min: 2, max: 5 }),
    fc.integer({ min: 1, max: 100 }),
  ],
  { numRuns: 40 },
)(
  'normalizes from copy-time source units without mutating source, independent of later edits, source close and target context',
  async (sourceBase, multiplier, targetBase) => {
    const source = await WorkspaceDoc.createEphemeral({
      workspaceId: 'source-invariant',
    });
    const target = await WorkspaceDoc.createEphemeral({
      workspaceId: 'target-invariant',
    });
    const sourcePage = source.getPages()[0]!;
    const targetPage = target.getPages()[0]!;
    const boundState = (doc: WorkspaceDoc, page: typeof sourcePage) =>
      createStateProvider({
        document: doc,
        state: mainCanvasViewState,
        signal: new AbortController().signal,
        isCurrent: () => true,
        getPage: () => page,
        getGraph: () => page.sceneGraph,
      });
    try {
      const token = {
        id: parseTokenId('size'),
        name: 'Size',
        path: 'size',
        type: 'sizing' as const,
        value: { type: 'sizing' as const, source: '2rem' },
      };
      const node = createNode('rect', {
        transform: { x: 10, y: 20, width: 7, height: 30, rotation: 0 },
        valueSources: {
          sources: { 'transform:width': { source: `{size} * ${multiplier}` } },
        },
      });
      await source.atomic('Fixture', () => {
        source.tokenStore.setBaseFontSize(sourceBase);
        source.tokenStore.addSet({
          id: 'source-set',
          name: 'Source',
          tokens: { size: token },
        });
        sourcePage.sceneGraph.addNode(node);
      });
      await target.atomic('Fixture', () => {
        target.tokenStore.setBaseFontSize(targetBase);
        target.tokenStore.addSet({
          id: 'target-set',
          name: 'Target',
          tokens: {
            size: { ...token, value: { type: 'sizing', source: '999px' } },
          },
        });
      });
      const sourceBefore = source.captureSnapshot().update;
      const nodes = deepCloneSubtree(
        sourcePage.sceneGraph,
        node.id,
        'independent',
      );
      const sourcePort = createWorkspaceClipboardTransfer(() => source);
      const captured = sourcePort.capture(
        boundState(source, sourcePage),
        [
          {
            kind: 'subtree',
            destinationParentId: null,
            rootId: nodes[0]!.id,
            nodes,
          },
        ],
        new Map([[nodes[0]!.id, node.id]]),
      );
      expect(source.captureSnapshot().update).toEqual(sourceBefore);
      await source.atomic('Later source change', () =>
        source.tokenStore.setBaseFontSize(sourceBase + 10),
      );
      await source.destroy();
      expect(() => source.tokenStore).toThrow();
      const prepared = await createWorkspaceClipboardTransfer(
        () => target,
      ).preparePaste(boundState(target, targetPage), captured);
      const item = prepared.items[0]!;
      expect(item.kind).toBe('subtree');
      if (item.kind !== 'subtree') throw new Error('Expected ordinary nodes');
      // Independent oracle: each rem is worth sourceBase; the copied source is 2rem.
      expect(item.nodes[0]!.components.transform.width).toBe(
        2 * sourceBase * multiplier,
      );
      expect(item.nodes[0]!.components.valueSources).toBeUndefined();
      expect(item.nodes[0]!.components.transform).toMatchObject({
        x: 10,
        y: 20,
        height: 30,
        rotation: 0,
      });
    } finally {
      await source.destroy();
      await target.destroy();
    }
  },
);
