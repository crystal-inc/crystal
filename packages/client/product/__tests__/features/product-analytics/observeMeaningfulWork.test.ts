import { expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { observeMeaningfulWork } from '@/features/product-analytics/core/observeMeaningfulWork';
import { publishWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

it('counts a real persisted action, excluding no-op, failed action and remote changes', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  const facts: unknown[] = [];
  const observer = observeMeaningfulWork(doc, (data) => {
    facts.push(data);
  });
  await runWorkspaceAction(doc, 'No-op', () => {});
  await expect(
    runWorkspaceAction(doc, 'Failure', () => {
      throw new Error('test');
    }),
  ).rejects.toThrow();
  const page = doc.getPages()[0]!;
  await runWorkspaceAction(doc, 'Create', (mutation) => {
    mutation.scene(page.id).addNode(createNode('rect'));
  });
  await observer.flush();
  expect(facts).toHaveLength(1);
  expect(facts[0]).toMatchObject({
    type: 'work.persisted',
    documentId: doc.id,
    definitionVersion: 1,
  });
  expect(JSON.stringify(facts)).not.toContain('Create');
  observer.dispose();
  await doc.destroy();
});

it('counts only live applied changes of an agent acting for this account', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  const facts: unknown[] = [];
  const observer = observeMeaningfulWork(doc, (data) => facts.push(data), {
    accountId: 'a',
  });
  const activity = {
    phase: 'applied',
    generation: 1,
    serverSequence: 1,
    stateHash: 'hash',
    nodeIds: ['node'],
    delivery: 'live',
    author: { kind: 'agent', runId: 'run', onBehalfOf: 'b' },
  } as const;
  publishWorkspaceCanonicalActivity(doc, activity);
  publishWorkspaceCanonicalActivity(doc, {
    ...activity,
    author: { ...activity.author, onBehalfOf: 'a' },
    delivery: 'backfill',
  });
  await observer.flush();
  expect(facts).toEqual([]);
  publishWorkspaceCanonicalActivity(doc, {
    ...activity,
    author: { ...activity.author, onBehalfOf: 'a' },
  });
  await observer.flush();
  expect(facts).toHaveLength(1);
  observer.dispose();
  await doc.destroy();
});
