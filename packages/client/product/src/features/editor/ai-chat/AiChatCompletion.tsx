/** The final branch of a successfully completed response. */
export function AiChatCompletion() {
  return (
    <div
      role='status'
      aria-label='Response complete'
      className='relative pl-7 text-title leading-6 text-app-label-muted'
    >
      <svg
        aria-hidden='true'
        width='24'
        height='24'
        viewBox='0 0 24 24'
        className='absolute left-0 top-0 text-border'
        fill='none'
      >
        <path d='M8 0v8a4 4 0 0 0 4 4h8' stroke='currentColor' />
      </svg>
      Done
    </div>
  );
}
