import { useToolShortcuts, useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '@/features/editor/ui/toolbar'
import {
  MoveTool, HandTool, FrameTool, SliceTool, SectionTool,
  RectangleTool, EllipseTool, LineTool, ArrowTool, ImageTool,
  PenTool, PencilTool, TextTool, CommentTool, ComponentsTool,
} from '@/features/editor/ui/toolbar/tools'
import {
  MoveMenuTrigger, FrameMenuTrigger, ShapeMenuTrigger, PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers'

export function PrimaryToolbar() {
  useToolShortcuts()
  const { activeTool, setTool } = useActiveTool()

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
              <SectionTool />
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
