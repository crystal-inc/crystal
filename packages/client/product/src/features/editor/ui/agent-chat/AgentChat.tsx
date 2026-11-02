import { AgentUserMessageText } from './AgentUserMessageText';
import type { ResolveAttachmentPreview } from '../ai/AiAttachmentTrigger';
import type { AiPromptEditorHandle } from '../ai/composer/AiPromptEditor';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import {
  createAgentArtifactResolver,
  resolveInspectionImages,
  type AgentArtifactResolver,
  type AgentInspectionImage,
} from '@/features/agent/domain/agentArtifacts';
import {
  createContext,
  use,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { ChevronDown, Replace, Undo } from '@repo/ui-kit/icons';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  AGENT_LOOK_IMAGE_ALT,
  AGENT_IMAGE_TOOLS,
  AGENT_SUBAGENTS_LIST_LABEL,
  AGENT_TURN_ACTION_LABELS,
  AGENT_ZOOM_FRAME_LABEL,
  AI_NOTICE_ACTION_LABELS,
} from '@/features/ai-agent/domain/aiNotices';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import type {
  AgentChatItemView,
  AgentChatMeta,
  AgentChatTurnView,
  AgentChatValue,
} from '@/features/agent/domain/agentChatView';
import { AiChatInput, AiNotices, aiNoticeDomId } from '@/features/editor/ui/ai';
import { AgentChatMessage } from './AgentChatArtifacts';
import { ActivityDot } from '@/shared/components/ActivityDot';
import { AgentChatWork } from './AgentChatWork';
import { AgentChatActivity } from './AgentChatActivity';
import {
  buildAgentActivityView,
  type AgentActivityView,
} from '@/features/agent/domain/agentActivityView';
import {
  findAgentChatItem,
  type AgentChatActivityBlock,
} from '@/features/agent/domain/agentChatBlocks';
import './AgentChat.css';

/** Layout for an agent session; data and behavior come through the provider. */
export interface AgentChatContextValue extends Omit<AgentChatValue, 'meta'> {
  readonly meta: AgentChatMeta & {
    resolveAttachmentPreview?: ResolveAttachmentPreview;
    renderFileMention?(
      mention: import('@repo/api-contracts').AgentFileMention,
      localFiles: readonly import('@repo/api-contracts').AgentLocalFile[],
    ): ReactNode;
    renderFile?(
      reference: Readonly<{ path: string; deviceId?: string }>,
      alt?: string,
    ): ReactNode;
    renderLookImage(assetRef: string, alt?: string): ReactNode;
    renderImageInspection?(
      sources: readonly AgentInspectionImage[],
      render: (preview: ReactNode) => ReactNode,
    ): ReactNode;
  };
}

interface AgentChatPresentation extends AgentChatContextValue {
  readonly resolveArtifact: AgentArtifactResolver;
  readonly composerRef: RefObject<AiPromptEditorHandle | null>;
}

const AgentChatContext = createContext<AgentChatPresentation | null>(null);

function useAgentChatContext(): AgentChatPresentation {
  const value = use(AgentChatContext);
  if (!value)
    throw new Error('AgentChat parts must be used within <AgentChat.Provider>');
  return value;
}

function Provider({
  value,
  children,
  composerRef: externalComposerRef,
}: {
  value: AgentChatContextValue;
  children: ReactNode;
  composerRef?: RefObject<AiPromptEditorHandle | null>;
}) {
  const localComposerRef = useRef<AiPromptEditorHandle>(null);
  const composerRef = externalComposerRef ?? localComposerRef;
  const resolveArtifact = useMemo(
    () => createAgentArtifactResolver(value.state.artifacts ?? []),
    [value.state.artifacts],
  );
  return (
    <AgentChatContext value={{ ...value, composerRef, resolveArtifact }}>
      {children}
    </AgentChatContext>
  );
}

function Timeline() {
  const { state } = useAgentChatContext();
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  useMountEffect(() => {
    const scroll = scrollRef.current;
    const list = listRef.current;
    if (!scroll || !list) return;
    let follow = true;
    let frame = 0;
    const isAtBottom = () =>
      scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
    const onScroll = () => {
      follow = isAtBottom();
    };
    const scrollToLatest = () => {
      if (!follow) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        scroll.scrollTop = scroll.scrollHeight;
      });
    };
    scroll.addEventListener('scroll', onScroll, { passive: true });
    const observer =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(scrollToLatest);
    observer?.observe(list, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
    });
    const resize =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(scrollToLatest);
    resize?.observe(list);
    scrollToLatest();
    return () => {
      scroll.removeEventListener('scroll', onScroll);
      observer?.disconnect();
      resize?.disconnect();
      cancelAnimationFrame(frame);
    };
  });
  return (
    <div
      ref={scrollRef}
      className='min-h-0 flex-1 overflow-y-auto overscroll-contain select-text selection:bg-foreground/15 selection:text-foreground'
    >
      <ol
        ref={listRef}
        role='log'
        aria-label='Agent conversation'
        aria-live='polite'
        className='flex flex-col gap-7 pl-[18px] pr-3 pb-6 pt-7'
      >
        {state.turns.map((turn) => (
          <li key={turn.turnId}>
            <Turn turn={turn} />
          </li>
        ))}
        {state.loading ? (
          <li
            role='status'
            className='text-title leading-6 text-app-label-muted'
          >
            <span className='agent-chat-current-label'>
              Loading conversation…
            </span>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

function Turn({ turn }: { turn: AgentChatTurnView }) {
  const { state } = useAgentChatContext();
  const activity = useMemo(() => buildAgentActivityView(turn), [turn]);
  const running = turn.phase === 'running' || turn.phase === 'queued';
  const showRunning = running && !state.connectionLost;
  const currentInBlock = !!activity.current && activity.liveWorkKey !== null;
  return (
    <article data-agent-turn={turn.turnId} className='flex flex-col gap-[18px]'>
      {turn.userText !== null ? (
        <UserMessage
          text={turn.userText}
          attachmentCount={turn.attachmentCount}
          localFiles={turn.localFiles}
          fileMentions={turn.fileMentions}
        />
      ) : null}
      <div className='flex min-w-0 flex-col gap-1.5'>
        <AgentChatWork
          phase={turn.phase}
          timing={turn.timing}
          recovering={turn.recovering}
          connectionLost={state.connectionLost}
        >
          {activity.work.map((block) =>
            block.kind === 'activity-group' ? (
              <WorkBlock
                key={block.key}
                block={block}
                running={showRunning}
                currentKey={activity.current?.key}
                current={
                  currentInBlock && block.key === activity.liveWorkKey
                    ? activity.current
                    : null
                }
              />
            ) : (
              <Item
                key={block.key}
                item={block}
                showRunning={showRunning}
                currentKey={activity.current?.key}
              />
            ),
          )}
          {activity.current && !currentInBlock ? (
            <AgentChatActivity
              label={activity.current.label}
              active={showRunning}
            />
          ) : null}
        </AgentChatWork>
        {turn.outcome ? (
          <p
            role={turn.outcome.severity === 'error' ? 'alert' : undefined}
            className='min-w-0 text-title leading-6 text-foreground'
          >
            {turn.outcome.message}
          </p>
        ) : null}
        {!running
          ? turn.items.map((item) =>
              item.kind === 'tool' ? (
                <ToolResults key={item.key} item={item} />
              ) : null,
            )
          : null}
        {activity.finalMessage ? (
          <Item item={activity.finalMessage} showRunning={false} />
        ) : null}
        <TurnActions turn={turn} />
      </div>
    </article>
  );
}

function WorkBlock({
  block,
  running,
  current,
  currentKey,
}: {
  block: AgentChatActivityBlock;
  running: boolean;
  currentKey?: string;
  current: AgentActivityView['current'];
}) {
  const last = block.items.at(-1)!;
  const label =
    last.kind === 'notice'
      ? last.notice.message
      : activityLabel(last.label, last.statusLabel);
  const liveLabel =
    current && findAgentChatItem(block.items, current.key)
      ? current.label
      : 'Thinking…';
  return (
    <div className='min-w-0'>
      <AgentChatActivity
        name='Work between messages'
        label={current ? liveLabel : label}
        active={current !== null}
      >
        {block.items.map((item) => (
          <Item
            key={item.key}
            item={item}
            showRunning={running}
            showResults={false}
            currentKey={currentKey}
          />
        ))}
      </AgentChatActivity>
      {running
        ? block.items.map((item) =>
            item.kind === 'tool' ? (
              <ToolResults key={item.key} item={item} />
            ) : null,
          )
        : null}
    </div>
  );
}

function UserMessage({
  text,
  attachmentCount,
  localFiles = [],
  fileMentions,
}: {
  text: string;
  attachmentCount: number;
  localFiles?: readonly import('@repo/api-contracts').AgentLocalFile[];
  fileMentions?: readonly import('@repo/api-contracts').AgentFileMention[];
}) {
  const { meta } = useAgentChatContext();
  const renderFileMention = meta.renderFileMention;
  return (
    <div className='ml-auto flex min-w-0 max-w-[86%] flex-col gap-1.5 rounded-[12px] bg-[var(--app-prompt-tray-bg)] px-4 py-2.5 text-title leading-6 text-foreground'>
      <AgentUserMessageText
        text={text}
        mentions={fileMentions}
        renderMention={
          renderFileMention
            ? (mention) => renderFileMention(mention, localFiles)
            : undefined
        }
      />
      {attachmentCount > 0 && !fileMentions?.length ? (
        <span className='text-label text-foreground-secondary'>
          {attachmentCount}{' '}
          {attachmentCount === 1 ? 'attachment' : 'attachments'}
        </span>
      ) : null}
    </div>
  );
}

function Marker({
  active = false,
  inset = false,
}: {
  active?: boolean;
  inset?: boolean;
}) {
  return (
    <span
      className={`absolute top-[9px] flex ${inset ? '-left-[23px]' : 'left-[5px]'}`}
    >
      <ActivityDot active={active} />
    </span>
  );
}

function activityLabel(label: string, statusLabel: string | null): string {
  return statusLabel ? `${label} (${statusLabel})` : label;
}

function Item({
  item,
  showRunning = true,
  showResults = true,
  currentKey,
}: {
  item: AgentChatItemView;
  currentKey?: string;
  showRunning?: boolean;
  showResults?: boolean;
}) {
  const { meta, resolveArtifact } = useAgentChatContext();
  switch (item.kind) {
    case 'activity':
      return (
        <AgentChatActivity
          label={item.label}
          active={showRunning && item.status === 'running'}
        />
      );
    case 'user-message':
      return (
        <UserMessage
          text={item.text}
          attachmentCount={item.attachmentCount}
          localFiles={item.localFiles}
          fileMentions={item.fileMentions}
        />
      );
    case 'text':
      return (
        <div className='min-w-0 text-title leading-6 text-foreground'>
          <AgentChatMessage
            content={item.text}
            streaming={item.streaming}
            artifactSeq={item.artifactSeq}
            fileDeviceId={item.fileDeviceId}
            resolveArtifact={resolveArtifact}
            renderImage={meta.renderLookImage}
            renderFile={meta.renderFile}
          />
        </div>
      );
    case 'tool':
      return (
        <ToolCard
          key={item.detailSeverity ?? 'info'}
          item={item}
          showRunning={showRunning}
          showResults={showResults}
          currentKey={currentKey}
        />
      );
    case 'notice':
      return (
        <div className='relative pl-7'>
          <Marker />
          <AiNotices
            scope={`agent-item-${item.key.replace(/[^a-zA-Z0-9-]/g, '-')}`}
            notices={[item.notice]}
          />
        </div>
      );
    case 'child':
      return (
        <ChildCard
          item={item}
          showRunning={showRunning}
          currentKey={currentKey}
        />
      );
  }
}

function ChildCard({
  item,
  showRunning = true,
  currentKey,
}: {
  item: Extract<AgentChatItemView, { kind: 'child' }>;
  currentKey?: string;
  showRunning?: boolean;
}) {
  const { actions } = useAgentChatContext();
  const label = activityLabel(item.label, item.statusLabel);
  return (
    <details
      aria-label={label}
      className='relative min-w-0 pl-7 text-title leading-5 text-app-label-muted'
    >
      <summary className='relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] py-0.5 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
        <Marker active={showRunning && !item.done} inset />
        <span
          className={`min-w-0 truncate ${showRunning && !item.done && item.key === currentKey ? 'agent-chat-current-label' : ''}`}
        >
          {label}
        </span>
        <ChevronDown
          aria-hidden='true'
          size={12}
          className='ml-auto shrink-0'
        />
      </summary>
      <div className='mt-2 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
        {item.brief ? (
          <p className='text-label text-foreground-secondary'>{item.brief}</p>
        ) : null}
        {item.frameId ? (
          <button
            type='button'
            aria-label={`${AGENT_ZOOM_FRAME_LABEL}: ${item.label}`}
            className='mt-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
            onClick={() => actions.zoomToFrame(item.frameId!)}
          >
            {AGENT_ZOOM_FRAME_LABEL}
          </button>
        ) : null}
        <div className='mt-2 flex flex-col gap-2'>
          {item.items.map((child) => (
            <Item
              key={child.key}
              item={child}
              showRunning={showRunning}
              currentKey={currentKey}
            />
          ))}
        </div>
      </div>
    </details>
  );
}

function pexelsPhotoUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' &&
      (url.hostname === 'pexels.com' || url.hostname === 'www.pexels.com') &&
      url.pathname.startsWith('/photo/')
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function InspectionImages({
  sources,
}: {
  sources: readonly AgentInspectionImage[];
}) {
  const { meta } = useAgentChatContext();
  return sources.map((source) => (
    <div
      key={source.kind === 'file' ? source.file.path : source.assetRef}
      className='min-w-0'
    >
      {source.kind === 'file'
        ? meta.renderFile?.(source.file, 'Preview')
        : meta.renderLookImage(source.assetRef)}
    </div>
  ));
}

function ToolCard({
  item,
  showRunning = true,
  showResults = true,
  currentKey,
}: {
  item: Extract<AgentChatItemView, { kind: 'tool' }>;
  currentKey?: string;
  showRunning?: boolean;
  showResults?: boolean;
}) {
  const { actions, meta, resolveArtifact } = useAgentChatContext();
  const [open, setOpen] = useState(item.detailSeverity !== undefined);
  const label = activityLabel(item.label, item.statusLabel);
  const hasDetail = Boolean(item.detail?.trim());
  const sources = resolveInspectionImages(item.lookAssetRefs, resolveArtifact);
  const render = (preview: ReactNode) => {
    const imageInspection =
      AGENT_IMAGE_TOOLS.includes(item.name) || item.lookAssetRefs.length > 0;
    if (AGENT_IMAGE_TOOLS.includes(item.name))
      return (
        <AgentChatActivity
          name={label}
          label={label}
          active={
            showRunning && item.status === 'running' && item.key === currentKey
          }
          content='preview'
        >
          {preview}
        </AgentChatActivity>
      );
    const expandable =
      Boolean(preview) ||
      (!imageInspection && (hasDetail || item.changedIds.length > 0));
    const header = (
      <>
        <Marker active={showRunning && item.status === 'running'} inset />
        <span
          className={`min-w-0 truncate ${showRunning && item.status === 'running' && item.key === currentKey ? 'agent-chat-current-label' : ''}`}
        >
          {label}
        </span>
      </>
    );
    return (
      <div className='relative min-w-0 pl-7'>
        {expandable ? (
          <details
            aria-label={label}
            open={open}
            onToggle={(event) => setOpen(event.currentTarget.open)}
            className='text-title leading-5 text-app-label-muted'
          >
            <summary className='relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] py-0.5 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
              {header}
              <ChevronDown
                aria-hidden='true'
                size={12}
                className='ml-auto shrink-0'
              />
            </summary>
            <div className='mt-2 flex flex-col gap-2 text-label leading-5 text-foreground-secondary'>
              {open ? preview : null}
              {hasDetail ? (
                <InlineNotice
                  severity={item.detailSeverity ?? 'info'}
                  appearance={item.detailSeverity ? 'surface' : 'plain'}
                >
                  {item.detail}
                </InlineNotice>
              ) : null}
              {item.changedIds.length > 0 ? (
                <button
                  type='button'
                  aria-label={`${AGENT_TURN_ACTION_LABELS.selectLayers}: ${item.label}`}
                  className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
                  onClick={() => actions.selectLayers(item.changedIds)}
                >
                  {AGENT_TURN_ACTION_LABELS.selectLayers}
                </button>
              ) : null}
            </div>
          </details>
        ) : (
          <div
            role='group'
            aria-label={label}
            className='relative flex min-w-0 items-center gap-2 py-0.5 pr-2 text-title leading-5 text-app-label-muted'
          >
            {header}
          </div>
        )}
        {item.subagents.length > 0 ? (
          <ul
            aria-label={AGENT_SUBAGENTS_LIST_LABEL}
            className='mt-2 flex flex-col gap-2'
          >
            {item.subagents.map((child) => (
              <li key={child.key}>
                <Item
                  item={child}
                  showRunning={showRunning}
                  currentKey={currentKey}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {showResults ? <ToolResults item={item} /> : null}
      </div>
    );
  };
  if (meta.renderImageInspection && sources.length)
    return meta.renderImageInspection(sources, render);
  return render(sources.length ? <InspectionImages sources={sources} /> : null);
}

function ToolResults({
  item,
}: {
  item: Extract<AgentChatItemView, { kind: 'tool' }>;
}) {
  const credits = item.photoAttributions?.length
    ? item.photoAttributions
    : item.photoAttribution
      ? [item.photoAttribution]
      : [];
  if (credits.length === 0 && item.name !== 'search_images') return null;
  return (
    <div className='flex min-w-0 flex-col gap-2'>
      {item.name === 'search_images' || credits.length > 0 ? (
        <div className='flex flex-wrap gap-x-3 gap-y-1 text-label leading-5 text-foreground-secondary'>
          {item.name === 'search_images' ? (
            <a
              href='https://www.pexels.com/'
              target='_blank'
              rel='noopener noreferrer'
              className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
            >
              Pexels
            </a>
          ) : null}
          {credits.map((photo, index) => {
            const url = pexelsPhotoUrl(photo.pageUrl);
            return url ? (
              <a
                key={`${url}:${index}`}
                href={url}
                target='_blank'
                rel='noopener noreferrer'
                className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
              >
                {photo.credit}
              </a>
            ) : null;
          })}
        </div>
      ) : null}
    </div>
  );
}

function LookThumbnail({
  src,
  alt = AGENT_LOOK_IMAGE_ALT,
}: {
  src: string | null;
  alt?: string;
}) {
  return src ? (
    <FilePreview
      src={src}
      alt={alt}
      className='h-24 w-auto rounded-[8px] border border-[var(--panel-separator)]'
    />
  ) : (
    <span
      role='img'
      aria-label={alt}
      aria-busy='true'
      className='inline-block h-24 w-32 animate-pulse rounded-[8px] bg-app-control-hover motion-reduce:animate-none'
    />
  );
}

const TURN_ACTION_CLASS =
  'flex w-fit cursor-pointer items-center gap-1.5 rounded-[8px] text-title leading-6 text-app-label-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground';

function TurnActions({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  const retry =
    turn.outcome?.action === 'retry-turn' &&
    meta.retryableTurnId === turn.turnId;
  const undo = meta.undoableTurnIds.has(turn.turnId);
  if (!retry && !undo) return null;
  return (
    <div className='flex flex-wrap items-center gap-x-4'>
      {retry ? (
        <button
          type='button'
          className={TURN_ACTION_CLASS}
          onClick={() => void actions.retryTurn(turn.turnId)}
        >
          <Replace aria-hidden='true' size={13} strokeWidth={1.7} />
          {AI_NOTICE_ACTION_LABELS['retry-turn']}
        </button>
      ) : null}
      {undo ? (
        <button
          type='button'
          className={TURN_ACTION_CLASS}
          onClick={() => void actions.undoTurn(turn.turnId)}
        >
          <Undo aria-hidden='true' size={13} strokeWidth={1.7} />
          {AGENT_TURN_ACTION_LABELS.undo}
        </button>
      ) : null}
    </div>
  );
}

function Composer() {
  const { state, actions, meta, composerRef } = useAgentChatContext();
  const attachable = state.attachmentsAvailable !== false;
  return (
    <>
      <AiNotices
        scope='agent-chat-notice'
        className='mb-3'
        notices={state.notices}
        handlers={{
          'reload-models': actions.reloadModels,
          'retry-connection': actions.retryConnection,
          dismiss: actions.dismissNotice,
        }}
      />
      <AiChatInput
        id='editor-ai-chat-composer'
        resolveAttachmentPreview={meta.resolveAttachmentPreview}
        editorRef={composerRef}
        onAttachFiles={attachable ? actions.addPickedFiles : undefined}
        onDraftAttachmentsChange={actions.syncDraftAttachments}
        value={state.draft}
        onValueChange={actions.setDraft}
        descriptionId={
          state.notices.length > 0
            ? state.notices
                .map((notice) => aiNoticeDomId('agent-chat-notice', notice.id))
                .join(' ')
            : undefined
        }
        onSubmit={(text) => void actions.send(text)}
        action={state.running ? 'stop' : 'send'}
        onStop={actions.stop}
        cancelOnDoubleEscape={state.running}
        submitDisabled={state.sending || state.selectedModelId === ''}
        attachments={state.attachments}
        onAddAttachments={
          attachable
            ? () =>
                void actions.addAttachments((files) =>
                  composerRef.current?.insertAttachments(files),
                )
            : undefined
        }
        onRemoveAttachment={actions.removeAttachment}
        actionLeading={
          <div className='flex min-w-0 items-center gap-1'>
            <AiModelSelect
              value={state.selectedModelId}
              onChange={actions.selectModel}
              models={state.models}
              diagnostics={state.diagnostics}
              disabled={state.modelLocked}
            />
          </div>
        }
        surface='work-surface'
        placeholder='What do you want to create?'
        autoFocus
      />
    </>
  );
}

export const AgentChat = {
  Provider,
  Timeline,
  Turn,
  ToolCard,
  LookThumbnail,
  TurnActions,
  Composer,
};
