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
            <div className='aspect-[16/10] animate-pulse rounded-2xl bg-editor-control' />
            <div className='mt-2.5 h-4 w-2/3 animate-pulse rounded-md bg-editor-control' />
          </div>
        ))}
      </div>
    </div>
  );
}
