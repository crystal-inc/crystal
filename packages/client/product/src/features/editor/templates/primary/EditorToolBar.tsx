import { useActiveTool } from '@/features/editor/core/hooks';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { MoveToolMenu } from './MoveToolMenu';
import {
  FrameTool,
  SliceTool,
  SectionTool,
  RectangleTool,
  EllipseTool,
  PolygonTool,
  StarTool,
  LineTool,
  ArrowTool,
  ImageTool,
  PenTool,
  PencilTool,
  TextTool,
  CommentTool,
  PlayTool,
} from '@/features/editor/ui/toolbar/tools';
import {
  FrameMenuTrigger,
  ShapeMenuTrigger,
  PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers';

/**
 * The editor's tools, and Play beside them. Its own component so the bar exists once: the editor's
 * toolbar wraps it with the keyboard shortcuts and the token sampler, and a
 * picture of the editor draws the very same bar, inert.
 *
 * Expects a `Toolbar.Provider` above it. It registers no shortcuts.
 */
export function EditorToolBar() {
  const { activeTool, activeSubTools, setTool } = useActiveTool();
  const placingImage = activeTool === 'image';
  return (
    <div
      role='toolbar'
      aria-label='Editor tools'
      className='relative z-50 flex items-center gap-2'
    >
      <ReactProfilerBoundary id='toolbar-tools'>
        <Toolbar.Bar className='gap-1'>
          <MoveToolMenu />
          <Toolbar.Separator />
          <Toolbar.Menu
            active={activeTool === 'frame'}
            label='Frame'
            shortcut={
              (activeSubTools.frame ?? 'frame') === 'frame'
                ? SHORTCUT_KEYS.frame
                : undefined
            }
            onPrimaryClick={() => setTool('frame')}
          >
            <Toolbar.Menu.Trigger>
              <FrameMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <FrameTool />
              <SliceTool />
              <SectionTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <Toolbar.Menu
            active={activeTool === 'shapes' || placingImage}
            label={placingImage ? 'Image' : 'Shapes'}
            onPrimaryClick={
              placingImage ? () => openImagePicker() : () => setTool('shapes')
            }
          >
            <Toolbar.Menu.Trigger>
              <ShapeMenuTrigger />
            </Toolbar.Menu.Trigger>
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
          <Toolbar.Menu
            active={activeTool === 'pen'}
            label='Pen'
            shortcut={
              (activeSubTools.pen ?? 'pen') === 'pen'
                ? SHORTCUT_KEYS.pen
                : undefined
            }
            onPrimaryClick={() => setTool('pen')}
          >
            <Toolbar.Menu.Trigger>
              <PenMenuTrigger />
            </Toolbar.Menu.Trigger>
            <Toolbar.Menu.Items>
              <PenTool />
              <PencilTool />
            </Toolbar.Menu.Items>
          </Toolbar.Menu>
          <TextTool />
          <CommentTool />
        </Toolbar.Bar>
      </ReactProfilerBoundary>
      {/* Play is an action, not a tool: a bar of its own, apart from them. */}
      <Toolbar.Bar className='!p-1'>
        <PlayTool />
      </Toolbar.Bar>
    </div>
  );
}
