import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createChatRecovery } from '@/features/editor/ai-chat/chatRecovery';

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => {
        saved.set(key, value);
      },
      removeItem: (key: string) => {
        saved.delete(key);
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
const task = {
  id: 'draft-task',
  title: 'Draft task',
  selectedModel: 'model',
  messages: [],
};

it('recovers local unsent task metadata and only an attachment reminder', () => {
  const recovery = createChatRecovery('workspace');
  recovery.rememberTask(task, true);
  recovery.setDrafts({
    [task.id]: {
      text: 'Keep this draft',
      attachments: [
        {
          id: 'file',
          name: 'Reference.png',
          path: '/private/reference.png',
          kind: 'image',
          previewUrl: 'blob:temporary',
        },
      ],
    },
  });
  const restored = createChatRecovery('workspace').getSnapshot();
  expect(restored.localTasks).toEqual([task]);
  expect(restored.drafts[task.id]).toEqual({
    text: 'Keep this draft',
    attachments: [],
    attachmentNotice: 'Reattach files after reload: Reference.png',
  });
  expect([...saved.values()].join('')).not.toContain('/private/');
  expect([...saved.values()].join('')).not.toContain('blob:');
});

it('keeps oversized input in memory, preserves its last saved draft, and reports the storage limit', () => {
  const recovery = createChatRecovery('workspace');
  recovery.rememberTask(task, false);
  recovery.setDrafts({
    [task.id]: { text: 'Last saved draft', attachments: [] },
  });
  const large = 'x'.repeat(1_000_001);
  recovery.setDrafts({ [task.id]: { text: large, attachments: [] } });
  expect(recovery.getSnapshot().drafts[task.id]?.text).toBe(large);
  expect(recovery.getSnapshot().saveError).toContain('storage is full');
  expect(
    createChatRecovery('workspace').getSnapshot().drafts[task.id]?.text,
  ).toBe('Last saved draft');
});

it('prunes empty settled tasks before applying the record bound', () => {
  const recovery = createChatRecovery('workspace');
  for (let index = 0; index < 110; index++) {
    recovery.rememberTask({ ...task, id: `task-${index}` }, false);
    recovery.setDrafts({
      [`task-${index}`]: { text: 'Transient draft', attachments: [] },
    });
    recovery.setDrafts({});
  }
  recovery.rememberTask(task, false);
  recovery.setDrafts({
    [task.id]: { text: 'Retained draft', attachments: [] },
  });
  expect(recovery.getSnapshot().saveError).toBeNull();
  expect(
    Object.keys(createChatRecovery('workspace').getSnapshot().drafts),
  ).toEqual([task.id]);
});

it('removes durable recovery state when its task is deleted or workspace reset', () => {
  const recovery = createChatRecovery('workspace');
  recovery.rememberTask(task, false);
  recovery.setDrafts({ [task.id]: { text: 'Delete this', attachments: [] } });
  recovery.removeTask(task.id);
  expect(createChatRecovery('workspace').getSnapshot().drafts).toEqual({});
  recovery.rememberTask(task, false);
  recovery.setDrafts({ [task.id]: { text: 'Reset this', attachments: [] } });
  recovery.clear();
  expect(saved.size).toBe(0);
});

it('recovers unconfirmed sends for review without claiming they were queued', () => {
  const recovery = createChatRecovery('workspace');
  recovery.rememberTask(task, false);
  recovery.setPending({
    [task.id]: [{ id: 'message', role: 'user', content: 'May be delivered' }],
  });
  const restored = createChatRecovery('workspace');
  expect(restored.getSnapshot().pending[task.id]?.[0]).toMatchObject({
    delivery: 'recovered',
    error: expect.stringContaining('may already have succeeded'),
  });
  restored.reviewMessage(task.id, 'message');
  const reloaded = createChatRecovery('workspace').getSnapshot();
  expect(reloaded.pending[task.id]).toBeUndefined();
  expect(reloaded.drafts[task.id]?.text).toBe('May be delivered');
});
