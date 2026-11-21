import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { ORPCError } from '@orpc/client';
import {
  AGENT_SESSION_NOTICE_CODES,
  AGENT_TURN_FAILURE_CODES,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  agentChildCardLabel,
  agentFailureMessage,
  GENERIC_DELIVERY_FAILURE,
  agentSessionNotice,
  agentToolCardDetail,
  agentToolCardLabel,
  agentToolGroupLabel,
  agentTurnFailureNotice,
  agentUndoNotice,
  agentServerUndoNotice,
  AGENT_UNDO_FAILED_NOTICE,
  countWithNoun,
} from '@/features/ai-agent/domain/aiNotices';

describe('agent copy', () => {
  it('counts nouns in English', () => {
    const forms = ['layer', 'layers'] as const;
    expect(
      [1, 2, 4, 5, 12, 14, 22, 25].map((n) => countWithNoun(n, forms)),
    ).toEqual([
      '1 layer',
      '2 layers',
      '4 layers',
      '5 layers',
      '12 layers',
      '14 layers',
      '22 layers',
      '25 layers',
    ]);
  });

  it('labels tool cards from structured facts', () => {
    expect(
      agentToolCardLabel({
        name: 'read',
        subject: null,
        count: 0,
        status: 'completed',
      }),
    ).toBe('Reading page');
    expect(
      agentToolCardLabel({
        name: 'edit',
        subject: 'Hero',
        count: 12,
        status: 'completed',
      }),
    ).toBe('Editing');
    expect(
      agentToolCardLabel({
        name: 'edit',
        subject: null,
        count: 2,
        status: 'running',
      }),
    ).toBe('Editing');
    expect(
      agentToolCardLabel({
        name: 'look',
        subject: null,
        count: 0,
        status: 'completed',
      }),
    ).toBe('Viewed an image');
    expect(
      agentToolCardLabel({
        name: 'guide',
        subject: 'layout',
        count: 0,
        status: 'completed',
      }),
    ).toBe('Guidance: layout');
    expect(
      agentToolCardLabel({
        name: 'place_icon',
        subject: 'arrow-right',
        count: 1,
        status: 'completed',
      }),
    ).toBe('Icon: arrow-right');
  });

  it.each(['running', 'completed', 'failed'] as const)(
    'keeps the edit label concise when %s, regardless of frame or layer count',
    (status) => {
      for (const subject of [null, 'Hero']) {
        for (const count of [0, 1, 12]) {
          expect(
            agentToolCardLabel({ name: 'edit', subject, count, status }),
          ).toBe('Editing');
        }
      }
    },
  );

  it('labels browser activity and captured previews in chat', () => {
    const browser = { name: 'browser', subject: null, count: 0 };
    expect(agentToolCardLabel({ ...browser, status: 'running' })).toBe(
      'Using browser',
    );
    expect(
      agentToolCardLabel({ ...browser, status: 'completed', hasPreview: true }),
    ).toBe('Browser preview');
    expect(agentToolGroupLabel({ name: 'browser', status: 'completed' })).toBe(
      'Browser activity',
    );
  });

  it.each([
    ['running', 0, 'Starting code work'],
    ['completed', 0, 'Started code work'],
    ['completed', 2, 'Started code work on 2 layers'],
  ] as const)(
    'labels code work when %s with %s target layers',
    (status, count, expected) => {
      expect(
        agentToolCardLabel({ name: 'begin_work', subject: 'code', status, count }),
      ).toBe(expected);
    },
  );

  it.each([
    ['ready', 'running', 2, 'Marking 2 layers as ready for dev'],
    ['already_ready', 'completed', 2, '2 layers already ready for dev'],
    ['not_ready', 'completed', 1, 'Cleared ready for dev on 1 layer'],
    ['already_not_ready', 'completed', 2, 'Ready for dev already off on 2 layers'],
    [null, 'completed', 1, 'Updated ready for dev'],
  ] as const)(
    'labels ready for dev activity %s when %s',
    (subject, status, count, expected) => {
      expect(
        agentToolCardLabel({ name: 'set_ready_for_dev', subject, status, count }),
      ).toBe(expected);
    },
  );

  it.each([
    ['save_sync:out_of_sync', 'Code is out of sync'],
    ['remove_sync:in_sync', 'Code is in sync'],
    ['remove_sync', 'Code mapping request finished'],
  ])('uses recorded code status for %s', (subject, expected) => {
    expect(
      agentToolCardLabel({ name: 'code_project', subject, status: 'completed', count: 0 }),
    ).toBe(expected);
  });

  it.each([
    ['assets', 'Checking assets'],
    ['unrecognized_internal_tool', 'Using tool'],
  ])('uses a readable title for %s', (name, label) => {
    expect(
      agentToolCardLabel({ name, subject: null, count: 0, status: 'running' }),
    ).toBe(label);
  });

  it.each([
    ['find_context', 'Searching canvas'],
    ['inspect', 'Inspecting canvas'],
  ] as const)('uses a readable activity label for %s', (name, label) => {
    expect(agentToolCardLabel({ name, subject: null, count: 0, status: 'running' })).toBe(label);
    expect(agentToolGroupLabel({ name, status: 'completed' })).toBe(label);
  });

  it.each([
    ['running', 'Subagents working'],
    ['completed', 'Waited for subagents'],
    ['failed', 'Subagents working'],
  ] as const)('describes subagent waits when %s', (status, expected) => {
    expect(
      agentToolCardLabel({
        name: 'wait_agents',
        subject: null,
        count: 0,
        status,
      }),
    ).toBe(expected);
    expect(agentToolGroupLabel({ name: 'wait_agents', status })).toBe(expected);
  });

  it.each([
    ['send', 0, 'Sending message to subagent'],
    ['send', 1, 'Sending message to subagent'],
    ['send', 2, 'Sending message to subagents'],
    ['list', 0, 'Checking subagents'],
    ['cancel', 1, 'Stopping subagent'],
    ['cancel', 3, 'Stopping subagents'],
    ['add_frames', 1, 'Updating subagent assignment'],
    ['add_frames', 2, 'Updating subagent assignments'],
    [null, 0, 'Managing subagents'],
    ['unknown-action', 2, 'Managing subagents'],
  ] as const)(
    'describes subagent management action %s for %s agents',
    (subject, count, expected) => {
      for (const status of ['running', 'completed', 'failed'] as const) {
        expect(
          agentToolCardLabel({ name: 'manage_agents', subject, count, status }),
        ).toBe(expected);
      }
    },
  );

  it('keeps groups of subagent management calls neutral across mixed actions', () => {
    for (const status of ['running', 'completed', 'failed'] as const) {
      expect(agentToolGroupLabel({ name: 'manage_agents', status })).toBe(
        'Managing subagents',
      );
    }
  });

  it.each([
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
  ])(
    'labels %s without exposing native tool details',
    (name, label, completedLabel?: string) => {
      for (const status of ['running', 'completed', 'failed'] as const) {
        expect(
          agentToolCardLabel({
            name,
            subject: '/private/workspace/secret.txt --raw-command',
            count: 3,
            status,
          }),
        ).toBe(status === 'completed' ? (completedLabel ?? label) : label);
      }
    },
  );

  it.each([
    ['running', 'Searching images on Pexels'],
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

  it('shows actual tool failures, without automatic lint details', () => {
    expect(agentToolCardDetail({ status: 'completed' })).toBeNull();
    expect(agentToolCardDetail({ status: 'running' })).toBeNull();
    expect(agentToolCardDetail({ status: 'failed' })).toBe('Failed.');
  });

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

  it('words children and undo outcomes', () => {
    expect(agentChildCardLabel(0)).toBe('Subagent 1');
    expect(agentUndoNotice({ undone: 3, remaining: 0 })).toBeNull();
    expect(agentUndoNotice({ undone: 1, remaining: 2 })).toMatchObject({
      severity: 'info',
    });
    expect(agentUndoNotice({ undone: 0, remaining: 0 })).toMatchObject({
      severity: 'info',
    });
  });

  it('uses durable server Undo statuses without referring to a local tab', () => {
    expect(
      agentServerUndoNotice({ result: 'partial', reverted: 2, skipped: 1 }),
    ).toMatchObject({ id: 'agent-undo:partial', severity: 'warning' });
    expect(
      agentServerUndoNotice({ result: 'conflict', reverted: 0, skipped: 1 }),
    ).toMatchObject({ id: 'agent-undo:conflict', severity: 'warning' });
    expect(
      agentServerUndoNotice({
        result: 'already-undone',
        reverted: 2,
        skipped: 0,
      }),
    ).toMatchObject({ id: 'agent-undo:already-undone', severity: 'info' });
    expect(
      agentServerUndoNotice({ result: 'no-writes', reverted: 0, skipped: 0 }),
    ).toMatchObject({ id: 'agent-undo:no-writes', severity: 'info' });
    expect(AGENT_UNDO_FAILED_NOTICE.message).toContain('Try again');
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
