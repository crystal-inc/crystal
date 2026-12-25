import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost } from '@/platform';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  createProjectLink,
  type ProjectLink,
} from '../application/projectLink';
import { isOfLink } from '../application/savedLink';
import { useCodeLinkStore } from './codeLinkStore';

export interface ProjectRun {
  readonly doc: WorkspaceDoc;
  /** Aborted when the person cancels the run or the editor leaves the file. */
  readonly signal: AbortSignal;
  /** The files of the program this run has written, however it ends. */
  readonly written: readonly string[];
  /** The project, for this run only. Its private copy outlives the run. */
  link(): ProjectLink;
}

/**
 * What code link holds for the file that is open: the runs of its projects,
 * their private copies (each a folder and a dev server on this device) and
 * their entries in `codeLinkStore`. All of it ends when the editor leaves the
 * file. A copy stays up between runs, because the live tab shows it.
 */
export interface OpenFile {
  readonly doc: WorkspaceDoc;
  /** Aborted when the editor leaves the file. */
  readonly signal: AbortSignal;
  startRun(projectId: string): ProjectRun;
  cancelRun(projectId: string): void;
}

let opened: OpenFile | null = null;

function openFile(doc: WorkspaceDoc): OpenFile {
  const lifetime = new AbortController();
  const runs = new Map<string, AbortController>();
  const copies = new Map<string, ProjectLink>();
  const stopWatching = subscribeCurrentDoc(() => {
    stopWatching();
    opened = null;
    lifetime.abort();
    for (const link of copies.values()) void link.stop();
    useCodeLinkStore.getState().forget(doc.id);
  });
  return {
    doc,
    signal: lifetime.signal,
    startRun(projectId) {
      const run = new AbortController();
      runs.set(projectId, run);
      const signal = AbortSignal.any([lifetime.signal, run.signal]);
      const written: string[] = [];
      return {
        doc,
        signal,
        written,
        link() {
          const { localAi, browser } = getClientHost();
          const link = createProjectLink(
            { workspaceId: doc.id, projectId },
            localAi?.codeProject?.bind(localAi),
            browser,
            signal,
          );
          copies.set(projectId, link);
          return {
            ...link,
            start(files) {
              // the project has one copy, and this replaces the one the live tab shows
              if (!lifetime.signal.aborted)
                useCodeLinkStore
                  .getState()
                  .update(`${doc.id}/${projectId}`, { live: null });
              return link.start(files);
            },
            async writeSources(edits) {
              const result = await link.writeSources(edits);
              written.push(...result.written.filter((p) => !isOfLink(p)));
              return result;
            },
          };
        },
      };
    },
    cancelRun: (projectId) => runs.get(projectId)?.abort(),
  };
}

/** Code link's hold on the open file; null when `workspaceId` is not that file. */
export function currentOpenFile(workspaceId: string): OpenFile | null {
  const doc = getCurrentDoc();
  if (!doc || doc.id !== workspaceId) return null;
  opened ??= openFile(doc);
  return opened;
}
