import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { PrimaryLayout } from '@/features/editor/templates/primary';
import { useViewportActions } from '@/features/editor/core/hooks/useViewport';
import {
  MODERN_BENCH_SCENES,
  MODERN_BENCH_VERSION,
  modernBoardPosition,
  type ModernBenchSceneId,
} from './catalog';
import { loadModernBenchResources } from './loadModernBenchResources';
import { populateModernBench } from './populateModernBench';

interface PreparedScene {
  readonly doc: WorkspaceDoc;
  readonly setupMs: number;
  readonly reused: boolean;
}

export function ModernBenchScreen({
  sceneId,
}: {
  sceneId: ModernBenchSceneId;
}) {
  const [generation, setGeneration] = useState(0);
  return (
    <ModernBenchSession
      key={`${sceneId}:${generation}`}
      sceneId={sceneId}
      rebuild={generation > 0}
      onRebuild={() => setGeneration((value) => value + 1)}
    />
  );
}

function ModernBenchSession({
  sceneId,
  rebuild,
  onRebuild,
}: {
  sceneId: ModernBenchSceneId;
  rebuild: boolean;
  onRebuild(): void;
}) {
  const [prepared, setPrepared] = useState<PreparedScene | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const workspaceId = `bench-v${MODERN_BENCH_VERSION}-${sceneId}`;
  const { setViewport } = useViewportActions();

  useMountEffect(() => {
    const controller = new AbortController();
    let retained: WorkspaceDoc | null = null;
    let setupFinished = false;
    const release = () => {
      const doc = retained;
      retained = null;
      if (doc) void doc.destroy();
    };
    const start = performance.now();
    void (async () => {
      try {
        const resources = await loadModernBenchResources(controller.signal);
        controller.signal.throwIfAborted();
        const doc = await WorkspaceDoc.open({
          workspaceId,
          workspaceName: MODERN_BENCH_SCENES[sceneId].label,
        });
        retained = doc;
        controller.signal.throwIfAborted();
        const outcome = await populateModernBench(doc, sceneId, resources, {
          reset: rebuild,
          reuseExisting: true,
          signal: controller.signal,
          onProgress: setProgress,
          yieldControl: () =>
            new Promise<void>((resolve) => setTimeout(resolve, 0)),
        });
        const reused = outcome === 'reused';
        // Setup is not a user edit. Keep undo/redo focused on measured actions.
        if (!reused) doc.undo.clear();
        controller.signal.throwIfAborted();
        setViewport({ x: 300, y: 80, scale: 0.7 });
        setPrepared({ doc, setupMs: performance.now() - start, reused });
      } catch (failure) {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
      } finally {
        setupFinished = true;
        if (controller.signal.aborted) release();
      }
    })();
    return () => {
      controller.abort();
      // Do not destroy the document while its queued construction/rollback is still executing.
      if (setupFinished) release();
    };
  });

  return (
    <>
      {prepared && <PrimaryLayout workspaceId={workspaceId} />}
      <ModernBenchHud
        sceneId={sceneId}
        prepared={prepared}
        progress={progress}
        error={error}
        onRebuild={onRebuild}
      />
    </>
  );
}

/** Sibling of the editor: controls never subscribe to per-frame viewport updates. */
function ModernBenchHud({
  sceneId,
  prepared,
  progress,
  error,
  onRebuild,
}: {
  sceneId: ModernBenchSceneId;
  prepared: PreparedScene | null;
  progress: number;
  error: string | null;
  onRebuild(): void;
}) {
  const [expanded, setExpanded] = useState(true);
  const { navigate } = useNavigation();
  const { setViewport } = useViewportActions();
  const profile = MODERN_BENCH_SCENES[sceneId];
  const buttonClass =
    'rounded border border-white/25 px-2 py-1 hover:bg-white/15 disabled:opacity-40';
  function visit(index: number) {
    const position = modernBoardPosition(index);
    setViewport({
      x: 300 - position.x * 0.7,
      y: 80 - position.y * 0.7,
      scale: 0.7,
    });
  }
  return (
    <section
      aria-label='Benchmark scene'
      className='fixed bottom-4 left-4 z-[60] max-w-80 rounded-lg bg-black/90 p-3 text-xs text-white shadow-lg'
    >
      <div className='flex items-center justify-between gap-4'>
        <strong>{profile.label}</strong>
        <button
          type='button'
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      </div>
      {expanded && (
        <>
          {error ? (
            <p role='alert' className='my-2 text-red-300'>
              {error}
            </p>
          ) : !prepared ? (
            <p role='status' className='my-2'>
              Preparing {progress.toLocaleString()} /{' '}
              {profile.nodes.toLocaleString()} nodes…
            </p>
          ) : (
            <>
              <p className='my-2'>
                Baseline: {profile.nodes.toLocaleString()} authored nodes ·{' '}
                {profile.boards} boards ·{' '}
                {(profile.boards * 14 + 18).toLocaleString()} instances
                (including nested).
              </p>
              <p className='my-2'>
                {prepared.reused
                  ? 'Saved edits loaded. Reset for the original baseline.'
                  : 'Fresh baseline prepared.'}{' '}
                Setup {(prepared.setupMs / 1000).toFixed(1)}s; rendering may
                still be settling.
              </p>
              <div className='my-2 flex flex-wrap gap-1'>
                <button
                  type='button'
                  className={buttonClass}
                  onClick={() => visit(0)}
                >
                  First board
                </button>
                <button
                  type='button'
                  className={buttonClass}
                  onClick={() => visit(Math.floor(profile.boards / 2))}
                >
                  Middle
                </button>
                <button
                  type='button'
                  className={buttonClass}
                  onClick={() => visit(profile.boards - 1)}
                >
                  Last board
                </button>
                <button
                  type='button'
                  className={buttonClass}
                  onClick={() => setViewport({ x: 300, y: 680, scale: 0.7 })}
                >
                  Components
                </button>
              </div>
              <p className='my-2'>
                Try pan/zoom, dragging a board, editing a master or instance,
                then undo. In Tokens, edit <b>size.base</b>, <b>space.card</b>,{' '}
                <b>shadow.blur</b> or switch <b>Benchmark scheme</b>.
              </p>
              {import.meta.env.DEV && (
                <p className='my-2'>
                  Record the interaction with Editor devtools. Setup time is not
                  frame latency.
                </p>
              )}
            </>
          )}
          <div className='mt-2 flex flex-wrap gap-1'>
            {Object.entries(MODERN_BENCH_SCENES).map(([id, entry]) => (
              <button
                key={id}
                type='button'
                className={buttonClass}
                disabled={id === sceneId || (!prepared && !error)}
                onClick={() => navigate({ screen: 'bench', sceneId: id })}
              >
                {entry.nodes / 1000}k
              </button>
            ))}
            <button
              type='button'
              className={buttonClass}
              disabled={!prepared && !error}
              onClick={onRebuild}
            >
              Reset scene
            </button>
            <button
              type='button'
              className={buttonClass}
              onClick={() => navigate({ screen: 'dashboard' })}
            >
              Exit
            </button>
          </div>
        </>
      )}
    </section>
  );
}
