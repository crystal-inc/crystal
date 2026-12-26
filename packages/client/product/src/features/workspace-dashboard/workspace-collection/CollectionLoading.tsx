import { workspacePreviewBackgroundColor } from '@/features/workspace-preview/workspacePreviewBackground';
import { WORK_SURFACE_TRAY_CLASS } from '@/shared/app-shell/workSurfaceCard';
import { useAppThemeStore } from '@/shared/stores/theme';

interface CollectionLoadingProps {
  name: string;
  label?: string;
}

export function CollectionLoading({
  name,
  label = `Loading ${name} files`,
}: CollectionLoadingProps) {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <div role='status' aria-label={label}>
      <span className='sr-only'>{`${label}…`}</span>
      <div
        aria-hidden='true'
        className='grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4'
      >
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
            <div className='h-9' />
          </div>
        ))}
      </div>
    </div>
  );
}
