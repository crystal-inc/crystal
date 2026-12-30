import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionSummary, AgentTurnStatus } from '@repo/api-contracts';
import type {
  AgentFileStatuses,
  AgentWorkFile,
} from '@/features/agent/application/agentFileStatuses';
import { createAgentNews } from '@/features/agent/application/agentNews';
import { createAgentWork } from '@/features/agent/application/keepAgentWork';
import type { AgentFileStatus } from '@/features/agent/domain/agentFileStatus';

const file = (documentId: string): AgentWorkFile => ({
  documentId,
  libraryId: 'library',
});
const landing = file('landing');

const chat = (
  sessionId: string,
  status: AgentTurnStatus | null,
  canPauseTurn = true,
): AgentSessionSummary => ({
  sessionId,
  documentId: 'landing',
  model: {
    id: 'device:claude-code:sonnet',
    executionLocation: 'device',
    ...(canPauseTurn ? { canPauseTurn: true as const } : {}),
  },
  title: null,
  lastTurn: status && { turnId: `${sessionId}-turn`, status },
  createdAt: '2026-10-30T10:00:00.000Z',
});

function memoryStatuses(followed: readonly AgentWorkFile[] = []) {
  const values = new Map<string, AgentFileStatus>();
  return {
    getSnapshot:
      () =>
      ({ documentId }) =>
        values.get(documentId),
    set: ({ documentId }, status) =>
      void (status
        ? values.set(documentId, status)
        : values.delete(documentId)),
    followed: () => followed,
    subscribe: () => () => {},
  } satisfies AgentFileStatuses;
}

function setup(followed?: readonly AgentWorkFile[]) {
  const order: string[] = [];
  const shown = new Set<string>(['landing']);
  const shownListeners = new Map<string, Set<() => void>>();
  const news = createAgentNews();
  const asking = new Set<string>();
  const requestListeners = new Map<string, () => void>();
  const held = new Set<string>();
  const deps = {
    statuses: memoryStatuses(followed),
    news,
    maxBackground: 4,
    leaveGraceMs: 2_000,
    borrow: vi.fn(async ({ documentId }: AgentWorkFile) => {
      order.push(`borrow ${documentId}`);
      held.add(documentId);
      return {
        close: vi.fn(async () => {
          order.push(`close ${documentId}`);
          held.delete(documentId);
        }),
      };
    }),
    isShown: ({ documentId }: AgentWorkFile) => shown.has(documentId),
    subscribeShown: ({ documentId }: AgentWorkFile, listener: () => void) => {
      const listeners = shownListeners.get(documentId) ?? new Set();
      shownListeners.set(documentId, listeners.add(listener));
      return () => void listeners.delete(listener);
    },
    watchChats: vi.fn(() => () => {}),
    refreshChats: vi.fn(async () => {}),
    watchRequests: vi.fn((sessionId: string, listener: () => void) => {
      requestListeners.set(sessionId, listener);
      return () => void requestListeners.delete(sessionId);
    }),
    hasRequest: (sessionId: string) => asking.has(sessionId),
    pauseTurn: vi.fn(async (_session: string, _turn: string) => {}),
    cancelTurn: vi.fn(async (_session: string, _turn: string) => {}),
  };
  const work = createAgentWork(deps);
  // As the service does: every list is news first, and then the file's.
  const noteChats: typeof work.noteChats = (at, chats) => {
    news.noteChats(chats);
    work.noteChats(at, chats);
  };
  return {
    work: { ...work, noteChats },
    deps,
    order,
    held,
    ask(sessionId: string, asks: boolean) {
      if (asks) asking.add(sessionId);
      else asking.delete(sessionId);
      news.noteQuestions(sessionId, asks ? [`${sessionId}-question`] : []);
      requestListeners.get(sessionId)?.();
    },
    requestListeners,
    show(documentId: string, visible: boolean) {
      if (visible) shown.add(documentId);
      else shown.delete(documentId);
      for (const listener of [...(shownListeners.get(documentId) ?? [])])
        listener();
    },
  };
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const closes = (order: readonly string[]) =>
  order.filter((step) => step.startsWith('close'));

describe('a file an agent works in', () => {
  it('is held before the request leaves and until its turn is over', async () => {
    const { work, order, held } = setup();
    const answer = await work.around(landing, async () => {
      order.push('request');
      return 'turn';
    });
    expect(answer).toBe('turn');
    expect(order).toEqual(['borrow landing', 'request']);
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(held.has('landing')).toBe(true);
    work.noteChats(landing, [chat('a', 'completed')]);
    await flush();
    expect(closes(order)).toEqual(['close landing']);
  });

  it('is held until the last of its chats is done, and given back once', async () => {
    const { work, order } = setup();
    await work.around(landing, async () => {});
    work.noteChats(landing, [chat('a', 'running'), chat('b', 'queued')]);
    work.noteChats(landing, [chat('a', 'completed'), chat('b', 'running')]);
    await flush();
    expect(closes(order)).toEqual([]);
    work.noteChats(landing, [chat('a', 'completed'), chat('b', 'failed')]);
    work.noteChats(landing, [chat('a', 'completed'), chat('b', 'failed')]);
    await flush();
    expect(closes(order)).toEqual(['close landing']);
  });

  it('still gets its request when it cannot be held', async () => {
    const { work, deps, order } = setup();
    deps.borrow.mockRejectedValueOnce(new Error('disk'));
    await expect(work.around(landing, async () => 'turn')).resolves.toBe(
      'turn',
    );
    expect(deps.watchChats).not.toHaveBeenCalled();
    // The next list of a file still on screen tries to hold it again.
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(order).toEqual(['borrow landing']);
  });

  it('is held as soon as it can be, when it could not at first', async () => {
    const { work, deps, held, order } = setup();
    deps.borrow.mockRejectedValueOnce(new Error('busy'));
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(held.has('landing')).toBe(false);
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(held.has('landing')).toBe(true);
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(landing, [chat('a', 'completed')]);
    await flush();
    expect(deps.borrow).toHaveBeenCalledTimes(2);
    expect(closes(order)).toEqual(['close landing']);
  });

  it('has its questions watched anew once the watches were dropped', () => {
    const { work, deps, requestListeners } = setup();
    work.noteChats(landing, [chat('a', 'running')]);
    work.renewRequestWatches();
    expect(requestListeners.size).toBe(0);
    work.noteChats(landing, [chat('a', 'running')]);
    expect(requestListeners.size).toBe(1);
    expect(deps.watchRequests).toHaveBeenCalledTimes(2);
  });

  it('is given back when the request fails', async () => {
    const { work, order } = setup();
    await expect(
      work.around(landing, async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    await flush();
    expect(closes(order)).toEqual(['close landing']);
  });

  it('is not given back by a list read before the message was answered', async () => {
    const { work, deps, order } = setup();
    let answer!: () => void;
    const sending = work.around(
      landing,
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    await flush();
    work.noteChats(landing, [chat('a', 'completed')]);
    deps.refreshChats.mockRejectedValueOnce(new Error('helper gone'));
    answer();
    await sending;
    await flush();
    // The list could not be read: the turn may be running.
    expect(closes(order)).toEqual([]);
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(landing, [chat('a', 'completed')]);
    await flush();
    expect(closes(order)).toEqual(['close landing']);
  });

  it('is held for a turn found running, as after a restart', async () => {
    const { work, deps, held } = setup();
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(held.has('landing')).toBe(true);
    expect(deps.watchChats).toHaveBeenCalledTimes(1);
    expect(work.statuses.getSnapshot()(landing)).toBe('working');
  });

  it('is not opened for chats at rest', async () => {
    const { work, deps } = setup();
    work.noteChats(landing, [chat('a', 'paused'), chat('b', 'completed')]);
    await flush();
    expect(deps.borrow).not.toHaveBeenCalled();
    expect(work.statuses.getSnapshot()(landing)).toBe('paused');
  });

  it('needs the user while the agent asks, and is held meanwhile', async () => {
    const { work, held, ask, show, requestListeners } = setup();
    show('landing', false);
    work.noteChats(landing, [chat('a', 'running')]);
    ask('a', true);
    expect(work.statuses.getSnapshot()(landing)).toBe('needs-you');
    work.noteChats(landing, [chat('a', 'running')]);
    await flush();
    expect(work.statuses.getSnapshot()(landing)).toBe('needs-you');
    expect(held.has('landing')).toBe(true);
    ask('a', false);
    expect(work.statuses.getSnapshot()(landing)).toBe('working');
    work.noteChats(landing, [chat('a', 'cancelled')]);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
    expect(requestListeners.size).toBe(0);
  });

  it('is still held and followed once its question was seen', async () => {
    const { work, held, ask, show, deps } = setup();
    const set = vi.spyOn(deps.statuses, 'set');
    show('landing', false);
    work.noteChats(landing, [chat('a', 'running')]);
    ask('a', true);
    show('landing', true);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
    show('landing', false);
    await flush();
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
    expect(set).toHaveBeenLastCalledWith(landing, null, true);
    expect(held.has('landing')).toBe(true);
  });

  it.each([
    ['completed', 'done'],
    ['failed', 'failed'],
  ] as const)(
    'that %s out of sight says so until it is opened',
    async (end, status) => {
      const { work, show } = setup();
      show('landing', false);
      work.noteChats(landing, [chat('a', 'running')]);
      work.noteChats(landing, [chat('a', end)]);
      expect(work.statuses.getSnapshot()(landing)).toBe(status);
      show('landing', true);
      expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
      show('landing', false);
      work.noteChats(landing, [chat('a', end)]);
      expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
    },
  );

  it('that ended on screen says nothing once it is left', async () => {
    const { work, show } = setup();
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(landing, [chat('a', 'completed')]);
    show('landing', false);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
  });

  it('that is paused says so before and after it is opened', async () => {
    const { work, show } = setup();
    show('landing', false);
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(landing, [chat('a', 'paused')]);
    show('landing', true);
    show('landing', false);
    expect(work.statuses.getSnapshot()(landing)).toBe('paused');
  });

  it('is given back once its turn is paused, and says so', async () => {
    const { work, order } = setup();
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(landing, [chat('a', 'paused')]);
    await flush();
    expect(closes(order)).toEqual(['close landing']);
    expect(work.statuses.getSnapshot()(landing)).toBe('paused');
  });
});

describe('more files at work than the background takes', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Four files at work out of sight, and the landing page still on screen. */
  async function crowded() {
    const all = setup();
    for (const name of ['one', 'two', 'three', 'four'])
      all.work.noteChats(file(name), [chat(name, 'running')]);
    await flush();
    return all;
  }
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('pauses the fifth one a moment after it is left, and gives it back when paused', async () => {
    const { work, deps, order, show } = await crowded();
    work.noteChats(landing, [chat('a', 'running'), chat('b', 'queued')]);
    show('landing', false);
    await wait(1_999);
    expect(deps.pauseTurn).not.toHaveBeenCalled();
    await wait(1);
    expect(deps.pauseTurn.mock.calls).toEqual([
      ['a', 'a-turn'],
      ['b', 'b-turn'],
    ]);
    work.noteChats(landing, [chat('a', 'paused'), chat('b', 'running')]);
    await flush();
    expect(closes(order)).toEqual([]);
    work.noteChats(landing, [chat('a', 'paused'), chat('b', 'paused')]);
    await flush();
    expect(closes(order)).toEqual(['close landing']);
    expect(work.statuses.getSnapshot()(landing)).toBe('paused');
    expect(deps.pauseTurn).toHaveBeenCalledTimes(2);
  });

  it('lets the fourth one go on', async () => {
    const { work, deps, show } = await crowded();
    work.noteChats(file('four'), [chat('four', 'completed')]);
    work.noteChats(landing, [chat('a', 'running')]);
    show('landing', false);
    await wait(10_000);
    expect(deps.pauseTurn).not.toHaveBeenCalled();
  });

  it('does not pause a file shown again at once', async () => {
    const { work, deps, show } = await crowded();
    work.noteChats(landing, [chat('a', 'running')]);
    show('landing', false);
    await wait(1_000);
    show('landing', true);
    await wait(10_000);
    expect(deps.pauseTurn).not.toHaveBeenCalled();
  });

  it.each(['asks the user', 'cannot pause'])(
    'pauses nothing when a chat of the fifth one %s',
    async (reason) => {
      const { work, deps, held, ask, show } = await crowded();
      const asks = reason === 'asks the user';
      work.noteChats(landing, [
        chat('a', 'running'),
        chat('b', 'running', asks),
      ]);
      if (asks) ask('b', true);
      show('landing', false);
      await wait(10_000);
      expect(deps.pauseTurn).not.toHaveBeenCalled();
      expect(held.size).toBe(5);
    },
  );

  it('decides about a file left while sending once its turn is known', async () => {
    const { work, deps, show } = await crowded();
    let answer!: () => void;
    const sending = work.around(
      landing,
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    await flush();
    show('landing', false);
    await wait(10_000);
    expect(deps.pauseTurn).not.toHaveBeenCalled();
    answer();
    await sending;
    work.noteChats(landing, [chat('a', 'running')]);
    expect(deps.pauseTurn.mock.calls).toEqual([['a', 'a-turn']]);
  });

  it('keeps a file whose pause is refused, and cancels nothing', async () => {
    const { work, deps, held, show } = await crowded();
    deps.pauseTurn.mockRejectedValueOnce(new Error('unsupported'));
    work.noteChats(landing, [chat('a', 'running')]);
    show('landing', false);
    await wait(2_000);
    work.noteChats(landing, [chat('a', 'running')]);
    await wait(10_000);
    expect(held.has('landing')).toBe(true);
    expect(deps.pauseTurn).toHaveBeenCalledTimes(1);
    expect(deps.cancelTurn).not.toHaveBeenCalled();
  });
});

describe('the end of the work', () => {
  it('stops the agent in a file before giving it back', async () => {
    const { work, deps, order } = setup();
    work.noteChats(landing, [chat('a', 'running'), chat('b', 'completed')]);
    await flush();
    deps.cancelTurn.mockImplementationOnce(async (session) => {
      order.push(`cancel ${session}`);
      throw new Error('helper gone');
    });
    await work.stopFile(landing);
    expect(order).toEqual(['borrow landing', 'cancel a', 'close landing']);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
  });

  it('finds the turn of a message only just answered before stopping it', async () => {
    const { work, deps } = setup();
    await work.around(landing, async () => {});
    deps.refreshChats.mockImplementationOnce(async () =>
      work.noteChats(landing, [chat('a', 'running')]),
    );
    await work.stopFile(landing);
    expect(deps.cancelTurn.mock.calls).toEqual([['a', 'a-turn']]);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
  });

  it('forgets the status of a file nobody works in when it is stopped', async () => {
    const { work } = setup();
    work.noteChats(landing, [chat('a', 'paused')]);
    await work.stopFile(landing);
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
  });

  it('gives every file back when disposed, and keeps what is known of them', async () => {
    const { work, deps, held, ask } = setup();
    work.noteChats(landing, [chat('a', 'running')]);
    work.noteChats(file('icons'), [chat('b', 'running')]);
    ask('b', true);
    await flush();
    await work.dispose();
    expect(held.size).toBe(0);
    ask('b', false);
    work.noteChats(landing, [chat('a', 'failed')]);
    await flush();
    expect(work.statuses.getSnapshot()(landing)).toBe('working');
    expect(work.statuses.getSnapshot()(file('icons'))).toBe('needs-you');
    expect(deps.borrow).toHaveBeenCalledTimes(2);
    await expect(work.around(landing, async () => 1)).resolves.toBe(1);
    expect(deps.borrow).toHaveBeenCalledTimes(2);
  });

  it('takes back the files a reloaded window was following', async () => {
    const icons = file('icons');
    const { work, deps, held, order } = setup([landing, icons]);
    work.statuses.set(landing, 'working', true);
    work.statuses.set(icons, 'working', true);
    deps.borrow.mockImplementation(async ({ documentId }) => {
      if (documentId === 'icons') throw new Error('gone');
      held.add(documentId);
      return { close: vi.fn(async () => void order.push('close landing')) };
    });
    work.resume();
    await flush();
    expect(work.statuses.getSnapshot()(icons)).toBeUndefined();
    expect(work.statuses.getSnapshot()(landing)).toBe('working');
    expect(closes(order)).toEqual([]);
    work.noteChats(landing, [chat('a', 'completed')]);
    await flush();
    expect(work.statuses.getSnapshot()(landing)).toBeUndefined();
    expect(closes(order)).toEqual(['close landing']);
  });
});
