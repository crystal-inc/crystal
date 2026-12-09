import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import type { CommentAuthor, WorkspaceDoc } from '@repo/workspace';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { AGENT_STREAM_LOST_MESSAGE } from '@/features/agent/application/agentTask';
import { handOffThread } from '@/features/comments/core/handOffThread';
import { openEditorDoc } from '../../_editorDoc';

const ANA: CommentAuthor = { kind: 'person', accountId: 'ana', name: 'Ana' };

function fakeService(
  models: AgentSessionModelOption[] = [
    {
      id: 'm',
      displayName: 'm',
      executionLocation: 'crystal',
      availability: 'available',
      vision: false,
    } as AgentSessionModelOption,
  ],
) {
  let turns: { turnId: string; phase: string; failureCode: string | null }[] =
    [];
  let connection = 'open';
  const listeners = new Set<() => void>();
  const sendMessage = vi.fn(async (_input: unknown) => ({ turnId: 't1' }));
  const service = {
    listModels: async () => ({ models, diagnostics: [] }),
    listSessions: async () => [],
    captureLaunch: () => ({
      createSession: async () => ({ sessionId: 's1' }),
      sendMessage,
    }),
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

let doc: WorkspaceDoc;
let cleanup: () => void;
beforeEach(async () => {
  const editor = await openEditorDoc('comments-handoff');
  doc = editor.doc;
  cleanup = editor.cleanup;
});
afterEach(() => cleanup());

function nodeThread() {
  return doc.comments.createThread({
    anchor: {
      kind: 'node',
      pageId: 'p1',
      nodeId: 'n1',
      offsetX: 1,
      offsetY: 2,
      fallbackX: 3,
      fallbackY: 4,
    },
    body: 'Make it blue',
    author: ANA,
  });
}

async function started(fake: ReturnType<typeof fakeService>, threadId: string) {
  const result = await handOffThread(fake.service, doc, threadId);
  if (result.kind !== 'started') throw new Error(result.message);
  return result;
}

describe('handOffThread', () => {
  it('records a running agent message, then completes it', async () => {
    const fake = fakeService();
    const threadId = nodeThread();
    const result = await started(fake, threadId);
    expect(result.sessionId).toBe('s1');
    const running = doc.comments.getThread(threadId)!.messages[1]!;
    expect(running).toMatchObject({
      author: { kind: 'agent' },
      body: 'Working on it…',
      handoff: { sessionId: 's1', turnId: 't1', status: 'running' },
    });
    fake.end('completed');
    await result.finished;
    const done = doc.comments.getThread(threadId)!.messages[1]!;
    expect(done.body).toBe('Done.');
    expect(done.handoff?.status).toBe('completed');
  });

  it('sends the thread as quoted data about the anchored node', async () => {
    const fake = fakeService();
    const threadId = nodeThread();
    doc.comments.reply(threadId, { body: 'and "bigger"', author: ANA });
    await started(fake, threadId);
    const sent = fake.sendMessage.mock.calls[0]![0] as {
      text: string;
      editorContext: unknown;
    };
    expect(sent.editorContext).toEqual({ pageId: 'p1', selectedIds: ['n1'] });
    expect(
      sent.text.startsWith('Address this comment on the selected element.\n\n'),
    ).toBe(true);
    expect(sent.text).toContain(
      JSON.stringify([
        { author: 'Ana', text: 'Make it blue' },
        { author: 'Ana', text: 'and "bigger"' },
      ]),
    );
  });

  it('selects nothing for a point anchor', async () => {
    const fake = fakeService();
    const threadId = doc.comments.createThread({
      anchor: { kind: 'point', pageId: 'p1', x: 10, y: 20 },
      body: 'Add a footer here',
      author: ANA,
    });
    await started(fake, threadId);
    const sent = fake.sendMessage.mock.calls[0]![0] as {
      editorContext: unknown;
    };
    expect(sent.editorContext).toEqual({ pageId: 'p1', selectedIds: [] });
  });

  it('adds nothing when no model is available', async () => {
    const fake = fakeService([]);
    const threadId = nodeThread();
    expect(await handOffThread(fake.service, doc, threadId)).toEqual({
      kind: 'failed',
      message: 'No agent model is available right now.',
    });
    expect(doc.comments.getThread(threadId)!.messages).toHaveLength(1);
  });

  it('marks a failed turn with its notice', async () => {
    const fake = fakeService();
    const threadId = nodeThread();
    const result = await started(fake, threadId);
    fake.end('failed', 'internal');
    await result.finished;
    const message = doc.comments.getThread(threadId)!.messages[1]!;
    expect(message.handoff?.status).toBe('failed');
    expect(message.body.length).toBeGreaterThan(0);
    expect(message.body).not.toBe('Working on it…');
  });

  it('marks a lost stream as failed', async () => {
    const fake = fakeService();
    const threadId = nodeThread();
    const result = await started(fake, threadId);
    fake.close();
    await result.finished;
    const message = doc.comments.getThread(threadId)!.messages[1]!;
    expect(message.handoff?.status).toBe('failed');
    expect(message.body).toBe(AGENT_STREAM_LOST_MESSAGE);
  });
});
