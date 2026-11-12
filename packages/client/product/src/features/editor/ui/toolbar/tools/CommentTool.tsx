import { Comment } from '@repo/ui-kit/icons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants'
import { Toolbar } from '../index'

export function CommentTool() {
  const { activeTool, setTool } = useActiveTool()
  return (
    <Toolbar.Button
      active={activeTool === 'comment'}
      onClick={() => setTool('comment')}
      label="Comment"
      shortcut={SHORTCUT_KEYS['comment']}
    >
      <Comment size={16} />
    </Toolbar.Button>
  )
}
