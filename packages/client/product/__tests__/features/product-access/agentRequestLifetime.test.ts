import { expect, it, vi } from 'vitest';
import type { AgentSessionServiceDependencies } from '@/features/agent/application/agentSessionService';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { installEmptyClientHost } from './_unitClientHost';

installEmptyClientHost();

const capturedFactory = vi.hoisted(() =>
  vi.fn<(input: AgentSessionServiceDependencies) => void>(),
);
vi.mock(
  '@/features/agent/application/agentSessionService',
  async (original) => {
    const actual =
      await original<
        typeof import('@/features/agent/application/agentSessionService')
      >();
    return {
      ...actual,
      createAgentSessionService: (input: AgentSessionServiceDependencies) => {
        capturedFactory(input);
        return actual.createAgentSessionService(input);
      },
    };
  },
);
import { createProductServices } from '@/createProductServices';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';

it('keeps one agent cancellation identity across document and catalog requests, then aborts it on retirement', async () => {
  const auth = signedInProductAuth();
  bindWorkspaceDocumentRef(
    await WorkspaceTesting.open({ workspaceId: 'doc-1' }),
    {
      workspaceId: 'doc-1',
      origin: {
        kind: 'hosted',
        endpoint: 'https://api.crystal.design',
        accountId: 'test-user',
        sessionId: 'test-session',
      },
    },
  );
  const services = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'pro',
        revision: '1',
      },
    },
    session: auth.session,
  });
  try {
    const capture = capturedFactory.mock.calls.at(-1)![0].captureRequest!;
    const first = capture('doc-1');
    expect(first.signal).toBeDefined();
    expect(capture('doc-1').signal).toBe(first.signal);
    expect(capture().signal).toBe(first.signal);
    await services.dispose?.();
    expect(first.signal!.aborted).toBe(true);
  } finally {
    await services.dispose?.();
  }
});
