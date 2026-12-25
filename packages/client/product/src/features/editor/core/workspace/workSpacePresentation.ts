import { z } from 'zod/v4';
import { editorStorage, EDITOR_STORAGE_KEYS } from '../storage/editorStorage';

/** A draft has no agent session until its first message is sent. Tokens is an independent panel. */
export type WorkSpaceView =
  | { readonly kind: 'chat'; readonly sessionId: string }
  | {
      readonly kind: 'new-chat';
      readonly modelId: string | null;
      readonly draft?: string;
      readonly error?: string;
    };

export interface WorkSpacePresentation {
  readonly documentKey: string;
  readonly chatOpen: boolean;
  readonly view: WorkSpaceView;
}

/** The chats with a tab, in the order they were opened; `null` is the unsent one. */
type OpenChatIds = readonly (string | null)[];

const chatOfView = (view: WorkSpaceView): string | null =>
  view.kind === 'chat' ? view.sessionId : null;

/** The unsent chat was sent: its tab goes on as the session's. */
export function sentDraftChat(
  ids: OpenChatIds,
  sessionId: string,
): OpenChatIds {
  if (!ids.includes(null)) return ids;
  return ids.includes(sessionId)
    ? ids.filter((id) => id !== null)
    : ids.map((id) => id ?? sessionId);
}

export function withChatOpen(
  current: WorkSpacePresentation,
  view = current.view,
): WorkSpacePresentation {
  return { ...current, view, chatOpen: true };
}

const storedView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('chat'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('new-chat'), modelId: z.string().nullable() }),
]);
const storedPanels = z.object({ chatOpen: z.boolean() });
const storedOpenChats = z.array(z.string().min(1).nullable());
const viewKey = (documentKey: string) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:${documentKey}`;
const panelKey = (documentKey: string) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:agents:${documentKey}`;

const openChatsKey = (documentKey: string) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:open-chats:${documentKey}`;

function restoreOpenChats(documentKey: string): OpenChatIds {
  const result = storedOpenChats.safeParse(
    editorStorage.get<unknown>(openChatsKey(documentKey), null),
  );
  return result.success ? [...new Set(result.data)] : [];
}

export function restoreWorkSpaceView(documentKey: string): WorkSpaceView {
  const result = storedView.safeParse(
    editorStorage.get<unknown>(viewKey(documentKey), null),
  );
  return result.success ? result.data : { kind: 'new-chat', modelId: null };
}

export function restoreChatOpen(
  documentKey: string,
  available: boolean,
): boolean {
  if (!available) return false;
  const result = storedPanels.safeParse(
    editorStorage.get<unknown>(panelKey(documentKey), null),
  );
  return result.success && result.data.chatOpen;
}

/** Publish and persist one generation; abandoned launches cannot replace a newer panel choice. */
export function createWorkSpacePresentation(initial: WorkSpacePresentation) {
  let current = initial;
  let openChats = restoreOpenChats(initial.documentKey);
  const listeners = new Set<() => void>();
  const setOpenChats = (next: OpenChatIds) => {
    if (next === openChats) return;
    openChats = next;
    editorStorage.set(openChatsKey(current.documentKey), [...next]);
  };
  /** What the chat shows always has a tab. */
  const openShownChat = () => {
    const shown = chatOfView(current.view);
    if (current.chatOpen && !openChats.includes(shown))
      setOpenChats([...openChats, shown]);
  };
  openShownChat();
  return {
    getSnapshot: () => current,
    getOpenChats: () => openChats,
    updateOpenChats(update: (ids: OpenChatIds) => OpenChatIds) {
      setOpenChats(update(openChats));
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(
      next:
        | WorkSpacePresentation
        | ((current: WorkSpacePresentation) => WorkSpacePresentation),
    ) {
      const value = typeof next === 'function' ? next(current) : next;
      if (value === current) return;
      const viewChanged =
        value.documentKey !== current.documentKey ||
        value.view !== current.view;
      const panelsChanged =
        value.documentKey !== current.documentKey ||
        value.chatOpen !== current.chatOpen;
      current = value;
      if (viewChanged)
        editorStorage.set(
          viewKey(value.documentKey),
          storedView.parse(value.view),
        );
      if (panelsChanged)
        editorStorage.set(
          panelKey(value.documentKey),
          storedPanels.parse(value),
        );
      openShownChat();
      for (const listener of listeners) listener();
    },
  };
}
