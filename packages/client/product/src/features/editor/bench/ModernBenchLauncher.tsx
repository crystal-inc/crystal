import { useNavigation } from '@/navigation/RouterProvider';
import { MODERN_BENCH_SCENES } from './modern/catalog';

/** Small route-only entry; importing devtools does not eagerly import the fixture builder. */
export function ModernBenchLauncher() {
  const { navigate } = useNavigation();
  return (
    <section
      aria-label='Benchmark scenes'
      className='mb-3 border-b border-border pb-3'
    >
      <p className='mb-1 font-semibold'>Editable stress scenes</p>
      <div className='flex gap-2'>
        {Object.entries(MODERN_BENCH_SCENES).map(([sceneId, scene]) => (
          <button
            key={sceneId}
            type='button'
            className='rounded bg-black/30 px-2 py-1 hover:bg-black/50'
            onClick={() => navigate({ screen: 'bench', sceneId })}
          >
            {scene.label}
          </button>
        ))}
      </div>
    </section>
  );
}
