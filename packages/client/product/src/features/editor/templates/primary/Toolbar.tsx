import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import { useState } from 'react';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import {
  useAiMode,
  usePrototypePlay,
  useToolShortcuts,
  useActiveTool,
  usePendingDrop,
} from '@/features/editor/core/hooks';
import { usePrototypePlayShortcut } from '@/features/editor/core/hooks/usePrototypePlayShortcut';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import {
  AiChatInput,
  AiNotices,
  aiNoticesDescriptionId,
} from '@/features/editor/ui/ai';
import {
  composerNotices,
  type AgentModelCatalogStatus,
} from '@/features/ai-agent/domain/aiNotices';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { EditorToolBars } from './EditorToolBars';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { PrototypePlayerBar } from './PrototypePlayerBar';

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
  const openAgentSettings = useOpenSettings('agents');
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
        notices={notices}
        handlers={{
          'reload-models': onReloadModels,
          'set-up-agents': openAgentSettings,
        }}
      />
      <AiChatInput
        id='editor-ai-prompt'
        descriptionId={aiNoticesDescriptionId(
          'editor-ai-prompt-notice',
          notices,
        )}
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
  const samplingEditor = useToolShortcuts();
  usePrototypePlayShortcut();
  const { activeTool } = useActiveTool();
  const { pendingDrop } = usePendingDrop();
  const { aiActive, toggleAi, available: aiAvailable } = useAiMode();
  const { playing } = usePrototypePlay();
  const [aiPromptHandedOff, setAiPromptHandedOff] = useState(false);
  const [introDismissed, setIntroDismissed] = useState(false);
  const [chosenModelId, setChosenModelId] = useState<string | null>(null);
  const choices = modelPickerChoices(availableModels);
  const modelId =
    choices.find((model) => model.id === chosenModelId)?.id ??
    choices[0]?.id ??
    '';
  const aiOpen =
    aiAvailable &&
    (aiActive || (forceAiOpen && !aiPromptHandedOff && !introDismissed));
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
      {samplingEditor.target && (
        <TokenEditorPopover
          key={samplingEditor.target.key}
          target={samplingEditor.target}
          onClose={() => {
            void samplingEditor.close();
          }}
          registerFlush={samplingEditor.registerFlush}
        />
      )}
      <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
        <div className='relative flex flex-col items-stretch gap-2'>
          {pendingDrop ? (
            <div
              className='pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg px-3 py-1.5 text-section-label text-foreground'
              style={{
                background: 'var(--panel-bg)',
                border: '0.5px solid var(--panel-border)',
              }}
            >
              Click where you want to place · Escape to cancel
            </div>
          ) : null}
          {playing ? null : aiOpen ? (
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
          {playing ? (
            <PrototypePlayerBar />
          ) : (
            <EditorToolBars
              aiOpen={aiOpen}
              aiAvailable={aiAvailable}
              onToggleAi={toggleAiOpen}
            />
          )}
        </div>
      </Toolbar.Provider>
    </ReactProfilerBoundary>
  );
}
