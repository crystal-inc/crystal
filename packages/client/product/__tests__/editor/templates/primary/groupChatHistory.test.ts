import { expect, it } from 'vitest';
import { groupChatHistory } from '@/features/editor/templates/primary/groupChatHistory';

const now = new Date(2026, 2, 31, 16);
const chat = (id: string, day: number) => ({
  id,
  title: id,
  createdAt: new Date(2026, 2, day).toISOString(),
  running: false,
  paused: false,
});

it('groups by local midnight, with the seven previous calendar dates in one section', () => {
  const sessions = [
    chat('Today', 31),
    chat('Yesterday', 30),
    chat('Week', 24),
    chat('Old', 23),
  ];
  const history = groupChatHistory(sessions, '', 9, null, now);
  expect(
    history.groups.map((group) => [
      group.label,
      group.sessions.map((s) => s.id),
    ]),
  ).toEqual([
    ['Today', ['Today']],
    ['Previous 7 days', ['Yesterday', 'Week']],
    ['Earlier', ['Old']],
  ]);
  expect(history.hasMore).toBe(false);
});

it('keeps the active and running chats visible but filters all titles before paging', () => {
  const sessions = [
    chat('Intro', 31),
    chat('Other', 27),
    chat('Active', 25),
    { ...chat('Running', 20), running: true },
  ];
  const history = groupChatHistory(sessions, '', 1, 'Active', now);
  expect(
    history.groups.flatMap((group) => group.sessions.map((s) => s.id)),
  ).toEqual(['Intro', 'Active', 'Running']);
  expect(history.hasMore).toBe(true);
  expect(groupChatHistory(sessions, ' OtHer ', 1, 'Active', now)).toEqual({
    groups: [{ label: 'Previous 7 days', sessions: [sessions[1]] }],
    hasMore: false,
  });
});
