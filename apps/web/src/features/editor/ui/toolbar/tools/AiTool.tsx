import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton'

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

/** Intentionally does NOT read the toolbar `compact` variant — the AI pill
 *  keeps its full size in row 1 next to the chat input regardless of whether
 *  the tool row is in its compact paseczek state. Uses the shared tool button
 *  with the `ai` accent and no indicator dot. */
export function AiTool({ active = false, onClick }: AiToolProps) {
  return (
    <ToolIconButton
      active={active}
      showIndicator={false}
      activeClassName="text-ai [&_svg]:fill-current"
      onClick={onClick}
      title="AI"
      icon={<SparkleIcon />}
      className="h-10 w-10 rounded-full"
    />
  )
}
