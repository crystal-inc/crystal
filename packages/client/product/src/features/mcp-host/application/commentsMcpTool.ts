import {
  buildMcpToolResult,
  McpToolError,
} from '@repo/api-contracts/mcp-host/relay';
import {
  COMMENTS_TOOL,
  COMMENTS_TOOL_LIMITS,
  CommentsInputSchema,
  type CommentsResult,
} from '@repo/api-contracts/mcp-host/editor-tools';
import {
  CommentValidationError,
  type CommentAuthor,
  type CommentMessage,
  type CommentThread,
  type WorkspaceDoc,
} from '@repo/workspace';
import {
  parseToolInput,
  type EditorMcpTool,
} from './editorMcpTools';

/** Every MCP message is the agent's: it reads as Crystal to collaborators, like a hand-off. */
const AGENT: CommentAuthor = { kind: 'agent' };
const AGENT_NAME = 'Crystal';
/** More messages than one connection plausibly writes; the oldest ids are forgotten first. */
const MAX_OWNED_MESSAGES = 1024;

function authorView(author: CommentAuthor) {
  return author.kind === 'agent'
    ? { kind: 'agent' as const, name: AGENT_NAME }
    : { kind: 'person' as const, name: author.name };
}

function anchorView(thread: CommentThread) {
  const { anchor } = thread;
  return anchor.kind === 'node'
    ? { kind: 'node' as const, pageId: anchor.pageId, nodeId: anchor.nodeId }
    : {
        kind: 'point' as const,
        pageId: anchor.pageId,
        x: anchor.x,
        y: anchor.y,
      };
}

function visible(messages: readonly CommentMessage[]) {
  return messages.filter((message) => !message.deleted);
}

function summary(thread: CommentThread) {
  const messages = visible(thread.messages);
  return {
    id: thread.id,
    anchor: anchorView(thread),
    status: thread.status,
    createdAt: thread.createdAt,
    author: authorView(thread.createdBy),
    messageCount: messages.length,
    preview: (messages[0]?.body ?? '').slice(
      0,
      COMMENTS_TOOL_LIMITS.previewChars,
    ),
  };
}

/**
 * The document's comment threads for an MCP agent, through the document's own
 * `CommentStore`: its validation, author rule and write guard all apply. On
 * top of the store's rule (only the agent's own messages may change), edit and
 * delete are confined to the messages THIS connection wrote, so one agent
 * cannot rewrite another's, or a hand-off's, words.
 */
export function createCommentsMcpTool(
  doc: WorkspaceDoc,
  assertCanEdit: () => void,
): EditorMcpTool {
  const owned = new Map<string, Set<string>>();
  const own = (connectionId: string, messageId: string) => {
    let ids = owned.get(connectionId);
    if (!ids) owned.set(connectionId, (ids = new Set()));
    ids.add(messageId);
    if (ids.size > MAX_OWNED_MESSAGES) ids.delete(ids.values().next().value!);
  };
  const thread = (threadId: string) => {
    const found = doc.comments.getThread(threadId);
    if (!found)
      throw new McpToolError(
        `missing-thread: thread ${threadId} does not exist. List threads with action "list".`,
      );
    return found;
  };
  const write = <T>(fn: () => T): T => {
    assertCanEdit();
    try {
      return fn();
    } catch (error) {
      if (error instanceof CommentValidationError)
        throw new McpToolError(`comment-${error.code}: ${error.message}`);
      throw error;
    }
  };
  return {
    descriptor: COMMENTS_TOOL,
    async execute(input, context) {
      const request = parseToolInput(CommentsInputSchema, input);
      const mine = owned.get(context.connectionId);
      switch (request.action) {
        case 'list': {
          const status = request.status ?? 'open';
          const threads = doc.comments
            .listThreads(request.pageId)
            .filter((entry) => status === 'all' || entry.status === status);
          const limit = request.limit ?? COMMENTS_TOOL_LIMITS.maxThreads;
          const result: CommentsResult = {
            // Most recent first: what an agent is usually asked about.
            threads: threads.slice(-limit).reverse().map(summary),
            total: threads.length,
          };
          return buildMcpToolResult(result);
        }
        case 'read': {
          const found = thread(request.threadId);
          const messages = visible(found.messages);
          const kept = messages.slice(-COMMENTS_TOOL_LIMITS.maxMessages);
          const result: CommentsResult = {
            thread: {
              ...summary(found),
              messages: kept.map((message) => ({
                id: message.id,
                author: authorView(message.author),
                body: message.body,
                createdAt: message.createdAt,
                edited: message.editedAt !== undefined,
                deleted: false,
                ownedByThisConnection: mine?.has(message.id) === true,
              })),
              omittedMessages: messages.length - kept.length,
            },
          };
          return buildMcpToolResult(result);
        }
        case 'reply': {
          thread(request.threadId);
          const messageId = write(() =>
            doc.comments.reply(request.threadId, {
              body: request.body,
              author: AGENT,
            }),
          );
          own(context.connectionId, messageId);
          return buildMcpToolResult({ threadId: request.threadId, messageId });
        }
        case 'resolve':
        case 'reopen': {
          thread(request.threadId);
          const status = request.action === 'resolve' ? 'resolved' : 'open';
          write(() => doc.comments.setStatus(request.threadId, status, AGENT));
          return buildMcpToolResult({ threadId: request.threadId, status });
        }
        case 'edit':
        case 'delete': {
          const found = thread(request.threadId);
          if (mine?.has(request.messageId) !== true)
            throw new McpToolError(
              `not-author: message ${request.messageId} was not written by this MCP connection, so it cannot be ${request.action === 'edit' ? 'edited' : 'deleted'}. Reply instead.`,
            );
          if (request.action === 'edit') {
            write(() =>
              doc.comments.editMessage(
                request.threadId,
                request.messageId,
                request.body,
                AGENT,
              ),
            );
            return buildMcpToolResult({
              threadId: request.threadId,
              messageId: request.messageId,
            });
          }
          const whole = found.messages[0]?.id === request.messageId;
          write(() =>
            doc.comments.deleteMessage(
              request.threadId,
              request.messageId,
              AGENT,
            ),
          );
          mine.delete(request.messageId);
          return buildMcpToolResult({
            threadId: request.threadId,
            messageId: request.messageId,
            deleted: whole ? 'thread' : 'message',
          });
        }
      }
    },
    releaseConnection: (connectionId) => owned.delete(connectionId),
  };
}
