import { useRef, useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  browserProjectFolder,
  type BrowserProjectFolder,
} from '../application/browserProjectFolder';

export function ProjectFolderButton({
  label,
  onSelect,
  disabled,
}: {
  label: string;
  onSelect(folder: BrowserProjectFolder): void | Promise<void>;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  return (
    <>
      <Button
        variant='ghost'
        disabled={disabled || pending}
        aria-busy={pending}
        onClick={() => input.current?.click()}
      >
        {pending ? 'Reading…' : label}
      </Button>
      <input
        type='file'
        multiple
        {...{ webkitdirectory: '' }}
        className='hidden'
        ref={input}
        aria-label={label}
        onChange={async (event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (!files.length) return;
          setPending(true);
          try {
            await onSelect(browserProjectFolder(files));
          } catch (error) {
            notify(error instanceof Error ? error.message : String(error), {
              severity: 'error',
            });
          } finally {
            setPending(false);
          }
        }}
      />
    </>
  );
}
