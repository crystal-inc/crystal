import { useRef, useState } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { useSeen } from '@/shared/hooks/useSeen';
import { useAppThemeStore } from '@/shared/stores/theme';
import type { Theme } from '@/shared/types/theme';
import {
  useWorkspacePreview,
  useWorkspacePreviewRepair,
  useWorkspacePreviewSnapshot,
  type WorkspacePreviewView,
  debugWorkspacePreview,
} from '@/features/workspace-preview';

/** Lazily reads and repairs a card preview once its own surface becomes visible. */
export function useWorkspacePreviewVisibility(workspaceId: WorkspaceId) {
  const targetRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const repairRequestedFor = useRef<Theme | null>(null);
  const theme = useAppThemeStore((state) => state.theme);
  const repair = useWorkspacePreviewRepair();
  const readCachedPreview = useWorkspacePreviewSnapshot(workspaceId);
  const requestRepair = (view: WorkspacePreviewView | undefined) => {
    debugWorkspacePreview('visibility.repair-check', {
      workspaceId,
      status: view?.status ?? 'unresolved',
      needsRepair: view?.needsRepair ?? false,
      repairRequested: repairRequestedFor.current === theme,
    });
    if (!view?.needsRepair || repairRequestedFor.current === theme) return;
    repairRequestedFor.current = theme;
    repair.mutate(workspaceId);
  };
  const requestCachedRepair = () => requestRepair(readCachedPreview());
  const preview = useWorkspacePreview(workspaceId, {
    enabled: isVisible,
    onPreview: requestRepair,
  });

  useSeen(targetRef, (source) => {
    debugWorkspacePreview('visibility.visible', { workspaceId, source });
    setIsVisible(true);
    requestCachedRepair();
  });

  return {
    preview: preview.data,
    targetRef,
  };
}
