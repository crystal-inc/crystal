import { useNavigation } from '@/navigation/RouterProvider';
import { MODERN_BENCH_SCENES } from './modern/catalog';

const SCENE_SHORTCUTS = [
  ...Object.entries(MODERN_BENCH_SCENES).map(([sceneId, scene]) => ({
    sceneId,
    label: scene.label,
  })),
  { sceneId: 'effects-2k', label: 'Effects · 2k' },
  { sceneId: 'effects-layered-1k', label: 'Layer blur · 1k' },
  { sceneId: 'effects-backdrop-500', label: 'Backdrop blur · 500' },
];

/** Small route-only entry; importing devtools does not eagerly import the fixture builder. */
export function ModernBenchLauncher() {
  const { navigate } = useNavigation();
  return (
    <section
      aria-label='Benchmark scenes'
      className='mb-3 border-b border-border pb-3'
    >
      <p className='mb-1 font-semibold'>Editable stress scenes</p>
      <div className='flex flex-wrap gap-2'>
        {SCENE_SHORTCUTS.map(({ sceneId, label }) => (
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
