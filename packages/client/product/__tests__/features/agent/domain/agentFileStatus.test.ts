import { expect, it } from 'vitest';
import {
  AGENT_FILE_STATUS_LABELS,
  agentChatStatus,
  agentFileStatus,
} from '@/features/agent/domain/agentFileStatus';

it.each([
  ['queued', {}, 'working'],
  ['running', {}, 'working'],
  ['running', { question: 'unseen' }, 'needs-you'],
  // It waits, so it does not work; the person knows, so there is no news.
  ['running', { question: 'seen' }, null],
  ['paused', {}, 'paused'],
  // Its question went with the pause; a request still listed is a stale one.
  ['paused', { question: 'unseen' }, 'paused'],
  ['completed', { endUnseen: true }, 'done'],
  ['completed', {}, null],
  ['failed', { endUnseen: true }, 'failed'],
  ['failed', {}, null],
  ['cancelled', { endUnseen: true }, null],
  [null, {}, null],
] as const)('a chat whose turn is %s with %o: %s', (turn, news, status) => {
  expect(agentChatStatus(turn, news)).toBe(status);
});

it('a file shows its most pressing chat', () => {
  const byUrgency = [
    'needs-you',
    'failed',
    'working',
    'paused',
    'done',
  ] as const;
  byUrgency.forEach((status, index) =>
    expect(agentFileStatus([null, ...byUrgency.slice(index).reverse()])).toBe(
      status,
    ),
  );
  expect(agentFileStatus([null])).toBeNull();
  expect(agentFileStatus([])).toBeNull();
});

it('says each status in words', () => {
  expect(AGENT_FILE_STATUS_LABELS).toEqual({
    'needs-you': 'Needs you',
    failed: 'Failed',
    working: 'Working',
    paused: 'Paused',
    done: 'Done',
  });
});
