import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { normalizeLinkInput } from '@/features/agent/domain/agentAttachments';

export function AttachLinkControl({
  onAttach,
}: Readonly<{ onAttach(url: string): void }>) {
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const close = () => {
    setAnchor(null);
    setValue('');
    setInvalid(false);
  };
  return (
    <>
      <button
        type='button'
        aria-haspopup='dialog'
        aria-expanded={anchor !== null}
        className='cursor-pointer rounded-md px-2 py-1 text-caption text-foreground-secondary hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        Attach link
      </button>
      {anchor ? (
        <Popover
          aria-label='Attach a reference link'
          anchor={anchor}
          onClose={close}
          placement='top-start'
          className='w-72 max-w-[calc(100vw-2rem)] p-3'
        >
          <form
            aria-label='Attach a reference link'
            className='flex flex-col gap-3'
            onSubmit={(event) => {
              event.preventDefault();
              const url = normalizeLinkInput(value);
              if (!url) {
                // Commit the quiet description before focus exposes the error.
                flushSync(() => setInvalid(true));
                inputRef.current?.focus();
                return;
              }
              onAttach(url);
              close();
            }}
          >
            <label className='flex flex-col gap-1.5 text-label text-foreground'>
              <span>Link</span>
              <input
                ref={inputRef}
                type='text'
                inputMode='url'
                autoFocus
                value={value}
                placeholder='https://example.com'
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(event) => {
                  setValue(event.target.value);
                  setInvalid(false);
                }}
                className='h-9 min-w-0 w-full rounded-md bg-[var(--panel-input-bg)] px-3 outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
              />
            </label>
            {invalid ? (
              <InlineNotice
                appearance='plain'
                live='off'
                id={errorId}
                severity='error'
              >
                Enter a valid website URL, such as https://example.com.
              </InlineNotice>
            ) : null}
            <div className='flex justify-end gap-2'>
              <Button variant='ghost' onClick={close}>
                Cancel
              </Button>
              <Button type='submit' variant='primary'>
                Attach
              </Button>
            </div>
          </form>
        </Popover>
      ) : null}
    </>
  );
}
