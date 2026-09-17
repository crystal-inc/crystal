import { useState, useSyncExternalStore } from 'react';
import { useDesignRunWorkspacePanel } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { DesignRunComposerInput } from '@/features/design-agent/ui/DesignRunComposerInput';
import { useWorkSpace } from './WorkSpaceContext';
import {
  useAiMode,
  useToolShortcuts,
  useActiveTool,
} from '@/features/editor/core/hooks';
import { Toolbar } from '@/features/editor/ui/toolbar';
import {
  MoveTool,
  HandTool,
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
  ComponentsTool,
  AiTool,
} from '@/features/editor/ui/toolbar/tools';
import {
  MoveMenuTrigger,
  FrameMenuTrigger,
  ShapeMenuTrigger,
  PenMenuTrigger,
} from '@/features/editor/ui/toolbar/triggers';

function ToolbarAiChatInput() {
  const panel = useDesignRunWorkspacePanel();
  return panel === null ? null : <ConnectedToolbarAiChatInput panel={panel} />;
}

function ConnectedToolbarAiChatInput({
  panel,
}: Readonly<{
  panel: NonNullable<ReturnType<typeof useDesignRunWorkspacePanel>>;
}>) {
  const workSpace = useWorkSpace();
  const state = useSyncExternalStore(
    panel.composer.subscribe,
    panel.composer.getSnapshot,
    panel.composer.getSnapshot,
  );
  return (
    <DesignRunComposerInput
      value={state.draft.prompt}
      onChange={(prompt) => panel.composer.updateDraft({ prompt })}
      inputLabel='Ask AI'
      autoFocus
      submitLabel='Send to AI'
      submitting={state.submitting}
      onSubmit={() => {
        workSpace.showDesignAgent();
        void panel.composer.submit();
      }}
    />
  );
}

interface PrimaryToolbarProps {
  forceAiOpen?: boolean;
}

export function PrimaryToolbar({ forceAiOpen = false }: PrimaryToolbarProps) {
  useToolShortcuts();
  const workSpace = useWorkSpace();
  const { activeTool, setTool } = useActiveTool();
  const { aiActive, toggleAi } = useAiMode();
  const [introOpened, setIntroOpened] = useState(forceAiOpen);
  const aiOpen = aiActive || forceAiOpen || introOpened;
  const agentPanelOpen =
    workSpace.open && workSpace.view.kind === 'design-agent';

  const toggleAiOpen = () => {
    if (forceAiOpen) return;
    if (introOpened) {
      setIntroOpened(false);
      if (aiActive) toggleAi();
      return;
    }
    toggleAi();
  };

  return (
    <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
      <div className='flex flex-col items-stretch gap-2'>
        {aiOpen && !agentPanelOpen ? <ToolbarAiChatInput /> : null}
        <div
          role='toolbar'
          aria-label='Editor tools'
          className='flex items-center gap-2'
        >
          <Toolbar.Bar className='gap-1'>
            <Toolbar.Menu
              active={activeTool === 'move'}
              label='Move'
              onPrimaryClick={() => setTool('move')}
            >
              <Toolbar.Menu.Trigger>
                <MoveMenuTrigger />
              </Toolbar.Menu.Trigger>
              <Toolbar.Menu.Items>
                <MoveTool />
                <HandTool />
              </Toolbar.Menu.Items>
            </Toolbar.Menu>
            <Toolbar.Separator />
            <Toolbar.Menu
              active={activeTool === 'frame'}
              label='Frame'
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
              active={activeTool === 'shapes'}
              label='Shapes'
              onPrimaryClick={() => setTool('shapes')}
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
            <Toolbar.Separator />
            <CommentTool />
            <ComponentsTool />
          </Toolbar.Bar>
          <Toolbar.Bar className='!p-1'>
            <AiTool active={aiOpen} onClick={toggleAiOpen} />
          </Toolbar.Bar>
        </div>
      </div>
    </Toolbar.Provider>
  );
}
