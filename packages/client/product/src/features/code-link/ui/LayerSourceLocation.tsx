import { Button } from '@repo/ui-kit/buttons/Button';
import { useSourceExcerpt } from '../core/useSourceExcerpt';
import type { LayerLocation } from '../application/sourceLocations';
import { ProjectFolderButton } from './ProjectFolderButton';

export function LayerSourceLocation({ location }: { location: LayerLocation }) {
  const { excerpt, error, pending, needsFolder, show } =
    useSourceExcerpt(location);
  return (
    <div className='flex min-w-0 flex-col items-start gap-1'>
      <span className='max-w-full select-text break-all font-mono text-[11px]'>
        {location.file}:{location.line}
      </span>
      {needsFolder ? (
        <ProjectFolderButton
          label='Choose folder to view source'
          disabled={pending}
          onSelect={show}
        />
      ) : (
        <Button variant='ghost' disabled={pending} onClick={() => void show()}>
          {pending ? 'Reading…' : 'View source'}
        </Button>
      )}
      {error ? (
        <p role='status' className='text-label text-foreground-secondary'>
          {error}
        </p>
      ) : null}
      {excerpt ? (
        <pre
          aria-label='Source excerpt'
          className='max-w-full select-text overflow-auto text-[11px]'
        >
          {excerpt}
        </pre>
      ) : null}
    </div>
  );
}
