import { MessageCircle } from 'lucide-react'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '../index'

export function CommentTool() {
  const { activeTool, setTool } = useTool()
  return (
    <Toolbar.Button active={activeTool === 'comment'} onClick={() => setTool('comment')} title="Comment (C)" label="Comment">
      <MessageCircle size={16} />
    </Toolbar.Button>
  )
}
