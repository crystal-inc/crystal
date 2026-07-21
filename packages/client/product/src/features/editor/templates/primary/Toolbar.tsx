import { useRef } from 'react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { useToolShortcuts, useActiveTool } from '@/features/editor/core/hooks'
import { Toolbar } from '@/features/editor/ui/toolbar'
import {
  MoveTool, HandTool, FrameTool, SliceTool, SectionTool,
  RectangleTool, EllipseTool, PolygonTool, StarTool, LineTool, ArrowTool, ImageTool,
  PenTool, PencilTool, TextTool, CommentTool, ComponentsTool,
  AiTool, AiChatInput,
} from '@/features/editor/ui/toolbar/tools'
import {
  MoveMenuTrigger, FrameMenuTrigger, ShapeMenuTrigger, PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers'
import { useAiToolbarState } from '@/features/editor/ui/toolbar/hooks/useAiToolbarState'
import { useNativeToolbarGlass } from './toolbarGlass'

export function PrimaryToolbar() {
  const rootRef = useRef<HTMLDivElement>(null)
  useNativeToolbarGlass(rootRef)
  useToolShortcuts()
  const { activeTool, setTool } = useActiveTool()
  const { aiActive, toggleAi } = useAiToolbarState()

  return (
    <Toolbar.Provider
      orientation="horizontal"
      selectionOwner={aiActive ? 'ai' : 'tool'}
    >
      <div ref={rootRef} className="relative w-max">
        {aiActive ? (
          <div className="absolute inset-x-0 bottom-full mb-2">
            <AiChatInput nativeGlass="auxiliary" />
          </div>
        ) : null}

        <Glass nativeGlass="bar">
          <div className="flex items-center rounded-full p-1">
            <Toolbar.Bar glass={false} className="!p-0">
              <Toolbar.Menu
                active={activeTool === 'move'}
                onPrimaryClick={() => setTool('move')}
                className="w-10"
              >
                <Toolbar.Menu.Trigger><MoveMenuTrigger /></Toolbar.Menu.Trigger>
                <Toolbar.Menu.Items>
                  <MoveTool />
                  <HandTool />
                </Toolbar.Menu.Items>
              </Toolbar.Menu>
            </Toolbar.Bar>

            <Toolbar.Bar glass={false}>
              <Toolbar.Menu active={activeTool === 'frame' || activeTool === 'section'} onPrimaryClick={() => setTool('frame')}>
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
                  <PolygonTool />
                  <StarTool />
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

            <Toolbar.Bar glass={false}>
              <CommentTool />
              <ComponentsTool />
            </Toolbar.Bar>

            <Toolbar.Bar glass={false}>
              <AiTool active={aiActive} onClick={toggleAi} />
            </Toolbar.Bar>
          </div>
        </Glass>
      </div>
    </Toolbar.Provider>
  )
}
