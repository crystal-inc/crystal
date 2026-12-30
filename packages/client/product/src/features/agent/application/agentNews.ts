import { z } from 'zod';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import {
  agentChatStatus,
  type AgentFileStatus,
} from '../domain/agentFileStatus';

/** Where news is read: in the chat itself, or in its file, which is enough for a list of files. */
export type AgentNewsPlace = 'chat' | 'file';
export type AgentChatStatusReader = (
  chat: Pick<AgentSessionSummary, 'sessionId' | 'lastTurn'>,
) => AgentFileStatus | null;

const PREFIX = 'agent-news:';
const turnSchema = z.object({
  sessionId: z.string(),
  /** A list had it as its chat's last turn; until then it may still wait behind another. */
  listed: z.boolean(),
  ended: z.boolean(),
  /** Its end was seen there. */
  chat: z.boolean(),
  file: z.boolean(),
});
type Turn = Readonly<z.infer<typeof turnSchema>>;
type Seen = Readonly<Record<AgentNewsPlace, boolean>>;

const UNSEEN: Seen = { chat: false, file: false };
const SEEN: Seen = { chat: true, file: true };

/**
 * What agents did that the person has not looked at yet: a turn that ended, a question.
 *
 * Only a turn known to be under way can become news, so chats that ended before anybody followed
 * them stay quiet. The turns are kept on this device, for the end to be news after a restart; a
 * question is asked again by the helper itself.
 */
export function createAgentNews(accountId?: string) {
  const key = accountId ? PREFIX + accountId : undefined;
  /** By their own id: a message can wait behind the turn under way. */
  const turns = new Map<string, Turn>(key ? readTurns(key) : []);
  const questions = new Map<string, ReadonlyMap<string, Seen>>();
  const onScreen = new Map<string, number>();
  const listeners = new Set<() => void>();

  const statusIn =
    (place: AgentNewsPlace): AgentChatStatusReader =>
    ({ sessionId, lastTurn }) => {
      const asked = [...(questions.get(sessionId)?.values() ?? [])];
      const turn = lastTurn ? turns.get(lastTurn.turnId) : undefined;
      return agentChatStatus(lastTurn?.status ?? null, {
        ...(asked.length
          ? { question: asked.every((seen) => seen[place]) ? 'seen' : 'unseen' }
          : {}),
        endUnseen: turn !== undefined && turn.ended && !turn[place],
      });
    };
  /** Another one after every change, so that a reader of it renders again. */
  let inChats = statusIn('chat');

  /** Runs `step`, and keeps and tells what it changed; it answers whether it did. */
  function change(step: () => boolean) {
    if (!step()) return;
    if (key) appShellStorage.set(key, Object.fromEntries(turns));
    inChats = statusIn('chat');
    for (const listener of [...listeners]) listener();
  }

  function followTurn(
    sessionId: string,
    turnId: string,
    listed: boolean,
  ): boolean {
    const turn = turns.get(turnId);
    if (turn && (turn.listed || !listed)) return false;
    turns.set(
      turnId,
      turn
        ? { ...turn, listed }
        : { sessionId, listed, ended: false, ...UNSEEN },
    );
    return true;
  }

  function endTurn(sessionId: string, turnId: string): boolean {
    const turn = turns.get(turnId);
    if (!turn) return false;
    const seen = onScreen.has(sessionId) ? SEEN : turn;
    if (seen.chat && seen.file) return turns.delete(turnId);
    if (turn.ended) return false;
    turns.set(turnId, { ...turn, listed: true, ended: true });
    return true;
  }

  /** A chat has one last turn: the ones listed as that before have nothing more to say. */
  function forgetEarlier(sessionId: string, lastTurnId: string): boolean {
    const earlier = [...turns].filter(
      ([turnId, turn]) =>
        turn.sessionId === sessionId && turn.listed && turnId !== lastTurnId,
    );
    for (const [turnId] of earlier) turns.delete(turnId);
    return earlier.length > 0;
  }

  /** Whatever the chat has to say now is known in `places`. */
  function see(sessionId: string, places: Partial<Seen>): boolean {
    let changed = false;
    for (const [turnId, turn] of turns) {
      if (turn.sessionId !== sessionId || !turn.ended) continue;
      if (!isNewTo(turn, places)) continue;
      turns.set(turnId, { ...turn, ...places });
      changed = true;
    }
    const asked = questions.get(sessionId);
    if (asked && [...asked.values()].some((seen) => isNewTo(seen, places))) {
      questions.set(
        sessionId,
        new Map([...asked].map(([id, seen]) => [id, { ...seen, ...places }])),
      );
      changed = true;
    }
    return changed;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** A chat's status, for a list of chats. */
    getSnapshot: () => inChats,
    /** The same for a list of files. */
    inFile: statusIn('file'),
    /** A turn this device started; a list may only show it once it is over. */
    follow(sessionId: string, turnId: string) {
      change(() => followTurn(sessionId, turnId, false));
    },
    /** Chats as a list just gave them. */
    noteChats(chats: readonly AgentSessionSummary[]) {
      change(() => {
        let changed = false;
        for (const { sessionId, lastTurn } of chats) {
          if (!lastTurn) continue;
          const { turnId, status } = lastTurn;
          changed = forgetEarlier(sessionId, turnId) || changed;
          if (status === 'queued' || status === 'running')
            changed = followTurn(sessionId, turnId, true) || changed;
          else if (status === 'completed' || status === 'failed')
            changed = endTurn(sessionId, turnId) || changed;
          // Stopped by the person, who needs no telling.
          else if (status === 'cancelled')
            changed = turns.delete(turnId) || changed;
        }
        return changed;
      });
    },
    /** The questions that wait in a chat now. */
    noteQuestions(sessionId: string, requestIds: readonly string[]) {
      change(() => {
        const known = questions.get(sessionId);
        if (
          (known?.size ?? 0) === requestIds.length &&
          requestIds.every((id) => known?.has(id))
        )
          return false;
        const seen = onScreen.has(sessionId) ? SEEN : UNSEEN;
        if (requestIds.length)
          questions.set(
            sessionId,
            new Map(requestIds.map((id) => [id, known?.get(id) ?? seen])),
          );
        else questions.delete(sessionId);
        return true;
      });
    },
    /** The file these chats are in is on screen. */
    seeInFile(chats: readonly AgentSessionSummary[]) {
      change(() =>
        chats.reduce(
          (changed, { sessionId }) => see(sessionId, { file: true }) || changed,
          false,
        ),
      );
    },
    /**
     * The chat is on screen until the returned release. `endedTurn` answers which turn the chat
     * itself showed ending, which a list of chats learns only later.
     */
    view(sessionId: string, endedTurn?: () => string | undefined) {
      onScreen.set(sessionId, (onScreen.get(sessionId) ?? 0) + 1);
      change(() => see(sessionId, SEEN));
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const turnId = endedTurn?.();
        const turn = turnId ? turns.get(turnId) : undefined;
        if (turnId && turn)
          change(() => {
            // Kept until the list agrees: an older list would start the turn over.
            turns.set(turnId, { ...turn, ended: true, ...SEEN });
            return true;
          });
        const views = (onScreen.get(sessionId) ?? 1) - 1;
        if (views > 0) onScreen.set(sessionId, views);
        else onScreen.delete(sessionId);
      };
    },
  };
}

export type AgentNews = ReturnType<typeof createAgentNews>;

const isNewTo = (seen: Seen, places: Partial<Seen>) =>
  (places.chat === true && !seen.chat) || (places.file === true && !seen.file);

/** Unreadable data, or a turn a newer Crystal wrote, is no news. */
function readTurns(key: string): [string, Turn][] {
  const stored = z
    .record(z.string(), z.unknown())
    .safeParse(appShellStorage.get<unknown>(key, {}));
  if (!stored.success) return [];
  return Object.entries(stored.data).flatMap(([turnId, value]) => {
    const turn = turnSchema.safeParse(value);
    return turn.success ? [[turnId, turn.data] as [string, Turn]] : [];
  });
}
