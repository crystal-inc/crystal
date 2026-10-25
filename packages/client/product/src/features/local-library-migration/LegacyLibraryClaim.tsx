import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
export function LegacyLibraryClaim({
  accountName,
  pending,
  error,
  onConfirm,
  onCancel,
}: {
  accountName: string;
  pending: boolean;
  error?: string;
  onConfirm(): void;
  onCancel(): void;
}) {
  const [mine, setMine] = useState(false),
    [closed, setClosed] = useState(false);
  return (
    <section className='flex flex-col gap-4'>
      <h2 className='text-title font-semibold'>Import older local files</h2>
      <p>
        Copy the files previously stored by Crystal on this device into a
        separate local library for:
      </p>
      <p className='font-medium'>{accountName}</p>
      <p>The original files will be kept. Cloud files are not included.</p>
      <label className='flex gap-2'>
        <input
          type='checkbox'
          checked={mine}
          disabled={pending}
          onChange={(event) => setMine(event.target.checked)}
        />
        These older local files are mine and I want to copy them to this
        account.
      </label>
      <label className='flex gap-2'>
        <input
          type='checkbox'
          checked={closed}
          disabled={pending}
          onChange={(event) => setClosed(event.target.checked)}
        />
        I closed other Crystal windows that can edit these files.
      </label>
      {error ? <p role='alert'>{error}</p> : null}
      <div className='flex justify-end gap-2'>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant='primary'
          disabled={!mine || !closed || pending}
          onClick={onConfirm}
        >
          {pending ? 'Importing local files…' : 'Import local files'}
        </Button>
      </div>
    </section>
  );
}
