import type { AgentChatTurnView } from './agentChatView';

/** One prompt the user sent in this conversation, as the composer can hold it again. */
export interface AgentPromptHistoryEntry {
  readonly key: string;
  readonly prompt: string;
}

/** Where recall stands: the entry shown and the text it put in the composer. */
export interface AgentPromptHistoryPosition {
  readonly key: string;
  readonly recalled: string;
}

// A sent message names its files `[F1]`; recall brings back the text, not the files.
const FILE_MARKER = / ?\[F\d+\]/g;

const recallable = (text: string): string =>
  text.replace(FILE_MARKER, '').trim();

/** The prompts the user sent, oldest first; a prompt sent twice in a row counts once. */
export function agentPromptHistory(
  turns: readonly AgentChatTurnView[],
): readonly AgentPromptHistoryEntry[] {
  const entries: AgentPromptHistoryEntry[] = [];
  const add = (key: string, text: string) => {
    const prompt = recallable(text);
    if (!prompt) return;
    if (entries.at(-1)?.prompt === prompt) {
      entries[entries.length - 1] = { key, prompt };
      return;
    }
    entries.push({ key, prompt });
  };
  for (const turn of turns) {
    if (turn.userText !== null) add(turn.turnId, turn.userText);
    for (const item of [...turn.items, ...(turn.pendingMessages ?? [])])
      if (item.kind === 'user-message') add(item.key, item.text);
  }
  return entries;
}

/**
 * One step of recall. Backward starts from an empty composer at the newest prompt;
 * either direction continues only while the composer still holds the recalled text
 * unedited. Forward past the newest prompt empties the composer. `null` leaves the
 * key to the caret.
 */
export function stepAgentPromptHistory(input: {
  readonly direction: 'backward' | 'forward';
  readonly entries: readonly AgentPromptHistoryEntry[];
  readonly position: AgentPromptHistoryPosition | null;
  readonly currentPrompt: string;
}): {
  readonly position: AgentPromptHistoryPosition | null;
  readonly prompt: string;
} | null {
  const { entries, position, currentPrompt } = input;
  const active =
    position && position.recalled === currentPrompt
      ? (() => {
          const byKey = entries.findIndex(
            (entry) => entry.key === position.key,
          );
          return byKey >= 0
            ? byKey
            : entries.findLastIndex(
                (entry) => entry.prompt === position.recalled,
              );
        })()
      : -1;
  const recall = (entry: AgentPromptHistoryEntry) => ({
    position: { key: entry.key, recalled: entry.prompt },
    prompt: entry.prompt,
  });
  if (input.direction === 'backward') {
    if (active < 0 && currentPrompt.trim().length > 0) return null;
    const entry = entries[active < 0 ? entries.length - 1 : active - 1];
    return entry ? recall(entry) : null;
  }
  if (active < 0) return null;
  const entry = entries[active + 1];
  return entry ? recall(entry) : { position: null, prompt: '' };
}
