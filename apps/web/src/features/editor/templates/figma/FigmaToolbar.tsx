import { MousePointer2, Hand, Frame, Scissors, Square, Circle, Minus, ArrowUpRight, ImageIcon } from 'lucide-react'
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts'
import { useTool } from '@/features/editor/core/hooks/useTool'
import { SHORTCUT_KEYS } from '@/features/editor/core/constants/shortcuts'
import { openImagePicker } from '@/features/editor/shared/utils/imagePicker'
import { Toolbar } from '@/features/editor/ui/toolbar'
import { MoveTool } from '@/features/editor/ui/toolbar/tools/MoveTool'
import { HandTool } from '@/features/editor/ui/toolbar/tools/HandTool'
import { FrameTool } from '@/features/editor/ui/toolbar/tools/FrameTool'
import { SliceTool } from '@/features/editor/ui/toolbar/tools/SliceTool'
import { PenTool } from '@/features/editor/ui/toolbar/tools/PenTool'
import { TextTool } from '@/features/editor/ui/toolbar/tools/TextTool'
import { CommentTool } from '@/features/editor/ui/toolbar/tools/CommentTool'
import { ComponentsTool } from '@/features/editor/ui/toolbar/tools/ComponentsTool'

const MOVE_ICONS: Record<string, typeof MousePointer2> = {
  move: MousePointer2,
  hand: Hand,
}

const FRAME_ICONS: Record<string, typeof Frame> = {
  frame: Frame,
  slice: Scissors,
}

const SHAPE_ICONS: Record<string, typeof Square> = {
  rectangle: Square,
  ellipse: Circle,
  line: Minus,
  arrow: ArrowUpRight,
  image: ImageIcon,
}

function MoveMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = MOVE_ICONS[activeSubTools['move'] ?? 'move'] ?? MousePointer2
  return <Icon size={16} />
}

function FrameMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = FRAME_ICONS[activeSubTools['frame'] ?? 'frame'] ?? Frame
  return <Icon size={16} />
}

function ShapeMenuTrigger() {
  const { activeSubTools } = useTool()
  const Icon = SHAPE_ICONS[activeSubTools['shapes'] ?? 'rectangle'] ?? Square
  return <Icon size={16} />
}

function RectangleTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && (activeSubTools['shapes'] ?? 'rectangle') === 'rectangle'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'rectangle'); setTool('shapes') }} label="Rectangle" shortcut={SHORTCUT_KEYS['rectangle']}>
      <Square size={16} />
    </Toolbar.Button>
  )
}

function EllipseTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'ellipse'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'ellipse'); setTool('shapes') }} label="Ellipse" shortcut={SHORTCUT_KEYS['ellipse']}>
      <Circle size={16} />
    </Toolbar.Button>
  )
}

function LineTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'line'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'line'); setTool('shapes') }} label="Line" shortcut={SHORTCUT_KEYS['line']}>
      <Minus size={16} />
    </Toolbar.Button>
  )
}

function ArrowTool() {
  const { activeTool, activeSubTools, setTool, setSubTool } = useTool()
  const isActive = activeTool === 'shapes' && activeSubTools['shapes'] === 'arrow'
  return (
    <Toolbar.Button active={isActive} onClick={() => { setSubTool('shapes', 'arrow'); setTool('shapes') }} label="Arrow">
      <ArrowUpRight size={16} />
    </Toolbar.Button>
  )
}

function ImageToolButton() {
  return (
    <Toolbar.Button onClick={() => openImagePicker()} label="Image" shortcut={SHORTCUT_KEYS['image']}>
      <ImageIcon size={16} />
    </Toolbar.Button>
  )
}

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
              <ImageToolButton />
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
