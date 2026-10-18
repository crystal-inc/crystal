import { useSession } from '@/features/auth/core/hooks/useSession';
import { useNavigation } from '@/navigation/RouterProvider';
import { MODERN_BENCH_SCENES } from './modern/catalog';
import {
  BENCH_WORKSPACE_SCENES,
  benchWorkspaceId,
} from './workspaces/benchWorkspaces';

/** Scenes too large to be a stored document; they stay on the local bench route. */
const LOCAL_ONLY_SCENES = (['modern-100k'] as const).map((sceneId) => ({
  sceneId,
  label: `${MODERN_BENCH_SCENES[sceneId].label} (local)`,
}));

/**
 * Small route-only entry; importing devtools does not eagerly import the
 * fixture builder. The stored scenes are the account's Performance project,
 * so each opens as an ordinary workspace.
 */
export function ModernBenchLauncher() {
  const { navigate } = useNavigation();
  const session = useSession();
  const userId =
    session.status === 'authenticated' ? session.principal.userId : null;
  return (
    <section
      aria-label='Benchmark scenes'
      className='mb-3 border-b border-border pb-3'
    >
      <p className='mb-1 font-semibold'>Editable stress scenes</p>
      <div className='flex flex-wrap gap-2'>
        {userId !== null &&
          BENCH_WORKSPACE_SCENES.map(({ sceneId, name }) => (
            <button
              key={sceneId}
              type='button'
              className='rounded bg-black/30 px-2 py-1 hover:bg-black/50'
              onClick={() =>
                navigate({
                  screen: 'editor',
                  workspaceId: benchWorkspaceId(userId, sceneId),
                })
              }
            >
              {name}
            </button>
          ))}
        {LOCAL_ONLY_SCENES.map(({ sceneId, label }) => (
          <button
            key={sceneId}
            type='button'
            className='rounded bg-black/30 px-2 py-1 hover:bg-black/50'
            onClick={() => navigate({ screen: 'bench', sceneId })}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
