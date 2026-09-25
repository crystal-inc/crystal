import { DesignApprovalModeSelect } from '@/features/design-agent/ui/DesignApprovalModeSelect';
import { useState } from 'react';
import {
  useAiMode,
  useToolShortcuts,
  useActiveTool,
} from '@/features/editor/core/hooks';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { AiChatInput } from '@/features/editor/ui/ai';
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

function ToolbarAiChatInput({
  autoFocus,
  onSubmit,
}: {
  autoFocus: boolean;
  onSubmit(content: string): boolean;
}) {
  const [value, setValue] = useState('');

  return (
    <AiChatInput
      id='editor-ai-prompt'
      attachmentActions={<DesignApprovalModeSelect />}
      value={value}
      onValueChange={setValue}
      onSubmit={(content) => {
        if (onSubmit(content)) setValue('');
      }}
      autoFocus={autoFocus}
    />
  );
}

interface PrimaryToolbarProps {
  forceAiOpen?: boolean;
  onSubmitAiPrompt?(content: string): boolean;
}

export function PrimaryToolbar({
  forceAiOpen = false,
  onSubmitAiPrompt,
}: PrimaryToolbarProps) {
  useToolShortcuts();
  const { activeTool, setTool } = useActiveTool();
  const { aiActive, toggleAi } = useAiMode();
  const [aiPromptHandedOff, setAiPromptHandedOff] = useState(false);
  const aiOpen = aiActive || (forceAiOpen && !aiPromptHandedOff);
  const shouldFocusAiInput = aiActive && !forceAiOpen;

  const submitAiPrompt = (content: string): boolean => {
    if (!onSubmitAiPrompt?.(content)) return false;
    setAiPromptHandedOff(true);
    if (aiActive) toggleAi();
    return true;
  };

  const toggleAiOpen = () => {
    if (forceAiOpen) return;
    toggleAi();
  };

  return (
    <ReactProfilerBoundary id='toolbar'>
      <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
        <div className='flex flex-col items-stretch gap-2'>
          {aiOpen ? (
            <ToolbarAiChatInput
              autoFocus={shouldFocusAiInput}
              onSubmit={submitAiPrompt}
            />
          ) : null}
          <div
            role='toolbar'
            aria-label='Editor tools'
            className='relative z-50 flex items-center gap-2'
          >
            <ReactProfilerBoundary id='toolbar-tools'>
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
            </ReactProfilerBoundary>
            <ReactProfilerBoundary id='toolbar-actions'>
              <Toolbar.Bar className='!p-1'>
                <AiTool active={aiOpen} onClick={toggleAiOpen} />
              </Toolbar.Bar>
            </ReactProfilerBoundary>
          </div>
        </div>
      </Toolbar.Provider>
    </ReactProfilerBoundary>
  );
}
