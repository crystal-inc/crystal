import { z } from 'zod/v4';
import { mcpToolDescriptor } from '../toolDescriptor';

export const COMMENTS_TOOL_LIMITS = {
  maxThreads: 50,
  maxMessages: 50,
  previewChars: 280,
  /** The document store's own limit for one message body. */
  maxBodyChars: 4000,
} as const;

const id = z.string().min(1).max(256);
const body = z.string().trim().min(1).max(COMMENTS_TOOL_LIMITS.maxBodyChars);

export const CommentsInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('list'),
    pageId: id.optional().describe('Only threads pinned to this page.'),
    status: z
      .enum(['open', 'resolved', 'all'])
      .optional()
      .describe('Defaults to "open".'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(COMMENTS_TOOL_LIMITS.maxThreads)
      .optional(),
  }),
  z.strictObject({ action: z.literal('read'), threadId: id }),
  z.strictObject({ action: z.literal('reply'), threadId: id, body }),
  z.strictObject({ action: z.literal('resolve'), threadId: id }),
  z.strictObject({ action: z.literal('reopen'), threadId: id }),
  z.strictObject({
    action: z.literal('edit'),
    threadId: id,
    messageId: id,
    body,
  }),
  z.strictObject({
    action: z.literal('delete'),
    threadId: id,
    messageId: id,
  }),
]);
export type CommentsInput = z.infer<typeof CommentsInputSchema>;

const author = z.strictObject({
  kind: z.enum(['person', 'agent']),
  name: z.string(),
});
const anchor = z.union([
  z.strictObject({
    kind: z.literal('node'),
    pageId: z.string(),
    nodeId: z.string(),
  }),
  z.strictObject({
    kind: z.literal('point'),
    pageId: z.string(),
    x: z.number(),
    y: z.number(),
  }),
]);
export const CommentMessageViewSchema = z.strictObject({
  id: z.string(),
  author,
  body: z.string(),
  createdAt: z.number(),
  edited: z.boolean(),
  deleted: z.boolean(),
  /** Written by this MCP connection, so it may edit or delete it. */
  ownedByThisConnection: z.boolean(),
});
export const CommentThreadSummarySchema = z.strictObject({
  id: z.string(),
  anchor,
  status: z.enum(['open', 'resolved']),
  createdAt: z.number(),
  author,
  messageCount: z.number().int(),
  preview: z.string(),
});
export const CommentsResultSchema = z.union([
  z.strictObject({
    threads: z.array(CommentThreadSummarySchema),
    total: z.number().int(),
  }),
  z.strictObject({
    thread: CommentThreadSummarySchema.extend({
      messages: z.array(CommentMessageViewSchema),
      omittedMessages: z.number().int(),
    }),
  }),
  z.strictObject({
    threadId: z.string(),
    messageId: z.string().optional(),
    status: z.enum(['open', 'resolved']).optional(),
    deleted: z.enum(['message', 'thread']).optional(),
  }),
]);
export type CommentsResult = z.infer<typeof CommentsResultSchema>;

export const COMMENTS_DESCRIPTION =
  'Read and answer the document’s comment threads. list (open threads by default, optionally per page) → read a thread → reply, resolve or reopen it. Replies appear to everyone as written by Crystal. edit and delete work only on messages this MCP connection wrote; people’s messages cannot be changed. Writing needs edit access to the document.';
export const COMMENTS_TOOL = mcpToolDescriptor(
  'comments',
  COMMENTS_DESCRIPTION,
  CommentsInputSchema,
  false,
);
