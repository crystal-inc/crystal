import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { AgentSessionIdSchema, AgentTurnIdSchema } from '../agent/contract';
import { LocalAiIdSchema } from './id';

export const AGENT_REQUEST_LIMITS = {
  command: 4096,
  path: 1024,
  paths: 16,
  title: 200,
  question: 1000,
  optionLabel: 200,
  optionDescription: 500,
  options: 8,
  answerText: 4000,
} as const;

export const AgentUserRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('command'),
    command: z.string().min(1).max(AGENT_REQUEST_LIMITS.command),
  }),
  z.strictObject({
    kind: z.literal('edit'),
    paths: z
      .array(z.string().min(1).max(AGENT_REQUEST_LIMITS.path))
      .min(1)
      .max(AGENT_REQUEST_LIMITS.paths),
  }),
  z.strictObject({
    kind: z.literal('tool'),
    title: z.string().min(1).max(AGENT_REQUEST_LIMITS.title),
  }),
  z.strictObject({
    kind: z.literal('question'),
    question: z.string().min(1).max(AGENT_REQUEST_LIMITS.question),
    options: z
      .array(
        z.strictObject({
          label: z.string().min(1).max(AGENT_REQUEST_LIMITS.optionLabel),
          description: z.string().min(1).max(AGENT_REQUEST_LIMITS.optionDescription).optional(),
        }),
      )
      .max(AGENT_REQUEST_LIMITS.options),
  }),
]);
export type AgentUserRequest = z.infer<typeof AgentUserRequestSchema>;

export const AgentApprovalAnswerSchema = z.enum(['allow', 'allow-for-conversation', 'deny']);
export type AgentApprovalAnswer = z.infer<typeof AgentApprovalAnswerSchema>;

export const AgentUserAnswerSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('approval'),
    answer: AgentApprovalAnswerSchema,
  }),
  z.strictObject({
    kind: z.literal('option'),
    index: z
      .number()
      .int()
      .min(0)
      .max(AGENT_REQUEST_LIMITS.options - 1),
  }),
  z.strictObject({
    kind: z.literal('text'),
    text: z.string().trim().min(1).max(AGENT_REQUEST_LIMITS.answerText),
  }),
]);
export type AgentUserAnswer = z.infer<typeof AgentUserAnswerSchema>;

export const PendingAgentUserRequestSchema = z.strictObject({
  requestId: LocalAiIdSchema,
  sessionId: AgentSessionIdSchema,
  turnId: AgentTurnIdSchema,
  toolCallId: z.string().min(1).max(512),
  request: AgentUserRequestSchema,
  /** Approvals: the answers this agent can take, in card order. Questions: []. */
  answers: z.array(AgentApprovalAnswerSchema).max(3),
});
export type PendingAgentUserRequest = z.infer<typeof PendingAgentUserRequestSchema>;

export const AgentUserRequestStreamItemSchema = z.discriminatedUnion('kind', [
  // The first item is the snapshot.
  z.strictObject({
    kind: z.literal('pending'),
    requests: z.array(PendingAgentUserRequestSchema).max(64),
  }),
  z.strictObject({
    kind: z.literal('opened'),
    request: PendingAgentUserRequestSchema,
  }),
  z.strictObject({ kind: z.literal('closed'), requestId: LocalAiIdSchema }),
]);
export type AgentUserRequestStreamItem = z.infer<typeof AgentUserRequestStreamItemSchema>;

/** Served only by the on-device helper, beside `agent`; the hosted server never mounts it. */
export const localAgentContract = {
  requests: oc
    .input(
      z.strictObject({
        sessionIds: z.array(AgentSessionIdSchema).min(1).max(200),
      }),
    )
    .output(eventIterator(AgentUserRequestStreamItemSchema)),
  answerRequest: oc
    .input(
      z.strictObject({
        requestId: LocalAiIdSchema,
        answer: AgentUserAnswerSchema,
      }),
    )
    .output(z.strictObject({ result: z.enum(['answered', 'gone']) })),
};

/**
 * Encoded in existing tool events so that no reader of the journal meets a new event kind. The
 * names and failure codes are free strings in the contract.
 */
export const AGENT_REQUEST_TOOL_PREFIX = 'native:request:';
const CONVERSATION_SUFFIX = ':conversation';
const REQUEST_KINDS: readonly AgentUserRequest['kind'][] = ['command', 'edit', 'tool', 'question'];

export function agentRequestToolName(
  kind: AgentUserRequest['kind'],
  allowedForConversation = false,
): string {
  return `${AGENT_REQUEST_TOOL_PREFIX}${kind}${allowedForConversation ? CONVERSATION_SUFFIX : ''}`;
}

export function parseAgentRequestToolName(
  name: string,
): { kind: AgentUserRequest['kind']; allowedForConversation: boolean } | null {
  if (!name.startsWith(AGENT_REQUEST_TOOL_PREFIX)) return null;
  let rest = name.slice(AGENT_REQUEST_TOOL_PREFIX.length);
  const allowedForConversation = rest.endsWith(CONVERSATION_SUFFIX);
  if (allowedForConversation) rest = rest.slice(0, -CONVERSATION_SUFFIX.length);
  const kind = REQUEST_KINDS.find((candidate) => candidate === rest);
  return kind ? { kind, allowedForConversation } : null;
}

export const AGENT_REQUEST_FAILURE_CODES = {
  denied: 'request-denied',
  cancelled: 'request-cancelled',
} as const;

const SUBJECT_MAX = 200;

function collapseFirstLine(text: string): string {
  const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? '';
  const collapsed = firstLine.replace(/\s+/g, ' ').trim();
  return collapsed.length > SUBJECT_MAX ? `${collapsed.slice(0, SUBJECT_MAX)}…` : collapsed;
}

/**
 * The row subject: first line, whitespace collapsed, at most 200 characters with a trailing `…`.
 * Edit: the first path, plus ` +N` when there are more paths.
 */
export function agentRequestSubject(request: AgentUserRequest): string {
  switch (request.kind) {
    case 'command':
      return collapseFirstLine(request.command);
    case 'edit': {
      const [first = '', ...more] = request.paths;
      const subject = collapseFirstLine(first);
      return more.length > 0 ? `${subject} +${more.length}` : subject;
    }
    case 'tool':
      return collapseFirstLine(request.title);
    case 'question':
      return collapseFirstLine(request.question);
  }
}
