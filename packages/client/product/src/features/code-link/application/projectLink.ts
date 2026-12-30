// A code project as the code-link engine needs it: its sources, a way to
// write edits back, and private copies it can run and capture. Everything
// goes through the host's existing code-project channel (the local helper)
// and its hidden browser sessions; nothing here knows the platform.

import type { CodeProjectLocalInput } from '@repo/api-contracts';
import {
  readProjectSources,
  type ProjectRef,
  type ProjectExecute,
} from './projectSources';
import type { Frame } from '@repo/code-link/frame';
import type { LinkHost } from '@repo/code-link/link';
import { CaptureBusyError, CaptureCancelledError } from '@repo/code-link/probe';
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import { WRITES_CODE } from './codeWriting';
import { previewCommandOf } from './previewCommand';
import { isOfLink } from './savedLink';
import type {
  BrowserCaptureFailure,
  BrowserHost,
  FrameSession,
} from '@/platform/BrowserHost';

/** The viewport a project is captured at: the desktop width the canvas starts from. */
export const LINK_VIEWPORT = {
  width: 1440,
  height: 900,
  pixelRatio: 1,
} as const;

/**
 * The host answers `busy` at once and does not say when a session frees up, so
 * a capture asks again this often. A page capture ends well within the wait; a
 * device that stays busy longer leaves the value unmeasured.
 */
const BUSY_RETRY_MS = 250;
const BUSY_WAIT_MS = 60_000;

export class CodeLinkUnavailableError extends Error {}

export interface ProjectLink extends LinkHost {
  readSources(): Promise<{ sources: Map<string, string>; truncated: boolean }>;
  /**
   * Writes edits planned against `expected` texts; answers the files written and those changed
   * meanwhile. Rejects a file of the program where Crystal may not change it (`WRITES_CODE`).
   */
  writeSources(
    edits: ReadonlyArray<{
      path: string;
      text: string;
      expected: string | null;
    }>,
  ): Promise<{ written: string[]; stale: string[] }>;
  /** Ends the project's private copy, also after the link's signal was aborted. */
  stop(): Promise<void>;
}

/** Failures of the device, which say nothing of the program. */
const DEVICE_FAILURES: ReadonlySet<BrowserCaptureFailure['error']> = new Set([
  'busy',
  'unavailable',
  'limit',
]);

/**
 * A page that does not open because of the program (it answers an error, or
 * never finishes loading) is a measurement. One the device could not open is
 * not: the values of that run stay unmeasured.
 */
function openFailure({ error, message }: BrowserCaptureFailure): Error {
  const text = `The project page could not be opened: ${message}`;
  if (error === 'cancelled') return new CaptureCancelledError(text);
  return DEVICE_FAILURES.has(error)
    ? new CaptureBusyError(text)
    : new Error(text);
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

/** `signal` calls the link's runs off: what is under way rejects with `CaptureCancelledError`. */
export function createProjectLink(
  ref: ProjectRef,
  execute: ProjectExecute | undefined,
  browser: BrowserHost | undefined,
  signal?: AbortSignal,
): ProjectLink {
  if (!execute)
    throw new CodeLinkUnavailableError(
      'Local projects are unavailable on this device.',
    );
  if (!browser?.openFrameSession)
    throw new CodeLinkUnavailableError(
      'This device cannot run a project in a hidden page.',
    );
  const openFrameSession = browser.openFrameSession.bind(browser);
  const call = (input: CodeProjectLocalInput) =>
    execute(ref.workspaceId, input, crypto.randomUUID(), signal);
  // native runs `await (source)(arg)`; esbuild's keepNames may wrap nested
  // functions in a `__name` helper that only exists in this bundle, so the
  // serialized closure brings an identity one (as @repo/web-capture does)
  const captureSource = `((__name) => (${captureFrameInPage.toString()}))((target) => target)`;
  const startCopy = async (
    files: ReadonlyMap<string, string>,
  ): Promise<string> => {
    const start = () =>
      call({
        action: 'start_link_preview',
        projectId: ref.projectId,
        files: [...files].map(([path, text]) => ({ path, text })),
      });
    let result: Awaited<ReturnType<typeof start>>;
    try {
      result = await start();
    } catch (error) {
      if (
        !/preview-not-configured/.test(
          String((error as Error)?.message ?? error),
        )
      )
        throw error;
      // the project has never been run here: take the command from the project itself
      const read = await call({
        action: 'read_sources',
        projectId: ref.projectId,
      });
      const command =
        'sources' in read
          ? previewCommandOf(new Map(read.sources.map((s) => [s.path, s.text])))
          : null;
      if (!command)
        throw new Error(
          'Crystal cannot tell how this project runs. Add a "dev" script to its package.json, or ask the agent to set the project’s preview command.',
        );
      await call({
        action: 'set_preview_command',
        projectId: ref.projectId,
        preview: { command },
      });
      result = await start();
    }
    if (!('link' in result))
      throw new Error('The project copy did not answer.');
    if (result.link.phase !== 'ready' || !result.link.url)
      throw new Error(
        result.link.error ?? `The project copy is ${result.link.phase}.`,
      );
    return result.link.url;
  };
  const cancelled = () => new CaptureCancelledError('The run was cancelled.');
  const openPage = async (
    url: string,
    pageScript: string,
  ): Promise<FrameSession> => {
    for (let waited = 0; ; waited += BUSY_RETRY_MS) {
      const opened = await openFrameSession({
        url,
        viewport: LINK_VIEWPORT,
        pageScript,
        ...(signal ? { signal } : {}),
      });
      if (opened.ok) return opened.session;
      if (opened.error !== 'busy' || waited >= BUSY_WAIT_MS)
        throw openFailure(opened);
      await pause(BUSY_RETRY_MS, signal);
      if (signal?.aborted) throw cancelled();
    }
  };
  return {
    // one session stays free for the page captures and screenshots of the rest of the app
    concurrency: Math.max(1, (browser.maxCaptureSessions ?? 1) - 1),
    readSources: () => readProjectSources(ref, execute, signal),
    async writeSources(edits) {
      if (!WRITES_CODE && !edits.every(({ path }) => isOfLink(path)))
        throw new Error('Crystal does not change the code of a project.');
      if (signal?.aborted) throw cancelled();
      // once begun it is not called off: the run has to know what was written
      const result = await execute(
        ref.workspaceId,
        {
          action: 'write_sources',
          projectId: ref.projectId,
          files: [...edits],
        },
        crypto.randomUUID(),
      );
      if (!('written' in result))
        throw new Error('The project sources could not be written.');
      return result;
    },
    async start(files) {
      try {
        return await startCopy(files);
      } catch (error) {
        throw signal?.aborted ? cancelled() : error;
      }
    },
    async capture(url: string, script: string): Promise<Frame> {
      const session = await openPage(url, script);
      // a page that is being closed ends its own evaluation
      const close = () => void session.close();
      signal?.addEventListener('abort', close);
      try {
        const { nodes } = await session.evaluate<
          Awaited<ReturnType<typeof captureFrameInPage>>
        >(captureSource, { still: 3, attempts: 120 }, 30_000);
        if (signal?.aborted) throw cancelled();
        return webFrame(nodes, {
          w: LINK_VIEWPORT.width,
          h: LINK_VIEWPORT.height,
        });
      } catch (error) {
        throw signal?.aborted ? cancelled() : error;
      } finally {
        signal?.removeEventListener('abort', close);
        await session.close();
      }
    },
    async stop() {
      await execute(
        ref.workspaceId,
        { action: 'stop_link_preview', projectId: ref.projectId },
        crypto.randomUUID(),
      ).catch(() => undefined);
    },
  };
}
