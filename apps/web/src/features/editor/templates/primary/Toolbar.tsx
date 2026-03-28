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
import { PencilTool } from '@/features/editor/ui/toolbar/tools/PencilTool'
import { TextTool } from '@/features/editor/ui/toolbar/tools/TextTool'
import { CommentTool } from '@/features/editor/ui/toolbar/tools/CommentTool'
import { ComponentsTool } from '@/features/editor/ui/toolbar/tools/ComponentsTool'
import { MoveMenuTrigger } from '@/features/editor/ui/toolbar/triggers/MoveMenuTrigger'
import { FrameMenuTrigger } from '@/features/editor/ui/toolbar/triggers/FrameMenuTrigger'
import { ShapeMenuTrigger } from '@/features/editor/ui/toolbar/triggers/ShapeMenuTrigger'
import { PenMenuTrigger } from '@/features/editor/ui/toolbar/triggers/PenMenuTrigger'

export function PrimaryToolbar() {
  useToolShortcuts()
  const { activeTool, setTool } = useTool()

  return (
    <Toolbar.Provider orientation="horizontal">
      <div className="flex items-center gap-2">
        <Toolbar.Bar className="!p-0">
          <Toolbar.Menu active={activeTool === 'move'} onPrimaryClick={() => setTool('move')} className="!w-10 !h-10">
            <Toolbar.Menu.Trigger><MoveMenuTrigger /></Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <MoveTool />
              <HandTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
        </Toolbar.Bar>

        <Toolbar.Bar>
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
          <Toolbar.Menu active={activeTool === 'pen'} onPrimaryClick={() => setTool('pen')}>
            <Toolbar.Menu.Trigger><PenMenuTrigger /></Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <PenTool />
              <PencilTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <TextTool />
        </Toolbar.Bar>

        <Toolbar.Bar>
          <CommentTool />
          <ComponentsTool />
        </Toolbar.Bar>
      </div>
    </Toolbar.Provider>
  )
}
