import { workspacePreviewBackgroundColor } from '@/features/workspace-preview/workspacePreviewBackground';
import { WORK_SURFACE_TRAY_CLASS } from '@/shared/app-shell/workSurfaceCard';
import { useAppThemeStore } from '@/shared/stores/theme';
import { COLLECTION_GRID_CLASS } from './collectionGrid';

interface CollectionLoadingProps {
  name: string;
  label?: string;
  /** The columns its cards stand in once loaded. */
  gridClass?: string;
}

export function CollectionLoading({
  name,
  label = `Loading ${name} files`,
  gridClass = COLLECTION_GRID_CLASS,
}: CollectionLoadingProps) {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <div role='status' aria-label={label}>
      <span className='sr-only'>{`${label}…`}</span>
      <div aria-hidden='true' className={gridClass}>
        {[0, 1, 2, 3].map((item) => (
          <div
            key={item}
            className={`${WORK_SURFACE_TRAY_CLASS} animate-pulse motion-reduce:animate-none`}
          >
            <div
              className='aspect-[248/156] rounded-[inherit]'
              style={{
                backgroundColor: workspacePreviewBackgroundColor(theme),
              }}
            />
            <div className='h-7' />
          </div>
        ))}
      </div>
    </div>
  );
}
