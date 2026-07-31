import { useRef, useState } from 'react';
import type { WorkspaceId } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import {
  useWorkspacePreview,
  useWorkspacePreviewRepair,
} from '@/features/workspace-preview';

/** Lazily reads and repairs a card preview once its own surface becomes visible. */
export function useWorkspacePreviewVisibility(workspaceId: WorkspaceId) {
  const targetRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const repairRequested = useRef(false);
  const repair = useWorkspacePreviewRepair();
  const preview = useWorkspacePreview(workspaceId, {
    enabled: isVisible,
    onPreview: (view) => {
      if (!view.needsRepair || repairRequested.current) return;
      repairRequested.current = true;
      repair.mutate(workspaceId);
    },
  });

  useMountEffect(() => {
    const target = targetRef.current;
    if (!target || !('IntersectionObserver' in globalThis)) {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setIsVisible(true);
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
