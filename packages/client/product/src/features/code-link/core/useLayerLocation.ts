import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  decodeLayerLocation,
  readLayerLocation,
} from '../application/sourceLocations';

export function useLayerLocation(nodeId: string | null) {
  const doc = useOptionalWorkspaceDoc();
  const raw = useSyncExternalStore(
    useCallback(
      (notify) => doc?.pluginData.subscribe(notify) ?? (() => {}),
      [doc],
    ),
    useCallback(
      () => (doc && nodeId ? readLayerLocation(doc, nodeId) : ''),
      [doc, nodeId],
    ),
  );
  return decodeLayerLocation(raw);
}
