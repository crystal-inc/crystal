import {
  createContext,
  Fragment,
  use,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import { ChevronDown } from '@repo/ui-kit/icons';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import {
  AGENT_LOOK_IMAGE_ALT,
  AGENT_REVIEW_TITLE,
  AGENT_SUBAGENTS_LIST_LABEL,
  AGENT_TURN_ACTION_LABELS,
  AGENT_ZOOM_FRAME_LABEL,
} from '@/features/ai-agent/domain/aiNotices';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';
import type {
  AgentChatItemView,
  AgentChatMeta,
  AgentChatTurnView,
  AgentChatValue,
  AgentReviewView,
} from '@/features/agent/domain/agentChatView';
import {
  AiChatInput,
  AiNotices,
  AttachLinkControl,
  aiNoticeDomId,
} from '@/features/editor/ui/ai';
import { AiChatMessageContent } from '@/features/editor/ui/ai/AiChatMessageContent';
import { ActivityDot } from '@/shared/components/ActivityDot';
import { AgentChatEmptyState } from './AgentChatEmptyState';
import { AgentChatWork, AgentChatCurrentActivity } from './AgentChatWork';
import { buildAgentActivityView } from '@/features/agent/domain/agentActivityView';
import { collectAgentActivityNotices } from '@/features/agent/domain/agentActivityNotices';
import './AgentChat.css';

/** Layout for an agent session; data and behavior come through the provider. */
export interface AgentChatContextValue extends Omit<AgentChatValue, 'meta'> {
  readonly meta: AgentChatMeta & {
    renderLookImage(assetRef: string): ReactNode;
  };
}

interface AgentChatPresentation extends AgentChatContextValue {
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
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
}: {
  value: AgentChatContextValue;
  children: ReactNode;
}) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  return (
    <AgentChatContext value={{ ...value, composerRef }}>
      {children}
    </AgentChatContext>
  );
}

function Timeline() {
  const { state, actions, composerRef } = useAgentChatContext();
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
      {state.turns.length === 0 ? (
        <AgentChatEmptyState
          onChoose={(prompt) => {
            actions.setDraft(prompt);
            composerRef.current?.focus();
          }}
        />
      ) : null}
      <ol
        ref={listRef}
        role='log'
        aria-label='Agent conversation'
        aria-live='polite'
        className='flex flex-col gap-7 pl-6 pr-3 pb-6 pt-7'
      >
        {state.turns.map((turn) => (
          <li key={turn.turnId}>
            <Turn turn={turn} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function Turn({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  const [historyOpen, setHistoryOpen] = useState(false);
  const activity = useMemo(() => buildAgentActivityView(turn), [turn]);
  const running = turn.phase === 'running' || turn.phase === 'queued';
  const tools = turn.items.filter((item) => item.kind === 'tool');
  const messages = turn.items.filter((item) => item.kind === 'text');
  const notices = useMemo(
    () => collectAgentActivityNotices(turn.items, historyOpen),
    [turn.items, historyOpen],
  );
  return (
    <article data-agent-turn={turn.turnId} className='flex flex-col gap-3'>
      {turn.userText !== null ? (
        <div className='ml-auto flex min-w-0 max-w-[86%] flex-col gap-1.5 rounded-[12px] bg-[var(--panel-input-bg)] px-4 py-2.5 text-title leading-6 text-foreground'>
          <p className='whitespace-pre-wrap break-words'>{turn.userText}</p>
          {turn.attachmentCount > 0 ? (
            <span className='text-label text-foreground-secondary'>
              {turn.attachmentCount}{' '}
              {turn.attachmentCount === 1 ? 'attachment' : 'attachments'}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className='flex min-w-0 flex-col gap-2'>
        <div className='flex flex-col gap-2'>
          <AgentChatWork
            phase={turn.phase}
            timing={turn.timing}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
          >
            {activity.history.length === 0 && !turn.review ? (
              <p className='text-title leading-6 text-app-label-muted'>
                {running
                  ? 'Activity will appear here as the agent works.'
                  : 'No activity details are available.'}
              </p>
            ) : null}
            {activity.history.map((item) =>
              item.kind === 'status' ? (
                <div
                  key={item.key}
                  className='relative pl-7 text-title leading-6 text-app-label-muted'
                >
                  <Marker />
                  {item.label}
                </div>
              ) : (
                <Item
                  key={item.key}
                  item={item}
                  showRunning={running}
                  showResults={false}
                />
              ),
            )}
            {turn.review ? <ReviewCard review={turn.review} /> : null}
          </AgentChatWork>
          {activity.current ? (
            <AgentChatCurrentActivity label={activity.current.label} />
          ) : null}
        </div>
        {notices.map((notice) => (
          <InlineNotice
            key={notice.id}
            severity={notice.severity}
            action={
              historyOpen
                ? undefined
                : {
                    label: 'View activity',
                    onClick: () => setHistoryOpen(true),
                  }
            }
          >
            {notice.message}
          </InlineNotice>
        ))}
        {turn.outcome ? (
          <AiNotices
            scope={`agent-turn-${turn.turnId}`}
            notices={[turn.outcome]}
            handlers={
              meta.retryableTurnId === turn.turnId
                ? { 'retry-turn': () => void actions.retryTurn(turn.turnId) }
                : {}
            }
          />
        ) : null}
        {tools.map((item) => (
          <ToolResults key={item.key} item={item} />
        ))}
        {messages.map((item) => (
          <Item key={item.key} item={item} showRunning={running} />
        ))}
        <TurnActions turn={turn} />
      </div>
    </article>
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
}: {
  item: AgentChatItemView;
  showRunning?: boolean;
  showResults?: boolean;
}) {
  switch (item.kind) {
    case 'text':
      return (
        <div className='min-w-0 text-title leading-6 text-foreground'>
          <AiChatMessageContent content={item.text} />
        </div>
      );
    case 'tool':
      return (
        <ToolCard
          key={item.detailSeverity ?? 'info'}
          item={item}
          showRunning={showRunning}
          showResults={showResults}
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
      return <ChildCard item={item} showRunning={showRunning} />;
  }
}

function ChildCard({
  item,
  showRunning = true,
}: {
  item: Extract<AgentChatItemView, { kind: 'child' }>;
  showRunning?: boolean;
}) {
  const { actions } = useAgentChatContext();
  const label = activityLabel(item.label, item.statusLabel);
  return (
    <details
      aria-label={label}
      className='relative min-w-0 pl-7 text-title leading-6 text-app-label-muted'
    >
      <summary className='relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] py-1 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
        <Marker active={showRunning && !item.done} inset />
        <span className='min-w-0 truncate'>{label}</span>
        {item.scoreLabel ? (
          <span className='ml-auto shrink-0 text-label'>{item.scoreLabel}</span>
        ) : null}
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
            <Item key={child.key} item={child} showRunning={showRunning} />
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

function ToolCard({
  item,
  showRunning = true,
  showResults = true,
}: {
  item: Extract<AgentChatItemView, { kind: 'tool' }>;
  showRunning?: boolean;
  showResults?: boolean;
}) {
  const { actions } = useAgentChatContext();
  const [open, setOpen] = useState(item.detailSeverity !== undefined);
  const label = activityLabel(item.label, item.statusLabel);
  return (
    <div className='relative min-w-0 pl-7'>
      <details
        aria-label={label}
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        className='text-title leading-6 text-app-label-muted'
      >
        <summary className='relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] py-1 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
          <Marker active={showRunning && item.status === 'running'} inset />
          <span className='min-w-0 truncate'>{label}</span>
          <ChevronDown
            aria-hidden='true'
            size={12}
            className='ml-auto shrink-0'
          />
        </summary>
        <div className='mt-2 flex flex-col gap-2 text-label leading-5 text-foreground-secondary'>
          {item.detail ? (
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
      {item.subagents.length > 0 ? (
        <ul
          aria-label={AGENT_SUBAGENTS_LIST_LABEL}
          className='mt-2 flex flex-col gap-2'
        >
          {item.subagents.map((child) => (
            <li key={child.key}>
              <Item item={child} showRunning={showRunning} />
            </li>
          ))}
        </ul>
      ) : null}
      {showResults ? <ToolResults item={item} /> : null}
    </div>
  );
}

function ToolResults({
  item,
}: {
  item: Extract<AgentChatItemView, { kind: 'tool' }>;
}) {
  const { meta } = useAgentChatContext();
  const credits = item.photoAttributions?.length
    ? item.photoAttributions
    : item.photoAttribution
      ? [item.photoAttribution]
      : [];
  if (
    item.lookAssetRefs.length === 0 &&
    credits.length === 0 &&
    item.name !== 'search_images'
  )
    return null;
  return (
    <div className='flex min-w-0 flex-col gap-2'>
      {item.lookAssetRefs.length > 0 ? (
        <div className='flex flex-wrap gap-2'>
          {item.lookAssetRefs.map((assetRef) => (
            <Fragment key={assetRef}>{meta.renderLookImage(assetRef)}</Fragment>
          ))}
        </div>
      ) : null}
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

function LookThumbnail({ src }: { src: string | null }) {
  return src ? (
    <img
      src={src}
      alt={AGENT_LOOK_IMAGE_ALT}
      className='h-24 w-auto rounded-[8px] border border-[var(--panel-separator)]'
    />
  ) : (
    <div
      role='img'
      aria-label={AGENT_LOOK_IMAGE_ALT}
      aria-busy='true'
      className='h-24 w-32 animate-pulse rounded-[8px] bg-app-control-hover'
    />
  );
}

function ReviewCard({ review }: { review: AgentReviewView }) {
  return (
    <section
      aria-label={AGENT_REVIEW_TITLE}
      className='relative flex flex-col gap-1 pl-7 text-title leading-6 text-app-label-muted'
    >
      <Marker />
      <h3>{AGENT_REVIEW_TITLE}</h3>
      <div className='flex flex-col gap-1 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
        <ul>
          {review.lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        {review.scores.length > 0 ? (
          <dl className='grid grid-cols-[1fr_auto] gap-x-3'>
            {review.scores.map((score) => (
              <Fragment key={score.label}>
                <dt>{score.label}</dt>
                <dd>{score.score}</dd>
              </Fragment>
            ))}
          </dl>
        ) : null}
        {review.fixes.length > 0 ? (
          <ul>
            {review.fixes.map((fix, index) => (
              <li key={index}>
                <strong className='font-medium text-foreground'>
                  {fix.target}
                </strong>
                : {fix.fix}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function TurnActions({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  if (!meta.undoableTurnIds.has(turn.turnId)) return null;
  return (
    <div className='flex gap-2'>
      <button
        type='button'
        className='rounded-[8px] px-2 py-1 text-label text-foreground-secondary hover:bg-app-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground'
        onClick={() => void actions.undoTurn(turn.turnId)}
      >
        {AGENT_TURN_ACTION_LABELS.undo}
      </button>
    </div>
  );
}

function Composer() {
  const { state, actions, composerRef } = useAgentChatContext();
  return (
    <>
      <AiNotices
        scope='agent-chat-notice'
        className='mb-3'
        notices={state.notices}
        handlers={{
          'reload-models': actions.reloadModels,
          dismiss: actions.dismissNotice,
        }}
      />
      <AiChatInput
        id='editor-ai-chat-composer'
        inputRef={composerRef}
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
        onAddAttachments={() => void actions.addAttachments()}
        onRemoveAttachment={actions.removeAttachment}
        attachmentActions={<AttachLinkControl onAttach={actions.attachLink} />}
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
  ReviewCard,
  TurnActions,
  Composer,
};
