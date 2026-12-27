import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useMountEffect } from '@repo/shared/react';
import {
  CommittedWorkspaceError,
  useCatalogNavigation,
  useCreateWorkspaceMutation,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import {
  AiNotices,
  aiNoticesDescriptionId,
} from '@/features/editor/ui/ai/AiNotices';
import { composerNotices } from '@/features/ai-agent/domain/aiNotices';
import { modelPickerChoices } from '@/features/ai-agent/domain/modelPickerChoices';
import { useModelPickerView } from '@/features/ai-agent/core/hooks/useModelPickerView';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import {
  modelCatalogStatus,
  useAgentModels,
} from '@/features/agent/queries/useAgentModels';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { PickedFile } from '@/platform';
import { createAgentComposerDrafts } from '@/features/agent/application/agentComposerDrafts';
import {
  attachmentFromPickedFile,
  mergeAttachments,
} from '@/features/agent/domain/agentAttachments';
import { pickAgentAttachmentFiles } from '@/features/agent/application/pickAgentAttachmentFiles';
import { setPendingEditorPrompt } from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import {
  useDeviceAgentAvailable,
  useProductCapability,
} from '@/features/product-access/useProductAccess';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { TypingGreeting } from './TypingGreeting';
import { PressedCrystalMark } from '@/shared/components/CrystalMark';

/**
 * The dashboard's one loud element: a greeting and the same prompt the editor's AI panel has.
 * Sending creates a new file in Drafts and opens it with that message as its first chat, so
 * "what do you want to do?" is answered by doing it rather than by choosing a file first.
 *
 * The editor's model picker uses the same model catalog here; its selection travels with the
 * prompt so the new file starts its first chat with the model the user chose.
 *
 * Files can be added as in the editor's composer. They travel with the prompt; whether the new
 * file's agent takes them is decided once the file exists (the editor's work space tells the user
 * when it does not).
 */
export function DashboardPrompt({
  variant = 'home',
}: {
  /**
   * `home`: under the mark and the greeting. `compact`: the prompt alone, at the head of a
   * collection page, so starting a file is one step away everywhere without the home screen's
   * ceremony.
   */
  readonly variant?: PromptVariant;
}) {
  const cloud = useProductCapability('cloud-account');
  const agentAvailable = useDeviceAgentAvailable();
  if (variant === 'compact') {
    return agentAvailable ? (
      <div className='mx-auto w-full max-w-[840px]'>
        <PromptInput />
      </div>
    ) : null;
  }
  return (
    <div className='flex flex-col items-center'>
      <PressedCrystalMark className='size-[72px]' />
      <div className='mt-5 mb-7'>
        {cloud ? (
          <ProfileGreeting />
        ) : (
          <TypingGreeting {...GREETING_PROPS} lead='Hi,' />
        )}
      </div>
      {agentAvailable ? (
        <PromptInput />
      ) : (
        <p className='text-center text-label text-foreground-muted'>
          AI agents are unavailable here. Choose New file to start designing.
        </p>
      )}
    </div>
  );
}

export type PromptVariant = 'home' | 'compact';

const GREETING_PROPS = {
  className:
    'text-center text-[26px] font-medium leading-9 tracking-[-0.5px] text-[var(--editor-list-text)]',
} as const;
const PROMPT_PLACEHOLDER = 'Describe a screen, a flow or an idea…';

function ProfileGreeting() {
  const { data: profile } = useProfileData();
  const first = profile?.displayName?.trim().split(/\s+/)[0];
  // Without a profile name (a local account has none) the greeting stays nameless.
  return (
    <TypingGreeting {...GREETING_PROPS} lead={first ? `Hi ${first},` : 'Hi,'} />
  );
}

function PromptInput() {
  const { identity } = useWorkspaceCatalog();
  const { captureNavigation } = useCatalogNavigation();
  const create = useCreateWorkspaceMutation({
    kind: 'draft',
    userId: identity.userId,
  });
  const modelsQuery = useAgentModels();
  const [chosenModelId, setChosenModelId] = useState<string | null>(null);
  // A draft of this prompt alone: kept in memory, never in the account's saved drafts.
  const [draft] = useState(() => createAgentComposerDrafts().get('', null));
  const { text: value, attachments } = useStore(draft.store);
  const editorRef = useRef<AiPromptEditorHandle>(null);
  // Leaving the dashboard releases the previews; the draft itself stays usable for a remount.
  useMountEffect(() => () => draft.setAttachments([]));
  const blocked =
    create.isPending || create.error instanceof CommittedWorkspaceError;
  const catalog = modelsQuery.data;
  const models = catalog?.models ?? [];
  const choices = modelPickerChoices(models);
  const selectedModel =
    choices.find((model) => model.id === chosenModelId) ?? choices[0];
  const modelId = selectedModel?.id ?? '';
  const status = modelCatalogStatus(modelsQuery);
  const modelNeedsAction = useModelPickerView({
    models,
    diagnostics: catalog?.diagnostics,
    value: modelId,
    status,
  }).needsAction;
  const submitDisabled = blocked || modelNeedsAction || modelId === '';
  const notices = composerNotices({
    catalog: {
      status,
      models,
      diagnostics: catalog?.diagnostics ?? [],
    },
    selectedModel: { models, id: modelId },
  });

  const submit = (text: string) => {
    const files = draft.store.getState().attachments;
    if (submitDisabled || (text.trim().length === 0 && files.length === 0))
      return;
    const navigate = captureNavigation();
    create.mutate(undefined, {
      onSuccess: (file) => {
        setPendingEditorPrompt(file.id, text, {
          modelId,
          attachments: files.map(withoutDraftPreview),
        });
        draft.setText('');
        draft.setAttachments([]);
        navigate({ screen: 'editor', workspaceId: file.id });
      },
    });
  };

  // The same draft operations the agent chat performs on its own draft.
  const addPickedFiles = (
    files: readonly PickedFile[],
  ): readonly AiAttachmentRef[] => {
    const picked = files.map(attachmentFromPickedFile);
    const next = mergeAttachments(draft.store.getState().attachments, picked);
    draft.setAttachments(next);
    picked.forEach(draft.loadPreview);
    return picked.map(
      (file) =>
        next.find(
          (item) =>
            item.id === file.id || (file.path && item.path === file.path),
        ) ?? file,
    );
  };
  const syncDraftAttachments = (references: readonly AiAttachmentRef[]) => {
    const current = draft.store.getState().attachments;
    const byId = new Map(current.map((file) => [file.id, file]));
    const referenced = new Set(references.map((file) => file.id));
    draft.setAttachments([
      ...references.map((file) => byId.get(file.id) ?? file),
      ...current.filter(
        (file) => file.kind === 'link' && !referenced.has(file.id),
      ),
    ]);
  };

  const addAttachments = async () => {
    try {
      const files = await pickAgentAttachmentFiles();
      if (files) editorRef.current?.insertAttachments(addPickedFiles(files));
    } catch (error) {
      console.error('Could not select attachments', error);
    }
  };

  const removeAttachment = (attachmentId: string) =>
    draft.setAttachments(
      draft.store
        .getState()
        .attachments.filter((item) => item.id !== attachmentId),
    );

  return (
    <div className='flex w-full flex-col gap-2'>
      <AiNotices
        scope='dashboard-ai-prompt-notice'
        notices={notices}
        handlers={{
          'reload-models': () => void modelsQuery.refetch(),
        }}
      />
      <AiChatInput
        id='dashboard-ai-prompt'
        surface='work-surface'
        cardMinHeight={128}
        placeholder={PROMPT_PLACEHOLDER}
        editorRef={editorRef}
        value={value}
        onValueChange={draft.setText}
        onSubmit={submit}
        submitDisabled={submitDisabled}
        descriptionId={aiNoticesDescriptionId(
          'dashboard-ai-prompt-notice',
          notices,
        )}
        actionLeading={
          <AiModelSelect
            models={models}
            value={modelId}
            onChange={setChosenModelId}
            diagnostics={catalog?.diagnostics}
            status={status}
            disabled={blocked}
          />
        }
        attachments={attachments}
        onAttachFiles={addPickedFiles}
        onDraftAttachmentsChange={syncDraftAttachments}
        onAddAttachments={() => void addAttachments()}
        onRemoveAttachment={removeAttachment}
      />
      {create.isError ? (
        <p role='alert' className='text-label text-foreground-muted'>
          Could not create the file. Try again.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The draft's object-URL previews are released when the dashboard goes away; the hand-off keeps
 * the file itself (and a host-provided preview of a local file, which the draft does not own).
 */
function withoutDraftPreview(attachment: AiAttachmentRef): AiAttachmentRef {
  if (attachment.path || !attachment.previewUrl) return attachment;
  const { previewUrl: _released, ...rest } = attachment;
  return rest;
}
