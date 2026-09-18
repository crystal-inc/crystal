import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { applyEditIntents } from '@repo/workspace';
import {
  continuationIntent,
  readContinuationProperty,
  type ContinuationProperty,
} from '@/features/canvas-autocomplete/properties';
import { uniformValue } from '@repo/shared';
import { recordCanvasContinuations } from '@/features/canvas-autocomplete/recording';
import { applyCanvasContinuation } from '@/features/canvas-autocomplete/applyContinuation';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `continuation-${crypto.randomUUID()}`,
  });
  cleanup.push(() => doc.destroy());
  const page = doc.getPages()[0]!;
  for (const [index, id] of ['a', 'b', 'c', 'd'].entries()) {
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: {
          x: index * 120,
          y: 0,
          width: 100,
          height: 80,
          rotation: 0,
        },
        cornerRadius: { cornerRadius: uniformValue(0) },
      }),
      id,
    });
  }
  let selectedIds = ['a'];
  const recorder = recordCanvasContinuations({
    doc,
    getPage: () => page,
    getSelectedIds: () => selectedIds,
  });
  cleanup.push(recorder.dispose);
  const edit = (id: string, property: ContinuationProperty, value: number) => {
    selectedIds = [id];
    return runWorkspaceAction(doc, `Set ${property}`, (mutation) => {
      applyEditIntents(doc, mutation, {
        pageId: page.id,
        intents: [continuationIntent(id, property, value)],
      });
    });
  };
  const radius = (id: string, value: number) => edit(id, 'cornerRadius', value);
  return { doc, page, recorder, radius, edit };
}

describe('finishing repeated canvas edits', () => {
  it('offers only after two distinct matching edits and accepts as one undo entry', async () => {
    const { doc, page, recorder, radius } = await fixture();
    await radius('a', 12);
    expect(recorder.getCandidate()).toBeNull();
    await radius('b', 12);
    const candidate = recorder.getCandidate();
    expect(candidate?.targetIds).toEqual(['c', 'd']);
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    expect(candidate).not.toBeNull();
    if (!candidate) throw new Error('Expected a continuation');
    expect(
      await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
    ).toBe(true);
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(
      page.sceneGraph.getNode('d')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    expect(
      page.sceneGraph.getNode('d')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    expect(
      page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(recorder.getCandidate()).toBeNull();
  });
  it('does not infer repetition from two edits of one node or differing values', async () => {
    const { recorder, radius } = await fixture();
    await radius('a', 12);
    await radius('a', 16);
    expect(recorder.getCandidate()).toBeNull();
    await radius('b', 8);
    expect(recorder.getCandidate()).toBeNull();
  });

  it('clears history on unrelated actions, failures, and undo', async () => {
    const { doc, page, recorder, radius } = await fixture();
    await radius('a', 12);
    await runWorkspaceAction(doc, 'Move', (mutation) => {
      mutation.scene(page.id).updateComponent('b', 'transform', { x: 150 });
    });
    await radius('b', 12);
    expect(recorder.getCandidate()).toBeNull();
    await expect(
      runWorkspaceAction(doc, 'Fail', () => {
        throw new Error('failed');
      }),
    ).rejects.toThrow();
    await radius('c', 12);
    expect(recorder.getCandidate()).toBeNull();
    await doc.undo.undoAsync();
    await radius('d', 12);
    expect(recorder.getCandidate()).toBeNull();
  });

  it('excludes locked and expression-driven targets', async () => {
    const { page, recorder, radius } = await fixture();
    page.sceneGraph.updateComponent('c', 'appearance', { locked: true });
    page.sceneGraph.updateComponent('d', 'valueSources', {
      sources: { 'cornerRadius:all': { source: '2 * 6' } },
    });
    await radius('a', 12);
    await radius('b', 12);
    expect(recorder.getCandidate()).toBeNull();
  });

  it('refuses a stale preview after a target changes or authority is lost', async () => {
    const { doc, page, recorder, radius } = await fixture();
    await radius('a', 12);
    await radius('b', 12);
    const candidate = recorder.getCandidate();
    if (!candidate) throw new Error('Expected a continuation');
    expect(
      await applyCanvasContinuation({ doc, candidate, isCurrent: () => false }),
    ).toBe(false);
    page.sceneGraph.updateComponent('c', 'appearance', { opacity: 0.5 });
    expect(
      await applyCanvasContinuation({ doc, candidate, isCurrent: () => true }),
    ).toBe(false);
    expect(
      page.sceneGraph.getNode('d')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it.each([
    ['width', 140],
    ['height', 120],
    ['opacity', 0.5],
    ['cornerSmoothing', 0.6],
  ] as const)(
    'accepts repeated %s through canonical property edits',
    async (property, value) => {
      const { doc, page, recorder, edit } = await fixture();
      await edit('a', property, value);
      await edit('b', property, value);
      const candidate = recorder.getCandidate();
      expect(candidate?.targetIds).toEqual(['c', 'd']);
      if (!candidate) throw new Error('Expected a continuation');
      expect(
        await applyCanvasContinuation({
          doc,
          candidate,
          isCurrent: () => true,
        }),
      ).toBe(true);
      expect(
        readContinuationProperty(page.sceneGraph.getNode('c')!, property),
      ).toBe(value);
    },
  );
});
