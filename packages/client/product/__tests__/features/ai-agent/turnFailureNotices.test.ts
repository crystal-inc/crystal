import { describe, expect, it } from 'vitest';
import { ConversationTurnFailureCodeSchema } from '@repo/api-contracts';
import {
  CANVAS_WORK_CONNECTION_FAILED,
  CANVAS_WORK_FAILURE,
  composerNotices,
  conversationTurnMessage,
  turnFailureMessage,
  turnFailureRecord,
} from '@/features/ai-agent/domain/aiNotices';

describe('turn failure causes', () => {
  it('words every closed failure code, and never shows the code itself', () => {
    for (const code of ConversationTurnFailureCodeSchema.options) {
      const message = turnFailureMessage(code);
      expect(message.trim()).not.toBe('');
      expect(message).not.toContain(code);
      expect(conversationTurnMessage('failed', turnFailureRecord(code))).toBe(
        message,
      );
    }
  });

  it('falls back to the status sentence for a code this client does not know', () => {
    expect(
      conversationTurnMessage('failed', 'turn-failure:from-a-newer-server'),
    ).toBe('Agent nie ukończył tej odpowiedzi.');
  });

  it('words known live run diagnostics instead of the server text', () => {
    const notices = composerNotices({
      runDiagnostics: [
        {
          level: 'error',
          code: 'google-vertex.timeout',
          message: 'Gemini could not complete this turn.',
        },
        {
          level: 'warning',
          code: CANVAS_WORK_CONNECTION_FAILED,
          message: CANVAS_WORK_FAILURE,
        },
      ],
    });
    expect(notices.map((notice) => notice.message)).toEqual([
      turnFailureMessage('model-timeout'),
      CANVAS_WORK_FAILURE,
    ]);
  });

  it('does not expose unknown server diagnostic details', () => {
    const secret = 'provider API key sk-test-secret-123';
    const notices = composerNotices({
      runDiagnostics: [
        {
          level: 'error',
          code: 'provider.unrecognized-failure',
          message: secret,
        },
      ],
    });

    expect(notices).toEqual([
      {
        id: 'run:provider.unrecognized-failure:0',
        severity: 'error',
        message: 'Wystąpił błąd podczas pracy agenta.',
      },
    ]);
    expect(JSON.stringify(notices)).not.toContain(secret);
  });
});
