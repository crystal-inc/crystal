import { useState } from 'react';
import { normalizeLinkInput } from '@/features/agent/domain/agentAttachments';

export function AttachLinkControl({ onAttach }: Readonly<{ onAttach(url: string): void }>) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const close = () => { setOpen(false); setValue(''); setInvalid(false); };
  if (!open) return <button type='button' className='rounded-md px-2 py-1 text-caption text-foreground-secondary hover:bg-app-control-hover' onClick={() => setOpen(true)}>Attach link</button>;
  return (
    <form className='flex items-center gap-1' onSubmit={(event) => {
      event.preventDefault();
      const url = normalizeLinkInput(value);
      if (!url) { setInvalid(true); return; }
      onAttach(url);
      close();
    }}>
      <label className='flex items-center gap-1 text-caption'><span>Link</span><input type='text' inputMode='url' autoFocus value={value} aria-invalid={invalid} onChange={(event) => { setValue(event.target.value); setInvalid(false); }} className='w-48 rounded-md bg-app-control-hover px-2 py-1' /></label>
      <button type='submit' className='rounded-md px-2 py-1 text-caption'>Attach</button>
      <button type='button' className='rounded-md px-2 py-1 text-caption' onClick={close}>Cancel</button>
    </form>
  );
}
