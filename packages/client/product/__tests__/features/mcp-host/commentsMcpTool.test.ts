import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpToolResult } from '@repo/api-contracts/mcp-host/relay';
import { createCommentsMcpTool } from '@/features/mcp-host/application/commentsMcpTool';
import { withEditorMcpTools } from '@/features/mcp-host/application/editorMcpTools';
import {
  callContext,
  openEditorToolFixture,
  type EditorToolFixture,
} from './_editorToolFixtures';

const person = {
  kind: 'person' as const,
  accountId: 'account',
  name: 'Ada',
};

const structured = (result: McpToolResult) =>
  result.structuredContent as Record<string, unknown>;
const message = (result: McpToolResult) =>
  result.content.map((entry) => ('text' in entry ? entry.text : '')).join('');

describe('comments MCP tool', () => {
  let fixture: EditorToolFixture;
  let canEdit: boolean;
  let threadId: string;

  beforeEach(async () => {
    fixture = await openEditorToolFixture();
    canEdit = true;
    threadId = fixture.doc.comments.createThread({
      anchor: { kind: 'point', pageId: fixture.page.id, x: 10, y: 20 },
      body: 'Make the header calmer',
      author: person,
    });
  });
  afterEach(() => fixture.dispose());

  /** The tool behind a document port that only answers for unknown tools. */
  function port() {
    const tool = createCommentsMcpTool(fixture.doc, () => {
      if (!canEdit) throw new Error('read-only: cannot edit');
    });
    return withEditorMcpTools(
      {
        execute: async () => ({ content: [] }),
        releaseConnection: async () => {},
      },
      [tool],
    );
  }
  const call = (
    execution: ReturnType<typeof port>,
    input: Record<string, unknown>,
    connectionId = 'connection-a',
  ) =>
    execution.execute(
      'comments',
      input as never,
      callContext(connectionId),
    );

  it('lists and reads threads with their messages', async () => {
    const execution = port();
    const list = structured(await call(execution, { action: 'list' }));
    expect(list.total).toBe(1);
    const read = structured(
      await call(execution, { action: 'read', threadId }),
    ) as { thread: { messages: { author: { name: string }; body: string }[] } };
    expect(read.thread.messages).toEqual([
      expect.objectContaining({
        body: 'Make the header calmer',
        author: { kind: 'person', name: 'Ada' },
        ownedByThisConnection: false,
      }),
    ]);
  });

  it('edits and deletes only what this connection wrote', async () => {
    const execution = port();
    const reply = structured(
      await call(execution, { action: 'reply', threadId, body: 'On it' }),
    );
    const messageId = reply.messageId as string;
    const rootId = fixture.doc.comments.getThread(threadId)!.messages[0]!.id;

    const foreign = await call(execution, {
      action: 'edit',
      threadId,
      messageId: rootId,
      body: 'rewritten',
    });
    expect(foreign.isError).toBe(true);
    expect(message(foreign)).toMatch(/^not-author:/);

    const otherConnection = await call(
      execution,
      { action: 'delete', threadId, messageId },
      'connection-b',
    );
    expect(otherConnection.isError).toBe(true);

    const edited = await call(execution, {
      action: 'edit',
      threadId,
      messageId,
      body: 'Done: header is calmer',
    });
    expect(edited.isError).toBeFalsy();
    const deleted = structured(
      await call(execution, { action: 'delete', threadId, messageId }),
    );
    expect(deleted.deleted).toBe('message');
    expect(
      fixture.doc.comments
        .getThread(threadId)!
        .messages.filter((entry) => !entry.deleted)
        .map((entry) => entry.body),
    ).toEqual(['Make the header calmer']);
  });

  it('refuses writes without edit access and forgets a released connection', async () => {
    const execution = port();
    const reply = structured(
      await call(execution, { action: 'reply', threadId, body: 'Mine' }),
    );
    await execution.releaseConnection?.('connection-a');
    const afterRelease = await call(execution, {
      action: 'delete',
      threadId,
      messageId: reply.messageId as string,
    });
    expect(message(afterRelease)).toMatch(/^not-author:/);

    canEdit = false;
    const refused = await call(execution, {
      action: 'resolve',
      threadId,
    });
    expect(refused.isError).toBe(true);
    expect(fixture.doc.comments.getThread(threadId)!.status).toBe('open');
  });
});
