import { subscribeCurrentLocalScene } from '../engine/currentLocalScene';
import type { LayoutEditIntent } from '@repo/engine/operations';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { LayoutLiveEditSession } from '@repo/renderer';
import { useMountEffect } from '@repo/shared/react';
import { useCallback, useRef } from 'react';
import { useCanvasRuntime } from '../hooks/useCanvasRuntime';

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
  capturePropertyEditState,
  getLocalScene,
}: ReturnType<typeof useCanvasRuntime>): LayoutLiveEditSession | null {
  const localScene = getLocalScene();
  const state = capturePropertyEditState();
  return localScene && state
    ? new LayoutLiveEditSession({
        state,
        localScene,
      })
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
  const runtime = useCanvasRuntime();
  return useCallback(
    (label, intentsFor) => {
      const intents = collectLayoutEditIntents(targets, intentsFor);
      if (intents === null) return;
      const session = createSession(runtime);
      if (!session) return;
      session.begin();
      session.preview(intents);
      void session.commit(label).catch((error: unknown) => {
        console.error('[useLayoutEditSelection] commit failed', error);
      });
    },
    [targets, runtime],
  );
}

/** Owned live lifecycle for numeric layout-affecting edits. */
export function useOwnedLayoutEditSession() {
  const runtime = useCanvasRuntime();
  const current = useRef<LayoutLiveEditSession | null>(null);
  const begin = useCallback(() => {
    current.current?.cancel();
    current.current = createSession(runtime);
    current.current?.begin();
  }, [runtime]);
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
    const unsubscribe = runtime.session
      ? runtime.session.subscribeRenderer(cancel)
      : subscribeCurrentLocalScene(cancel);
    return () => {
      unsubscribe();
      cancel();
    };
  });
  return { begin, preview, commit, cancel };
}
