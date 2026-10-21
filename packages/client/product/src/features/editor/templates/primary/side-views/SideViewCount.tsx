/** Shared count glyph; center the visible numeral height rather than its line box. */
export function SideViewCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden='true'
      className='relative flex size-4 items-center justify-center text-[9px] font-medium leading-none lining-nums tabular-nums'
    >
      <svg
        width={16}
        height={16}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth={1.75}
        strokeLinecap='round'
        strokeLinejoin='round'
        className='absolute inset-0'
      >
        {/* Same outer geometry and corner radius as Iconoir SidebarCollapse. */}
        <rect x={3} y={3} width={18} height={18} rx={2} />
      </svg>
      <span
        className='relative block [text-box:trim-both_cap_alphabetic]'
        style={{ fontSize: Math.min(9, 16 / String(count).length) }}
      >
        {count}
      </span>
    </span>
  );
}
