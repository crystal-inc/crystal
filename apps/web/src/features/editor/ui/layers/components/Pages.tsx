/** Static page list with add-page button (placeholder). */
export function LayersPages() {
  return (
    <div className="flex flex-col px-2">
      <button
        type="button"
        className="flex items-center justify-between w-full text-left py-1.5 px-2 rounded-lg text-[11px] text-foreground font-medium cursor-default"
        style={{ background: 'rgba(0,0,0,0.05)' }}
      >
        <span>Page 1</span>
        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
      </button>

      <button
        type="button"
        className="text-left py-1.5 px-2 rounded-md text-[11px] text-foreground-muted hover:bg-surface-hover hover:text-foreground-secondary cursor-pointer transition-colors"
      >
        + Add page
      </button>
    </div>
  )
}
