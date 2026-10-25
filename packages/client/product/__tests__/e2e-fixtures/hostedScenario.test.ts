import { expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceRef } from '@repo/workspace';
import { prepareHostedScenario } from '@/features/e2e-fixtures/prepareHostedScenario';
it('keeps the actual hosted acquisition until its application outbox acknowledges the fixture', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const reference: WorkspaceRef = {
    workspaceId: doc.id,
    origin: {
      kind: 'hosted',
      endpoint: 'https://api.example.test/',
      accountId: 'account',
      sessionId: 'session',
    },
  };
  let release!: () => void;
  const ack = new Promise<void>((resolve) => {
    release = resolve;
  });
  const close = vi.fn(() => doc.destroy());
  const waiting = vi.fn(() => ack);
  const open = vi.fn(async () => ({ doc, ref: reference, close }));
  const preparing = prepareHostedScenario({
    reference,
    documents: { open },
    register: async () => {},
    waitForPending: waiting,
    populate: async (target) => {
      target.renamePage(target.getPages()[0]!.id, 'Cloud fixture');
    },
    assertCurrent: () => {},
  });
  await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce());
  expect(close).not.toHaveBeenCalled();
  expect(doc.getPages()[0]!.name).toBe('Cloud fixture');
  release();
  await preparing;
  expect(close).toHaveBeenCalledOnce();
});
