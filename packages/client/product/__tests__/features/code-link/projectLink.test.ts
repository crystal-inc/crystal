import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeProjectLocalInput } from '@repo/api-contracts';
import { CaptureBusyError, CaptureCancelledError } from '@repo/code-link/probe';
import {
  createProjectLink,
  type ProjectLink,
} from '@/features/code-link/application/projectLink';
import type { ProjectExecute } from '@/features/code-link/application/projectSources';
import type { BrowserCaptureError, BrowserHost } from '@/platform/BrowserHost';

const URL_OF_COPY = 'http://127.0.0.1:4100/';

/** A device with two hidden pages; `refuse` says how the next openings fail. */
function device(refuse: (BrowserCaptureError | null)[] = []) {
  const closed = vi.fn(async () => {});
  const opened: string[] = [];
  const calls: CodeProjectLocalInput[] = [];
  const browser = {
    maxCaptureSessions: 2,
    async openFrameSession({ url }: { url: string }) {
      const error = refuse.length > 1 ? refuse.shift()! : (refuse[0] ?? null);
      if (error) return { ok: false, error, message: `failed: ${error}` };
      opened.push(url);
      return {
        ok: true,
        session: { evaluate: async () => ({ nodes: [] }), close: closed },
      };
    },
  } as unknown as BrowserHost;
  const execute: ProjectExecute = async (_workspace, input, _id, signal) => {
    calls.push(input);
    if (signal?.aborted) throw signal.reason;
    if (input.action === 'start_link_preview')
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
        if (!input.files?.length)
          resolve({ link: { phase: 'ready', url: URL_OF_COPY } } as never);
      });
    return {} as never;
  };
  const link = (signal?: AbortSignal): ProjectLink =>
    createProjectLink(
      { workspaceId: 'w', projectId: 'p' },
      execute,
      browser,
      signal,
    );
  return { link, opened, closed, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a project’s captures on a device with few hidden pages', () => {
  it('leaves one page to the rest of the app', () => {
    expect(device().link().concurrency).toBe(1);
  });

  it('waits for a page instead of failing while all are busy', async () => {
    const { link, opened, closed } = device(['busy', 'busy', null]);
    const frame = link().capture(URL_OF_COPY, '');
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await frame).nodes).toEqual([]);
    expect(opened).toEqual([URL_OF_COPY]);
    expect(closed).toHaveBeenCalled();
  });

  it.each([
    ['stays busy', 'busy'],
    ['has no hidden pages now', 'unavailable'],
  ] as const)(
    'says nothing about the program when the device %s',
    async (_, error) => {
      const frame = device([error])
        .link()
        .capture(URL_OF_COPY, '')
        .catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(await frame).toBeInstanceOf(CaptureBusyError);
    },
  );

  it.each([
    ['never loads', 'capture-timeout'],
    ['answers an error', 'capture-failed'],
  ] as const)('blames the program when its page %s', async (_, error) => {
    const failure: unknown = await device([error])
      .link()
      .capture(URL_OF_COPY, '')
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(CaptureBusyError);
  });
});

describe('a cancelled run', () => {
  it('still learns what a write that had begun has written', async () => {
    const run = new AbortController();
    const written = { written: ['src/app.js'], stale: [] };
    const execute: ProjectExecute = (_workspace, _input, _id, signal) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
        setTimeout(() => resolve(written as never), 50);
      });
    const link = createProjectLink(
      { workspaceId: 'w', projectId: 'p' },
      execute,
      { openFrameSession: vi.fn() } as unknown as BrowserHost,
      run.signal,
    );
    const write = link.writeSources([]).catch((e: unknown) => e);
    run.abort();
    await vi.advanceTimersByTimeAsync(50);
    expect(await write).toEqual(written);
    await expect(link.writeSources([])).rejects.toBeInstanceOf(
      CaptureCancelledError,
    );
  });

  it('stops waiting for a page at once', async () => {
    const run = new AbortController();
    const frame = device(['busy'])
      .link(run.signal)
      .capture(URL_OF_COPY, '')
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    run.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await frame).toBeInstanceOf(CaptureCancelledError);
  });

  it('is not mistaken for a copy that does not start, and its copy still ends', async () => {
    const run = new AbortController();
    const { link: create, calls } = device();
    const link = create(run.signal);
    const started = link
      .start(new Map([['src/app.js', '']]))
      .catch((e: unknown) => e);
    run.abort();
    expect(await started).toBeInstanceOf(CaptureCancelledError);
    await link.stop();
    expect(calls.at(-1)).toEqual({
      action: 'stop_link_preview',
      projectId: 'p',
    });
  });
});
