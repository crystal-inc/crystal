import { Component } from '@repo/ui-kit/icons'
import { useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '../index'

export function ComponentsTool() {
  const { activeTool, setTool } = useActiveTool()
  return (
    <Toolbar.Button active={activeTool === 'components'} onClick={() => setTool('components')} title="Components" label="Components">
      <Component size={16} />
    </Toolbar.Button>
  )
}
