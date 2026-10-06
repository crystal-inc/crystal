import { createContext, Fragment, use, useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { ChevronDown } from '@repo/ui-kit/icons';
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
import { AiChatInput, AiNotices, AttachLinkControl } from '@/features/editor/ui/ai';
import { AiChatMessageContent } from '@/features/editor/ui/ai/AiChatMessageContent';
import { ActivityDot } from '@/shared/components/ActivityDot';
import { getClientHost } from '@/platform';
import './AgentChat.css';

/** Layout for an agent session; data and behavior come through the provider. */
export interface AgentChatContextValue extends Omit<AgentChatValue, 'meta'> {
  readonly meta: AgentChatMeta & { renderLookImage(assetRef: string): ReactNode };
}

const AgentChatContext = createContext<AgentChatContextValue | null>(null);

function useAgentChatContext(): AgentChatContextValue {
  const value = use(AgentChatContext);
  if (!value) throw new Error('AgentChat parts must be used within <AgentChat.Provider>');
  return value;
}

function Provider({ value, children }: { value: AgentChatContextValue; children: ReactNode }) {
  return <AgentChatContext value={value}>{children}</AgentChatContext>;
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
    const isAtBottom = () => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
    const onScroll = () => { follow = isAtBottom(); };
    const scrollToLatest = () => {
      if (!follow) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
    };
    scroll.addEventListener('scroll', onScroll, { passive: true });
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(scrollToLatest);
    observer?.observe(list, { childList: true, characterData: true, subtree: true, attributes: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scrollToLatest);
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
    <div ref={scrollRef} role='log' aria-label='Agent conversation' aria-live='polite' className='min-h-0 flex-1 overflow-y-auto select-text selection:bg-foreground/15 selection:text-foreground'>
      <ol ref={listRef} className='flex flex-col gap-7 px-5 pb-6 pt-7'>
        {state.turns.map((turn) => <li key={turn.turnId}><Turn turn={turn} /></li>)}
      </ol>
    </div>
  );
}

function Turn({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  return (
    <article data-agent-turn={turn.turnId} className='flex flex-col gap-4'>
      {turn.userText !== null ? <div className='ml-auto flex min-w-0 max-w-[86%] flex-col gap-1.5 rounded-[12px] bg-[var(--panel-input-bg)] px-4 py-2.5 text-title leading-6 text-foreground'><p className='whitespace-pre-wrap break-words'>{turn.userText}</p>{turn.attachmentCount > 0 ? <span className='text-label text-foreground-secondary'>{turn.attachmentCount} {turn.attachmentCount === 1 ? 'attachment' : 'attachments'}</span> : null}</div> : null}
      <div className='agent-chat-rail flex flex-col gap-3'>
        {turn.phase === 'queued' ? <QueuedRow pending={turn.pending} /> : null}
        {turn.timing ? <RunTimingRow key={turn.phase} timing={turn.timing} phase={turn.phase} /> : null}
        <TurnItems turn={turn} />
        {turn.review ? <ReviewCard review={turn.review} /> : null}
        {turn.outcome ? <div className='relative pl-7'><AiNotices scope={`agent-turn-${turn.turnId}`} notices={[turn.outcome]} handlers={meta.retryableTurnId === turn.turnId ? { 'retry-turn': () => void actions.retryTurn(turn.turnId) } : {}} /></div> : null}
        {turn.phase === 'completed' ? <Completion /> : null}
        <TurnActions turn={turn} />
      </div>
    </article>
  );
}

function Marker({ active = false, inset = false }: { active?: boolean; inset?: boolean }) {
  return <span className={`absolute top-[9px] flex ${inset ? '-left-[23px]' : 'left-[5px]'}`}><ActivityDot active={active} /></span>;
}

function QueuedRow({ pending }: { pending: boolean }) {
  return <div role='status' className='relative pl-7 text-title leading-6 text-app-label-muted'><Marker active />{pending ? 'Starting…' : 'Queued'}</div>;
}

function RunTimingRow({ timing, phase }: { timing: NonNullable<AgentChatTurnView['timing']>; phase: AgentChatTurnView['phase'] }) {
  const [now, setNow] = useState(Date.now);
  useMountEffect(() => {
    if (phase !== 'running') return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  });
  const elapsedSeconds = Math.max(0, Math.floor(((timing.endedAtMs ?? now) - timing.startedAtMs) / 1_000));
  const duration = elapsedSeconds < 60 ? `${elapsedSeconds}s` : `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s`;
  const label = phase === 'running' ? 'Working for' : phase === 'completed' ? 'Worked for' : 'Stopped after';
  return <div role='timer' aria-live='off' className='relative flex items-center gap-2 pl-7 text-title leading-6 text-app-label-muted'><Marker active={phase === 'running'} /><span>{label} </span><span className='inline-flex rounded-md bg-[var(--panel-input-bg)] px-2 py-0.5 text-label leading-4 tabular-nums'>{duration}</span></div>;
}

function TurnItems({ turn }: { turn: AgentChatTurnView }) {
  const rows: ReactNode[] = [];
  let activity: AgentChatItemView[] = [];
  const flushActivity = () => {
    if (activity.length === 0) return;
    if (turn.phase === 'running' || turn.phase === 'queued') rows.push(...activity.map((item) => <Item key={item.key} item={item} />));
    else rows.push(<ActivityDisclosure key={`activity:${activity[0]!.key}`} items={activity} />);
    activity = [];
  };
  for (const item of turn.items) {
    if (item.kind === 'tool' || item.kind === 'child') activity.push(item);
    else {
      flushActivity();
      rows.push(<Item key={item.key} item={item} />);
    }
  }
  flushActivity();
  return <>{rows}</>;
}

function ActivityDisclosure({ items }: { items: readonly AgentChatItemView[] }) {
  return <details aria-label='Activity' className='group relative min-w-0 pl-7 text-title leading-6 text-app-label-muted'>
    <summary className='relative flex cursor-pointer list-none items-center gap-2 rounded-[8px] py-1 pr-2 focus-visible:outline-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
      <Marker inset />Activity<ChevronDown aria-hidden='true' size={12} className='transition-transform group-open:rotate-180' />
    </summary>
    <div className='agent-chat-activity-items mt-3 flex flex-col gap-3'>{items.map((item) => <Item key={item.key} item={item} />)}</div>
  </details>;
}

function Completion() {
  return <div role='status' aria-label='Response complete' className='agent-chat-completion relative pl-7 text-title leading-6 text-app-label-muted'><svg aria-hidden='true' width='24' height='24' viewBox='0 0 24 24' className='absolute left-0 top-0 text-border' fill='none'><path d='M8 0v8a4 4 0 0 0 4 4h8' stroke='currentColor' /></svg>Done</div>;
}

function activityLabel(label: string, statusLabel: string | null): string {
  return statusLabel ? `${label} (${statusLabel})` : label;
}

function Item({ item }: { item: AgentChatItemView }) {
  switch (item.kind) {
    case 'text':
      return <div className='relative min-w-0 pl-7 text-title leading-6 text-foreground'><Marker active={item.streaming} /><AiChatMessageContent content={item.text} /></div>;
    case 'tool':
      return <ToolCard item={item} />;
    case 'notice':
      return <div className='relative pl-7'><Marker /><AiNotices scope={`agent-item-${item.key.replace(/[^a-zA-Z0-9-]/g, '-')}`} notices={[item.notice]} /></div>;
    case 'child':
      return <ChildCard item={item} />;
  }
}

function ChildCard({ item }: { item: Extract<AgentChatItemView, { kind: 'child' }> }) {
  const { actions } = useAgentChatContext();
  const label = activityLabel(item.label, item.statusLabel);
  return (
    <details aria-label={label} className='relative min-w-0 pl-7 text-title leading-6 text-app-label-muted'>
      <summary className='relative flex cursor-pointer items-center gap-2 rounded-[8px] py-1 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground'>
        <Marker active={!item.done} inset />
        <span className='min-w-0 truncate'>{label}</span>
        {item.scoreLabel ? <span className='ml-auto shrink-0 text-label'>{item.scoreLabel}</span> : null}
      </summary>
      <div className='mt-2 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
        {item.brief ? <p className='text-label text-foreground-secondary'>{item.brief}</p> : null}
        {item.frameId ? <button type='button' aria-label={`${AGENT_ZOOM_FRAME_LABEL}: ${item.label}`} className='mt-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => actions.zoomToFrame(item.frameId!)}>{AGENT_ZOOM_FRAME_LABEL}</button> : null}
        <div className='mt-2 flex flex-col gap-2'>{item.items.map((child) => <Item key={child.key} item={child} />)}</div>
      </div>
    </details>
  );
}

function pexelsPhotoUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && (url.hostname === 'pexels.com' || url.hostname === 'www.pexels.com') && url.pathname.startsWith('/photo/') ? url.href : null;
  } catch { return null; }
}

function ToolCard({ item }: { item: Extract<AgentChatItemView, { kind: 'tool' }> }) {
  const { actions, meta } = useAgentChatContext();
  const label = activityLabel(item.label, item.statusLabel);
  const photoCredits = item.photoAttributions?.length ? item.photoAttributions : item.photoAttribution ? [item.photoAttribution] : [];
  return (
    <div className='relative min-w-0 pl-7'>
      <details aria-label={label} className='text-title leading-6 text-app-label-muted'>
        <summary className='relative flex cursor-pointer items-center gap-2 rounded-[8px] py-1 pr-2 hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-foreground'>
          <Marker active={item.status === 'running'} inset />
          <span className='min-w-0 truncate'>{label}</span>
        </summary>
        <div className='mt-2 flex flex-col items-start gap-1 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
          {item.detail ? <p>{item.detail}</p> : null}
          {item.name === 'search_images' ? <a href='https://www.pexels.com/' target='_blank' rel='noopener noreferrer' className='text-foreground underline-offset-2 hover:underline'>Pexels</a> : null}
          {photoCredits.map((photo, index) => {
            const photoUrl = pexelsPhotoUrl(photo.pageUrl);
            return photoUrl ? <a key={`${photoUrl}:${index}`} href={photoUrl} target='_blank' rel='noopener noreferrer' className='text-foreground underline-offset-2 hover:underline'>{photo.credit}</a> : null;
          })}
          {item.changedIds.length > 0 ? <button type='button' aria-label={`${AGENT_TURN_ACTION_LABELS.selectLayers}: ${item.label}`} className='text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => actions.selectLayers(item.changedIds)}>{AGENT_TURN_ACTION_LABELS.selectLayers}</button> : null}
        </div>
      </details>
      {item.subagents.length > 0 ? <ul aria-label={AGENT_SUBAGENTS_LIST_LABEL} className='mt-2 flex flex-col gap-2'>{item.subagents.map((child) => <li key={child.key}><Item item={child} /></li>)}</ul> : null}
      {item.lookAssetRefs.length > 0 ? <div className='mt-2 flex flex-wrap gap-2'>{item.lookAssetRefs.map((assetRef) => <Fragment key={assetRef}>{meta.renderLookImage(assetRef)}</Fragment>)}</div> : null}
    </div>
  );
}

function LookThumbnail({ src }: { src: string | null }) {
  return src
    ? <img src={src} alt={AGENT_LOOK_IMAGE_ALT} className='h-24 w-auto rounded-[8px] border border-[var(--panel-separator)]' />
    : <div role='img' aria-label={AGENT_LOOK_IMAGE_ALT} aria-busy='true' className='h-24 w-32 animate-pulse rounded-[8px] bg-app-control-hover' />;
}

function ReviewCard({ review }: { review: AgentReviewView }) {
  return (
    <section aria-label={AGENT_REVIEW_TITLE} className='relative flex flex-col gap-1 pl-7 text-title leading-6 text-app-label-muted'>
      <Marker />
      <h3>{AGENT_REVIEW_TITLE}</h3>
      <div className='flex flex-col gap-1 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label leading-5 text-foreground-secondary'>
        <ul>{review.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
        {review.scores.length > 0 ? <dl className='grid grid-cols-[1fr_auto] gap-x-3'>{review.scores.map((score) => <Fragment key={score.label}><dt>{score.label}</dt><dd>{score.score}</dd></Fragment>)}</dl> : null}
        {review.fixes.length > 0 ? <ul>{review.fixes.map((fix, index) => <li key={index}><strong className='font-medium text-foreground'>{fix.target}</strong>: {fix.fix}</li>)}</ul> : null}
      </div>
    </section>
  );
}

function TurnActions({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  if (!meta.undoableTurnIds.has(turn.turnId)) return null;
  return <div className='flex gap-2 pl-7'><button type='button' className='rounded-[8px] px-2 py-1 text-label text-foreground-secondary hover:bg-app-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => void actions.undoTurn(turn.turnId)}>{AGENT_TURN_ACTION_LABELS.undo}</button></div>;
}

function Composer() {
  const { state, actions } = useAgentChatContext();
  const localAi = getClientHost().localAi;
  return (
    <>
      <AiNotices scope='agent-chat-notice' className='mb-3' notices={state.notices} handlers={{ 'reload-models': actions.reloadModels, dismiss: actions.dismissNotice }} />
      <AiChatInput
        id='editor-ai-chat-composer'
        value={state.draft}
        onValueChange={actions.setDraft}
        onSubmit={(text) => void actions.send(text)}
        action={state.running ? 'stop' : 'send'}
        onStop={actions.stop}
        cancelOnDoubleEscape={state.running}
        submitDisabled={state.sending || state.selectedModelId === ''}
        attachments={state.attachments}
        onAddAttachments={() => void actions.addAttachments()}
        onRemoveAttachment={actions.removeAttachment}
        attachmentActions={<AttachLinkControl onAttach={actions.attachLink} />}
        actionLeading={<div className='flex min-w-0 items-center gap-1'><AiModelSelect value={state.selectedModelId} onChange={actions.selectModel} models={state.models} diagnostics={state.diagnostics} disabled={state.modelLocked} prepareProvider={localAi?.prepareProvider} connectProvider={localAi?.connectProvider} onProviderConnected={actions.reloadModels} /></div>}
        autoFocus
      />
    </>
  );
}

export const AgentChat = { Provider, Timeline, Turn, ToolCard, LookThumbnail, ReviewCard, TurnActions, Composer };
