import { useOptionalCanvasSession } from './CanvasSessionContext';
import { useOptionalCanvasPropertyEditBinding } from './CanvasPropertyEditScope';
import { SceneLiveEditSession } from '@repo/renderer';
import type { EditIntent } from '@repo/engine/operations';
import { useCallback, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { CanvasBackgroundLiveEditSession } from './projections/CanvasBackgroundLiveEditSession';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import type { CanvasBackgroundState } from '@repo/renderer';
import { commitEditIntents } from './semanticEdits';

export type LiveEditOwner = symbol;

export interface LiveEditSessionBinding {
  begin(): LiveEditOwner;
  preview(intents: readonly EditIntent[], owner?: LiveEditOwner): void;
  write(
    label: string,
    intents: readonly EditIntent[],
    owner?: LiveEditOwner,
  ): void;
  commit(label?: string, owner?: LiveEditOwner): Promise<void>;
  cancel(owner?: LiveEditOwner): void;
  end(owner?: LiveEditOwner): void;
}

export interface OwnedLiveEditSessionBinding {
  begin(): void;
  preview(intents: readonly EditIntent[]): void;
  write(label: string, intents: readonly EditIntent[]): void;
  commit(label?: string): Promise<void>;
  cancel(): void;
  end(): void;
}

export interface OwnedCanvasBackgroundLiveEditSessionBinding {
  begin(): void;
  preview(background: CanvasBackgroundState): void;
  commit(): Promise<void>;
  cancel(): void;
}

const state = createStateProvider();
let session: SceneLiveEditSession | null = null;
let active = false;
let activeOwner: LiveEditOwner | null = null;
let lastLabel = 'Edit';

function ownsActiveSession(owner?: LiveEditOwner): boolean {
  return owner === undefined || owner === activeOwner;
}

function begin(): LiveEditOwner {
  session?.cancel();
  activeOwner = Symbol('node-live-edit-owner');
  const localScene = getCurrentLocalScene();
  session = localScene
    ? new SceneLiveEditSession({
        state,
        preview: {
          kind: 'local-scene',
          scene: localScene.forOwner(activeOwner),
        },
      })
    : null;
  session?.begin();
  active = true;
  return activeOwner;
}

function preview(intents: readonly EditIntent[], owner?: LiveEditOwner): void {
  if (!active || !ownsActiveSession(owner)) return;
  session?.preview(intents);
}

function write(
  label: string,
  intents: readonly EditIntent[],
  owner?: LiveEditOwner,
): void {
  if (!ownsActiveSession(owner)) return;
  if (active) {
    lastLabel = label;
    session?.preview(intents);
    return;
  }
  if (intents.length === 0) return;
  void commitEditIntents(label, intents);
}

async function commit(label?: string, owner?: LiveEditOwner): Promise<void> {
  if (!ownsActiveSession(owner)) return;
  const current = session;
  session = null;
  active = false;
  activeOwner = null;
  if (current) await current.commit(label ?? lastLabel);
}

function cancel(owner?: LiveEditOwner): void {
  if (!ownsActiveSession(owner)) return;
  session?.cancel();
  session = null;
  active = false;
  activeOwner = null;
}

/** Cancel the product-wide node live-edit session during an editor reset. */
export function cancelCurrentLiveEditSession(): void {
  cancel();
}

function end(owner?: LiveEditOwner): void {
  void commit(undefined, owner).catch((error: unknown) => {
    console.error('[useLiveEditSession] commit failed', error);
  });
}

subscribeCurrentLocalScene(() => cancel());

const binding: LiveEditSessionBinding = {
  begin,
  preview,
  write,
  commit,
  cancel,
  end,
};

export function useLiveEditSession(): LiveEditSessionBinding {
  return useOptionalCanvasPropertyEditBinding() ?? binding;
}

export function useOwnedLiveEditSession(): OwnedLiveEditSessionBinding {
  const binding = useLiveEditSession();
  const owner = useRef<LiveEditOwner | null>(null);
  const beginOwned = useCallback(() => {
    owner.current = binding.begin();
  }, [binding]);
  const previewOwned = useCallback(
    (intents: readonly EditIntent[]) => {
      if (owner.current) binding.preview(intents, owner.current);
    },
    [binding],
  );
  const writeOwned = useCallback(
    (label: string, intents: readonly EditIntent[]) => {
      binding.write(label, intents, owner.current ?? undefined);
    },
    [binding],
  );
  const commitOwned = useCallback(
    async (label?: string) => {
      const token = owner.current;
      if (!token) return;
      owner.current = null;
      await binding.commit(label, token);
    },
    [binding],
  );
  const cancelOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.cancel(token);
  }, [binding]);
  const endOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.end(token);
  }, [binding]);

  useMountEffect(() => () => {
    const token = owner.current;
    if (token) binding.cancel(token);
    owner.current = null;
  });

  return useMemo(
    () => ({
      begin: beginOwned,
      preview: previewOwned,
      write: writeOwned,
      commit: commitOwned,
      cancel: cancelOwned,
      end: endOwned,
    }),
    [beginOwned, previewOwned, writeOwned, commitOwned, cancelOwned, endOwned],
  );
}

/**
 * A canvas-background drag: previews live on this canvas, then lands once on
 * release through `commitTo` — the page's own background when the caller
 * edits a page, the reader's default otherwise.
 */
export function useOwnedCanvasBackgroundLiveEditSession(
  commitTo?: (background: CanvasBackgroundState) => void,
): OwnedCanvasBackgroundLiveEditSessionBinding {
  const canvas = useOptionalCanvasSession();
  const current = useRef<CanvasBackgroundLiveEditSession | null>(null);
  // A drag commits where it began: the target is captured when it starts.
  const beginCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = new CanvasBackgroundLiveEditSession({
      presence: canvas?.presence ?? presenceProvider,
      preferences: {
        setBackground: (background) =>
          (commitTo ?? useCanvasPreferencesStore.getState().setBackground)(
            background,
          ),
      },
    });
    current.current.begin();
  }, [canvas, commitTo]);
  const previewCanvasEdit = useCallback((background: CanvasBackgroundState) => {
    current.current?.preview(background);
  }, []);
  const commitCanvasEdit = useCallback(async () => {
    const edit = current.current;
    current.current = null;
    if (edit) await edit.commit();
  }, []);
  const cancelCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = null;
  }, []);

  useMountEffect(() => () => {
    current.current?.cancel();
    current.current = null;
  });

  return useMemo(
    () => ({
      begin: beginCanvasEdit,
      preview: previewCanvasEdit,
      commit: commitCanvasEdit,
      cancel: cancelCanvasEdit,
    }),
    [beginCanvasEdit, previewCanvasEdit, commitCanvasEdit, cancelCanvasEdit],
  );
}
