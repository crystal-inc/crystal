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
  turnId: z.string(),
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
  const turns = new Map<string, Turn>(key ? readTurns(key) : []);
  const questions = new Map<string, ReadonlyMap<string, Seen>>();
  const onScreen = new Map<string, number>();
  const listeners = new Set<() => void>();

  const statusIn =
    (place: AgentNewsPlace): AgentChatStatusReader =>
    ({ sessionId, lastTurn }) => {
      const asked = [...(questions.get(sessionId)?.values() ?? [])];
      const turn = turns.get(sessionId);
      return agentChatStatus(lastTurn?.status ?? null, {
        ...(asked.length
          ? { question: asked.every((seen) => seen[place]) ? 'seen' : 'unseen' }
          : {}),
        endUnseen:
          turn !== undefined &&
          turn.turnId === lastTurn?.turnId &&
          turn.ended &&
          !turn[place],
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

  function followTurn(sessionId: string, turnId: string): boolean {
    if (turns.get(sessionId)?.turnId === turnId) return false;
    turns.set(sessionId, { turnId, ended: false, ...UNSEEN });
    return true;
  }

  function endTurn(sessionId: string, turnId: string): boolean {
    const turn = turns.get(sessionId);
    if (turn?.turnId !== turnId) return false;
    const seen = onScreen.has(sessionId) ? SEEN : turn;
    if (seen.chat && seen.file) return turns.delete(sessionId);
    if (turn.ended) return false;
    turns.set(sessionId, { ...turn, ended: true });
    return true;
  }

  /** Whatever the chat has to say now is known in `places`. */
  function see(sessionId: string, places: Partial<Seen>): boolean {
    let changed = false;
    const turn = turns.get(sessionId);
    if (turn?.ended && isNewTo(turn, places)) {
      turns.set(sessionId, { ...turn, ...places });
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
      change(() => followTurn(sessionId, turnId));
    },
    /** Chats as a list just gave them. */
    noteChats(chats: readonly AgentSessionSummary[]) {
      change(() => {
        let changed = false;
        for (const { sessionId, lastTurn } of chats) {
          if (!lastTurn) continue;
          const { turnId, status } = lastTurn;
          if (status === 'queued' || status === 'running')
            changed = followTurn(sessionId, turnId) || changed;
          else if (status === 'completed' || status === 'failed')
            changed = endTurn(sessionId, turnId) || changed;
          // Stopped by the person, who needs no telling.
          else if (status === 'cancelled')
            changed = turns.delete(sessionId) || changed;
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
        const turn = turns.get(sessionId);
        if (turn && endedTurn?.() === turn.turnId)
          change(() => {
            // Kept until the list agrees: an older list would start the turn over.
            turns.set(sessionId, { ...turn, ended: true, ...SEEN });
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
  return Object.entries(stored.data).flatMap(([sessionId, value]) => {
    const turn = turnSchema.safeParse(value);
    return turn.success ? [[sessionId, turn.data] as [string, Turn]] : [];
  });
}
