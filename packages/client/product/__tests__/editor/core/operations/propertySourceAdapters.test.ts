import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { propagateValueSources, WorkspaceActionRunner } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  setSizingPropertySource,
  setValueSource,
} from '@/features/editor/core/operations/values';
import { addTestSet } from '../../../_variableTestUtils';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

describe('Sizing Property-source adapters', () => {
  it('picker, typed input, and propagation return the same prepared plan', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-source-adapters-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    cleanup.push(() => {
      detachGraph();
      setCurrentDoc(null);
      void doc.destroy();
    });
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      },
    });
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));

    const picker = await setSizingPropertySource({
      doc,
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: card.id },
      target: { kind: 'transform', field: 'width' },
      text: '{card.size}',
    });
    const typedInput = await setValueSource({
      nodeId: card.id,
      target: { kind: 'transform', field: 'width' },
      text: '{card.size}',
    });
    const propagation = await new WorkspaceActionRunner(doc).run(
      'Propagate card size',
      (mutation) =>
        propagateValueSources(doc, mutation, new Set(['card.size'])),
    );

    expect(picker.ok).toBe(true);
    expect(typedInput.ok).toBe(true);
    expect(propagation.ok).toBe(true);
    if (!picker.ok || !typedInput.ok || !propagation.ok) return;
    expect(picker.data).toEqual(typedInput.data);
    expect(propagation.value).toEqual([{ ok: true, value: picker.data }]);
  });
});
