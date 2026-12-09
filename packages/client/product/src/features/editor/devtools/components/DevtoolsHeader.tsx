import type { PointerEventHandler } from 'react';

interface DevtoolsHeaderProps {
  onClose: () => void;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onPointerMove: PointerEventHandler<HTMLDivElement>;
  onPointerUp: PointerEventHandler<HTMLDivElement>;
}

export function DevtoolsHeader({
  onClose,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: DevtoolsHeaderProps) {
  return (
    <div
      aria-label='Editor devtools drag handle'
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className='flex cursor-move items-center justify-between rounded-t-md border-b border-border bg-black/20 px-3 py-1.5 select-none'
    >
      <span className='font-semibold'>Editor devtools</span>
      <button
        type='button'
        aria-label='Close editor devtools'
        className='text-foreground-muted hover:text-foreground'
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClose}
      >
        ✕
      </button>
    </div>
  );
}
