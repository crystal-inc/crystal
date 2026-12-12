import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { ORPCError } from '@orpc/client';
import {
  AGENT_SESSION_NOTICE_CODES,
  AGENT_TURN_FAILURE_CODES,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  AI_NOTICE_ACTION_LABELS,
  agentSignedOutNotice,
  agentChildCardLabel,
  agentFailureMessage,
  GENERIC_DELIVERY_FAILURE,
  agentSessionNotice,
  agentToolCardLabel,
  agentTurnFailureNotice,
  agentTurnOutcomeNotice,
} from '@/features/ai-agent/domain/aiNotices';

describe('agent copy', () => {
  it('uses public tool labels while keeping native subjects out of the card', () => {
    const tools = [
      ['native:claude:Bash', 'Running command', 'Ran command'],
      ['native:claude:TaskStop', 'Stopping command'],
      ['native:claude:Read', 'Reading file'],
      ['native:claude:Edit', 'Editing file'],
      ['native:claude:Write', 'Writing file'],
      ['native:claude:WebSearch', 'Searching web'],
      ['native:claude:WebFetch', 'Reading web page'],
      ['native:claude:Glob', 'Searching files'],
      ['native:claude:Grep', 'Searching files'],
      ['native:codex:exec_command', 'Running command', 'Ran command'],
      ['native:codex:write_stdin', 'Running command', 'Ran command'],
      ['native:codex:apply_patch', 'Editing files'],
      ['native:codex:web_search', 'Searching web'],
      ['native:codex:web.run', 'Searching web'],
      ['look', 'Viewed an image'],
      ['native:codex:view_image', 'Viewed an image'],
      ['native:other:unrecognized_private_tool', 'Using tool'],
    ] as const;
    const subject = '/private/workspace/secret.txt --raw-command';

    for (const [name, label, completedLabel] of tools) {
      const inputs = { name, subject, count: 3 };
      expect(agentToolCardLabel({ ...inputs, status: 'running' }), name).toBe(
        label,
      );
      if (completedLabel) {
        expect(
          agentToolCardLabel({ ...inputs, status: 'completed' }),
          name,
        ).toBe(completedLabel);
        expect(agentToolCardLabel({ ...inputs, status: 'failed' }), name).toBe(
          label,
        );
      }
    }

    const unknown = {
      name: 'native:other:unrecognized_private_tool',
      subject,
      count: 3,
    };
    expect(agentToolCardLabel({ ...unknown, status: 'completed' })).toBe(
      'Using tool',
    );
    expect(agentToolCardLabel({ ...unknown, status: 'failed' })).toBe(
      'Using tool',
    );
  });

  it.each([
    ['completed', 'Searched images on Pexels'],
    ['failed', 'Searching images on Pexels'],
  ] as const)(
    'labels image search %s without claiming unsuccessful work completed',
    (status, expected) => {
      expect(
        agentToolCardLabel({
          name: 'search_images',
          subject: null,
          count: 0,
          status,
        }),
      ).toBe(expected);
    },
  );

  it('words every failure and notice code', () => {
    for (const code of AGENT_TURN_FAILURE_CODES) {
      const notice = agentTurnFailureNotice(code);
      expect(notice).toMatchObject({
        id: `agent-turn:${code}`,
        severity: 'error',
        action: 'retry-turn',
      });
      expect(notice.message).not.toBe(code);
      expect(notice.message.length).toBeGreaterThan(10);
    }
    for (const code of AGENT_SESSION_NOTICE_CODES) {
      if (code === 'lint-unavailable') continue;
      const notice = agentSessionNotice(code, 'warning', `k-${code}`);
      expect(notice).toMatchObject({
        id: `agent-notice:k-${code}`,
        severity: 'warning',
      });
      expect(notice.message).not.toContain(code);
    }
  });

  it('offers retry for a turn interrupted by the local editor lifetime', () => {
    expect(agentTurnFailureNotice('interrupted')).toEqual({
      id: 'agent-turn:interrupted',
      severity: 'error',
      message: 'This turn was interrupted. Try again to continue.',
      action: 'retry-turn',
    });
  });

  it('tells a full context apart from a spent token budget', () => {
    const history = agentTurnFailureNotice('history-limit').message;
    expect(history).not.toBe(agentTurnFailureNotice('token-budget').message);
    expect(history).toMatch(/smaller part of the design/);
  });

  it('labels child agents', () => {
    expect(agentChildCardLabel(0)).toBe('Subagent 1');
  });

  it('words the agent transport codes', () => {
    expect(
      agentFailureMessage(new ORPCError('AGENT_TURN_ACTIVE', { status: 409 })),
    ).toBe('The previous response is still in progress.');
    expect(
      agentFailureMessage(new ORPCError('AGENT_NOT_FOUND', { status: 404 })),
    ).toBe('This conversation no longer exists.');
    expect(
      agentFailureMessage(
        new ORPCError('AGENT_ACCESS_DENIED', { status: 403 }),
      ),
    ).toBe('You cannot ask the agent to work on this document.');
    expect(
      agentFailureMessage(
        new ORPCError('AGENT_MODEL_UNAVAILABLE', { status: 409 }),
      ),
    ).toBe('This AI model is currently unavailable.');
    expect(
      agentFailureMessage(
        new ORPCError('AGENT_INPUT_INVALID', { status: 400 }),
      ),
    ).toBe('This message cannot be sent because it is empty or too long.');
    expect(agentFailureMessage(new Error('DOCUMENT_SYNC_PENDING'))).toBe(
      'This document is still syncing. Please try again.',
    );
  });
});

it('R172 typed local edit denial gets fixed actionable copy without raw details or implied renewed access', () => {
  const error = new WorkspaceEditDeniedError();
  error.message = 'private name/session/link fixture detail';
  expect(agentFailureMessage(error, GENERIC_DELIVERY_FAILURE)).toBe(
    'You need edit access to ask the agent to work on this workspace.',
  );
});
it('R172 unknown forged edit code/message, authentication and cancellation remain sanitized', () => {
  const forged = Object.assign(
    new Error('private name/session/link fixture detail'),
    { code: 'WORKSPACE_EDIT_DENIED' },
  );
  expect(agentFailureMessage(forged, GENERIC_DELIVERY_FAILURE)).toBe(
    GENERIC_DELIVERY_FAILURE,
  );
  expect(
    agentFailureMessage(
      new Error('This workspace is currently read only.'),
      GENERIC_DELIVERY_FAILURE,
    ),
  ).toBe(GENERIC_DELIVERY_FAILURE);
  expect(
    agentFailureMessage(
      new ORPCError('UNAUTHORIZED'),
      GENERIC_DELIVERY_FAILURE,
    ),
  ).not.toContain('edit access');
  expect(
    agentFailureMessage(
      new DOMException('raw private cancellation', 'AbortError'),
      GENERIC_DELIVERY_FAILURE,
    ),
  ).toBe('Sending was cancelled.');
});

describe('agentTurnOutcomeNotice', () => {
  const failureMessage = 'The agent stopped.';
  const base = {
    code: 'model-failed',
    failureMessage,
    latestFailed: true,
  } as const;
  const stored = agentTurnFailureNotice(
    'model-failed',
    undefined,
    failureMessage,
  );
  it('reads the latest failed turn of a signed-out agent as a sign-out', () => {
    expect(
      agentTurnOutcomeNotice({
        ...base,
        agent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
      }),
    ).toEqual({
      id: 'agent-turn:signed-out',
      severity: 'error',
      message: 'You’ve been signed out of Gemini CLI.',
      action: 'retry-turn',
    });
  });
  it('keeps the stored text of an older turn', () => {
    expect(
      agentTurnOutcomeNotice({
        ...base,
        latestFailed: false,
        agent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
      }),
    ).toEqual(stored);
  });
  it.each([
    ['signed-in', { signIn: 'signed-in' as const }],
    ['never-signed-in', { signIn: 'never-signed-in' as const }],
    ['absent', undefined],
  ])('keeps the stored text for an agent that is %s', (_name, agent) => {
    expect(agentTurnOutcomeNotice({ ...base, agent })).toEqual(stored);
  });
  it.each([undefined, '  '])('omits an unknown name (%j)', (displayName) => {
    expect(
      agentTurnOutcomeNotice({
        ...base,
        agent: { signIn: 'signed-out', displayName },
      }).message,
    ).toBe('You’ve been signed out.');
  });
  it('reinterprets only model-failed', () => {
    expect(
      agentTurnOutcomeNotice({
        ...base,
        code: 'model-refused',
        agent: { signIn: 'signed-out', displayName: 'Gemini CLI' },
      }),
    ).toEqual(
      agentTurnFailureNotice('model-refused', undefined, failureMessage),
    );
  });
});

describe('agentSignedOutNotice', () => {
  it('names only the terminal command for a terminal-only agent', () => {
    expect(AI_NOTICE_ACTION_LABELS['reconnect-agent']).toBe('Reconnect');
    expect(
      agentSignedOutNotice({
        agentId: 'acp:opencode',
        loginCommand: 'opencode acp --login',
        terminalOnly: true,
      }),
    ).toEqual({
      id: 'agent-signed-out:acp:opencode',
      severity: 'warning',
      message: 'You’ve been signed out',
      detail: 'Run opencode acp --login in your terminal.',
    });
  });

  it('offers only Reconnect for a terminal-only agent without a command', () => {
    expect(
      agentSignedOutNotice({ agentId: 'acp:opencode', terminalOnly: true }),
    ).toEqual({
      id: 'agent-signed-out:acp:opencode',
      severity: 'warning',
      message: 'You’ve been signed out',
      action: 'reconnect-agent',
    });
  });

  it('omits the detail when the agent can sign in from Crystal', () => {
    const notice = agentSignedOutNotice({
      agentId: 'acp:gemini',
      loginCommand: 'gemini login',
      terminalOnly: false,
    });
    expect('detail' in notice).toBe(false);
    expect(notice.action).toBe('reconnect-agent');
  });
});
