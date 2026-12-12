import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAgentAccessModeStorage } from '@/features/agent/application/agentAccessModeStorage';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

it('persists access modes independently for each account and conversation', () => {
  const first = createAgentAccessModeStorage('account-a');
  const second = createAgentAccessModeStorage('account-b');
  first.save('chat-1', 'ask');
  first.save('chat-2', 'approve-for-me');
  second.save('chat-1', 'accept-edits');

  const reopened = createAgentAccessModeStorage('account-a');
  expect(reopened.read('chat-1')).toBe('ask');
  expect(reopened.read('chat-2')).toBe('approve-for-me');
  expect(second.read('chat-1')).toBe('accept-edits');
  expect(second.read('chat-2')).toBeNull();
});

it('moves the draft mode to the new session', () => {
  const storage = createAgentAccessModeStorage('account-a');
  storage.save('draft:doc-1', 'ask');
  storage.move('draft:doc-1', 'chat-1');
  storage.move('draft:doc-1', 'chat-1');
  expect(storage.read('draft:doc-1')).toBeNull();
  expect(storage.read('chat-1')).toBe('ask');
});

it('keeps the draft until its latest handoff completes', () => {
  const storage = createAgentAccessModeStorage('account-a');
  storage.save('draft:doc-1', 'ask');
  storage.prepareDraftHandoff('draft:doc-1', 'chat-1');
  storage.prepareDraftHandoff('draft:doc-1', 'chat-2');

  storage.completeDraftHandoff('chat-1');
  expect(storage.read('draft:doc-1')).toBe('ask');
  expect(storage.read('chat-1')).toBe('ask');
  expect(storage.read('chat-2')).toBe('ask');

  storage.completeDraftHandoff('chat-2');
  expect(storage.read('draft:doc-1')).toBeNull();
  expect(storage.read('chat-2')).toBe('ask');
});

it('preserves a draft changed during a handoff', () => {
  const storage = createAgentAccessModeStorage('account-a');
  storage.save('draft:doc-1', 'ask');
  storage.prepareDraftHandoff('draft:doc-1', 'chat-1');
  storage.save('draft:doc-1', 'accept-edits');

  storage.completeDraftHandoff('chat-1');
  expect(storage.read('draft:doc-1')).toBe('accept-edits');
  expect(storage.read('chat-1')).toBe('ask');
});
