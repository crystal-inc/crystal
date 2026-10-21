import { Square } from '@repo/ui-kit/icons';

/** Shared count glyph; center the visible numeral height rather than its line box. */
export function SideViewCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden='true'
      className='relative flex size-4 items-center justify-center text-[9px] font-medium leading-none lining-nums tabular-nums'
    >
      <Square size={16} strokeWidth={1.75} className='absolute inset-0' />
      <span
        className='relative block [text-box:trim-both_cap_alphabetic]'
        style={{ fontSize: Math.min(9, 16 / String(count).length) }}
      >
        {count}
      </span>
    </span>
  );
}
