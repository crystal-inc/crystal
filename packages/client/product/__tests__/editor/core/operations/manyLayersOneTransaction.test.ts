import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { OperationResult } from '@repo/workspace/operations';
import type { SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { alignSelection } from '@/features/editor/core/operations/alignSelection';
import { distributeSelection } from '@/features/editor/core/operations/distributeSelection';
import { setConstraints } from '@/features/editor/core/operations/setConstraints';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { applyListKind } from '@/features/editor/core/operations/text/applyListKind';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Edit = (ids: string[]) => Promise<OperationResult<unknown>>;

/** How many document transactions `edit` takes for a frame of `count` layers. */
async function transactionsFor(
  count: number,
  type: 'rect' | 'text',
  edit: Edit,
  prepare?: Edit,
): Promise<{ transactions: number; undoSteps: number; graph: SceneGraph }> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `many-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  cleanups.push(async () => {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  });
  const ids = Array.from({ length: count }, (_, index) => `layer-${index}`);
  await doc.atomic('Seed', () => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 4000, height: 4000, rotation: 0 },
      }),
      id: 'frame',
    });
    for (const [index, id] of ids.entries())
      graph.addNode(
        {
          ...createNode(type, {
            transform: {
              x: index * index * 7,
              y: index * 31,
              width: 20,
              height: 20,
              rotation: 0,
            },
          }),
          id,
        },
        'frame',
      );
    if (type === 'text')
      for (const id of ids)
        graph.editTextBody(id, (body) => body.setPlainText('Words'));
  });
  await prepare?.(ids);
  doc.undo.stopCapturing();
  const steps = doc.undo.undoStackLength;
  let transactions = 0;
  const count1 = (transaction: { changed: ReadonlyMap<unknown, unknown> }) => {
    if (transaction.changed.size > 0) transactions++;
  };
  doc.ydoc.on('afterTransaction', count1);
  expect(await edit(ids)).toMatchObject({ ok: true });
  doc.ydoc.off('afterTransaction', count1);
  return {
    transactions,
    undoSteps: doc.undo.undoStackLength - steps,
    graph,
  };
}

const frameOnly = () => ({ nodeIds: ['frame'] });

describe('an edit of many layers', () => {
  it.each<[string, 'rect' | 'text', Edit, Edit?]>([
    [
      'align',
      'rect',
      (nodeIds) =>
        alignSelection({ nodeIds, axis: 'horizontal', anchor: 'start' }),
    ],
    [
      'distribute',
      'rect',
      (nodeIds) => distributeSelection({ nodeIds, axis: 'horizontal' }),
    ],
    [
      'constraints',
      'rect',
      (nodeIds) => setConstraints({ nodeIds, patch: { horizontal: 'max' } }),
    ],
    ['add auto layout', 'rect', () => applyAutoLayout(frameOnly())],
    [
      'remove auto layout',
      'rect',
      () => removeAutoLayout(frameOnly()),
      () => applyAutoLayout(frameOnly()),
    ],
    [
      'font size',
      'text',
      (nodeIds) => applyTextMark({ nodeIds, markName: 'fontSize', value: 31 }),
    ],
    [
      'paragraph spacing',
      'text',
      (nodeIds) =>
        applyParagraphAttr({ nodeIds, attrName: 'paragraphSpacing', value: 9 }),
    ],
    [
      'list style',
      'text',
      (nodeIds) => applyListKind({ nodeIds, kind: 'bullet' }),
    ],
  ])(
    '%s takes as many document transactions for 24 layers as for 4, and one undo step',
    async (_name, type, edit, prepare) => {
      const few = await transactionsFor(4, type, edit, prepare);
      const many = await transactionsFor(24, type, edit, prepare);
      expect(few.undoSteps).toBe(1);
      expect(many.undoSteps).toBe(1);
      expect(few.transactions).toBeGreaterThan(0);
      expect(many.transactions).toBe(few.transactions);
    },
  );
});
