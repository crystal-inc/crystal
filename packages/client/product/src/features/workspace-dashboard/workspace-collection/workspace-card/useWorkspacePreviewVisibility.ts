import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceId } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import {
  useWorkspacePreview,
  useWorkspacePreviewRepair,
  type WorkspacePreviewView,
} from '@/features/workspace-preview';
import { workspacePreviewQueryKeys } from '@/features/workspace-preview/queries/queryKeys';

/** Lazily reads and repairs a card preview once its own surface becomes visible. */
export function useWorkspacePreviewVisibility(workspaceId: WorkspaceId) {
  const targetRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const repairRequested = useRef(false);
  const repair = useWorkspacePreviewRepair();
  const queryClient = useQueryClient();
  const requestRepair = (view: WorkspacePreviewView | undefined) => {
    if (!view?.needsRepair || repairRequested.current) return;
    repairRequested.current = true;
    repair.mutate(workspaceId);
  };
  const requestCachedRepair = () =>
    requestRepair(
      queryClient.getQueryData<WorkspacePreviewView>(
        workspacePreviewQueryKeys.detail(workspaceId),
      ),
    );
  const preview = useWorkspacePreview(workspaceId, {
    enabled: isVisible,
    onPreview: requestRepair,
  });

  useMountEffect(() => {
    const target = targetRef.current;
    if (!target || !('IntersectionObserver' in globalThis)) {
      setIsVisible(true);
      requestCachedRepair();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setIsVisible(true);
      requestCachedRepair();
      observer.disconnect();
    });
    observer.observe(target);
    return () => observer.disconnect();
  });

  return {
    preview: preview.data,
    targetRef,
  };
}
