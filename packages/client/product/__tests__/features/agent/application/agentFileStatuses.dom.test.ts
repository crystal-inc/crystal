import { beforeEach, expect, it, vi } from 'vitest';
import { createAgentFileStatuses } from '@/features/agent/application/agentFileStatuses';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';

const file = { documentId: 'landing', libraryId: 'library' };
const other = { documentId: 'icons', libraryId: 'library' };
/** Crystal was quit and opened again: its window is a new one. */
const restart = () => sessionStorage.clear();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it('tells its readers about a change, and only about a change', () => {
  const statuses = createAgentFileStatuses('person');
  const listener = vi.fn();
  const unsubscribe = statuses.subscribe(listener);
  statuses.set(file, 'working', true);
  statuses.set(file, 'working', true);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(statuses.getSnapshot()(file)).toBe('working');
  statuses.set(file, null, false);
  statuses.set(file, null, false);
  expect(listener).toHaveBeenCalledTimes(2);
  expect(statuses.getSnapshot()(file)).toBeUndefined();
  unsubscribe();
  statuses.set(file, 'paused', false);
  expect(listener).toHaveBeenCalledTimes(2);
});

it('a reloaded window still knows which work it was following', () => {
  const statuses = createAgentFileStatuses('person');
  statuses.set(file, 'working', true);
  statuses.set(other, 'paused', false);
  const reloaded = createAgentFileStatuses('person');
  expect(reloaded.getSnapshot()(file)).toBe('working');
  expect(reloaded.followed()).toEqual([file]);
});

it('follows an agent whose question was seen and is still unanswered', () => {
  const statuses = createAgentFileStatuses('person');
  statuses.set(file, 'needs-you', true);
  const listener = vi.fn();
  statuses.subscribe(listener);
  statuses.set(file, null, true);
  expect(listener).toHaveBeenCalledTimes(1);
  const reloaded = createAgentFileStatuses('person');
  expect(reloaded.getSnapshot()(file)).toBeUndefined();
  expect(reloaded.followed()).toEqual([file]);
  restart();
  const restarted = createAgentFileStatuses('person');
  expect(restarted.getSnapshot()(file)).toBe('paused');
  expect(restarted.followed()).toEqual([]);
});

it('after a restart unfinished work reads as paused, and nothing is followed', () => {
  const statuses = createAgentFileStatuses('person');
  statuses.set(file, 'working', true);
  statuses.set(other, 'needs-you', true);
  restart();
  const restarted = createAgentFileStatuses('person');
  expect(restarted.getSnapshot()(file)).toBe('paused');
  expect(restarted.getSnapshot()(other)).toBe('paused');
  expect(restarted.followed()).toEqual([]);
  // Reloading this new window must not take that work up either.
  expect(createAgentFileStatuses('person').followed()).toEqual([]);
});

it('keeps accounts and libraries with the same file id apart', () => {
  const statuses = createAgentFileStatuses('person');
  statuses.set(file, 'working', true);
  expect(
    statuses.getSnapshot()({ documentId: 'landing', libraryId: 'another' }),
  ).toBeUndefined();
  expect(
    createAgentFileStatuses('somebody else').getSnapshot()(file),
  ).toBeUndefined();
});

it.each([
  ['text that is not JSON', () => localStorage.setItem(key(), '{')],
  ['another shape', () => appShellStorage.set(name, { files: 1 })],
  [
    'a status of a newer version',
    () =>
      appShellStorage.set(name, [
        { ...file, status: 'dreaming', unfinished: false },
        { ...other, status: 'paused', unfinished: false },
      ]),
  ],
])('reads what it cannot understand as no status: %s', (_, store) => {
  store();
  const statuses = createAgentFileStatuses('person');
  expect(statuses.getSnapshot()(file)).toBeUndefined();
  statuses.set(file, 'working', true);
  expect(createAgentFileStatuses('person').getSnapshot()(file)).toBe('working');
});

const name = 'agent-file-status:person';
const key = () => `app-shell:${name}`;
