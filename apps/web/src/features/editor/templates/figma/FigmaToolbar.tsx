import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { Toolbar } from '@/features/editor/ui/toolbar'
import { MoveTool } from '@/features/editor/ui/toolbar/tools/MoveTool'
import { HandTool } from '@/features/editor/ui/toolbar/tools/HandTool'
import { FrameTool } from '@/features/editor/ui/toolbar/tools/FrameTool'
import { SliceTool } from '@/features/editor/ui/toolbar/tools/SliceTool'
import { RectangleTool } from '@/features/editor/ui/toolbar/tools/RectangleTool'
import { EllipseTool } from '@/features/editor/ui/toolbar/tools/EllipseTool'
import { LineTool } from '@/features/editor/ui/toolbar/tools/LineTool'
import { ArrowTool } from '@/features/editor/ui/toolbar/tools/ArrowTool'
import { ImageTool } from '@/features/editor/ui/toolbar/tools/ImageTool'
import { PenTool } from '@/features/editor/ui/toolbar/tools/PenTool'
import { TextTool } from '@/features/editor/ui/toolbar/tools/TextTool'
import { CommentTool } from '@/features/editor/ui/toolbar/tools/CommentTool'
import { ComponentsTool } from '@/features/editor/ui/toolbar/tools/ComponentsTool'
import { MoveMenuTrigger } from '@/features/editor/ui/toolbar/triggers/MoveMenuTrigger'
import { FrameMenuTrigger } from '@/features/editor/ui/toolbar/triggers/FrameMenuTrigger'
import { ShapeMenuTrigger } from '@/features/editor/ui/toolbar/triggers/ShapeMenuTrigger'

export function FigmaToolbar() {
  useToolShortcuts()
  const { activeTool, setTool } = useTool()

  return (
    <Toolbar.Provider orientation="horizontal">
      <Toolbar.Bar>
        <Toolbar.Group>
          <Toolbar.Menu active={activeTool === 'move'} onPrimaryClick={() => setTool('move')}>
            <Toolbar.Menu.Trigger><MoveMenuTrigger /></Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <MoveTool />
              <HandTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
        </Toolbar.Group>
        <Toolbar.Separator />
        <Toolbar.Group>
          <Toolbar.Menu active={activeTool === 'frame'} onPrimaryClick={() => setTool('frame')}>
            <Toolbar.Menu.Trigger><FrameMenuTrigger /></Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <FrameTool />
              <SliceTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <Toolbar.Menu active={activeTool === 'shapes'} onPrimaryClick={() => setTool('shapes')}>
            <Toolbar.Menu.Trigger><ShapeMenuTrigger /></Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <RectangleTool />
              <EllipseTool />
              <LineTool />
              <ArrowTool />
              <ImageTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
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
