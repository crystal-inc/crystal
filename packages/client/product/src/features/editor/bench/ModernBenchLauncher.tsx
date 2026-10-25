import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { env } from '@/env';
import { useSession } from '@/features/auth/core/hooks/useSession';
import {
  WorkspaceCatalogProvider,
  useOptionalWorkspaceCatalog,
} from '@/features/workspace-catalog';
import type { WorkspaceCatalogService } from '@/composition';
import type { WorkspaceCatalogContextValue } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  BENCH_WORKSPACE_SCENES,
  type BenchWorkspaceSceneId,
} from './workspaces/benchWorkspaces';
import { openBenchWorkspace } from './workspaces/openBenchWorkspace';

/** Imported only by devtools. The preparation owner unmounts on account change. */
export function ModernBenchLauncher({
  service,
}: {
  service?: WorkspaceCatalogService;
}) {
  const session = useSession();
  if (!service || session.status !== 'authenticated') return null;
  const scopeKey = `${env.VITE_API_URL}:${session.principal.userId}`;
  return (
    <WorkspaceCatalogProvider
      key={`${scopeKey}:${session.principal.sessionId}`}
      service={service}
    >
      <ConnectedBenchLauncher scopeKey={scopeKey} />
    </WorkspaceCatalogProvider>
  );
}
function ConnectedBenchLauncher({ scopeKey }: { scopeKey: string }) {
  const context = useOptionalWorkspaceCatalog();
  if (!context) return null;
  return (
    <PreparedBenchLauncher
      key={context.hosted?.scope.key ?? scopeKey}
      context={context}
      scopeKey={scopeKey}
    />
  );
}
function PreparedBenchLauncher({
  context,
  scopeKey,
}: {
  context: WorkspaceCatalogContextValue;
  scopeKey: string;
}) {
  const { catalog, hosted, identity } = context;
  const { captureNavigation } = useNavigation();
  const lifetime = useRef<AbortController | null>(null);
  const running = useRef(false);
  const [pending, setPending] = useState<BenchWorkspaceSceneId | null>(null);
  const [error, setError] = useState<string | null>(null);
  useMountEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  });
  async function open(sceneId: BenchWorkspaceSceneId) {
    const controller = lifetime.current;
    if (running.current || !controller) return;
    running.current = true;
    setPending(sceneId);
    setError(null);
    const navigate = captureNavigation();
    let prepared: Awaited<ReturnType<typeof openBenchWorkspace>> | undefined;
    try {
      prepared = await openBenchWorkspace(sceneId, {
        catalog,
        location: { kind: 'draft', userId: identity.userId },
        ...(hosted?.version === 2 ? { hosted: { runtime: hosted } } : {}),
        scopeKey,
        storage: localStorage,
        signal: controller.signal,
        assertCurrent: () => hosted?.scope.assertActive(),
      });
      controller.signal.throwIfAborted();
      hosted?.scope.assertActive();
      navigate({ screen: 'editor', workspaceId: prepared.workspaceId });
      prepared = undefined; // The editor claims the standard import handoff.
    } catch (failure) {
      prepared?.dispose();
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      running.current = false;
      if (!controller.signal.aborted) setPending(null);
    }
  }
  return (
    <section
      aria-label='Benchmark scenes'
      className='mb-3 border-b border-border pb-3'
    >
      <p className='mb-1 font-semibold'>Editable stress scenes</p>
      <div className='flex flex-wrap gap-2'>
        {BENCH_WORKSPACE_SCENES.map(({ sceneId, name }) => (
          <button
            key={sceneId}
            type='button'
            disabled={pending !== null}
            className='rounded bg-black/30 px-2 py-1 hover:bg-black/50 disabled:opacity-50'
            onClick={() => void open(sceneId)}
          >
            {pending === sceneId ? `Preparing ${name}…` : name}
          </button>
        ))}
      </div>
      {error && (
        <p role='alert' className='mt-2 text-destructive'>
          {error}
        </p>
      )}
    </section>
  );
}
