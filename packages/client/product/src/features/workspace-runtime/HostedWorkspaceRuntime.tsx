import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceRef } from '@repo/workspace';
import {
  WorkspaceRealtimeScope,
  WorkspaceRealtimeProvider,
  type WorkspaceRealtimeProviderProps,
  type WorkspaceRealtimeConfiguration,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import type { WorkspaceDocumentService } from './types';
export interface HostedWorkspaceRuntimeProps {
  reference: WorkspaceRef;
  service: WorkspaceDocumentService;
  children: ReactNode;
  fallback?: ReactNode;
  failed?: WorkspaceRealtimeProviderProps['failed'];
  offline?: WorkspaceRealtimeProviderProps['offline'];
}
/** Full keeps its existing authenticated realtime, permission and outbox owner. */
export function HostedWorkspaceRuntime({
  reference,
  service,
  children,
  ...presentation
}: HostedWorkspaceRuntimeProps) {
  const [captured, setCaptured] = useState<
    WorkspaceRealtimeConfiguration | Error | null
  >(null);
  useMountEffect(() => {
    try {
      const origin = service.captureHosted(reference);
      setCaptured(origin);
      return () => origin.releaseOrigin?.();
    } catch (error) {
      setCaptured(
        error instanceof Error
          ? error
          : new Error('Could not capture file origin', { cause: error }),
      );
    }
  });
  if (captured instanceof Error)
    return (
      presentation.failed?.(captured, null) ?? (
        <p role='alert'>{captured.message}</p>
      )
    );
  if (!captured) return presentation.fallback ?? null;
  return (
    <WorkspaceRealtimeScope
      lifecycle={service.hostedLifecycle}
      configuration={captured}
    >
      <WorkspaceRealtimeProvider
        {...captured}
        {...presentation}
        documentId={reference.workspaceId}
      >
        {children}
      </WorkspaceRealtimeProvider>
    </WorkspaceRealtimeScope>
  );
}
