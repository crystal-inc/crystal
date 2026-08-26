import { useEffect, useRef, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { Select } from '@repo/ui-kit/inputs/Select';
import { getClientHost } from '@/platform/clientHostRegistry';
import type { LocalFileReference } from '@/platform/ClientHost';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';
import { attachmentFromLocalFile, mergeAttachments } from './attachmentModel';

function containsViewportPosition(
  element: HTMLElement | null,
  position: Readonly<{ x: number; y: number }>,
): boolean {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  return (
    position.x >= bounds.left &&
    position.x <= bounds.right &&
    position.y >= bounds.top &&
    position.y <= bounds.bottom
  );
}

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onRecordPrompt(
    content: string,
    attachments: readonly AiAttachmentRef[],
  ): void;
  /**
   * The live draft, when this build can run one. Absent means the panel is chat only — the draft
   * route answers 403 outside development, so a production surface that offered generation would be
   * promising something that cannot happen.
   *
   * Passed in rather than started here: the run must outlive both this component (which is keyed by
   * task id, so switching tasks remounts it) and the panel being closed. A draft projects onto the
   * CANVAS, so it has to keep going while the user looks at their document.
   */
  readonly draft?: Readonly<{
    state: LiveDraftStateV1;
    start(prompt: string, model: string): boolean;
    finish(): void;
    cancel(): void;
  }>;
  readonly demo?: Readonly<{
    running: boolean;
    start(onAccepted: () => void): boolean;
    cancel(): void;
  }>;
}

export function AiChatSpace({
  task,
  availableModels,
  onSelectModel,
  onRecordPrompt,
  draft,
  demo,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
    [],
  );
  const [dropActive, setDropActive] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const drafting = draft?.state.kind === 'drafting';
  const demoRunning = demo?.running === true;
  const ready = draft?.state.kind === 'ready';
  const fileHost = getClientHost().files;
  const pickLocalFiles = fileHost.pickLocalFiles;
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    task.messages.length > 0 ||
    drafting ||
    demoRunning ||
    ready;

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' });
  }, [task.messages]);

  const addLocalFiles = (files: readonly LocalFileReference[]) => {
    const selected = files.map(attachmentFromLocalFile);
    setAttachments((current) => mergeAttachments(current, selected));
  };

  useMountEffect(() => {
    if (!fileHost.subscribeLocalFileDrag) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!active) return;
        if (event.type === 'leave') {
          setDropActive(false);
          return;
        }

        const inside = containsViewportPosition(
          panelRef.current,
          event.position,
        );
        if (event.type === 'drop') {
          setDropActive(false);
          if (inside) addLocalFiles(event.files);
          return;
        }

        setDropActive(inside);
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );

    return () => {
      active = false;
      unsubscribe?.();
    };
  });

  const handleAddAttachments = async () => {
    if (!pickLocalFiles) return;
    try {
      addLocalFiles(await pickLocalFiles());
    } catch {
      // Closing or failing the native picker leaves the composer untouched.
    }
  };

  const handleRemoveAttachment = (attachmentId: string) => {
    setAttachments((current) =>
      current.filter((attachment) => attachment.id !== attachmentId),
    );
  };

  const handleSubmit = (content: string) => {
    if (content.trim() === '/ai-flow' && demo) {
      if (!demo.start(() => onRecordPrompt(content, attachments))) return;
    } else {
      const accepted = draft?.start(content, task.selectedModel) ?? true;
      if (!accepted) return;
      onRecordPrompt(content, attachments);
    }
    setValue('');
    setAttachments([]);
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    });
  };

  return (
    <section
      ref={panelRef}
      aria-label='AI conversation'
      className='relative flex h-full min-h-0 flex-col bg-app-surface'
    >
      <AiChatTranscript messages={task.messages} endRef={bottomRef} />
      <div className='shrink-0 px-3 pb-3 pt-2'>
        {/* `import.meta.env.DEV` and not the prop alone: a runtime prop keeps the
            reference live, so the status UI would ship to production even though it
            could never render. As a build-time constant the branch is unreachable
            and Rollup drops the component. */}
        {import.meta.env.DEV && draft ? (
          <div className='pb-2'>
            <LiveDraftStatus
              state={draft.state}
              onFinish={draft.finish}
              onCancel={draft.cancel}
            />
          </div>
        ) : null}
        <div className='pb-2'>
          <Select
            aria-label='AI model'
            value={task.selectedModel}
            onChange={onSelectModel}
            options={availableModels.map((model) => ({
              value: model.id,
              label: model.displayName,
            }))}
            disabled={modelSelectionDisabled}
            className='w-40'
          />
        </div>
        <AiChatInput
          id='editor-ai-chat-composer'
          value={value}
          onValueChange={setValue}
          onSubmit={handleSubmit}
          action={drafting || demoRunning ? 'stop' : 'send'}
          onStop={demoRunning ? demo?.cancel : draft?.cancel}
          inputDisabled={ready}
          submitDisabled={ready}
          attachments={attachments}
          onAddAttachments={pickLocalFiles ? handleAddAttachments : undefined}
          onRemoveAttachment={handleRemoveAttachment}
          autoFocus
        />
      </div>
      {dropActive ? (
        <div
          role='status'
          aria-label='Drop files to attach'
          className='pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--app-ink)] bg-[var(--app-surface-bg)]'
        >
          <span className='rounded-full bg-app-inverted px-4 py-2 text-title font-medium text-app-inverted-foreground'>
            Drop files to attach
          </span>
        </div>
      ) : null}
    </section>
  );
}
