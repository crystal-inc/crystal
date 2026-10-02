import { createContext, Fragment, use, type ReactNode } from 'react';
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

/** Column reverse keeps incoming content in view without synchronizing scroll state. */
function Timeline() {
  const { state } = useAgentChatContext();
  return (
    <div role='log' aria-label='Rozmowa z agentem' aria-live='polite' className='flex min-h-0 flex-1 flex-col-reverse overflow-y-auto select-text selection:bg-foreground/15 selection:text-foreground'>
      <ol className='flex flex-col gap-4 px-3 py-3'>
        {state.turns.map((turn) => <li key={turn.turnId}><Turn turn={turn} /></li>)}
      </ol>
    </div>
  );
}

function Turn({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  return (
    <article className='flex flex-col gap-2'>
      {turn.userText !== null ? <p className='max-w-[85%] self-end whitespace-pre-wrap rounded-[12px] bg-app-control-hover px-3 py-2 text-title text-foreground'>{turn.userText}</p> : null}
      {turn.items.map((item) => <Item key={item.key} item={item} />)}
      {turn.review ? <ReviewCard review={turn.review} /> : null}
      {turn.outcome ? <AiNotices scope={`agent-turn-${turn.turnId}`} notices={[turn.outcome]} handlers={meta.retryableTurnId === turn.turnId ? { 'retry-turn': () => void actions.retryTurn(turn.turnId) } : {}} /> : null}
      <TurnActions turn={turn} />
    </article>
  );
}

function Item({ item }: { item: AgentChatItemView }) {
  switch (item.kind) {
    case 'text':
      return <div><AiChatMessageContent content={item.text} /></div>;
    case 'tool':
      return <ToolCard item={item} />;
    case 'notice':
      return <AiNotices scope={`agent-item-${item.key.replace(/[^a-zA-Z0-9-]/g, '-')}`} notices={[item.notice]} />;
    case 'child':
      return <ChildCard item={item} />;
  }
}

function ChildCard({ item }: { item: Extract<AgentChatItemView, { kind: 'child' }> }) {
  const { actions } = useAgentChatContext();
  return (
    <details aria-label={item.label} className='rounded-[10px] border border-[var(--panel-separator)] px-3 py-2'>
      <summary className='flex cursor-pointer items-center gap-2 text-label text-foreground-secondary focus-visible:outline-2 focus-visible:outline-foreground'>
        <span className='truncate'>{item.label}</span>
        {item.scoreLabel ? <span className='ml-auto shrink-0'>{item.scoreLabel}</span> : null}
        <span className='shrink-0'>{item.statusLabel}</span>
      </summary>
      {item.brief ? <p className='mt-2 text-label text-foreground-secondary'>{item.brief}</p> : null}
      {item.frameId ? <button type='button' aria-label={`${AGENT_ZOOM_FRAME_LABEL}: ${item.label}`} className='mt-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => actions.zoomToFrame(item.frameId!)}>{AGENT_ZOOM_FRAME_LABEL}</button> : null}
      <div className='mt-2 flex flex-col gap-2'>{item.items.map((child) => <Item key={child.key} item={child} />)}</div>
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
  const photoUrl = item.photoAttribution ? pexelsPhotoUrl(item.photoAttribution.pageUrl) : null;
  return (
    <div className='flex flex-col gap-1'>
      <details aria-label={item.label} className='rounded-[10px] border border-[var(--panel-separator)] px-3 py-2'>
        <summary className='flex cursor-pointer items-center gap-2 text-label text-foreground-secondary focus-visible:outline-2 focus-visible:outline-foreground'>
          <span className='truncate'>{item.label}</span><span className='ml-auto shrink-0'>{item.statusLabel}</span>
        </summary>
        {item.detail ? <p className='mt-1 text-label text-foreground-secondary'>{item.detail}</p> : null}
        {item.name === 'search_images' ? <a href='https://www.pexels.com/' target='_blank' rel='noopener noreferrer' className='mt-1 text-label text-foreground underline-offset-2 hover:underline'>Pexels</a> : null}
        {item.name === 'place_image' && item.photoAttribution && photoUrl ? <a href={photoUrl} target='_blank' rel='noopener noreferrer' className='mt-1 text-label text-foreground underline-offset-2 hover:underline'>{item.photoAttribution.credit}</a> : null}
        {item.changedIds.length > 0 ? <button type='button' aria-label={`${AGENT_TURN_ACTION_LABELS.selectLayers}: ${item.label}`} className='mt-1 text-label text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => actions.selectLayers(item.changedIds)}>{AGENT_TURN_ACTION_LABELS.selectLayers}</button> : null}
      </details>
      {item.subagents.length > 0 ? <ul aria-label={AGENT_SUBAGENTS_LIST_LABEL} className='flex flex-col gap-2'>{item.subagents.map((child) => <li key={child.key}><Item item={child} /></li>)}</ul> : null}
      {item.lookAssetRefs.length > 0 ? <div className='flex flex-wrap gap-2'>{item.lookAssetRefs.map((assetRef) => <Fragment key={assetRef}>{meta.renderLookImage(assetRef)}</Fragment>)}</div> : null}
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
    <section aria-label={AGENT_REVIEW_TITLE} className='flex flex-col gap-1 rounded-[10px] border border-[var(--panel-separator)] px-3 py-2 text-label text-foreground-secondary'>
      <h3 className='font-medium text-foreground'>{AGENT_REVIEW_TITLE}</h3>
      <ul>{review.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
      {review.scores.length > 0 ? <dl className='grid grid-cols-[1fr_auto] gap-x-3'>{review.scores.map((score) => <Fragment key={score.label}><dt>{score.label}</dt><dd>{score.score}</dd></Fragment>)}</dl> : null}
      {review.fixes.length > 0 ? <ul>{review.fixes.map((fix, index) => <li key={index}><strong className='font-medium text-foreground'>{fix.target}</strong>: {fix.fix}</li>)}</ul> : null}
    </section>
  );
}

function TurnActions({ turn }: { turn: AgentChatTurnView }) {
  const { actions, meta } = useAgentChatContext();
  if (!meta.undoableTurnIds.has(turn.turnId)) return null;
  return <div className='flex gap-2'><button type='button' className='rounded-[8px] px-2 py-1 text-label text-foreground-secondary hover:bg-app-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground' onClick={() => void actions.undoTurn(turn.turnId)}>{AGENT_TURN_ACTION_LABELS.undo}</button></div>;
}

function Composer() {
  const { state, actions } = useAgentChatContext();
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
        actionLeading={<div className='flex min-w-0 items-center gap-1'><AiModelSelect value={state.selectedModelId} onChange={actions.selectModel} models={state.models} diagnostics={state.diagnostics} disabled={state.modelLocked} /></div>}
        autoFocus
      />
    </>
  );
}

export const AgentChat = { Provider, Timeline, Turn, ToolCard, LookThumbnail, ReviewCard, TurnActions, Composer };
