import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspaceMutationContext } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';

const captureEditedTextCreationProperties = vi.hoisted(() => vi.fn());

vi.mock(
  '@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/features/editor/core/text-creation-properties/captureCurrentTextCreationProperties')
      >();
    return {
      ...original,
      captureEditedTextCreationProperties,
    };
  },
);

vi.mock(
  '@/features/editor/core/workspace/workspaceActions',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/features/editor/core/workspace/workspaceActions')
      >();
    return {
      ...original,
      async runWorkspaceAction<T>(
        doc: WorkspaceDoc,
        label: string,
        action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
      ): Promise<T> {
        await original.runWorkspaceAction(doc, label, action);
        throw new Error('commit failed after action body');
      },
    };
  },
);

import { TextStyleLiveEditSession } from '@/features/editor/core/workspace/projections/TextStyleLiveEditProjection';

describe('TextStyleLiveEditSession post-commit capture', () => {
  it('does not capture sticky defaults when the action rejects after applying its body', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `text-style-post-commit-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0]!;
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    });
    node.id = 'text';
    page.sceneGraph.addNode(node);
    const session = new TextStyleLiveEditSession({
      doc,
      pageId: page.id,
      localScene: new LocalScene(page.sceneGraph),
    });
    session.begin();
    session.preview({
      nodeIds: ['text'],
      scope: { kind: 'whole' },
      markName: 'fontSize',
      value: 24,
    });

    await expect(session.commit('Edit font size')).rejects.toThrow(
      'commit failed after action body',
    );
    expect(captureEditedTextCreationProperties).not.toHaveBeenCalled();
    await doc.destroy();
  });
});
