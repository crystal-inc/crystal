import { useOptionalCanvasPropertyEditBinding } from './CanvasPropertyEditScope';
import { useOptionalCanvasSession } from './CanvasSessionContext';
import type { CanvasSession } from './canvasSession';
import { SceneGeometryProjection, SceneLiveEditSession } from '@repo/renderer';
import type { EditIntent } from '@repo/engine/operations';
import { useCallback, useMemo, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { createViewStateProvider } from '@/features/editor/core/engine/stateProvider';
import { getCurrentPresence } from '@/features/editor/core/engine/presenceProvider';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { generateId } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { useOptionalWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspacePresence } from './collaboration/useWorkspacePresence';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { CanvasBackgroundLiveEditSession } from './projections/CanvasBackgroundLiveEditSession';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import type { CanvasBackgroundState } from '@repo/renderer';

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

// Exact document/view ownership; weak keys release bindings with their provider.
const bindings = new WeakMap<PresenceProvider, LiveEditSessionBinding>();

function scopedBinding(
  presence: PresenceProvider,
  doc: WorkspaceDoc | null,
  getTextLayoutMetrics?: CanvasSession['getTextLayoutMetricsProvider'],
): LiveEditSessionBinding {
  const existing = bindings.get(presence);
  if (existing) return existing;
  const state = createViewStateProvider(doc, presence);
  let session: SceneLiveEditSession | null = null;
  let active = false;
  let activeOwner: LiveEditOwner | null = null;
  let lastLabel = 'Edit';
  let unsubscribeScene: (() => void) | undefined;
  let unsubscribeInvalidation: (() => void) | undefined;
  const owns = (owner?: LiveEditOwner) =>
    owner === undefined || owner === activeOwner;
  const cancel = (owner?: LiveEditOwner): void => {
    if (!owns(owner)) return;
    session?.cancel();
    session = null;
    active = false;
    activeOwner = null;
    unsubscribeScene?.();
    unsubscribeScene = undefined;
    unsubscribeInvalidation?.();
    unsubscribeInvalidation = undefined;
  };
  const commit = async (
    label?: string,
    owner?: LiveEditOwner,
  ): Promise<void> => {
    if (!owns(owner)) return;
    const current = session;
    session = null;
    active = false;
    activeOwner = null;
    unsubscribeScene?.();
    unsubscribeScene = undefined;
    unsubscribeInvalidation?.();
    unsubscribeInvalidation = undefined;
    if (current) await current.commit(label ?? lastLabel);
  };
  const binding: LiveEditSessionBinding = {
    begin() {
      cancel();
      activeOwner = Symbol('node-live-edit-owner');
      lastLabel = 'Edit';
      const localScene = getCurrentLocalScene(presence);
      session = localScene
        ? new SceneLiveEditSession({
            state,
            geometry: new SceneGeometryProjection({
              getTextLayoutMetrics: getTextLayoutMetrics ?? (() => null),
            }),
            preview: {
              kind: 'local-scene',
              scene: localScene.forOwner(activeOwner),
              presence,
              publishAuthoredEdit: true,
              gestureId: generateId(),
            },
          })
        : null;
      session?.begin();
      active = true;
      unsubscribeScene = subscribeCurrentLocalScene(() => cancel(), presence);
      unsubscribeInvalidation = presence.subscribeLocalEditInvalidation?.(() =>
        cancel(),
      );
      return activeOwner;
    },
    preview(intents, owner) {
      if (active && owns(owner)) session?.preview(intents);
    },
    write(label, intents, owner) {
      if (!owns(owner)) return;
      if (active) {
        lastLabel = label;
        session?.preview(intents);
      } else if (intents.length > 0) {
        void state.commitEditIntents(label, intents);
      }
    },
    commit,
    cancel,
    end(owner) {
      void commit(undefined, owner).catch((error: unknown) => {
        console.error('[useLiveEditSession] commit failed', error);
      });
    },
  };
  bindings.set(presence, binding);
  return binding;
}

/** Cancel only the foreground document/view session during an editor reset. */
export function cancelCurrentLiveEditSession(
  presence: PresenceProvider = getCurrentPresence(),
): void {
  bindings.get(presence)?.cancel();
}

export function useLiveEditSession(): LiveEditSessionBinding {
  const presence = useWorkspacePresence();
  const doc = useOptionalWorkspaceDoc() ?? getCurrentDoc();
  const canvas = useOptionalCanvasSession();
  return (
    useOptionalCanvasPropertyEditBinding() ??
    scopedBinding(presence, doc, canvas?.getTextLayoutMetricsProvider)
  );
}

export function useOwnedLiveEditSession(): OwnedLiveEditSessionBinding {
  const binding = useLiveEditSession();
  const owner = useRef<{
    binding: LiveEditSessionBinding;
    token: LiveEditOwner;
  } | null>(null);
  const beginOwned = useCallback(() => {
    const previous = owner.current;
    previous?.binding.cancel(previous.token);
    owner.current = { binding, token: binding.begin() };
  }, [binding]);
  const previewOwned = useCallback(
    (intents: readonly EditIntent[]) => {
      const current = owner.current;
      if (current?.binding === binding)
        current.binding.preview(intents, current.token);
    },
    [binding],
  );
  const writeOwned = useCallback(
    (label: string, intents: readonly EditIntent[]) => {
      const current = owner.current;
      if (current && current.binding !== binding) {
        current.binding.cancel(current.token);
        owner.current = null;
      }
      binding.write(label, intents, owner.current?.token);
    },
    [binding],
  );
  const commitOwned = useCallback(async (label?: string) => {
    const current = owner.current;
    if (!current) return;
    owner.current = null;
    await current.binding.commit(label, current.token);
  }, []);
  const cancelOwned = useCallback(() => {
    const current = owner.current;
    owner.current = null;
    current?.binding.cancel(current.token);
  }, []);
  const endOwned = useCallback(() => {
    const current = owner.current;
    owner.current = null;
    current?.binding.end(current.token);
  }, []);
  useMountEffect(() => () => {
    const current = owner.current;
    owner.current = null;
    current?.binding.cancel(current.token);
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

export function useOwnedCanvasBackgroundLiveEditSession(
  commitTo?: (background: CanvasBackgroundState) => void,
): OwnedCanvasBackgroundLiveEditSessionBinding {
  const canvas = useOptionalCanvasSession();
  const current = useRef<CanvasBackgroundLiveEditSession | null>(null);
  // A drag commits where it began: the target is captured when it starts.
  const beginCanvasEdit = useCallback(() => {
    current.current?.cancel();
    current.current = new CanvasBackgroundLiveEditSession({
      presence: canvas?.presence ?? getCurrentPresence(),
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
