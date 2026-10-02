import { ORPCError } from '@orpc/client';
import { AGENT_SESSION_NOTICE_CODES, AGENT_TURN_FAILURE_CODES } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  agentChildCardLabel,
  agentFailureMessage,
  agentReviewLintLine,
  agentReviewScoreLine,
  agentSessionNotice,
  agentToolCardDetail,
  agentToolCardLabel,
  agentTurnFailureNotice,
  agentUndoNotice,
  agentServerUndoNotice,
  AGENT_UNDO_FAILED_NOTICE,
  polishCount,
} from '@/features/ai-agent/domain/aiNotices';

describe('agent copy', () => {
  it('counts in Polish', () => {
    const forms = ['warstwa', 'warstwy', 'warstw'] as const;
    expect([1, 2, 4, 5, 12, 14, 22, 25].map((n) => polishCount(n, forms))).toEqual([
      '1 warstwa', '2 warstwy', '4 warstwy', '5 warstw', '12 warstw', '14 warstw', '22 warstwy', '25 warstw',
    ]);
  });

  it('labels tool cards from structured facts', () => {
    expect(agentToolCardLabel({ name: 'read', subject: null, count: 0, status: 'completed' })).toBe('Czytanie strony');
    expect(agentToolCardLabel({ name: 'edit', subject: 'Hero', count: 12, status: 'completed' })).toBe('Edycja: Hero · 12 warstw');
    expect(agentToolCardLabel({ name: 'edit', subject: null, count: 2, status: 'running' })).toBe('Edycja');
    expect(agentToolCardLabel({ name: 'look', subject: null, count: 0, status: 'completed' })).toBe('Podgląd');
    expect(agentToolCardLabel({ name: 'guide', subject: 'layout', count: 0, status: 'completed' })).toBe('Wiedza: layout');
    expect(agentToolCardLabel({ name: 'place_icon', subject: 'arrow-right', count: 1, status: 'completed' })).toBe('place_icon: arrow-right');
  });

  it('details lint and failure without raw codes', () => {
    expect(agentToolCardDetail({ status: 'completed', lint: null })).toBeNull();
    expect(agentToolCardDetail({ status: 'completed', lint: { errorCount: 0, warningCount: 0 } })).toBe('Sprawdzenie: bez uwag');
    expect(agentToolCardDetail({ status: 'completed', lint: { errorCount: 2, warningCount: 1 } })).toBe('Sprawdzenie: 2 błędy · 1 ostrzeżenie');
    expect(agentToolCardDetail({ status: 'failed', lint: null })).toBe('Nie powiodło się.');
  });

  it('words every failure and notice code', () => {
    for (const code of AGENT_TURN_FAILURE_CODES) {
      const notice = agentTurnFailureNotice(code);
      expect(notice).toMatchObject({ id: `agent-turn:${code}`, severity: 'error', action: 'retry-turn' });
      expect(notice.message).not.toContain(code);
      expect(notice.message.length).toBeGreaterThan(10);
    }
    for (const code of AGENT_SESSION_NOTICE_CODES) {
      const notice = agentSessionNotice(code, 'warning', `k-${code}`);
      expect(notice).toMatchObject({ id: `agent-notice:k-${code}`, severity: 'warning' });
      expect(notice.message).not.toContain(code);
    }
  });

  it('words the review, children and undo outcomes', () => {
    expect(agentReviewLintLine({ errorCount: 0, warningCount: 0 })).toBe('Lint: bez błędów');
    expect(agentReviewLintLine({ errorCount: 1, warningCount: 3 })).toBe('Lint: 1 błąd · 3 ostrzeżenia');
    expect(agentReviewScoreLine(6.5)).toBe('Ocena projektu: 6,5/10');
    expect(agentChildCardLabel(0)).toBe('Agent pomocniczy 1');
    expect(agentUndoNotice({ undone: 3, remaining: 0 })).toBeNull();
    expect(agentUndoNotice({ undone: 1, remaining: 2 })).toMatchObject({ severity: 'info' });
    expect(agentUndoNotice({ undone: 0, remaining: 0 })).toMatchObject({ severity: 'info' });
  });

  it('uses durable server Undo statuses without referring to a local tab', () => {
    expect(agentServerUndoNotice({ result: 'partial', reverted: 2, skipped: 1 })).toMatchObject({ id: 'agent-undo:partial', severity: 'warning' });
    expect(agentServerUndoNotice({ result: 'conflict', reverted: 0, skipped: 1 })).toMatchObject({ id: 'agent-undo:conflict', severity: 'warning' });
    expect(agentServerUndoNotice({ result: 'already-undone', reverted: 2, skipped: 0 })).toMatchObject({ id: 'agent-undo:already-undone', severity: 'info' });
    expect(agentServerUndoNotice({ result: 'no-writes', reverted: 0, skipped: 0 })).toMatchObject({ id: 'agent-undo:no-writes', severity: 'info' });
    expect(AGENT_UNDO_FAILED_NOTICE.message).toContain('Spróbuj ponownie');
  });

  it('words the agent transport codes', () => {
    expect(agentFailureMessage(new ORPCError('AGENT_TURN_ACTIVE', { status: 409 }))).toBe('Poprzednia odpowiedź jeszcze się nie zakończyła.');
    expect(agentFailureMessage(new ORPCError('AGENT_NOT_FOUND', { status: 404 }))).toBe('Ta rozmowa już nie istnieje.');
    expect(agentFailureMessage(new ORPCError('AGENT_ACCESS_DENIED', { status: 403 }))).toBe('Nie możesz zlecać agentowi pracy w tym dokumencie.');
    expect(agentFailureMessage(new ORPCError('AGENT_MODEL_UNAVAILABLE', { status: 409 }))).toBe('Ten model AI jest teraz niedostępny.');
    expect(agentFailureMessage(new ORPCError('AGENT_INPUT_INVALID', { status: 400 }))).toBe('Tej wiadomości nie można wysłać — jest pusta albo za długa.');
  });
});
