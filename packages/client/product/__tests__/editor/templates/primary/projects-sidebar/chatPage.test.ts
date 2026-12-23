import { expect, it } from 'vitest';
import { chatPage } from '@/features/editor/templates/primary/projects-sidebar/chatPage';

const chat = (id: string, running = false) => ({
  id,
  title: id,
  createdAt: '2026-03-31T16:00:00.000Z',
  running,
  paused: false,
});
const chats = [
  chat('Intro'),
  chat('Other'),
  chat('Active'),
  chat('Running', true),
];
const ids = (page: ReturnType<typeof chatPage>) =>
  page.chats.map(({ id }) => id);

it('pages the chats, keeping the open one and those at work in reach', () => {
  const page = chatPage(chats, '', 1, 'Active');
  expect(ids(page)).toEqual(['Intro', 'Active', 'Running']);
  expect(page.hasMore).toBe(true);
  expect(chatPage(chats, '', 4, null).hasMore).toBe(false);
});

it('searches every title before paging', () => {
  const page = chatPage(chats, ' OtHer ', 1, 'Active');
  expect(ids(page)).toEqual(['Other']);
  expect(page.hasMore).toBe(false);
});
