/** Static page list with add-page button (placeholder). */
export function LayersPages() {
  return (
    <div className="flex flex-col gap-px">
      <button
        type="button"
        className="flex items-center justify-between w-full text-left py-1 px-2 mx-2 rounded-md text-[11px] text-foreground font-medium cursor-default"
        style={{ width: 'calc(100% - 16px)' }}
      >
        <span>Page 1</span>
        <span className="w-1.5 h-1.5 rounded-full bg-primary opacity-60" />
      </button>

      <button
        type="button"
        className="text-left py-1 px-2 mx-2 rounded-md text-[11px] text-foreground-muted hover:text-foreground-secondary cursor-pointer transition-colors"
      >
        + Add page
      </button>
    </div>
  )
}
