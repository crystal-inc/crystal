/** Static page list with add-page button (placeholder). */
export function LayersPages() {
  return (
    <div className='flex flex-col gap-0.5 px-3 my-2'>
      <button
        type='button'
        className='flex items-center justify-between w-full text-left py-1.5 px-2 rounded-lg text-[11px] bg-primary/8 text-primary font-medium cursor-default'
      >
        <span>Page 1</span>
        <span className='w-1.5 h-1.5 rounded-full bg-primary' />
      </button>

      <button
        type='button'
        className='text-left py-1.5 px-2 rounded-lg text-[11px] text-foreground-muted hover:bg-surface-hover hover:text-foreground cursor-pointer transition-colors'
      >
        + Add page
      </button>
    </div>
  );
}
