import { MessageCircle } from 'lucide-react'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function CommentTool() {
  const { activeTool, setTool } = useActiveTool()
  return (
    <Toolbar.Button active={activeTool === 'comment'} onClick={() => setTool('comment')} title="Comment (C)" label="Comment">
      <MessageCircle size={16} />
    </Toolbar.Button>
  )
}
