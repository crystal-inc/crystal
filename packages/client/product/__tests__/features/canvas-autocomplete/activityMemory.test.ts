import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  continuationNode,
  type CanvasContinuation,
} from '@/features/canvas-autocomplete/continuation';
import { applyCanvasContinuations } from '@/features/canvas-autocomplete/applyContinuation';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createCanvasActivityMemory } from '@/features/canvas-autocomplete/activityMemory';
import { recordContextualCompletions } from '@/features/canvas-autocomplete/contextualRecording';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const edit = (before: number, after: number) => ({
  kind: 'edited' as const,
  nodeId: 'target',
  name: 'Card',
  changes: { width: { before, after } },
});
const suggestion = {
  id: 'set-width',
  label: 'Set width to 200',
  targetIds: ['target'],
  property: 'width',
  before: 100,
  after: 200,
};

describe('canvas session workflow memory', () => {
  it('groups authored edits with shared order and identifies only subsequent accepted-property corrections', () => {
    const memory = createCanvasActivityMemory('page');
    memory.recordAction(
      'Resize cards',
      ['target', 'other'],
      [edit(80, 100), { ...edit(90, 100), nodeId: 'other' }],
    );
    memory.recordFeedback('accepted', [suggestion], {}, [edit(100, 200)]);
    memory.recordAction(
      'Resize another card',
      ['other'],
      [{ ...edit(200, 300), nodeId: 'other' }],
    );
    memory.recordAction('Refine width', ['target'], [edit(200, 240)]);
    const snapshot = memory.snapshot();
    expect(snapshot.recentActions[0]).toMatchObject({
      order: 1,
      label: 'Resize cards',
      selectedIds: ['target', 'other'],
    });
    expect(snapshot.recentActions[0]?.changes).toHaveLength(2);
    expect(snapshot.feedback.map((event) => event.kind)).toEqual([
      'accepted',
      'corrected',
    ]);
    expect(snapshot.feedback[1]).toMatchObject({
      actionOrder: 4,
      corrections: [
        { nodeId: 'target', property: 'width', before: 200, after: 240 },
      ],
    });
  });

  it('bounds evidence and forgets old identity tracking without interpreting missing feedback', () => {
    const memory = createCanvasActivityMemory('page');
    const oldIdentity = {};
    memory.recordFeedback('accepted', [suggestion], oldIdentity, [
      edit(100, 200),
    ]);
    for (let i = 0; i < 50; i++) {
      memory.recordAction(
        'Edit '.repeat(200),
        ['target'],
        [
          {
            ...edit(i, i + 1),
            changes: {
              text: { before: 'x'.repeat(1000), after: 'é'.repeat(1000) },
            },
          },
        ],
      );
      memory.recordFeedback('dismissed', [suggestion]);
    }
    memory.recordUndo(oldIdentity);
    const snapshot = memory.snapshot();
    expect(snapshot.recentActions.length).toBeLessThanOrEqual(12);
    expect(snapshot.feedback.length).toBeLessThanOrEqual(16);
    expect(
      new TextEncoder().encode(JSON.stringify(snapshot)).length,
    ).toBeLessThanOrEqual(8192);
    expect(snapshot.feedback.some((event) => event.kind === 'undone')).toBe(
      false,
    );
  });

  it('requires the exact accepted value and history identity for correction and undo evidence', () => {
    const memory = createCanvasActivityMemory('page');
    const acceptance = {};
    memory.recordFeedback('accepted', [suggestion], acceptance, [
      edit(100, 200),
    ]);
    memory.recordUndo({});
    memory.recordAction(
      'Unrelated revision already changed width',
      ['target'],
      [edit(250, 300)],
    );
    expect(memory.snapshot().feedback.map((event) => event.kind)).toEqual([
      'accepted',
    ]);
    memory.recordUndo(acceptance);
    expect(memory.snapshot().feedback.map((event) => event.kind)).toEqual([
      'accepted',
      'undone',
    ]);
  });

  it('preserves authored groups across focus reset and records actual undo without making it an edit trigger', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    cleanups.push(() => doc.destroy());
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
      propose: () => [],
    });
    cleanups.push(recorder.dispose);
    await runWorkspaceAction(doc, 'Size the card', (mutation) =>
      mutation
        .scene(page.id)
        .updateComponent('target', 'transform', { width: 200 }),
    );
    expect(recorder.getContext()?.workflow?.recentActions).toHaveLength(1);
    recorder.reset();
    recorder.refresh(true);
    expect(recorder.getContext()?.workflow?.recentActions[0]?.label).toBe(
      'Size the card',
    );
    await doc.undo.undoAsync();
    expect(recorder.getContext()).toBeNull();
    expect(recorder.getHistory()).toEqual([]);
    recorder.refresh(true);
    expect(recorder.getContext()?.workflow?.feedback).toEqual([
      expect.objectContaining({ kind: 'undone', actionOrder: 1 }),
    ]);
  });
  it('records one accepted queue, exact dismissal and property correction while isolating page context', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    cleanups.push(() => doc.destroy());
    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Other page'))!;
    for (const page of [first, second]) {
      for (const id of ['target', 'other'])
        page.sceneGraph.addNode({
          ...createNode('rect', { transform: { width: 100, height: 100 } }),
          id,
        });
    }
    let page = first;
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
      propose: () => [],
    });
    cleanups.push(recorder.dispose);
    recorder.refresh(true);
    const candidates: CanvasContinuation[] = ['target', 'other'].map((id) => {
      const target = continuationNode(
        first.sceneGraph,
        first.sceneGraph.getNode(id)!,
      )!;
      return {
        id: `width-${id}`,
        pageId: first.id,
        revision: doc.getRevision(),
        property: 'width',
        before: 100,
        after: 200,
        targetIds: [id],
        targets: [target],
        evidenceIds: [],
        label: 'Set card width',
        context: '',
      };
    });
    expect(
      await applyCanvasContinuations({
        doc,
        candidates,
        isCurrent: () => true,
      }),
    ).toBe(true);
    recorder.markAccepted(candidates);
    recorder.nextCandidates(candidates[1]!);
    expect(
      recorder.getContext()?.workflow?.feedback.map((event) => event.kind),
    ).toEqual(['accepted']);
    expect(
      recorder.getContext()?.workflow?.feedback[0]?.suggestions,
    ).toHaveLength(2);
    doc.ephemeralLive(() =>
      first.sceneGraph.updateComponent('other', 'appearance', { opacity: 0.5 }),
    );
    recorder.refresh(true);
    expect(recorder.getContext()?.workflow?.feedback).toHaveLength(1);
    recorder.dismiss(candidates[0]!);
    recorder.refresh(true);
    expect(
      recorder
        .getContext()
        ?.workflow?.feedback.at(-1)
        ?.suggestions.map((entry) => entry.id),
    ).toEqual(['width-target']);
    await runWorkspaceAction(doc, 'Refine card width', (mutation) =>
      mutation
        .scene(first.id)
        .updateComponent('target', 'transform', { width: 240 }),
    );
    expect(recorder.getContext()?.workflow?.feedback.at(-1)).toMatchObject({
      kind: 'corrected',
      corrections: [
        { nodeId: 'target', property: 'width', before: 200, after: 240 },
      ],
    });
    const protectedBeforeSwitch = [
      ...recorder.getContext()!.protectedProperties,
    ];
    const dismissedBeforeSwitch = [...recorder.getContext()!.dismissed];
    page = second;
    recorder.refresh(true);
    expect([...recorder.getContext()!.protectedProperties]).toEqual([]);
    expect([...recorder.getContext()!.dismissed]).toEqual([]);
    expect(recorder.getContext()?.workflow).toMatchObject({
      pageId: second.id,
      recentActions: [],
      feedback: [],
    });
    page = first;
    recorder.refresh(true);
    expect([...recorder.getContext()!.protectedProperties]).toEqual(
      protectedBeforeSwitch,
    );
    expect([...recorder.getContext()!.dismissed]).toEqual(
      dismissedBeforeSwitch,
    );
    expect(
      recorder.getContext()?.workflow?.feedback.map((event) => event.kind),
    ).toEqual(['accepted', 'dismissed', 'corrected']);
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
    recorder.refresh(true);
    expect(recorder.getContext()?.workflow?.feedback.at(-1)).toMatchObject({
      kind: 'undone',
      acceptanceOrder: 1,
      suggestions: [{ id: 'width-target' }, { id: 'width-other' }],
    });
  });
  it('records rotation and smoothing as authored actions and protects smoothing', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    cleanups.push(() => doc.destroy());
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
      propose: () => [],
    });
    cleanups.push(recorder.dispose);
    await runWorkspaceAction(doc, 'Rotate card', (mutation) =>
      mutation
        .scene(page.id)
        .updateComponent('target', 'transform', { rotation: 45 }),
    );
    expect(
      recorder.getContext()?.workflow?.recentActions[0]?.changes[0]?.changes
        .rotation,
    ).toEqual({ before: 0, after: 45 });
    await runWorkspaceAction(doc, 'Smooth card', (mutation) =>
      mutation
        .scene(page.id)
        .updateComponent('target', 'cornerSmoothing', { cornerSmoothing: 0.6 }),
    );
    expect(recorder.getHistory().at(-1)?.changes.cornerSmoothing?.after).toBe(
      0.6,
    );
    expect(
      recorder.getContext()?.protectedProperties.has('target:cornerSmoothing'),
    ).toBe(true);
  });

  it('tracks repeated undo and redo of an acceptance and the subsequent manual correction', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    cleanups.push(() => doc.destroy());
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { width: 100, height: 100 } }),
      id: 'target',
    });
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
      propose: () => [],
    });
    cleanups.push(recorder.dispose);
    recorder.refresh(true);
    const candidate: CanvasContinuation = {
      ...suggestion,
      property: 'width',
      pageId: page.id,
      revision: doc.getRevision(),
      targets: [
        continuationNode(page.sceneGraph, page.sceneGraph.getNode('target')!)!,
      ],
      evidenceIds: [],
      context: '',
    };
    expect(
      await applyCanvasContinuations({
        doc,
        candidates: [candidate],
        isCurrent: () => true,
      }),
    ).toBe(true);
    recorder.markAccepted([candidate]);
    for (let cycle = 0; cycle < 2; cycle++) {
      await doc.undo.undoAsync();
      expect(
        page.sceneGraph.getNode('target')?.components.transform.width,
      ).toBe(100);
      await doc.undo.redoAsync();
      expect(
        page.sceneGraph.getNode('target')?.components.transform.width,
      ).toBe(200);
      expect(recorder.getHistory()).toEqual([]);
    }
    await runWorkspaceAction(doc, 'Refine restored width', (mutation) =>
      mutation
        .scene(page.id)
        .updateComponent('target', 'transform', { width: 240 }),
    );
    const feedback = recorder.getContext()?.workflow?.feedback;
    expect(feedback?.map((event) => event.kind)).toEqual([
      'accepted',
      'undone',
      'redone',
      'undone',
      'redone',
      'corrected',
    ]);
    expect(feedback?.at(-1)).toMatchObject({
      acceptanceOrder: 1,
      corrections: [
        { nodeId: 'target', property: 'width', before: 200, after: 240 },
      ],
    });
  });

  it('does not transfer an in-flight action when the active page changes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    cleanups.push(() => doc.destroy());
    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Other page'))!;
    first.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
    second.sceneGraph.addNode({ ...createNode('rect'), id: 'target' });
    let page = first;
    const recorder = recordContextualCompletions({
      doc,
      getPage: () => page,
      getSelectedIds: () => ['target'],
      isInteracting: () => false,
      propose: () => [],
    });
    cleanups.push(recorder.dispose);
    await runWorkspaceAction(doc, 'Edit first page', (mutation) => {
      mutation
        .scene(first.id)
        .updateComponent('target', 'transform', { width: 200 });
      page = second;
      recorder.refresh(true);
    });
    recorder.refresh(true);
    expect(recorder.getContext()?.workflow).toMatchObject({
      pageId: second.id,
      recentActions: [],
      feedback: [],
    });
  });
});
