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
  AiTool,
  LiveModeTool,
  PlayTool,
} from '@/features/editor/ui/toolbar/tools';
import {
  FrameMenuTrigger,
  ShapeMenuTrigger,
  PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers';

/**
 * The editor's tools row: the tool bar and, beside it, the Crystal bar.
 *
 * Its own component so the row exists ONCE. The editor's toolbar wraps it with
 * the keyboard shortcuts, the AI prompt and the token sampler; the loading
 * surface draws the very same row, inert, while the file opens, so the bar the
 * reader sees before the editor mounts is the bar they then use, not a
 * lookalike that has to be kept in step with it.
 *
 * Expects a `Toolbar.Provider` above it. It registers no shortcuts.
 */
export function EditorToolBars({
  aiOpen = false,
  aiAvailable = true,
  onToggleAi,
}: {
  readonly aiOpen?: boolean;
  readonly aiAvailable?: boolean;
  readonly onToggleAi?: () => void;
}) {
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
          <Toolbar.Separator />
          <LiveModeTool />
        </Toolbar.Bar>
      </ReactProfilerBoundary>
      {/* Play is an action, not a tool: a bar of its own, apart from Live. */}
      <Toolbar.Bar className='!p-1'>
        <PlayTool />
      </Toolbar.Bar>
      {aiAvailable ? (
        <ReactProfilerBoundary id='toolbar-actions'>
          <Toolbar.Bar className='!p-1'>
            <AiTool active={aiOpen} onClick={onToggleAi} />
          </Toolbar.Bar>
        </ReactProfilerBoundary>
      ) : null}
    </div>
  );
}
