import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton'
import { useToolbarContext } from '../context/ToolbarContext'
import { SelectionBubble } from '../components/SelectionBubble'

function SparkleIcon() {
  return (
    <svg
      width={18}
      height={18}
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

/** AI destination at the trailing edge of the unified toolbar. */
export function AiTool({ active = false, onClick }: AiToolProps) {
  const { state } = useToolbarContext()
  const isUnifiedHorizontal = state.orientation === 'horizontal' && state.variant === 'default'
  const ownsSelection = isUnifiedHorizontal && active && state.selectionOwner === 'ai'

  return (
    <ToolIconButton
      active={active}
      showIndicator={false}
      activeClassName="text-ai [&_svg]:fill-current"
      onClick={onClick}
      title="AI"
      icon={(
        <>
          {ownsSelection ? <SelectionBubble /> : null}
          <span className="relative z-10 flex items-center justify-center"><SparkleIcon /></span>
        </>
      )}
      className="h-9 w-9 rounded-full"
    />
  )
}
