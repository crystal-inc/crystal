import { useSession } from '@/features/auth/core/hooks/useSession';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  BENCH_WORKSPACE_SCENES,
  benchWorkspaceId,
} from './workspaces/benchWorkspaces';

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
      </div>
    </section>
  );
}
