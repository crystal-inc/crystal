import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import { APP_CORNER_CLASS } from '@/shared/app-shell';

interface CollectionLoadingProps {
  name: string;
  label?: string;
}

export function CollectionLoading({
  name,
  label = `Loading ${name} workspaces`,
}: CollectionLoadingProps) {
  return (
    <div role='status' aria-label={label}>
      <span className='sr-only'>{`${label}…`}</span>
      <div
        aria-hidden='true'
        className='grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-x-4 gap-y-5'
      >
        {[0, 1, 2, 3].map((item) => (
          <div key={item}>
            <div
              className={`aspect-[4/3] animate-pulse ${APP_CORNER_CLASS} motion-reduce:animate-none`}
              style={{ backgroundColor: DEFAULT_WORK_SURFACE_COLOR }}
            />
            <div className='mt-2 h-3.5 w-2/3 animate-pulse rounded-[6px] bg-app-surface motion-reduce:animate-none' />
          </div>
        ))}
      </div>
    </div>
  );
}
