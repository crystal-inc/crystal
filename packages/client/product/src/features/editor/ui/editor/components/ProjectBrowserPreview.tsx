import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { BrowserContentRequest } from '@/features/editor/core/browser/browserContent';
import { useEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { ProjectPreviewStatus } from './ProjectPreviewStatus';

/** Project state outlives its outlet; changing a tab never restarts its process. */
export function ProjectBrowserPreview({
  request,
  children,
}: {
  request: BrowserContentRequest;
  children(startup: ReactNode | undefined): ReactNode;
}) {
  const owner = useEditorTabsOwner();
  const [preview] = useState(() =>
    owner.previews.entry({
      id: request.codeProject!.id,
      name: request.codeProject!.name,
      workspaceId: request.workspaceId!,
    }),
  );
  const state = useSyncExternalStore(preview.subscribe, preview.getSnapshot);
  useMountEffect(() => {
    let target: string | null = null;
    const navigate = () => {
      const { runtime } = preview.getSnapshot();
      const navigation = JSON.stringify([runtime.attemptId, runtime.url]);
      if (
        runtime.phase === 'ready' &&
        runtime.url &&
        navigation !== target &&
        !request.signal.aborted
      ) {
        target = navigation;
        void request.navigate(runtime.url).catch(() => {
          target = null;
        });
      }
    };
    const release = preview.acquire();
    const stop = preview.subscribe(navigate);
    navigate();
    return () => {
      stop();
      release();
    };
  });
  const runtime = state.runtime;
  return children(
    runtime.phase === 'ready' ? undefined : (
      <ProjectPreviewStatus
        name={request.codeProject!.name}
        phase={runtime.phase}
        step={runtime.step}
        error={runtime.error}
        recovery={state.recovery}
        onCancel={() => void preview.cancel()}
        onRetry={() => void preview.retry()}
        {...(state.recoverySessionId
          ? { onOpenAgent: preview.openRecovery }
          : {})}
      />
    ),
  );
}
