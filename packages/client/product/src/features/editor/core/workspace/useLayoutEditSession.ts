import type { LayoutEditIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { LayoutLiveEditSession } from '@repo/renderer';
import { useMountEffect } from '@repo/shared/react';
import { useCallback, useMemo, useRef } from 'react';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '../engine/currentLocalScene';
import { createViewStateProvider } from '../engine/stateProvider';
import { useOptionalWorkspaceDoc } from './WorkspaceDocContext';
import { useWorkspacePresence } from './collaboration/useWorkspacePresence';
import { getCurrentDoc } from '../engine/currentDoc';

export function useViewEditState() {
  const doc = useOptionalWorkspaceDoc() ?? getCurrentDoc();
  const presence = useWorkspacePresence();
  const state = useMemo(
    () => createViewStateProvider(doc, presence),
    [doc, presence],
  );
  return { state, presence };
}

/** Fail closed unless every selected target contributes a complete intent set. */
export function collectLayoutEditIntents(
  targets: readonly ResolvedSceneTarget[],
  intentsFor: (
    target: ResolvedSceneTarget,
  ) => LayoutEditIntent | readonly LayoutEditIntent[] | undefined,
): LayoutEditIntent[] | null {
  const intents: LayoutEditIntent[] = [];
  for (const target of targets) {
    const next = intentsFor(target);
    if (next === undefined) return null;
    if (Array.isArray(next)) {
      if (next.length === 0) return null;
      intents.push(...next);
    } else {
      intents.push(next as LayoutEditIntent);
    }
  }
  return intents.length === 0 ? null : intents;
}

function createSession({
  state,
  presence,
}: ReturnType<typeof useViewEditState>): LayoutLiveEditSession | null {
  const localScene = getCurrentLocalScene(presence);
  return localScene
    ? new LayoutLiveEditSession({ state, localScene, presence })
    : null;
}

/** Commit a discrete semantic layout edit together with its derived geometry. */
export function useLayoutEditSelection(
  targets: readonly ResolvedSceneTarget[],
): (
  label: string,
  intentsFor: (
    target: ResolvedSceneTarget,
  ) => LayoutEditIntent | readonly LayoutEditIntent[] | undefined,
) => void {
  const { state, presence } = useViewEditState();
  return useCallback(
    (label, intentsFor) => {
      const intents = collectLayoutEditIntents(targets, intentsFor);
      if (intents === null) return;
      const session = createSession({ state, presence });
      if (!session) return;
      session.begin();
      session.preview(intents);
      void session.commit(label).catch((error: unknown) => {
        console.error('[useLayoutEditSelection] commit failed', error);
      });
    },
    [targets, state, presence],
  );
}

/** Owned live lifecycle for numeric layout-affecting edits. */
export function useOwnedLayoutEditSession() {
  const { state, presence } = useViewEditState();
  const current = useRef<LayoutLiveEditSession | null>(null);
  const begin = useCallback(() => {
    current.current?.cancel();
    current.current = createSession({ state, presence });
    current.current?.begin();
  }, [state, presence]);
  const preview = useCallback((intents: readonly LayoutEditIntent[]) => {
    current.current?.preview(intents);
  }, []);
  const commit = useCallback(async (label: string) => {
    const session = current.current;
    current.current = null;
    if (session) await session.commit(label);
  }, []);
  const cancel = useCallback(() => {
    current.current?.cancel();
    current.current = null;
  }, []);

  useMountEffect(() => {
    const off = subscribeCurrentLocalScene(cancel, presence);
    return () => {
      off();
      cancel();
    };
  });
  return { begin, preview, commit, cancel };
}
