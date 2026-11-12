import { useState } from 'react';
import type {
  CommentAuthor,
  CommentMessage,
  CommentThread,
} from '@repo/workspace';
import { cn } from '@repo/ui-kit/utils/cn';
import { Comment, MoreHorizontal, X } from '@repo/ui-kit/icons';
import { CommentError, CommentInput, CommentTextarea } from './CommentComposer';
import { CommentAvatar } from './CommentAvatar';
import {
  commentAuthorName,
  commentErrorMessage,
  commentTime,
} from './commentCopy';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { containKeys, containWheel } from './containComments';
import {
  COMMENT_CARD_CLASS,
  COMMENT_CARD_STYLE,
  COMMENT_GHOST_BUTTON,
  COMMENT_PRIMARY_BUTTON,
} from './commentSurface';
import {
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  TOP_BAR_TEXT_BUTTON_CLASS_NAME,
} from '@/features/editor/templates/primary/topBarStyles';

/** What the thread can do with the agent, when the agent is available here. */
export interface CommentHandOffControl {
  /** True while this client's hand-off of the thread is running. */
  readonly running: boolean;
  start(): void;
  /** Opens the chat of a hand-off, when this viewer can load it. */
  openChat?(sessionId: string): void;
  /** Whether this viewer can load a hand-off's chat; the link is hidden otherwise. */
  canOpenChat?(sessionId: string): boolean;
}

const WIDTH = 320;

/** One thread: its messages, a reply field and the hand-off to the agent. */
export function CommentThreadPopover({
  thread,
  author,
  detached,
  left,
  top,
  surfaceWidth,
  surfaceHeight,
  handOff,
  focusReply = false,
  onReply,
  onEdit,
  onDelete,
  onClose,
}: {
  thread: CommentThread;
  /** The viewer as an author; `null` when they cannot write. */
  author: CommentAuthor | null;
  detached: boolean;
  left: number;
  top: number;
  surfaceWidth: number;
  surfaceHeight: number;
  handOff: CommentHandOffControl | null;
  /** Focus the reply field on open. */
  focusReply?: boolean;
  onReply(body: string): void;
  onEdit(messageId: string, body: string): void;
  onDelete(messageId: string): void;
  onClose(): void;
}) {
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => void) => {
    try {
      fn();
      setError(null);
    } catch (caught) {
      setError(commentErrorMessage(caught));
    }
  };
  // Beside the pin, kept on the surface where it can be.
  const x = Math.max(8, Math.min(left + 16, surfaceWidth - WIDTH - 8));
  const y = Math.max(8, Math.min(top - 36, surfaceHeight - 180));
  return (
    <div
      role='dialog'
      aria-label='Comment thread'
      ref={containWheel}
      className={cn(COMMENT_CARD_CLASS, 'flex max-h-[60vh] flex-col')}
      style={{ ...COMMENT_CARD_STYLE, left: x, top: y, width: WIDTH }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        containKeys(event);
        if (event.key === 'Escape') onClose();
      }}
    >
      <header className='flex h-[42px] shrink-0 items-center gap-1 px-1.5'>
        {handOff && author ? (
          // The titlebar's Agents button: quiet like an inactive page tab.
          <button
            type='button'
            aria-label='Send to agent'
            title='Send to agent'
            className={cn(
              TOP_BAR_TEXT_BUTTON_CLASS_NAME,
              'group/send gap-1.5 pl-1.5 font-[420] text-app-label-muted disabled:pointer-events-none disabled:opacity-40',
            )}
            disabled={handOff.running}
            onClick={handOff.start}
          >
            <Comment
              aria-hidden='true'
              size={14}
              strokeWidth={1.5}
              className='text-[var(--page-tab-resource-icon)] transition-colors group-hover/send:text-foreground'
            />
            Agent
          </button>
        ) : null}
        <span className='flex flex-1 items-center px-1.5'>
          {detached ? (
            <span className='rounded-[6px] bg-[var(--dashboard-well)] px-1.5 py-0.5 text-[12px] text-[var(--dashboard-text-tertiary)]'>
              Detached
            </span>
          ) : null}
        </span>
        <button
          type='button'
          className={cn(TOP_BAR_ICON_BUTTON_CLASS_NAME, 'text-app-label-muted')}
          aria-label='Close'
          onClick={onClose}
        >
          <X aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </header>
      <ol className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-1 pb-4'>
        {thread.messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            own={author !== null && isOwn(message, author)}
            handOff={handOff}
            onEdit={(body) => run(() => onEdit(message.id, body))}
            onDelete={() => run(() => onDelete(message.id))}
          />
        ))}
      </ol>
      {error ? (
        <div className='px-3 pb-2'>
          <CommentError message={error} />
        </div>
      ) : null}
      {author ? (
        <div className='shrink-0 px-2 pb-2'>
          <CommentInput
            label='Reply'
            placeholder='Reply'
            submitLabel='Send'
            autoFocus={focusReply}
            onSubmit={onReply}
            onCancel={onClose}
          />
        </div>
      ) : null}
    </div>
  );
}

function Message({
  message,
  own,
  handOff,
  onEdit,
  onDelete,
}: {
  message: CommentMessage;
  own: boolean;
  handOff: CommentHandOffControl | null;
  onEdit(body: string): void;
  onDelete(): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null || draft.trim().length === 0) return;
    onEdit(draft);
    setDraft(null);
  };
  return (
    <li className='group/message flex gap-2.5'>
      <CommentAvatar author={message.author} className='mt-px' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <div className='relative flex h-6 items-center gap-1.5'>
          <span className='truncate text-[13px] font-medium text-[var(--dashboard-text)]'>
            {commentAuthorName(message.author)}
          </span>
          <span className='shrink-0 text-[12px] text-[var(--dashboard-text-tertiary)]'>
            {commentTime(message.createdAt)}
            {message.editedAt ? ' · Edited' : ''}
          </span>
          {own && !message.deleted && draft === null ? (
            <>
              <ContextMenu appearance='toolbar'>
                <ContextMenu.ButtonTrigger
                  label='Message actions'
                  className='ml-auto flex size-6 items-center justify-center rounded-[6px] text-[var(--dashboard-text-tertiary)] opacity-0 transition-[opacity,background-color] group-hover/message:opacity-100 hover:bg-[var(--dashboard-hover)] hover:text-[var(--dashboard-text)] focus-visible:opacity-100 focus-visible:outline-none aria-expanded:bg-[var(--dashboard-hover)] aria-expanded:opacity-100'
                >
                  <MoreHorizontal
                    aria-hidden='true'
                    size={14}
                    strokeWidth={1.5}
                  />
                </ContextMenu.ButtonTrigger>
                <ContextMenu.Content>
                  <ContextMenu.Item onSelect={() => setDraft(message.body)}>
                    Edit
                  </ContextMenu.Item>
                  <ContextMenu.Item destructive onSelect={onDelete}>
                    Delete
                  </ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu>
            </>
          ) : null}
        </div>
        {draft !== null ? (
          <div className='flex flex-col gap-2'>
            <div className='flex rounded-[10px] bg-[var(--dashboard-field)] px-2.5 py-1'>
              <CommentTextarea
                label='Edit message'
                value={draft}
                autoFocus
                onChange={setDraft}
                onSubmit={save}
                onCancel={() => setDraft(null)}
              />
            </div>
            <div className='flex justify-end gap-1'>
              <button
                type='button'
                className={cn(COMMENT_GHOST_BUTTON, 'h-7')}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
              <button
                type='button'
                className={COMMENT_PRIMARY_BUTTON}
                disabled={draft.trim().length === 0}
                onClick={save}
              >
                Save
              </button>
            </div>
          </div>
        ) : message.deleted ? (
          <p className='text-[13px] leading-5 text-[var(--dashboard-text-tertiary)]'>
            Message deleted
          </p>
        ) : (
          <p className='text-[13px] leading-5 whitespace-pre-wrap break-words text-[var(--dashboard-text)]'>
            {message.body}
          </p>
        )}
        {message.handoff ? (
          <HandOffStatus message={message} handOff={handOff} />
        ) : null}
      </div>
    </li>
  );
}

const HANDOFF_LABEL = {
  running: 'Agent is working…',
  completed: 'Agent finished',
  failed: 'Agent stopped',
  cancelled: 'Agent stopped',
} as const;

function HandOffStatus({
  message,
  handOff,
}: {
  message: CommentMessage;
  handOff: CommentHandOffControl | null;
}) {
  const status = message.handoff!;
  return (
    <div className='flex items-center gap-2 pt-0.5 text-[12px] text-[var(--dashboard-text-tertiary)]'>
      <span role='status'>{HANDOFF_LABEL[status.status]}</span>
      {handOff?.openChat && handOff.canOpenChat?.(status.sessionId) ? (
        <button
          type='button'
          className='font-medium text-[var(--dashboard-text)] hover:underline focus-visible:underline focus-visible:outline-none'
          onClick={() => handOff.openChat?.(status.sessionId)}
        >
          Open chat
        </button>
      ) : null}
    </div>
  );
}

function isOwn(message: CommentMessage, author: CommentAuthor): boolean {
  if (message.author.kind === 'agent' || author.kind === 'agent') return false;
  return message.author.accountId === author.accountId;
}
