import type {
  AgentApprovalAnswer,
  AgentUserAnswer,
  AgentUserRequest,
} from '@repo/api-contracts';
import {
  AGENT_REQUEST_APPROVAL_LABELS,
  AGENT_REQUEST_OTHER_ANSWER_LABEL,
} from '@/features/ai-agent/domain/aiNotices';

const APPROVAL_ORDER: readonly AgentApprovalAnswer[] = [
  'allow',
  'allow-for-conversation',
  'deny',
];

type AnswerChoice = Readonly<{
  key: string;
  label: string;
  answer: AgentUserAnswer | null;
}>;

export function agentRequestChoices(
  request: AgentUserRequest,
  answers: readonly AgentApprovalAnswer[],
): readonly AnswerChoice[] {
  return request.kind === 'question'
    ? [
        ...request.options.map(({ label }, index): AnswerChoice => ({
          key: String(index),
          label,
          answer: { kind: 'option', index },
        })),
        { key: 'other', label: AGENT_REQUEST_OTHER_ANSWER_LABEL, answer: null },
      ]
    : APPROVAL_ORDER.filter((answer) => answers.includes(answer)).map(
        (answer) => ({
          key: answer,
          label: AGENT_REQUEST_APPROVAL_LABELS[answer],
          answer: { kind: 'approval', answer },
        }),
      );
}

export function agentRequestSubjectBlock(
  request: AgentUserRequest,
): string | null {
  switch (request.kind) {
    case 'command':
      return request.command;
    case 'edit':
      return request.paths.join('\n');
    case 'tool':
      return request.title;
    case 'question':
      return null;
  }
}
