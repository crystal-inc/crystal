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
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import { previewCommandOf } from './previewCommand';
import type { BrowserHost } from '@/platform/BrowserHost';

/** The viewport a project is captured at: the desktop width the canvas starts from. */
export const LINK_VIEWPORT = {
  width: 1440,
  height: 900,
  pixelRatio: 1,
} as const;

export class CodeLinkUnavailableError extends Error {}

export interface ProjectLink extends LinkHost {
  readSources(): Promise<{ sources: Map<string, string>; truncated: boolean }>;
  /** Writes edits planned against `expected` texts; answers the files written and those changed meanwhile. */
  writeSources(
    edits: ReadonlyArray<{
      path: string;
      text: string;
      expected: string | null;
    }>,
  ): Promise<{ written: string[]; stale: string[] }>;
  stop(): Promise<void>;
}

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
  return {
    concurrency: Math.max(1, browser.maxCaptureSessions ?? 1),
    readSources: () => readProjectSources(ref, execute, signal),
    async writeSources(edits) {
      const result = await call({
        action: 'write_sources',
        projectId: ref.projectId,
        files: [...edits],
      });
      if (!('written' in result))
        throw new Error('The project sources could not be written.');
      return result;
    },
    async start(files) {
      const startCopy = () =>
        call({
          action: 'start_link_preview',
          projectId: ref.projectId,
          files: [...files].map(([path, text]) => ({ path, text })),
        });
      let result: Awaited<ReturnType<typeof startCopy>>;
      try {
        result = await startCopy();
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
            ? previewCommandOf(
                new Map(read.sources.map((s) => [s.path, s.text])),
              )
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
        result = await startCopy();
      }
      if (!('link' in result))
        throw new Error('The project copy did not answer.');
      if (result.link.phase !== 'ready' || !result.link.url)
        throw new Error(
          result.link.error ?? `The project copy is ${result.link.phase}.`,
        );
      return result.link.url;
    },
    async capture(url: string, script: string): Promise<Frame> {
      const opened = await openFrameSession({
        url,
        viewport: LINK_VIEWPORT,
        pageScript: script,
        ...(signal ? { signal } : {}),
      });
      if (!opened.ok)
        throw new Error(
          `The project page could not be opened: ${opened.error}`,
        );
      try {
        const { nodes } = await opened.session.evaluate<
          Awaited<ReturnType<typeof captureFrameInPage>>
        >(captureSource, { still: 3, attempts: 120 }, 30_000);
        return webFrame(nodes, {
          w: LINK_VIEWPORT.width,
          h: LINK_VIEWPORT.height,
        });
      } finally {
        await opened.session.close();
      }
    },
    async stop() {
      await call({
        action: 'stop_link_preview',
        projectId: ref.projectId,
      }).catch(() => undefined);
    },
  };
}
