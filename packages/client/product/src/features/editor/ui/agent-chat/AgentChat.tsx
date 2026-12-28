import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import {
  createMarkdownReveal,
  type MarkdownReveal,
} from '@/shared/markdown/messageReveal';
import { AgentUserMessageText } from './AgentUserMessageText';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { FilePreview } from '@/shared/file-preview/FilePreview';
import {
  resolveInspectionImages,
  type AgentInspectionImage,
} from '@/features/agent/domain/agentArtifacts';
import {
  createContext,
  memo,
  use,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  parseAgentRequestToolName,
  StockImageWireSchema,
  USER_MCP_TOOL_NAME,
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
} from '@/features/ai-agent/domain/aiNotices';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import type {
  AgentChatItemView,
  AgentChatTurnView,
} from '@/features/agent/domain/agentChatView';
import {
  AiChatInput,
  AiNotices,
  aiNoticesDescriptionId,
} from '@/features/editor/ui/ai';
import { AgentChatAttachmentMenu } from './AgentChatAttachmentMenu';
import { AgentChatProvider, useAgentChatContext } from './AgentChatContext';
import { AgentChatProjects } from './AgentChatProjects';
import { AgentChatComponent } from './AgentChatComponent';
import { AgentChatRequestCard } from './cards/AgentChatRequestCard';
import { AgentChatMessage } from './AgentChatArtifacts';
import {
  AgentChatMarker as Marker,
  AgentChatToolRow,
} from './AgentChatToolRow';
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
import { cn } from '@repo/ui-kit/utils/cn';
import {
  CHAT_BOX_PADDING,
  CHAT_SCROLLBAR_WIDTH,
  CHAT_TEXT_INSET,
} from './chatMetrics';
import './AgentChat.css';

const TIMELINE_FADE_MASK = edgeFadeMask('to bottom', '0px', '24px');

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
      // The scrollbar's width is always taken, so the texts end on one line however short the
      // conversation: WebKit keeps it for `scroll` and ignores the gutter, Chromium the reverse
      // where its scrollbars lie over the page.
      className='min-h-0 flex-1 overflow-y-scroll overscroll-contain [scrollbar-gutter:stable] select-text selection:bg-foreground/15 selection:text-foreground'
    >
      <ol
        ref={listRef}
        role='log'
        aria-label='Agent conversation'
        {...REPLAY_PRIVATE}
        aria-live='polite'
        className='flex flex-col gap-8 pt-5 pb-6'
        style={{
          paddingLeft: CHAT_TEXT_INSET,
          paddingRight: CHAT_TEXT_INSET - CHAT_SCROLLBAR_WIDTH,
        }}
      >
        {state.turns.map((turn) => (
          <li key={turn.turnId}>
            <Turn
              turn={turn}
              initialSnapshot={!history.ready || history.ids.has(turn.turnId)}
            />
          </li>
        ))}
        {state.loading ? (
          <li
            role='status'
            className='text-label leading-5 text-app-label-muted'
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

type MessageReveal = { reveal: MarkdownReveal; restored: boolean };
const MessageReveals = createContext<Map<string, MessageReveal> | null>(null);

function messageReveals(
  items: readonly AgentChatItemView[],
  initialSnapshot: boolean,
  previous = new Map<string, MessageReveal>(),
) {
  const reveals = new Map<string, MessageReveal>();
  const collect = (items: readonly AgentChatItemView[]) => {
    for (const item of items) {
      if (item.kind === 'text') {
        const prior = previous.get(item.key);
        reveals.set(item.key, {
          reveal: prior?.reveal ?? createMarkdownReveal(initialSnapshot),
          restored: !item.streaming && (prior?.restored ?? initialSnapshot),
        });
      }
      if (item.kind === 'child') collect(item.items);
      if (item.kind === 'tool') collect(item.subagents);
    }
  };
  collect(items);
  return reveals;
}

type TurnProps = {
  turn: AgentChatTurnView;
  initialSnapshot?: boolean;
};

function Turn(props: TurnProps) {
  const { state } = useAgentChatContext();
  return <TurnContent {...props} connectionLost={state.connectionLost} />;
}

// The timeline preserves unchanged turn views. Keep action and image consumers
// subscribed to the live context below this boundary.
const TurnContent = memo(function TurnContent({
  turn,
  initialSnapshot = true,
  connectionLost,
}: TurnProps & { connectionLost?: boolean }) {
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
  const showRunning = running && !connectionLost;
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
  const currentRequestKey = activity.work.find(
    (block) => block.kind === 'request' && block.key === activity.current?.key,
  )?.key;
  const heldLabel = useAgentToolLabelHold(
    showRunning && !currentRequestKey
      ? currentToolStatus(activity, blocks)
      : null,
    showRunning && !currentRequestKey,
  );
  const currentKey = heldLabel === null ? activity.current?.key : undefined;
  const currentInBlock =
    (activity.current !== null || heldLabel !== null) &&
    activity.liveWorkKey !== null;
  const separateLabel =
    !currentRequestKey &&
    !currentInBlock &&
    (heldLabel ?? (!currentInStandaloneTool && activity.current?.label));
  return (
    <MessageReveals value={reveals}>
      <article data-agent-turn={turn.turnId} className='flex flex-col gap-4'>
        {turn.userText !== null ? (
          <UserMessage
            text={turn.userText}
            attachmentCount={turn.attachmentCount}
            localFiles={turn.localFiles}
            fileMentions={turn.fileMentions}
          />
        ) : null}
        <div className='flex min-w-0 flex-col gap-2 empty:hidden'>
          <AgentChatWork
            hasWork={activity.work.length > 0}
            phase={turn.phase}
            timing={turn.timing}
            recovering={turn.recovering}
            connectionLost={connectionLost}
          >
            {blocks.map((block) =>
              block.kind === 'request' ? (
                <div key={block.key} className='flex min-w-0 flex-col gap-4'>
                  <Item item={block} />
                  {block.key === currentRequestKey && activity.current ? (
                    <AgentChatActivity
                      label={activity.current.label}
                      active={showRunning}
                    />
                  ) : null}
                </div>
              ) : block.kind === 'tool-group' ? (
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
              className={cn(
                'min-w-0 leading-5',
                turn.outcome.severity === 'error'
                  ? 'text-body text-[var(--chat-text)]'
                  : 'text-label text-app-label-muted',
              )}
            >
              <TextWithLinks text={turn.outcome.message} />
            </p>
          ) : null}
          {activity.finalMessage ? (
            <Item item={activity.finalMessage} showRunning={false} />
          ) : null}
          {activity.components.map((item) => (
            <Item key={item.key} item={item} showRunning={false} />
          ))}
          <TurnActions turn={turn} />
          {turn.pendingMessages?.length ? (
            <QueuedMessages items={turn.pendingMessages} />
          ) : null}
        </div>
      </article>
    </MessageReveals>
  );
});

/** Messages the running turn has not taken in yet; Send now asks it to take them at once. */
function QueuedMessages({ items }: { items: readonly AgentChatItemView[] }) {
  const { state, actions } = useAgentChatContext();
  return (
    <div className='flex min-w-0 flex-col gap-1.5'>
      {items.map((item) => (
        <Item key={item.key} item={item} showRunning={false} />
      ))}
      <div className='ml-auto flex items-center gap-3 text-label leading-5 text-foreground-secondary'>
        <span>Queued</span>
        {state.canSendNow && actions.sendNow ? (
          <button
            type='button'
            className='cursor-pointer rounded-[6px] text-label leading-5 text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
            title='Send now (Enter in the empty message box)'
            onClick={actions.sendNow}
          >
            Send now
          </button>
        ) : null}
      </div>
    </div>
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
  if (onlyItem?.kind === 'tool') {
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
  const last = block.items.at(-1)!;
  const label =
    last.kind === 'notice' ? last.notice.message : activityLabel(last);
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
    <div
      className='ml-auto flex min-w-0 max-w-[88%] flex-col gap-1.5 rounded-[10px] bg-[var(--app-well-bg)] py-2 text-body leading-5 text-foreground'
      style={{ paddingInline: CHAT_BOX_PADDING }}
    >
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
      const message = reveals?.get(item.key);
      return (
        <div className='agent-chat-message min-w-0'>
          <AgentChatMessage
            content={item.text}
            streaming={item.streaming}
            reveal={message?.reveal}
            restored={message?.restored}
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
    case 'request':
      return <AgentChatRequestCard key={item.requestId} item={item} />;
    case 'tool':
      return (
        <ToolCard
          key={item.detailSeverity ?? 'info'}
          item={item}
          showRunning={showRunning}
          currentKey={currentKey}
          timeline={timeline}
          inlineDetails={
            item.name === USER_MCP_TOOL_NAME ||
            parseAgentRequestToolName(item.name) !== null
          }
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
      className={`relative min-w-0 text-body leading-5 text-app-label-muted ${timeline ? 'pl-7' : ''}`}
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
      <div
        className={`mt-2 rounded-[12px] px-3 py-2 text-label leading-5 text-foreground-secondary ${FIELD_SURFACE_CLASS}`}
      >
        {!timeline && item.status === 'failed' && item.statusLabel ? (
          <p>
            <TextWithLinks text={item.statusLabel} />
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
  // A visible failed row names its outcome in place.
  const label = activityLabel(item, timeline || item.status === 'failed');
  const detail = item.detail?.trim() ? (
    <InlineNotice
      severity={item.detailSeverity ?? 'info'}
      appearance={item.detailSeverity ? 'surface' : 'plain'}
    >
      {item.name === USER_MCP_TOOL_NAME ? (
        <>
          <span className='block'>{item.detail}</span>
          {item.detailNote ? (
            <span className='block'>{item.detailNote}</span>
          ) : null}
        </>
      ) : (
        <TextWithLinks text={item.detail} />
      )}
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
              <a
                href={url}
                target='_blank'
                rel='noopener noreferrer'
                className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
              >
                by {credit.replace(/^Photo by /, '').replace(/ on Pexels$/, '')}
              </a>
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
          <a
            href='https://www.pexels.com/license/'
            target='_blank'
            rel='noopener noreferrer'
            className='underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
          >
            Pexels License
          </a>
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
  'flex w-fit cursor-pointer items-center gap-1.5 rounded-[8px] text-label leading-5 text-app-label-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground';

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
  const { state, actions, meta, composerRef } = useAgentChatContext();
  const [pendingModel, setPendingModel] = useState<{
    sessionId: string;
    from: string;
    to: string;
    previousSelection: string;
  } | null>(null);
  const sessionModelId = meta.sessionModelId ?? state.selectedModelId;
  const modelChange =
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
          'retry-connection': actions.retryConnection,
          dismiss: actions.dismissNotice,
        }}
      />
      <AgentChatProjects
        projects={projects?.projects ?? []}
        pending={projects?.pending ?? false}
        error={projects?.error ?? null}
        onDetach={(id) => {
          void projects?.detach(id).catch(() => undefined);
        }}
        onConnect={() => {
          void projects?.pickProject().catch(() => undefined);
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
        onSubmit={(text, delivery) =>
          void (delivery ? actions.send(text, delivery) : actions.send(text))
        }
        canSendNow={state.canSendNow}
        onSendNow={actions.sendNow}
        action={state.paused ? 'resume' : state.running ? 'stop' : 'send'}
        onStop={actions.stop}
        onResume={state.sending || state.busy ? undefined : actions.resume}
        cancelOnDoubleEscape={state.running}
        submitDisabled={
          state.sending ||
          state.selectedModelId === '' ||
          state.modelNeedsAction ||
          (state.paused && state.busy)
        }
        attachments={state.attachments}
        attachmentActions={
          <AgentChatAttachmentMenu
            onFiles={attachable ? () => addFiles() : undefined}
            onProject={
              projects?.available
                ? () => {
                    void projects?.pickProject().catch(() => undefined);
                  }
                : undefined
            }
          />
        }
        onRemoveAttachment={actions.removeAttachment}
        actionLeading={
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
            status={state.modelCatalogStatus}
          />
        }
        surface='chat'
        placeholder='What do you want to create?'
        autoFocus
      />
    </>
  );
}

export const AgentChat = {
  Provider: AgentChatProvider,
  Timeline,
  Turn,
  ToolCard,
  LookThumbnail,
  TurnActions,
  Composer,
};
