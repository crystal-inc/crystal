import type { AgentChatModeChange } from '@/features/agent/application/agentChatModeHistory';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import {
  createMarkdownReveal,
  type MarkdownReveal,
} from '@/shared/markdown/messageReveal';
import { AgentUserMessageText } from './AgentUserMessageText';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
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
import {
  StockImageWireSchema,
  type AgentPhotoAttribution,
} from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { ChevronDown, Eye, Replace } from '@repo/ui-kit/icons';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  AGENT_LOOK_IMAGE_ALT,
  AGENT_IMAGE_TOOLS,
  AGENT_SUBAGENTS_LIST_LABEL,
  AGENT_TURN_ACTION_LABELS,
  AGENT_ZOOM_FRAME_LABEL,
  AI_NOTICE_ACTION_LABELS,
  agentToolGroupLabel,
  PROJECT_ACTIVITY_LABEL,
} from '@/features/ai-agent/domain/aiNotices';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import {
  isProjectToolDetail,
  type AgentChatItemView,
  type AgentChatMeta,
  type AgentChatTurnView,
  type AgentChatValue,
} from '@/features/agent/domain/agentChatView';
import {
  AiChatInput,
  AiNotices,
  aiNoticesDescriptionId,
} from '@/features/editor/ui/ai';
import type { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { AgentChatAttachmentMenu } from './AgentChatAttachmentMenu';
import { AgentChatProjects } from './AgentChatProjects';
import {
  AgentChatComponent,
  type ChatComponentArtifact,
} from './AgentChatComponent';
import { AgentChatMessage } from './AgentChatArtifacts';
import {
  AgentChatMarker as Marker,
  AgentChatToolRow,
} from './AgentChatToolRow';
import { ExternalBrowserLink } from '@/shared/components/ExternalBrowserLink';
import { AgentChatWork } from './AgentChatWork';
import { AgentModelSwitchDialog } from './AgentModelSwitchDialog';
import { modelSwitchNeedsHandoff } from '@/features/agent/domain/modelSwitchNeedsHandoff';
import { AgentChatActivity } from './AgentChatActivity';
import { AgentChatToolGroup, ImageSearchLabel } from './AgentChatToolGroup';
import {
  useAgentToolLabelHold,
  type AgentToolStatus,
} from './useAgentToolLabelHold';
import {
  buildAgentActivityView,
  type AgentActivityView,
} from '@/features/agent/domain/agentActivityView';
import {
  findAgentChatItem,
  groupConsecutiveAgentTools,
  type AgentChatBlock,
  type AgentChatToolGroup as AgentChatToolGroupView,
  type AgentChatActivityBlock,
} from '@/features/agent/domain/agentChatBlocks';
import './AgentChat.css';
import { useOpenSettingsIfRouted } from '@/features/settings/useOpenSettings';

/** Layout for an agent session; data and behavior come through the provider. */
export interface AgentChatContextValue extends Omit<AgentChatValue, 'meta'> {
  readonly meta: AgentChatMeta & {
    resolveAttachmentPreview?: ResolveAttachmentPreview;
    modeChanges?: readonly AgentChatModeChange[];
    renderFileMention?(
      mention: import('@repo/api-contracts').AgentFileMention,
      localFiles: readonly import('@repo/api-contracts').AgentLocalFile[],
    ): ReactNode;
    renderFile?(
      reference: Readonly<{ path: string; deviceId?: string }>,
      alt?: string,
    ): ReactNode;
    renderLookImage(assetRef: string, alt?: string): ReactNode;
    renderComponent?(artifact: ChatComponentArtifact): ReactNode;
    projects?: ReturnType<typeof useWorkspaceProjects>;
    onConnectProject?(): void;
    renderImageInspection?(
      sources: readonly AgentInspectionImage[],
      render: (preview: ReactNode, loading?: boolean) => ReactNode,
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

const TIMELINE_FADE_MASK = edgeFadeMask('to bottom', '0px', '24px');

function modeChangesByTurn(
  changes: readonly AgentChatModeChange[] | undefined,
  turns: AgentChatContextValue['state']['turns'],
) {
  const grouped = new Map<string | null, AgentChatModeChange[]>();
  if (!changes?.length) return grouped;
  const turnIds = new Set(turns.map((turn) => turn.turnId));
  for (const change of changes) {
    // A switch can happen before replay finishes. Its time still places it
    // between the existing requests once their history becomes available.
    const anchor =
      change.afterTurnId && turnIds.has(change.afterTurnId)
        ? change.afterTurnId
        : (turns.findLast(
            (turn) =>
              (turn.queuedAtMs ?? turn.timing?.startedAtMs ?? Infinity) <=
              change.createdAtMs,
          )?.turnId ?? null);
    const group = grouped.get(anchor) ?? [];
    group.push(change);
    grouped.set(anchor, group);
  }
  return grouped;
}

function ModeChangeRow({ change }: { change: AgentChatModeChange }) {
  return (
    <AgentChatToolRow
      label={
        change.mode === 'code' ? 'Entering Code mode' : 'Entering Design mode'
      }
      active={false}
      current={false}
      presentation='flat'
    />
  );
}

function Timeline() {
  const { state, meta } = useAgentChatContext();
  const [history, setHistory] = useState(() => ({
    sessionId: meta.sessionId,
    ready: !state.loading,
    ids: new Set(state.turns.map((turn) => turn.turnId)),
  }));
  if (
    history.sessionId !== meta.sessionId ||
    (!history.ready && !state.loading)
  )
    setHistory({
      sessionId: meta.sessionId,
      ready: !state.loading,
      ids: new Set(state.turns.map((turn) => turn.turnId)),
    });
  const modeChanges = useMemo(
    () =>
      modeChangesByTurn(state.loading ? undefined : meta.modeChanges, state.turns),
    [meta.modeChanges, state.loading, state.turns],
  );
  const leadingModeChanges = modeChanges.get(null);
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
      style={{
        maskImage: TIMELINE_FADE_MASK,
        WebkitMaskImage: TIMELINE_FADE_MASK,
      }}
      className='min-h-0 flex-1 overflow-y-auto overscroll-contain select-text selection:bg-foreground/15 selection:text-foreground'
    >
      <ol
        ref={listRef}
        role='log'
        aria-label='Agent conversation'
        {...REPLAY_PRIVATE}
        aria-live='polite'
        className='flex flex-col gap-7 pl-[18px] pr-3 pb-6 pt-7'
      >
        {leadingModeChanges ? (
          <li className='flex min-w-0 flex-col gap-1.5'>
            {leadingModeChanges.map((change) => (
              <ModeChangeRow key={change.id} change={change} />
            ))}
          </li>
        ) : null}
        {state.turns.map((turn) => (
          <li key={turn.turnId}>
            <Turn
              turn={turn}
              initialSnapshot={!history.ready || history.ids.has(turn.turnId)}
              modeChanges={modeChanges.get(turn.turnId)}
            />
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

const MessageReveals = createContext<Map<string, MarkdownReveal> | null>(null);

function messageReveals(
  items: readonly AgentChatItemView[],
  initialSnapshot: boolean,
  previous = new Map<string, MarkdownReveal>(),
) {
  const reveals = new Map<string, MarkdownReveal>();
  const collect = (items: readonly AgentChatItemView[]) => {
    for (const item of items) {
      if (item.kind === 'text')
        reveals.set(
          item.key,
          previous.get(item.key) ?? createMarkdownReveal(initialSnapshot),
        );
      if (item.kind === 'child') collect(item.items);
      if (item.kind === 'tool') collect(item.subagents);
    }
  };
  collect(items);
  return reveals;
}

function Turn({
  turn,
  initialSnapshot = true,
  modeChanges,
}: {
  turn: AgentChatTurnView;
  initialSnapshot?: boolean;
  modeChanges?: readonly AgentChatModeChange[];
}) {
  const { state } = useAgentChatContext();
  const [messages, setMessages] = useState(() => ({
    items: turn.items,
    reveals: messageReveals(turn.items, initialSnapshot),
  }));
  if (messages.items !== turn.items)
    setMessages({
      items: turn.items,
      reveals: messageReveals(turn.items, false, messages.reveals),
    });
  const reveals = messages.reveals;
  const activity = useMemo(() => buildAgentActivityView(turn), [turn]);
  const running = turn.phase === 'running' || turn.phase === 'queued';
  const showRunning = running && !state.connectionLost;
  const blocks = useMemo(
    () => groupConsecutiveAgentTools(activity.work),
    [activity.work],
  );
  const currentInStandaloneTool = activity.work.some(
    (block) =>
      block.kind === 'tool' &&
      block.key === activity.current?.key &&
      block.status === 'running',
  );
  const heldLabel = useAgentToolLabelHold(
    showRunning ? currentToolStatus(activity, blocks) : null,
    showRunning,
  );
  const currentKey = heldLabel === null ? activity.current?.key : undefined;
  const currentInBlock =
    (activity.current !== null || heldLabel !== null) &&
    activity.liveWorkKey !== null;
  const separateLabel =
    !currentInBlock &&
    (heldLabel ?? (!currentInStandaloneTool && activity.current?.label));
  return (
    <MessageReveals value={reveals}>
      <article
        data-agent-turn={turn.turnId}
        className='flex flex-col gap-[18px]'
      >
        {turn.userText !== null ? (
          <UserMessage
            text={turn.userText}
            attachmentCount={turn.attachmentCount}
            localFiles={turn.localFiles}
            fileMentions={turn.fileMentions}
          />
        ) : null}
        <div className='flex min-w-0 flex-col gap-1.5 empty:hidden'>
          <AgentChatWork
            hasWork={activity.work.length > 0}
            phase={turn.phase}
            timing={turn.timing}
            recovering={turn.recovering}
            connectionLost={state.connectionLost}
          >
            {blocks.map((block) =>
              block.kind === 'tool-group' ? (
                <ToolGroup
                  key={block.key}
                  group={block}
                  showRunning={showRunning}
                  currentKey={currentKey}
                />
              ) : block.kind === 'activity-group' ? (
                <WorkBlock
                  key={block.key}
                  block={block}
                  running={showRunning}
                  currentKey={currentKey}
                  heldLabel={
                    block.key === activity.liveWorkKey ? heldLabel : null
                  }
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
                  showRunning={
                    showRunning &&
                    (heldLabel === null || block.kind !== 'activity')
                  }
                  currentKey={currentKey}
                />
              ),
            )}
            {separateLabel ? (
              <AgentChatActivity label={separateLabel} active={showRunning} />
            ) : null}
          </AgentChatWork>
          {turn.outcome ? (
            <p
              role={turn.outcome.severity === 'error' ? 'alert' : undefined}
              className='min-w-0 text-title leading-6 text-foreground'
            >
              <TextWithLinks
                text={turn.outcome.message}
                external={turn.outcome.severity === 'error'}
              />
            </p>
          ) : null}
          {activity.finalMessage ? (
            <Item item={activity.finalMessage} showRunning={false} />
          ) : null}
          {activity.components.map((item) => (
            <Item key={item.key} item={item} showRunning={false} />
          ))}
          <TurnActions turn={turn} />
          {turn.pendingMessages?.map((item) => (
            <Item key={item.key} item={item} showRunning={false} />
          ))}
          {modeChanges?.map((change) => (
            <ModeChangeRow key={change.id} change={change} />
          ))}
        </div>
      </article>
    </MessageReveals>
  );
}

function currentToolStatus(
  activity: AgentActivityView,
  blocks: readonly (AgentChatBlock | AgentChatToolGroupView)[],
): AgentToolStatus | null {
  const current = activity.current;
  if (!current) return null;
  const liveBlock = blocks.find((block) => block.key === activity.liveWorkKey);
  const grouped =
    liveBlock?.kind === 'activity-group'
      ? groupConsecutiveAgentTools(liveBlock.items)
      : blocks;
  for (const block of grouped) {
    if (
      block.kind === 'tool-group' &&
      (liveBlock?.kind !== 'activity-group' || grouped.length === 1) &&
      block.items.some(
        (item) => item.key === current.key && item.status === 'running',
      )
    )
      return {
        key: current.key,
        label: agentToolGroupLabel({
          name: block.items[0]!.name,
          status: 'running',
        }),
        completed: false,
      };
    if (block.kind === 'tool' && block.key === current.key) {
      if (liveBlock?.kind !== 'activity-group' && block.status === 'running')
        return {
          key: block.key,
          label: activityLabel(block),
          completed: false,
        };
      if (current.label === block.label)
        return {
          key: block.key,
          label: current.label,
          completed: block.status === 'completed',
        };
    }
  }
  if (liveBlock?.kind !== 'activity-group') return null;
  const item = findAgentChatItem(liveBlock.items, current.key);
  return item?.kind === 'tool' && item.label === current.label
    ? {
        key: item.key,
        label: current.label,
        completed: item.status === 'completed',
      }
    : null;
}

function ScopeItems({
  items,
  showRunning,
  currentKey,
}: {
  items: readonly AgentChatItemView[];
  showRunning: boolean;
  currentKey?: string;
}) {
  return groupConsecutiveAgentTools(
    items.filter((item) => item.kind !== 'ui'),
  ).map((item) =>
    item.kind === 'tool-group' ? (
      <ToolGroup
        key={item.key}
        group={item}
        showRunning={showRunning}
        currentKey={currentKey}
        timeline
      />
    ) : (
      <Item
        key={item.key}
        item={item}
        showRunning={showRunning}
        currentKey={currentKey}
        timeline
      />
    ),
  );
}

function ToolGroup({
  group,
  showRunning,
  currentKey,
  timeline = false,
}: {
  group: AgentChatToolGroupView;
  showRunning: boolean;
  currentKey?: string;
  timeline?: boolean;
}) {
  const { resolveArtifact } = useAgentChatContext();
  const current = currentKey
    ? findAgentChatItem(group.items, currentKey)
    : undefined;
  const active =
    showRunning &&
    ((current?.kind === 'tool' && current.status === 'running') ||
      (current?.kind === 'child' && !current.done));
  const hasContent =
    group.items[0]!.name !== 'search_images' ||
    group.items.some(
      (item) =>
        !!item.detail?.trim() ||
        photoCredits(item).length > 0 ||
        resolveInspectionImages(item.lookAssetRefs, resolveArtifact).length > 0,
    );
  return (
    <AgentChatToolGroup
      group={group}
      active={active}
      showRunning={showRunning}
      timeline={timeline}
    >
      {hasContent
        ? group.items.map((item) => (
            <Item
              key={item.key}
              item={item}
              showRunning={showRunning}
              currentKey={currentKey}
              timeline
            />
          ))
        : null}
    </AgentChatToolGroup>
  );
}

function WorkBlock({
  block,
  running,
  current,
  currentKey,
  heldLabel,
}: {
  block: AgentChatActivityBlock;
  running: boolean;
  currentKey?: string;
  current: AgentActivityView['current'];
  heldLabel: string | null;
}) {
  const grouped = groupConsecutiveAgentTools(block.items);
  const onlyItem = grouped.length === 1 ? grouped[0] : undefined;
  if (onlyItem?.kind === 'tool' && !isProjectToolDetail(onlyItem)) {
    const isCurrent = heldLabel
      ? heldLabel === activityLabel(onlyItem)
      : current?.key === onlyItem.key && current.label === onlyItem.label;
    const liveLabel = heldLabel ?? current?.label;
    return (
      <>
        <ToolCard
          key={onlyItem.detailSeverity ?? 'info'}
          item={onlyItem}
          showRunning={running}
          currentKey={isCurrent ? onlyItem.key : undefined}
          inlineDetails
        />
        {liveLabel && !isCurrent ? (
          <AgentChatActivity label={liveLabel} active={running} />
        ) : null}
      </>
    );
  }
  if (onlyItem?.kind === 'tool-group') {
    const liveLabel =
      heldLabel ??
      (current && !findAgentChatItem(block.items, current.key)
        ? current.label
        : null);
    return (
      <>
        <ToolGroup
          group={onlyItem}
          showRunning={running}
          currentKey={currentKey}
        />
        {liveLabel ? (
          <AgentChatActivity label={liveLabel} active={running} />
        ) : null}
      </>
    );
  }
  const last = block.items.findLast(
    (item) => item.kind !== 'tool' || !isProjectToolDetail(item),
  );
  const label = last
    ? last.kind === 'notice'
      ? last.notice.message
      : activityLabel(last)
    : PROJECT_ACTIVITY_LABEL;
  const liveLabel =
    heldLabel ??
    (current && findAgentChatItem(block.items, current.key)
      ? current.label
      : 'Thinking…');
  return (
    <div className='min-w-0'>
      <AgentChatActivity
        name='Work between messages'
        label={current || heldLabel ? liveLabel : label}
        active={current !== null || heldLabel !== null}
      >
        <ScopeItems
          items={block.items}
          showRunning={running}
          currentKey={currentKey}
        />
      </AgentChatActivity>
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

function activityLabel(
  {
    label,
    status,
    statusLabel,
  }: Pick<
    Extract<AgentChatItemView, { kind: 'tool' | 'child' }>,
    'label' | 'status' | 'statusLabel'
  >,
  timeline = false,
): string {
  return statusLabel && (timeline || status !== 'failed')
    ? `${label} (${statusLabel})`
    : label;
}

function Item({
  item,
  showRunning = true,
  currentKey,
  timeline = false,
}: {
  item: AgentChatItemView;
  currentKey?: string;
  timeline?: boolean;
  showRunning?: boolean;
}) {
  const reveals = use(MessageReveals);
  const { meta, resolveArtifact } = useAgentChatContext();
  switch (item.kind) {
    case 'activity':
      return (
        <AgentChatActivity
          label={item.label}
          active={showRunning && item.status === 'running'}
          timeline={timeline}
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
    case 'text': {
      const reveal = reveals?.get(item.key);
      return (
        <div className='min-w-0 text-title leading-6 text-foreground'>
          <AgentChatMessage
            content={item.text}
            streaming={item.streaming}
            reveal={reveal}
            artifactSeq={item.artifactSeq}
            fileDeviceId={item.fileDeviceId}
            resolveArtifact={resolveArtifact}
            renderImage={meta.renderLookImage}
            renderFile={meta.renderFile}
          />
        </div>
      );
    }
    case 'ui':
      return (
        meta.renderComponent?.(item.artifact) ?? (
          <AgentChatComponent artifact={item.artifact} />
        )
      );
    case 'tool':
      return (
        <ToolCard
          key={item.detailSeverity ?? 'info'}
          item={item}
          showRunning={showRunning}
          currentKey={currentKey}
          timeline={timeline}
        />
      );
    case 'notice':
      return (
        <div className={timeline ? 'relative pl-7' : 'min-w-0'}>
          {timeline ? <Marker /> : null}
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
          timeline={timeline}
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
  timeline = false,
}: {
  item: Extract<AgentChatItemView, { kind: 'child' }>;
  currentKey?: string;
  timeline?: boolean;
  showRunning?: boolean;
}) {
  const { actions } = useAgentChatContext();
  const label = activityLabel(item, timeline);
  return (
    <details
      aria-label={label}
      className={`relative min-w-0 text-title text-app-label-muted ${timeline ? 'pl-7 leading-5' : 'leading-6'}`}
    >
      <summary
        className={`relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] pr-2 focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden ${timeline ? 'py-0.5 hover:bg-app-control-hover' : 'w-fit max-w-full'}`}
      >
        {timeline ? <Marker active={showRunning && !item.done} inset /> : null}
        <span
          className={`min-w-0 truncate ${showRunning && !item.done && item.key === currentKey ? 'agent-chat-current-label' : ''}`}
        >
          {label}
        </span>
        <ChevronDown
          aria-hidden='true'
          size={12}
          className={timeline ? 'ml-auto shrink-0' : 'shrink-0'}
        />
      </summary>
      <div className='mt-2 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
        {!timeline && item.status === 'failed' && item.statusLabel ? (
          <p>
            <TextWithLinks text={item.statusLabel} external />
          </p>
        ) : null}
        {item.brief ? (
          <p className='text-label text-foreground-secondary'>
            <TextWithLinks text={item.brief} />
          </p>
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
          <ScopeItems
            items={item.items}
            showRunning={showRunning}
            currentKey={currentKey}
          />
        </div>
      </div>
    </details>
  );
}

function stockPhotoSource(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      return null;
    if (
      (url.hostname === 'pexels.com' || url.hostname === 'www.pexels.com') &&
      url.pathname.startsWith('/photo/')
    ) {
      return { url: url.href, provider: 'pexels' as const };
    }
    if (
      url.hostname === 'commons.wikimedia.org' &&
      url.pathname.startsWith('/wiki/File:')
    ) {
      return { url: url.href, provider: 'commons' as const };
    }
  } catch {
    return null;
  }
  return null;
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
  currentKey,
  timeline = false,
  inlineDetails = false,
}: {
  item: Extract<AgentChatItemView, { kind: 'tool' }>;
  currentKey?: string;
  timeline?: boolean;
  showRunning?: boolean;
  inlineDetails?: boolean;
}) {
  const { meta, resolveArtifact } = useAgentChatContext();
  const [open, setOpen] = useState(
    item.detailSeverity !== undefined && (timeline || item.status !== 'failed'),
  );
  // Failed tools appear only in an ended turn's history, so the failure is named in place.
  const label = activityLabel(item, timeline || item.status === 'failed');
  const detail = item.detail?.trim() ? (
    <InlineNotice
      severity={item.detailSeverity ?? 'info'}
      appearance={item.detailSeverity ? 'surface' : 'plain'}
    >
      <TextWithLinks
        text={item.detail}
        external={item.detailSeverity === 'error' || item.status === 'failed'}
      />
    </InlineNotice>
  ) : null;
  const sources = resolveInspectionImages(item.lookAssetRefs, resolveArtifact);
  const credits = item.name === 'search_images' ? photoCredits(item) : [];
  const render = (preview: ReactNode, loading = false) => {
    if (item.name === 'search_images') {
      const searchLabel =
        credits.length > 0 &&
        credits.every((photo) => photo.provider === 'commons')
          ? label.replace(/ on Pexels/, ' on Wikimedia Commons')
          : label;
      return (
        <AgentChatActivity
          name={searchLabel}
          label={searchLabel}
          labelContent={<ImageSearchLabel label={searchLabel} />}
          active={
            showRunning && item.status === 'running' && item.key === currentKey
          }
          content='preview'
          timeline={timeline}
        >
          {preview || credits.length > 0 || detail ? (
            <>
              {preview}
              <PhotoCredits
                credits={credits}
                showThumbnails={!preview && !loading}
              />
              {detail}
            </>
          ) : null}
        </AgentChatActivity>
      );
    }
    const imageInspection =
      AGENT_IMAGE_TOOLS.includes(item.name) || item.lookAssetRefs.length > 0;
    if (AGENT_IMAGE_TOOLS.includes(item.name)) {
      const failure = item.status === 'failed' ? detail : null;
      return (
        <AgentChatActivity
          name={label}
          label={label}
          active={
            showRunning && item.status === 'running' && item.key === currentKey
          }
          content='preview'
          timeline={timeline}
        >
          {preview || failure ? (
            <>
              {preview}
              {failure}
            </>
          ) : null}
        </AgentChatActivity>
      );
    }
    // Changed layers are shown once, for the whole turn (`TurnActions`).
    const expandable =
      Boolean(preview || (item.status === 'failed' && detail)) ||
      (!imageInspection && Boolean(detail));
    const details = expandable ? (
      <div className='mt-2 flex flex-col gap-2 text-label leading-5 text-foreground-secondary'>
        {open || inlineDetails ? preview : null}
        {detail}
      </div>
    ) : null;
    return (
      <div className={timeline ? 'relative min-w-0 pl-7' : 'min-w-0'}>
        <AgentChatToolRow
          label={label}
          presentation={timeline ? 'timeline' : 'flat'}
          announceCurrent={!timeline}
          active={showRunning && item.status === 'running'}
          current={
            showRunning &&
            item.key === currentKey &&
            (item.status === 'running' || inlineDetails)
          }
          open={open}
          onOpenChange={setOpen}
        >
          {inlineDetails ? null : details}
        </AgentChatToolRow>
        {inlineDetails ? details : null}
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
                  timeline
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  };
  if (meta.renderImageInspection && sources.length)
    return meta.renderImageInspection(sources, render);
  return render(sources.length ? <InspectionImages sources={sources} /> : null);
}

function photoCredits(item: Extract<AgentChatItemView, { kind: 'tool' }>) {
  // The single `photoAttribution` predates thumbnails; read both as the list's
  // attribution, whose thumbnail is optional.
  const photos: readonly Readonly<AgentPhotoAttribution>[] = item
    .photoAttributions?.length
    ? item.photoAttributions
    : item.photoAttribution
      ? [item.photoAttribution]
      : [];
  return photos.flatMap((photo) => {
    const source = stockPhotoSource(photo.pageUrl);
    return source ? [{ ...photo, ...source }] : [];
  });
}

function PhotoCredits({
  credits,
  showThumbnails,
}: {
  credits: ReturnType<typeof photoCredits>;
  showThumbnails: boolean;
}) {
  if (credits.length === 0) return null;
  return (
    <>
      <ol className='list-decimal space-y-1 pl-5 text-label leading-5 text-foreground-secondary'>
        {credits.map(({ url, provider, credit, thumbnailUrl }, index) => {
          const thumbnail =
            provider === 'pexels' && showThumbnails && thumbnailUrl
              ? StockImageWireSchema.shape.thumbnailUrl.safeParse(thumbnailUrl)
              : null;
          return (
            <li key={url + ':' + index}>
              <ExternalBrowserLink
                href={url}
                className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
              >
                by {credit.replace(/^Photo by /, '').replace(/ on Pexels$/, '')}
              </ExternalBrowserLink>
              {thumbnail?.success ? (
                <PexelsThumbnail
                  key={thumbnail.data}
                  src={thumbnail.data}
                  alt={'Pexels result ' + (index + 1)}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
      {credits.some((photo) => photo.provider === 'pexels') ? (
        <p className='text-label leading-5 text-app-label-muted'>
          Free for commercial use ·{' '}
          <ExternalBrowserLink
            href='https://www.pexels.com/license/'
            className='underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
          >
            Pexels License
          </ExternalBrowserLink>
        </p>
      ) : null}
    </>
  );
}

function PexelsThumbnail({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={src}
      alt={alt}
      loading='lazy'
      decoding='async'
      referrerPolicy='no-referrer'
      className='mt-1 block h-20 w-28 rounded-[8px] object-cover'
      onError={() => setFailed(true)}
    />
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
  // What a finished turn built, selected and framed on the canvas in one go.
  const changedIds = turn.changedIds ?? [];
  const showChanges =
    changedIds.length > 0 &&
    turn.phase !== 'running' &&
    turn.phase !== 'queued';
  if (!retry && !showChanges) return null;
  return (
    <div className='flex flex-wrap items-center gap-x-4 gap-y-1'>
      {showChanges ? (
        <button
          type='button'
          className={TURN_ACTION_CLASS}
          onClick={() => actions.selectLayers(changedIds)}
        >
          <Eye aria-hidden='true' size={13} strokeWidth={1.7} />
          {AGENT_TURN_ACTION_LABELS.showChanges}
        </button>
      ) : null}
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
    </div>
  );
}

function Composer() {
  const openAgentSettings = useOpenSettingsIfRouted('agents');
  const { state, actions, meta, composerRef } = useAgentChatContext();
  const [pendingModel, setPendingModel] = useState<{
    sessionId: string;
    from: string;
    to: string;
    previousSelection: string;
  } | null>(null);
  const sessionModelId = meta.sessionModelId ?? state.selectedModelId;
  const modelChange =
    !state.modelLocked &&
    pendingModel?.sessionId === meta.sessionId &&
    pendingModel.from === sessionModelId &&
    pendingModel.previousSelection === state.selectedModelId
      ? pendingModel
      : null;
  const attachable = state.attachmentsAvailable !== false;
  const projects = meta.projects;
  const addFiles = () =>
    void actions.addAttachments((files) =>
      composerRef.current?.insertAttachments(files),
    );
  return (
    <>
      {modelChange ? (
        <AgentModelSwitchDialog
          from={modelChange.from}
          to={modelChange.to}
          models={state.models}
          onClose={() => setPendingModel(null)}
          onConfirm={() => {
            setPendingModel(null);
            actions.selectModel(modelChange.to);
          }}
        />
      ) : null}
      <AiNotices
        scope='agent-chat-notice'
        className='mb-3'
        notices={state.notices}
        handlers={{
          'reload-models': actions.reloadModels,
          'set-up-agents': openAgentSettings,
          'retry-connection': actions.retryConnection,
          dismiss: actions.dismissNotice,
        }}
      />
      <AgentChatProjects
        projects={projects?.projects ?? []}
        importing={projects?.importing ?? []}
        pending={projects?.pending ?? false}
        error={projects?.error ?? null}
        onConnect={meta.onConnectProject}
        onSelect={(id) => {
          void projects?.selectMain(id).catch(() => undefined);
        }}
        onRemove={(id) => {
          void projects?.detach(id).catch(() => undefined);
        }}
      />
      <AiChatInput
        id='editor-ai-chat-composer'
        resolveAttachmentPreview={meta.resolveAttachmentPreview}
        editorRef={composerRef}
        canvasReferenceState={meta.canvasReferenceState}
        onAttachFiles={attachable ? actions.addPickedFiles : undefined}
        onDraftAttachmentsChange={actions.syncDraftAttachments}
        value={state.draft}
        onValueChange={actions.setDraft}
        onRecallPrompt={actions.recallPrompt}
        descriptionId={aiNoticesDescriptionId(
          'agent-chat-notice',
          state.notices,
        )}
        onSubmit={(text) => void actions.send(text)}
        action={state.paused ? 'resume' : state.running ? 'stop' : 'send'}
        onStop={actions.stop}
        onResume={
          state.sending || state.modelLocked ? undefined : actions.resume
        }
        cancelOnDoubleEscape={state.running}
        submitDisabled={
          state.sending ||
          state.selectedModelId === '' ||
          (state.paused && state.modelLocked)
        }
        attachments={state.attachments}
        attachmentActions={
          <AgentChatAttachmentMenu
            onFiles={attachable ? () => addFiles() : undefined}
            onProject={meta.onConnectProject}
          />
        }
        onRemoveAttachment={actions.removeAttachment}
        actionLeading={
          <div className='flex min-w-0 items-center gap-1'>
            <AiModelSelect
              value={state.selectedModelId}
              onChange={(to) => {
                if (to === state.selectedModelId) return;
                const hasHistory =
                  meta.hasConversationHistory ?? state.turns.length > 0;
                if (
                  meta.sessionId &&
                  hasHistory &&
                  modelSwitchNeedsHandoff(sessionModelId, to)
                ) {
                  setPendingModel({
                    sessionId: meta.sessionId,
                    from: sessionModelId,
                    to,
                    previousSelection: state.selectedModelId,
                  });
                } else {
                  setPendingModel(null);
                  actions.selectModel(to);
                }
              }}
              models={state.models}
              allowedModelIds={state.allowedModelIds}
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
