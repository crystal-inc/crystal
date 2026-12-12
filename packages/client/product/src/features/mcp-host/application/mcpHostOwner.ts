import type { startHostSession } from './startHostSession';

export type McpHostSessionOptions = Parameters<typeof startHostSession>[0];

/** What the open editor brings to the app's MCP host: its file and how its tools run. */
export interface McpHostContribution {
  /** The file open in the editor: what a call without `fileId` works on. */
  readonly openFileId: string;
  /** The open file's admission and execution, exactly as a host of that file alone runs. */
  readonly session: McpHostSessionOptions;
}

export interface McpHostState<Library> {
  readonly contribution: McpHostContribution | null;
  readonly library: Library | null;
}

export interface McpHostOwner<Library = unknown> {
  /** The editor's file, until the returned function withdraws it. */
  contribute(contribution: McpHostContribution): () => void;
  /** The signed-in library the host can work on with no file open, until withdrawn. */
  provideLibrary(library: Library): () => void;
  dispose(): void;
}

/**
 * The app's one connection to the MCP relay. The relay serves one Crystal host, so every
 * change (a file opens or closes, the account's library becomes available or goes) ends the
 * running host session and starts the next from the current state: the newest contribution
 * wins, a withdrawn one gives the host back to the one before it or to the library alone.
 * `start` answers how to close what it started, or nothing when there is nothing to host.
 */
export function createMcpHostOwner<Library>(
  start: (state: McpHostState<Library>) => (() => void) | undefined,
): McpHostOwner<Library> {
  const contributions: McpHostContribution[] = [];
  let library: Library | null = null;
  let close: (() => void) | undefined;
  let disposed = false;
  const restart = () => {
    const previous = close;
    close = undefined;
    previous?.();
    if (disposed) return;
    close = start({ contribution: contributions.at(-1) ?? null, library });
  };
  return {
    contribute(contribution) {
      contributions.push(contribution);
      restart();
      let withdrawn = false;
      return () => {
        if (withdrawn) return;
        withdrawn = true;
        const index = contributions.indexOf(contribution);
        if (index >= 0) contributions.splice(index, 1);
        restart();
      };
    },
    provideLibrary(provided) {
      library = provided;
      restart();
      return () => {
        if (library !== provided) return;
        library = null;
        restart();
      };
    },
    dispose() {
      disposed = true;
      contributions.length = 0;
      library = null;
      restart();
    },
  };
}
