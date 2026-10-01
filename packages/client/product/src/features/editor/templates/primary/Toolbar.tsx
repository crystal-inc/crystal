import { DesignApprovalModeSelect } from '@/features/design-agent/ui/DesignApprovalModeSelect';
import { DesignAuthoringModeSelect } from '@/features/design-agent/ui/DesignAuthoringModeSelect';
import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import { useState } from 'react';
import { defaultAiTaskModelId } from '@/features/ai-agent/domain/aiTask';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import {
  useAiMode,
  useToolShortcuts,
  useActiveTool,
} from '@/features/editor/core/hooks';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { AiChatInput, AiNotices } from '@/features/editor/ui/ai';
import {
  composerNotices,
  type AgentModelCatalogStatus,
} from '@/features/ai-agent/domain/aiNotices';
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
  availableModels,
  agentAvailabilityDiagnostics,
  modelCatalogStatus,
  onReloadModels,
  modelId,
  onSelectModel,
  onSubmit,
}: {
  autoFocus: boolean;
  availableModels: readonly AgentModelSummary[];
  agentAvailabilityDiagnostics?: readonly AgentAvailabilityDiagnostic[];
  modelCatalogStatus: AgentModelCatalogStatus;
  onReloadModels?(): void;
  modelId: string;
  onSelectModel(modelId: string): void;
  onSubmit(content: string, modelId?: string): boolean;
}) {
  const [value, setValue] = useState('');
  const notices = composerNotices({
    catalog: {
      status: modelCatalogStatus,
      models: availableModels,
      diagnostics: agentAvailabilityDiagnostics ?? [],
    },
  });

  return (
    <>
      <AiNotices
        scope='editor-ai-prompt-notice'
        className='rounded-[10px] bg-app-surface py-2 shadow-sm'
        notices={notices}
        handlers={{ 'reload-models': onReloadModels }}
      />
      <AiChatInput
        id='editor-ai-prompt'
        attachmentActions={
          <div className='flex items-center gap-1'>
            <DesignAuthoringModeSelect />
            <DesignApprovalModeSelect />
          </div>
        }
        actionLeading={
          <AiModelSelect
            value={modelId}
            onChange={onSelectModel}
            models={availableModels}
            diagnostics={agentAvailabilityDiagnostics}
            disabled={availableModels.length === 0}
          />
        }
        value={value}
        onValueChange={setValue}
        onSubmit={(content) => {
          if (onSubmit(content, modelId || undefined)) setValue('');
        }}
        autoFocus={autoFocus}
      />
    </>
  );
}

interface PrimaryToolbarProps {
  forceAiOpen?: boolean;
  availableModels?: readonly AgentModelSummary[];
  agentAvailabilityDiagnostics?: readonly AgentAvailabilityDiagnostic[];
  modelCatalogStatus?: AgentModelCatalogStatus;
  onReloadModels?(): void;
  onSubmitAiPrompt?(content: string, modelId?: string): boolean;
}

const EMPTY_MODELS: readonly AgentModelSummary[] = [];

export function PrimaryToolbar({
  forceAiOpen = false,
  availableModels = EMPTY_MODELS,
  agentAvailabilityDiagnostics,
  modelCatalogStatus = 'ready',
  onReloadModels,
  onSubmitAiPrompt,
}: PrimaryToolbarProps) {
  useToolShortcuts();
  const { activeTool, setTool } = useActiveTool();
  const { aiActive, toggleAi } = useAiMode();
  const [aiPromptHandedOff, setAiPromptHandedOff] = useState(false);
  const [introDismissed, setIntroDismissed] = useState(false);
  const [chosenModelId, setChosenModelId] = useState<string | null>(null);
  const modelId =
    availableModels.find((model) => model.id === chosenModelId)?.id ??
    defaultAiTaskModelId(availableModels) ??
    '';
  const aiOpen =
    aiActive || (forceAiOpen && !aiPromptHandedOff && !introDismissed);
  const shouldFocusAiInput = aiActive && !forceAiOpen;

  const submitAiPrompt = (
    content: string,
    selectedModelId?: string,
  ): boolean => {
    const accepted = selectedModelId
      ? onSubmitAiPrompt?.(content, selectedModelId)
      : onSubmitAiPrompt?.(content);
    if (!accepted) return false;
    setAiPromptHandedOff(true);
    if (aiActive) toggleAi();
    return true;
  };

  const toggleAiOpen = () => {
    if (aiOpen) {
      if (forceAiOpen) setIntroDismissed(true);
      if (aiActive) toggleAi();
    } else toggleAi();
  };

  return (
    <ReactProfilerBoundary id='toolbar'>
      <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
        <div className='flex flex-col items-stretch gap-2'>
          {aiOpen ? (
            <ToolbarAiChatInput
              autoFocus={shouldFocusAiInput}
              availableModels={availableModels}
              agentAvailabilityDiagnostics={agentAvailabilityDiagnostics}
              modelCatalogStatus={modelCatalogStatus}
              onReloadModels={onReloadModels}
              modelId={modelId}
              onSelectModel={setChosenModelId}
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
