function SparkleIcon() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      fill="none"
      aria-hidden
    >
      <path d="M12 1 C12 9 13.5 10.5 23 12 C13.5 13.5 12 15 12 23 C12 15 10.5 13.5 1 12 C10.5 10.5 12 9 12 1 Z" />
    </svg>
  )
}

interface AiToolProps {
  active?: boolean
  onClick?: () => void
}

/** AI sparkle — a normal solo pill at the right end of the static toolbar.
 *  Pink (ai-icon-gradient) when AI mode is active, neutral otherwise.
 *
 *  `onMouseDown` preventDefault keeps the composer textarea from blurring when
 *  the sparkle is clicked to CLOSE while extended — otherwise the blur collapses
 *  the input (focused→false, radius 16→full) a frame before the toggle, so the
 *  close visibly snaps to full-rounded instead of shrinking straight from 16px. */
export function AiTool({ active = false, onClick }: AiToolProps) {
  return (
    <button
      type="button"
      title="AI"
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      className={`
        flex items-center justify-center w-10 h-10 rounded-full transition-colors duration-200 cursor-pointer
        ${active
          ? 'ai-icon-gradient'
          : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
        }
      `}
    >
      <SparkleIcon />
    </button>
  )
}
