import type { AgentSessionSummary } from '@repo/api-contracts';
import { agentFileStatus } from '../domain/agentFileStatus';
import type { AgentFileStatuses, AgentWorkFile } from './agentFileStatuses';
import type { AgentNews } from './agentNews';

/** Files an agent may go on working in while no view shows them. */
const MAX_BACKGROUND_FILES = 4;
/** Going to another page and back leaves the file for a moment; that is not leaving it. */
const LEAVE_GRACE_MS = 2_000;

/** How this device keeps a file open for an agent, and whether a view shows it. */
export interface AgentBackgroundFiles {
  borrow(
    file: AgentWorkFile,
    signal: AbortSignal,
  ): Promise<{ close(): Promise<void> }>;
  isShown(file: AgentWorkFile): boolean;
  subscribeShown(file: AgentWorkFile, listener: () => void): () => void;
}

export interface AgentWorkDeps extends AgentBackgroundFiles {
  readonly statuses: AgentFileStatuses;
  readonly news: Pick<AgentNews, 'inFile' | 'seeInFile' | 'subscribe'>;
  /** Polls the file's chats while leased; every read also reaches `noteChats`. */
  watchChats(file: AgentWorkFile): () => void;
  /** Reads the file's chats anew, past any read already under way. */
  refreshChats(file: AgentWorkFile): Promise<void>;
  watchRequests(sessionId: string, listener: () => void): () => void;
  /** Whether the agent waits in this chat for the user's answer. */
  hasRequest(sessionId: string): boolean;
  pauseTurn(sessionId: string, turnId: string): Promise<void>;
  cancelTurn(sessionId: string, turnId: string): Promise<void>;
  readonly maxBackground?: number;
  readonly leaveGraceMs?: number;
}

export interface AgentWork {
  readonly statuses: AgentFileStatuses;
  /** Keep the file from before `request` until the turn it starts is known and over. */
  around<T>(file: AgentWorkFile, request: () => Promise<T>): Promise<T>;
  /** The file's chats as the helper just listed them. */
  noteChats(file: AgentWorkFile, chats: readonly AgentSessionSummary[]): void;
  /** Stop the agent in the file and give the file back. */
  stopFile(file: AgentWorkFile): Promise<void>;
  /** The questions watched so far are no longer told; every file's next list watches them anew. */
  renewRequestWatches(): void;
  /** Take back what this window followed before it reloaded. */
  resume(): void;
  /** Give every file back. The statuses stay: quitting Crystal ends here too. */
  dispose(): Promise<void>;
}

interface KeptFile {
  readonly file: AgentWorkFile;
  readonly lifetime: AbortController;
  /** Settles once the file is open for the agent, or could not be opened. */
  borrowed: Promise<{ close(): Promise<void> } | undefined>;
  /** It could not be opened, so only its view keeps it open, if it has one. */
  unopened: boolean;
  /** Requests under way that may start a turn. */
  requests: number;
  /** A turn may have started since the chats were last read. */
  awaitingChats: boolean;
  chats: readonly AgentSessionSummary[];
  readonly requestWatches: Map<string, () => void>;
  readonly releases: (() => void)[];
  shown: boolean;
  leaving?: ReturnType<typeof setTimeout>;
  /** It was left, and whether it may stay is still to be decided. */
  undecided: boolean;
  /** Told to pause, so it no longer counts against the others. */
  pausing: boolean;
  /** Set once the file is given back; settles when its document has closed. */
  released?: Promise<void>;
}

const fileKey = ({ libraryId, documentId }: AgentWorkFile) =>
  JSON.stringify([libraryId, documentId]);

const activeTurn = ({ lastTurn }: AgentSessionSummary) =>
  lastTurn?.status === 'queued' || lastTurn?.status === 'running'
    ? lastTurn
    : undefined;

/**
 * Keeps a local file open for as long as an agent works in it, whether or not a view shows it:
 * the helper interrupts the turns of a file that closes.
 *
 * A turn waiting for the user's answer is still work; a paused one is not. Beyond
 * {@link MAX_BACKGROUND_FILES} the file just left is paused, which its reader can take up again,
 * unless that would lose something: a question (a pause drops it), or a turn that cannot pause.
 */
export function createAgentWork(deps: AgentWorkDeps): AgentWork {
  const { statuses } = deps;
  const maxBackground = deps.maxBackground ?? MAX_BACKGROUND_FILES;
  const leaveGraceMs = deps.leaveGraceMs ?? LEAVE_GRACE_MS;
  const kept = new Map<string, KeptFile>();
  /** Files given back whose document is still closing. */
  const closing = new Set<Promise<void>>();
  /** The chats of every file read here, as last listed. */
  const listed = new Map<
    string,
    {
      readonly file: AgentWorkFile;
      chats: readonly AgentSessionSummary[];
      readonly unwatch: () => void;
    }
  >();
  let disposal: Promise<void> | undefined;

  function publish(file: AgentWorkFile) {
    const chats = listed.get(fileKey(file))?.chats;
    if (!chats) return;
    // What happens in the file on screen is no news to a list of files.
    if (deps.isShown(file)) deps.news.seeInFile(chats);
    statuses.set(
      file,
      agentFileStatus(chats.map(deps.news.inFile)),
      chats.some(activeTurn),
    );
  }

  function noteListed(
    file: AgentWorkFile,
    chats: readonly AgentSessionSummary[],
  ) {
    const known = listed.get(fileKey(file));
    if (known) known.chats = chats;
    else
      listed.set(fileKey(file), {
        file,
        chats,
        unwatch: deps.subscribeShown(file, () => publish(file)),
      });
    publish(file);
  }

  function forgetListed(file: AgentWorkFile) {
    listed.get(fileKey(file))?.unwatch();
    listed.delete(fileKey(file));
  }

  const unsubscribeNews = deps.news.subscribe(() => {
    for (const { file } of listed.values()) publish(file);
  });

  function release(entry: KeptFile): Promise<void> {
    if (entry.released) return entry.released;
    const closed = entry.borrowed
      .then((opened) => opened?.close())
      // The document service keeps what it could not save and says so itself.
      .catch(() => {});
    entry.released = closed;
    kept.delete(fileKey(entry.file));
    clearTimeout(entry.leaving);
    for (const step of entry.releases) step();
    unwatchRequests(entry);
    entry.lifetime.abort();
    closing.add(closed);
    void closed.then(() => closing.delete(closed));
    return closed;
  }

  /** Give the file back once nothing works in it, or decide whether it may stay. */
  function settle(entry: KeptFile) {
    if (entry.released || entry.requests > 0 || entry.awaitingChats) return;
    if (!entry.chats.some(activeTurn)) {
      void release(entry);
      return;
    }
    if (entry.undecided) limit(entry);
  }

  function limit(entry: KeptFile) {
    entry.undecided = false;
    const others = [...kept.values()].filter(
      (other) => other !== entry && !other.shown && !other.pausing,
    );
    if (others.length < maxBackground) return;
    const active = entry.chats.filter(activeTurn);
    if (
      active.some(
        (chat) => !chat.model.canPauseTurn || deps.hasRequest(chat.sessionId),
      )
    )
      return;
    entry.pausing = true;
    void Promise.all(
      active.map((chat) =>
        deps.pauseTurn(chat.sessionId, activeTurn(chat)!.turnId),
      ),
    )
      // Refused: the agent goes on working, so the file stays.
      .catch(() => {
        entry.pausing = false;
      })
      .then(() => {
        if (!entry.released) return deps.refreshChats(entry.file);
      })
      .catch(() => {});
  }

  function noteShown(entry: KeptFile) {
    const shown = deps.isShown(entry.file);
    if (entry.released || shown === entry.shown) return;
    entry.shown = shown;
    clearTimeout(entry.leaving);
    entry.undecided = false;
    entry.pausing = false;
    if (shown) return;
    entry.leaving = setTimeout(() => {
      entry.undecided = true;
      settle(entry);
    }, leaveGraceMs);
  }

  function borrow(entry: KeptFile) {
    entry.unopened = false;
    entry.borrowed = deps.borrow(entry.file, entry.lifetime.signal).then(
      (opened) => {
        // Only an open file's chats can be read.
        if (!entry.released) entry.releases.push(deps.watchChats(entry.file));
        return opened;
      },
      () => {
        entry.unopened = true;
        return undefined;
      },
    );
  }

  function unwatchRequests(entry: KeptFile) {
    for (const unwatch of entry.requestWatches.values()) unwatch();
    entry.requestWatches.clear();
  }

  function keep(file: AgentWorkFile): KeptFile {
    const key = fileKey(file);
    const existing = kept.get(key);
    if (existing) return existing;
    const lifetime = new AbortController();
    const entry: KeptFile = {
      file,
      lifetime,
      borrowed: Promise.resolve(undefined),
      unopened: false,
      requests: 0,
      awaitingChats: false,
      chats: [],
      requestWatches: new Map(),
      releases: [],
      shown: deps.isShown(file),
      undecided: false,
      pausing: false,
    };
    kept.set(key, entry);
    borrow(entry);
    entry.releases.push(deps.subscribeShown(file, () => noteShown(entry)));
    return entry;
  }

  function watchRequests(entry: KeptFile) {
    const active = new Set(
      entry.chats.filter(activeTurn).map((chat) => chat.sessionId),
    );
    for (const [sessionId, unwatch] of entry.requestWatches) {
      if (active.has(sessionId)) continue;
      entry.requestWatches.delete(sessionId);
      unwatch();
    }
    for (const sessionId of active) {
      if (entry.requestWatches.has(sessionId)) continue;
      entry.requestWatches.set(
        sessionId,
        deps.watchRequests(sessionId, () => {
          if (!entry.released) publish(entry.file);
        }),
      );
    }
  }

  return {
    statuses,
    async around(file, request) {
      if (disposal) return request();
      const entry = keep(file);
      entry.requests += 1;
      try {
        // A file that cannot be opened again may still be open in its view.
        await entry.borrowed;
        const answer = await request();
        entry.awaitingChats = !entry.released;
        if (entry.awaitingChats) void deps.refreshChats(file).catch(() => {});
        return answer;
      } finally {
        entry.requests -= 1;
        // Nobody reads the chats of a file that is not open.
        if (!(await entry.borrowed)) entry.awaitingChats = false;
        settle(entry);
      }
    },
    noteChats(file, chats) {
      if (disposal) return;
      const entry =
        kept.get(fileKey(file)) ??
        (chats.some(activeTurn) ? keep(file) : undefined);
      if (!entry) {
        noteListed(file, chats);
        return;
      }
      entry.chats = chats;
      entry.awaitingChats = false;
      // Its chats were read, so it is open after all, and leaving it would cut the work off.
      if (entry.unopened && chats.some(activeTurn)) borrow(entry);
      watchRequests(entry);
      noteListed(file, chats);
      settle(entry);
    },
    async stopFile(file) {
      const entry = kept.get(fileKey(file));
      if (entry) {
        // Its turn may have started too recently to be listed.
        if (entry.awaitingChats) await deps.refreshChats(file).catch(() => {});
        await Promise.allSettled(
          entry.chats.flatMap((chat) => {
            const turn = activeTurn(chat);
            return turn ? [deps.cancelTurn(chat.sessionId, turn.turnId)] : [];
          }),
        );
        await release(entry);
      }
      forgetListed(file);
      statuses.set(file, null, false);
    },
    renewRequestWatches() {
      for (const entry of kept.values()) unwatchRequests(entry);
    },
    resume() {
      if (disposal) return;
      for (const file of statuses.followed()) {
        const entry = keep(file);
        entry.awaitingChats = true;
        void entry.borrowed.then((opened) => {
          if (opened || entry.released) return;
          statuses.set(file, null, false);
          void release(entry);
        });
      }
    },
    dispose() {
      return (disposal ??= (async () => {
        unsubscribeNews();
        for (const { file } of [...listed.values()]) forgetListed(file);
        for (const entry of [...kept.values()]) void release(entry);
        await Promise.all(closing);
      })());
    },
  };
}
