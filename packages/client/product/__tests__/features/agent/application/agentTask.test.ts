import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import {
  AGENT_STREAM_LOST_MESSAGE,
  NO_AGENT_MODEL_MESSAGE,
  awaitAgentTask,
  startAgentTask,
} from '@/features/agent/application/agentTask';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { openEditorDoc } from '../../../_editorDoc';

const model = (id: string): AgentSessionModelOption =>
  ({
    id,
    displayName: id,
    executionLocation: 'crystal',
    availability: 'available',
    vision: false,
  }) as AgentSessionModelOption;

interface FakeTurn {
  turnId: string;
  phase: string;
  failureCode: string | null;
}

function fakeService(options: { models?: AgentSessionModelOption[] } = {}) {
  let turns: FakeTurn[] = [];
  let connection = 'open';
  const listeners = new Set<() => void>();
  const sendMessage = vi.fn(async () => ({ turnId: 't1' }));
  const createSession = vi.fn(async () => ({ sessionId: 's1' }));
  const service = {
    listModels: async () => ({
      models: options.models ?? [model('m')],
      diagnostics: [],
    }),
    listSessions: async () => [],
    captureLaunch: () => ({ createSession, sendMessage }),
    timelines: {
      getSnapshot: () => ({ timeline: { turns }, connection }),
      subscribe: (_: string, listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  } as unknown as AgentSessionService;
  const emit = () => listeners.forEach((listener) => listener());
  return {
    service,
    sendMessage,
    createSession,
    end(phase: string, failureCode: string | null = null) {
      turns = [{ turnId: 't1', phase, failureCode }];
      emit();
    },
    close() {
      connection = 'closed';
      emit();
    },
  };
}

describe('agent task', () => {
  it('fails readably when no model is available', async () => {
    const editor = await openEditorDoc('agent-task');
    try {
      const documentId = editor.doc.id;
      const fake = fakeService({ models: [] });
      const result = await startAgentTask(fake.service, {
        documentId,
        pageId: 'p',
        selectedIds: [],
        text: 'x',
      });
      expect(result).toEqual({
        kind: 'failed',
        message: NO_AGENT_MODEL_MESSAGE,
      });
      expect(NO_AGENT_MODEL_MESSAGE).toBe(
        'No agent model is available right now.',
      );
      expect(fake.sendMessage).not.toHaveBeenCalled();
    } finally {
      editor.cleanup();
    }
  });

  it('starts a new chat with the page and selection as editor context', async () => {
    const editor = await openEditorDoc('agent-task');
    try {
      const documentId = editor.doc.id;
      const fake = fakeService();
      const result = await startAgentTask(fake.service, {
        documentId,
        pageId: 'p',
        selectedIds: ['n1'],
        text: 'do it',
      });
      expect(result).toEqual({
        kind: 'started',
        sessionId: 's1',
        turnId: 't1',
      });
      expect(fake.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          text: 'do it',
          editorContext: { pageId: 'p', selectedIds: ['n1'] },
        }),
      );
    } finally {
      editor.cleanup();
    }
  });

  it('distinguishes completed, cancelled, failed and lost task streams', async () => {
    const outcomes = [
      ['completed', null, { kind: 'completed' }],
      ['cancelled', null, { kind: 'cancelled' }],
      ['failed', 'internal', { kind: 'failed' }],
    ] as const;
    const started = { sessionId: 's1', turnId: 't1' };
    for (const [phase, code, expected] of outcomes) {
      const fake = fakeService();
      const pending = awaitAgentTask(fake.service, started);
      fake.end(phase, code);
      const result = await pending;
      expect(result).toMatchObject(expected);
      if (result.kind !== 'completed')
        expect(result.message.length).toBeGreaterThan(0);
    }

    const closed = fakeService();
    const pending = awaitAgentTask(closed.service, started);
    closed.close();
    expect(await pending).toEqual({
      kind: 'failed',
      message: AGENT_STREAM_LOST_MESSAGE,
    });
  });
});
