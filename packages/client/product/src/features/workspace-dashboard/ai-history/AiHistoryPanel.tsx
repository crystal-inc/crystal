const HISTORY_ITEMS = [
  {
    title: 'Landing page exploration',
    detail: 'Today',
  },
  {
    title: 'Portfolio layout',
    detail: 'Yesterday',
  },
] as const;

export function AiHistoryPanel() {
  return (
    <>
      <div
        className='shrink-0 px-4 py-3'
        style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
      >
        <h2 className='text-section-label font-medium text-foreground'>
          AI history
        </h2>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto p-2'>
        <ol aria-label='Recent AI activity' className='flex flex-col gap-1'>
          {HISTORY_ITEMS.map((item) => (
            <li
              key={item.title}
              className='rounded-xl px-3 py-2.5 text-foreground-secondary'
            >
              <p className='text-title text-foreground'>{item.title}</p>
              <p className='mt-1 text-section-label text-foreground-muted'>
                {item.detail}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
