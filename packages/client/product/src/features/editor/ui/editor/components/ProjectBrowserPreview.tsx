import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { BrowserContentRequest } from '@/features/editor/core/browser/browserContent';
import { useEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { normalizeBrowserUrl } from '@/platform/BrowserHost';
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
      ...request.codeProject!,
      workspaceId: request.workspaceId!,
    }),
  );
  const state = useSyncExternalStore(preview.subscribe, preview.getSnapshot);
  useMountEffect(() => {
    let target: { signature: string; revision: number } | null = null;
    const navigate = () => {
      const { runtime, refreshRevision } = preview.getSnapshot();
      const signature = JSON.stringify([
        runtime.attemptId,
        runtime.url,
        refreshRevision,
      ]);
      if (
        runtime.phase === 'ready' &&
        runtime.url &&
        signature !== target?.signature &&
        !request.signal.aborted
      ) {
        const previous = target;
        const navigation = { signature, revision: refreshRevision };
        // Navigation publishes synchronously before issuing the native command.
        target = navigation;
        const url = runtime.url;
        const session = request.getRuntimeSnapshot().session;
        void (async () => {
          const currentUrl = session?.getSnapshot().url;
          if (
            previous &&
            refreshRevision !== previous.revision &&
            session &&
            currentUrl &&
            normalizeBrowserUrl(currentUrl) === normalizeBrowserUrl(url)
          ) {
            await session.reload();
          } else if (!(await request.navigate(url))) {
            throw new Error('The preview address could not be opened.');
          }
        })().catch(() => {
          if (target === navigation) target = previous;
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
        onCancel={runtime.attemptId ? () => void preview.cancel() : undefined}
        onRetry={state.canStart ? () => void preview.retry() : undefined}
      />
    ),
  );
}
