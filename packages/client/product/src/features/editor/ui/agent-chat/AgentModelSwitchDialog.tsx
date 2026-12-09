import { useRef } from 'react';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { ArrowRight, Replace, X } from '@repo/ui-kit/icons';

export function AgentModelSwitchDialog({
  from,
  to,
  models,
  onClose,
  onConfirm,
}: {
  from: string;
  to: string;
  models: readonly AgentSessionModelOption[];
  onClose(): void;
  onConfirm(): void;
}) {
  const keepCurrent = useRef<HTMLButtonElement>(null);
  const modelName = (id: string) =>
    models.find((model) => model.id === id)?.displayName ?? id;
  const target = modelName(to);
  const title = `Switch to ${target}?`;

  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel={title}
      initialFocus={keepCurrent}
      closeOnOutsideClick
      className='w-[min(386px,calc(100vw-32px))] p-4'
    >
      <div className='mb-3 flex items-start justify-between gap-2'>
        <div className='grid size-8 place-items-center rounded-lg bg-app-control-hover'>
          <Replace size={17} aria-hidden='true' />
        </div>
        <button
          type='button'
          aria-label='Close'
          onClick={onClose}
          className='flex size-7 shrink-0 items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        >
          <X aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </div>
      <h2 className='text-title font-semibold text-foreground'>{title}</h2>
      <p className='mt-1 text-section-label text-app-label-muted'>
        The new model will review the context from this chat. Its first reply
        may take longer.
      </p>
      <div className='mt-3 flex flex-wrap items-center gap-2 text-label text-app-label-muted'>
        <span className='rounded-md bg-app-control-hover px-2 py-1'>
          {modelName(from)}
        </span>
        <ArrowRight size={13} aria-hidden='true' />
        <span className='rounded-md bg-app-control-hover px-2 py-1'>
          {target}
        </span>
      </div>
      <div className='mt-4 flex justify-end gap-2'>
        <Button ref={keepCurrent} variant='ghost' onClick={onClose}>
          Keep current
        </Button>
        <Button variant='primary' onClick={onConfirm}>
          Switch model
        </Button>
      </div>
    </Dialog>
  );
}
