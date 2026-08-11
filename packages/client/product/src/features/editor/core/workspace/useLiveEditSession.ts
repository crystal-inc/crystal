import { SceneLiveEditSession } from '@repo/renderer';
import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import { applyEditIntents } from '@repo/workspace';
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
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from './workspaceActions';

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
        localScene: localScene.forOwner(activeOwner),
        commit: commitEditIntents,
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

async function commitEditIntents(
  label: string,
  intents: readonly EditIntent[],
): Promise<void> {
  const doc = getCurrentDoc();
  const pageId = state.getActivePageId();
  if (!doc || pageId.length === 0) {
    throw new Error('Cannot edit without an active workspace page');
  }
  const planned = planEditIntents(
    {
      pageId,
      graph: state.getGraph(),
      components: state.getComponentIndex(),
    },
    intents,
  );
  if (!planned.ok) {
    throw new EditIntentRejectedError(planned.intent, planned.decision);
  }
  if (planned.plans.length === 0) return;
  await runWorkspaceAction(doc, label, (mutation) =>
    applyEditIntents(doc, mutation, { pageId, intents }),
  );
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
  return binding;
}

export function useOwnedLiveEditSession(): OwnedLiveEditSessionBinding {
  const owner = useRef<LiveEditOwner | null>(null);
  const beginOwned = useCallback(() => {
    owner.current = binding.begin();
  }, []);
  const previewOwned = useCallback((intents: readonly EditIntent[]) => {
    if (owner.current) binding.preview(intents, owner.current);
  }, []);
  const writeOwned = useCallback(
    (label: string, intents: readonly EditIntent[]) => {
      binding.write(label, intents, owner.current ?? undefined);
    },
    [],
  );
  const commitOwned = useCallback(async (label?: string) => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    await binding.commit(label, token);
  }, []);
  const cancelOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.cancel(token);
  }, []);
  const endOwned = useCallback(() => {
    const token = owner.current;
    if (!token) return;
    owner.current = null;
    binding.end(token);
  }, []);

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

export function useOwnedCanvasBackgroundLiveEditSession(): OwnedCanvasBackgroundLiveEditSessionBinding {
  const current = useRef<CanvasBackgroundLiveEditSession | null>(null);
  const beginCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = new CanvasBackgroundLiveEditSession({
      presence: presenceProvider,
      preferences: useCanvasPreferencesStore.getState(),
    });
    current.current.begin();
  }, []);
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
