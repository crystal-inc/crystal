import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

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
        className='grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
      >
        {[0, 1, 2].map((item) => (
          <div key={item}>
            <div
              className='aspect-[16/10] animate-pulse rounded-2xl border border-foreground/[0.06] motion-reduce:animate-none'
              style={{ backgroundColor: DEFAULT_WORK_SURFACE_COLOR }}
            />
            <div className='mt-2.5 h-4 w-2/3 animate-pulse rounded-md bg-app-surface motion-reduce:animate-none' />
          </div>
        ))}
      </div>
    </div>
  );
}
