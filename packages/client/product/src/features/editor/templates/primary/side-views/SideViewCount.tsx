import { Square } from '@repo/ui-kit/icons';

/** The same side-view count glyph in main tabs and the side-panel toggle. */
export function SideViewCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden='true'
      className='relative flex size-4 items-center justify-center text-[9px] font-medium leading-none tabular-nums'
    >
      <Square size={16} strokeWidth={1.75} className='absolute inset-0' />
      <span
        className='relative flex size-3 items-center justify-center'
        style={{ fontSize: Math.min(9, 14 / String(count).length) }}
      >
        {count}
      </span>
    </span>
  );
}
