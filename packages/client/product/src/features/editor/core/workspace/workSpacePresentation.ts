import { z } from 'zod/v4';
import { editorStorage, EDITOR_STORAGE_KEYS } from '../storage/editorStorage';

/** A draft has no agent session until its first message is sent. */
export type WorkSpaceView =
  | { readonly kind: 'tokens' }
  | { readonly kind: 'chat'; readonly sessionId: string }
  | {
      readonly kind: 'new-chat';
      readonly modelId: string | null;
      readonly draft?: string;
      readonly error?: string;
    };

export interface WorkSpacePresentation {
  readonly documentKey: string;
  readonly open: boolean;
  readonly documentId: string;
  readonly view: WorkSpaceView;
}

// Only the selected view is a preference; prompt recovery owns draft text.
const storedView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tokens') }),
  z.object({ kind: z.literal('chat'), sessionId: z.string().min(1) }),
  z.object({ kind: z.literal('new-chat'), modelId: z.string().nullable() }),
]);
const storageKey = (documentKey: string) =>
  `${EDITOR_STORAGE_KEYS.workSpaceView}:${documentKey}`;

/** Saved choices win; a workspace without a choice starts in an empty chat. */
export function restoreWorkSpaceView(
  documentKey: string,
  chatAvailable: boolean,
): WorkSpaceView {
  if (!chatAvailable) return { kind: 'tokens' };
  const result = storedView.safeParse(
    editorStorage.get<unknown>(storageKey(documentKey), null),
  );
  return result.success ? result.data : { kind: 'new-chat', modelId: null };
}

/** Publish and persist one generation, so stale async completions cannot save another view. */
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
      current = value;
      if (viewChanged)
        editorStorage.set(
          storageKey(value.documentKey),
          storedView.parse(value.view),
        );
      for (const listener of listeners) listener();
    },
  };
}
