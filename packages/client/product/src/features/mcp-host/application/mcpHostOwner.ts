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

/** A running host session for one state. */
export interface McpHostRun<Library> {
  /**
   * Go on with `next` over the same relay connection (same admission): calls in flight
   * finish where they started and agents keep their sessions. False when `next` needs a
   * host of its own.
   */
  adopt?(next: McpHostState<Library>): boolean;
  close(): void;
}

export interface McpHostOwner<Library = unknown> {
  /** The editor's file, until the returned function withdraws it. */
  contribute(contribution: McpHostContribution): () => void;
  /** The signed-in library the host can work on with no file open, until withdrawn. */
  provideLibrary(library: Library): () => void;
  /**
   * Ends the running session and forgets every contribution and the library. The owner
   * stays usable: what is contributed or provided afterwards starts a new session, as when
   * React mounts the owning component's effects again.
   */
  close(): void;
}

/**
 * The app's one connection to the MCP relay. On every change (a file opens or closes, the
 * account's library becomes available or goes) the running session adopts the new state when
 * its admission still covers it; otherwise it ends and the next one starts. The newest
 * contribution wins, and a withdrawn one gives the host back to the one before it or to the
 * library alone. `start` answers nothing when there is nothing to host.
 *
 * A session runs exactly while something is contributed or provided: the owner keeps no
 * lifetime of its own, so React's mount, cleanup and mount again (StrictMode, a remounted
 * provider) leave one live session.
 */
export function createMcpHostOwner<Library>(
  start: (state: McpHostState<Library>) => McpHostRun<Library> | undefined,
): McpHostOwner<Library> {
  const contributions: McpHostContribution[] = [];
  let library: Library | null = null;
  let run: McpHostRun<Library> | undefined;
  const update = () => {
    const state = { contribution: contributions.at(-1) ?? null, library };
    if (run?.adopt?.(state)) return;
    const previous = run;
    run = undefined;
    previous?.close();
    run = start(state);
  };
  return {
    contribute(contribution) {
      contributions.push(contribution);
      update();
      let withdrawn = false;
      return () => {
        if (withdrawn) return;
        withdrawn = true;
        const index = contributions.indexOf(contribution);
        if (index >= 0) contributions.splice(index, 1);
        update();
      };
    },
    provideLibrary(provided) {
      library = provided;
      update();
      return () => {
        if (library !== provided) return;
        library = null;
        update();
      };
    },
    close() {
      contributions.length = 0;
      library = null;
      const previous = run;
      run = undefined;
      previous?.close();
    },
  };
}
