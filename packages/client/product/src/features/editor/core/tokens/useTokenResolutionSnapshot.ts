import { useMemo } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useScenePageId } from '../hooks';
import { useCanvasSceneStore } from '../hooks/useCanvasState';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useTokenVersion } from './useTokens';

/** Pickers, source suggestions and validation read the addressed layer's cascade. */
export function useTokenResolutionSnapshot(sceneTarget?: SceneTarget) {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const tokenVersion = useTokenVersion();
  const sceneVersion = useCanvasSceneStore((state) =>
    sceneTarget ? state.version : 0,
  );
  return useMemo(() => {
    if (sceneTarget) {
      return pageId === undefined
        ? undefined
        : getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget);
    }
    return doc.tokenStore.getResolutionSnapshot();
    // Versions invalidate stable document/scene references after theme and ancestry edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, pageId, sceneTarget, tokenVersion, sceneVersion]);
}
