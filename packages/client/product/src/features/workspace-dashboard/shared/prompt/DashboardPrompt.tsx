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
import {
  CrystalMark,
  embossedMarkStyle,
} from '@/shared/components/CrystalMark';
import { useAppThemeStore } from '@/shared/stores/theme';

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
   * `home`: the dashboard's greeting, with the full mark above it. `compact`: the same prompt at
   * the head of a collection page (no greeting, a smaller mark) so starting a file is one step
   * away everywhere without the home screen's ceremony.
   */
  readonly variant?: PromptVariant;
}) {
  const cloud = useProductCapability('cloud-account');
  const agentAvailable = useDeviceAgentAvailable();
  if (!agentAvailable && variant === 'compact') return null;
  const layout = PROMPT_LAYOUT[variant];
  return (
    <div
      className='relative isolate flex flex-col items-center gap-5'
      style={{ paddingTop: layout.rise }}
    >
      <PromptMark layout={layout} />
      {variant === 'compact' ? null : cloud ? (
        <ProfileGreeting />
      ) : (
        <TypingGreeting {...GREETING_PROPS} lead='Hi,' />
      )}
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
    'text-center text-[24px] font-semibold leading-8 tracking-[-0.025em] text-[var(--dashboard-text-tertiary)]',
} as const;
const PROMPT_PLACEHOLDER = 'Describe a screen, a flow or an idea…';

/**
 * The Crystal mark pressed into the surface, rising from behind the prompt: the prompt card covers
 * its lower part and it fades out into it, so it reads as depth rather than as a logo.
 * Same emboss as the empty canvas intro, so the two surfaces share one treatment.
 */
/**
 * The mark is drawn far larger than the room it gets, so the prompt cuts it roughly in half: it
 * reads as part of the surface rather than as a logo sitting above the heading.
 */
interface PromptLayout {
  /** How large the mark is drawn. */
  readonly size: number;
  /** How much room the mark gets above the greeting (or the prompt, when there is none). */
  readonly rise: number;
  /** What sits between that room and the prompt: the greeting line and its gap, or nothing. */
  readonly between: number;
  /** A short, steep fade: the mark stays whole until just above the prompt. */
  readonly fade: number;
}

const PROMPT_LAYOUT: Record<PromptVariant, PromptLayout> = {
  home: { size: 340, rise: 160, between: 32 + 20, fade: 40 },
  compact: { size: 200, rise: 100, between: 0, fade: 32 },
};

function PromptMark({ layout }: { layout: PromptLayout }) {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute inset-x-0 top-0 -z-10 flex items-start justify-center overflow-hidden'
      style={{
        height: layout.rise + layout.between,
        // A gentle fade in from the top, then a short, steep one into the prompt.
        maskImage: `linear-gradient(to bottom, transparent 0%, black 45%, black calc(100% - ${layout.fade}px), transparent 100%)`,
      }}
    >
      <CrystalMark
        solid
        className='shrink-0'
        style={{
          ...embossedMarkStyle(theme),
          // The dashboard's own wells are lighter in dark, so the mark keeps to their quieter value.
          color: 'var(--dashboard-mark)',
          width: layout.size,
          height: layout.size,
          marginTop: 8,
        }}
      />
    </div>
  );
}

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
    <div className='flex w-full max-w-[720px] flex-col gap-2'>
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
