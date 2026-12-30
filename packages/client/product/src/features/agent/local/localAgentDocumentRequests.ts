import {
  AGENT_HISTORY_READS,
  historyBeforeCopyHeaders,
  isHistoryBeforeCopy,
} from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';
import { localAgentProcedure } from './localAgentClient';
import type { LocalAgentDocuments } from './localAgentDocuments';

/** About the account or a run under way; the helper asks for no file. */
const WITHOUT_FILE: ReadonlySet<string> = new Set([
  'listModels',
  'requests',
  'answerRequest',
]);
/** Agent work on the file: always on a copy that is in sync. */
const FILE_WORK: ReadonlySet<string> = new Set([
  'createSession',
  'sendMessage',
]);
/** What the panel reads by itself. */
const CHAT_READS: ReadonlySet<string> = new Set([
  'listSessions',
  'events',
  'eventsMany',
]);
/** What the panel draws as a conversation. */
const CONVERSATIONS: ReadonlySet<string> = new Set(['events', 'eventsMany']);

type Copies = Pick<
  LocalAgentDocuments,
  'whenReady' | 'awaitsFirstCopy' | 'whenCopySent'
>;

/**
 * Requests about one open file, each sent when the helper can answer it.
 *
 * What a chat already said is in the helper's journal, so it is read while the copy of the file
 * is still on its way. A helper that cannot do that does not confirm it, and is asked again once
 * the copy is there. Everything else waits for the first copy: a chat on the screen offers Stop,
 * Undo and the rest before there is a file they could act on. Hosted files wait as a whole, since
 * the editor decides who may read them.
 */
export function createLocalAgentDocumentRequests(input: {
  copies: Copies;
  documentId: string;
  host: Pick<LocalAgentHost, 'fetch'>;
  /** Throws once the registration these requests belong to has ended. */
  assertActive(): void;
  signal: AbortSignal;
}): Pick<LocalAgentHost, 'fetch'> {
  const { copies, documentId, host } = input;

  const readBeforeCopy = async (
    procedure: string,
    request: Request,
    signal: AbortSignal,
  ): Promise<Response | undefined> => {
    for (const [name, value] of Object.entries(historyBeforeCopyHeaders))
      request.headers.set(name, value);
    const response = await host.fetch(request).catch(() => undefined);
    signal.throwIfAborted();
    if (!response) return undefined;
    const drop = () => void response.body?.cancel().catch(() => undefined);
    if (!isHistoryBeforeCopy(response.headers)) {
      drop();
      return undefined;
    }
    if (CONVERSATIONS.has(procedure))
      try {
        // Drawing it takes the thread the picture and the copy need first.
        await copies.whenCopySent(documentId, signal);
      } catch (error) {
        drop();
        throw error;
      }
    return response;
  };

  return {
    async fetch(request) {
      const procedure = localAgentProcedure(request);
      if (WITHOUT_FILE.has(procedure)) return host.fetch(request);
      input.assertActive();
      const signal = AbortSignal.any([request.signal, input.signal]);
      const first = copies.awaitsFirstCopy(documentId);
      if (AGENT_HISTORY_READS.has(procedure)) {
        if (first || CHAT_READS.has(procedure)) {
          const ready = copies.whenReady(documentId, signal, { mayWait: true });
          if (first) {
            ready.catch(() => undefined);
            const response = await readBeforeCopy(
              procedure,
              request.clone(),
              signal,
            );
            if (response) return response;
          }
          await ready;
        }
      } else if (first || FILE_WORK.has(procedure))
        await copies.whenReady(documentId, signal);
      return host.fetch(request);
    },
  };
}
