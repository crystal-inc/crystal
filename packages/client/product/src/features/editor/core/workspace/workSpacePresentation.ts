import { z } from 'zod/v4';
import type { EditorMode } from '../code-mode/codeModePresentation';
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
  readonly documentId: string;
  readonly mode: EditorMode;
  readonly listOpen: boolean;
  readonly chatOpen: boolean;
  readonly view: WorkSpaceView;
}

const storedView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('chat'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('new-chat'), modelId: z.string().nullable() }),
]);
const storedPanels = z.object({ listOpen: z.boolean(), chatOpen: z.boolean() });
const viewKey = (documentKey: string) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:${documentKey}`;
const panelKey = (documentKey: string, mode: EditorMode) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:agents:${mode}:${documentKey}`;

export function restoreWorkSpaceView(documentKey: string): WorkSpaceView {
  const result = storedView.safeParse(
    editorStorage.get<unknown>(viewKey(documentKey), null),
  );
  return result.success ? result.data : { kind: 'new-chat', modelId: null };
}

export function restoreAgentsPanels(
  documentKey: string,
  mode: EditorMode,
  available: boolean,
  initiallyOpen = false,
) {
  if (!available) return { listOpen: false, chatOpen: false };
  const result = storedPanels.safeParse(
    editorStorage.get<unknown>(panelKey(documentKey, mode), null),
  );
  return result.success
    ? result.data
    : { listOpen: false, chatOpen: initiallyOpen };
}

/** Publish and persist one generation; abandoned launches cannot replace a newer panel choice. */
export function createWorkSpacePresentation(initial: WorkSpacePresentation) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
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
        value.mode !== current.mode ||
        value.chatOpen !== current.chatOpen ||
        value.listOpen !== current.listOpen;
      current = value;
      if (viewChanged)
        editorStorage.set(
          viewKey(value.documentKey),
          storedView.parse(value.view),
        );
      if (panelsChanged)
        editorStorage.set(
          panelKey(value.documentKey, value.mode),
          storedPanels.parse(value),
        );
      for (const listener of listeners) listener();
    },
  };
}
