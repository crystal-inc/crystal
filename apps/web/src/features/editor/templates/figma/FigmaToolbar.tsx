import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts'
import { Toolbar } from '@/features/editor/ui/toolbar'
import { MoveTool } from '@/features/editor/ui/toolbar/tools/MoveTool'
import { HandTool } from '@/features/editor/ui/toolbar/tools/HandTool'
import { FrameTool } from '@/features/editor/ui/toolbar/tools/FrameTool'
import { ShapesMenu } from '@/features/editor/ui/toolbar/tools/ShapesMenu'
import { PenTool } from '@/features/editor/ui/toolbar/tools/PenTool'
import { TextTool } from '@/features/editor/ui/toolbar/tools/TextTool'
import { CommentTool } from '@/features/editor/ui/toolbar/tools/CommentTool'
import { ComponentsTool } from '@/features/editor/ui/toolbar/tools/ComponentsTool'

export function FigmaToolbar() {
  useToolShortcuts()

  return (
    <Toolbar.Provider orientation="horizontal">
      <Toolbar.Bar>
        <Toolbar.Group>
          <MoveTool />
          <HandTool />
        </Toolbar.Group>
        <Toolbar.Separator />
        <Toolbar.Group>
          <FrameTool />
          <ShapesMenu />
          <PenTool />
          <TextTool />
        </Toolbar.Group>
        <Toolbar.Separator />
        <Toolbar.Group>
          <CommentTool />
          <ComponentsTool />
        </Toolbar.Group>
      </Toolbar.Bar>
    </Toolbar.Provider>
  )
}
