import type { CommentThread, WorkspaceDoc } from '@repo/workspace';
import { useStore } from 'zustand';
import { useActiveTool, usePresenting } from '@/features/editor/core/hooks';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { anchorAt, anchorWorldPoint } from '../core/anchors';
import { useCommentAuthor } from '../core/commentAuthor';
import { useComments } from '../core/useComments';
import { useCommentUi } from '../core/useCommentUi';
import { useCloseOnPageChange } from '../core/useCloseOnPageChange';
import {
  useCanvasSurface,
  type CanvasSurface,
} from '@/features/editor/core/hooks/useCanvasSurface';
import { useCommentAnchorsRevision } from '../core/useCommentAnchorsRevision';
import { CommentPin } from './CommentPin';
import { CommentComposer } from './CommentComposer';
import { CommentThreadPopover } from './CommentThreadPopover';
import { useCommentHandOff } from '../core/useCommentHandOff';
import { observeFeature } from '@/features/product-analytics/core/observe';

/**
 * Comments over one canvas view. Open threads' pins show with every tool and
 * a pin opens its thread. With the Comment tool a click places a composer
 * (nothing is stored until it is posted), and resolved threads can be shown.
 * A page without comments costs nothing while the tool is not active. While
 * the canvas is presented (a prototype played) no comment is shown.
 */
export function CommentLayer() {
  const doc = useWorkspaceDoc();
  const { activeTool } = useActiveTool();
  const presenting = usePresenting();
  const ui = useCommentUi();
  const session = useCanvasSession();
  const pageId = useStore(session.binding.state.page, (s) => s.activePageId);
  const threads = useComments(doc.backend === 'compact' ? null : pageId);
  // The compact store does not carry comments yet.
  if (doc.backend === 'compact' || presenting) return null;
  const active = activeTool === 'comment';
  const anyOpen = threads.some((thread) => thread.status === 'open');
  if (!active && !anyOpen && !ui.open && !ui.draft) return null;
  return <CommentSurface doc={doc} active={active} />;
}

function CommentSurface({
  doc,
  active,
}: {
  doc: WorkspaceDoc;
  active: boolean;
}) {
  const canvas = useCanvasSurface();
  const ui = useCommentUi();
  const author = useCommentAuthor();
  const threads = useComments(canvas.pageId);
  // Pins follow their nodes: re-place them when an anchor can have moved.
  useCommentAnchorsRevision(doc, canvas.graph, threads);
  useCloseOnPageChange(doc.id);
  // A thread or draft belongs to one document, page and canvas view.
  const here = (at: { docId: string; viewId: string } | null) =>
    at !== null && at.docId === doc.id && at.viewId === canvas.viewId;
  const open =
    here(ui.open) && ui.open!.pageId === canvas.pageId
      ? threads.find((thread) => thread.id === ui.open!.threadId)
      : undefined;
  const draft =
    here(ui.draft) && ui.draft!.anchor.pageId === canvas.pageId
      ? ui.draft
      : null;
  const { graph, pageId } = canvas;
  if (!graph || !pageId) return null;

  // Resolving is not offered; a thread resolved elsewhere stays out of view.
  const shown = threads.filter(
    (thread) => thread.id === open?.id || thread.status === 'open',
  );

  return (
    <div
      className='pointer-events-none absolute inset-0'
      style={{ zIndex: 38 }}
      data-comment-layer
    >
      {active ? (
        <div
          aria-hidden='true'
          className='pointer-events-auto absolute inset-0'
          style={{ cursor: 'crosshair' }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            if (ui.open || ui.draft) {
              ui.close();
              return;
            }
            // Only someone who can edit the file comments on it.
            if (!author) return;
            const world = canvas.clientToWorld(event.clientX, event.clientY);
            ui.startDraft({
              docId: doc.id,
              viewId: canvas.viewId,
              anchor: anchorAt(graph, pageId, world),
              world,
            });
          }}
        />
      ) : null}
      {shown.map((thread) => {
        const at = pinPosition(canvas, thread);
        if (!at.onSurface) return null;
        return (
          <CommentPin
            key={thread.id}
            thread={thread}
            left={at.x}
            top={at.y}
            active={thread.id === open?.id}
            onOpen={() =>
              ui.openThread({
                threadId: thread.id,
                docId: doc.id,
                pageId,
                viewId: canvas.viewId,
              })
            }
          />
        );
      })}
      {draft ? (
        <CommentComposer
          left={canvas.toSurface(draft.world).x}
          top={canvas.toSurface(draft.world).y}
          onCancel={ui.close}
          onSubmit={(body) => {
            if (!author) throw new Error("You can't comment on this file.");
            const threadId = doc.comments.createThread({
              anchor: draft.anchor,
              body,
              author,
            });
            observeFeature('comments');
            ui.openThread({
              threadId,
              docId: doc.id,
              pageId,
              viewId: canvas.viewId,
              focusReply: true,
            });
          }}
        />
      ) : null}
      {open ? (
        <OpenThread
          // One popover per thread: a draft reply never follows to another.
          key={open.id}
          doc={doc}
          canvas={canvas}
          thread={open}
          focusReply={ui.open?.focusReply === true}
        />
      ) : null}
    </div>
  );
}

function OpenThread({
  doc,
  canvas,
  thread,
  focusReply,
}: {
  doc: WorkspaceDoc;
  canvas: CanvasSurface;
  thread: CommentThread;
  focusReply: boolean;
}) {
  const ui = useCommentUi();
  const author = useCommentAuthor();
  const handOff = useCommentHandOff(thread.id);
  const at = pinPosition(canvas, thread);
  return (
    <CommentThreadPopover
      thread={thread}
      author={author}
      detached={at.detached}
      left={at.x}
      top={at.y}
      surfaceWidth={canvas.width}
      surfaceHeight={canvas.height}
      handOff={handOff}
      focusReply={focusReply}
      onReply={(body) => {
        if (!author) return;
        doc.comments.reply(thread.id, { body, author });
      }}
      onEdit={(messageId, body) => {
        if (author)
          doc.comments.editMessage(thread.id, messageId, body, author);
      }}
      onDelete={(messageId) => {
        if (!author) return;
        const first = thread.messages[0]?.id === messageId;
        doc.comments.deleteMessage(thread.id, messageId, author);
        if (first) ui.close();
      }}
      onClose={ui.close}
    />
  );
}

function pinPosition(canvas: CanvasSurface, thread: CommentThread) {
  const { point, detached } = anchorWorldPoint(canvas.graph!, thread.anchor);
  const { x, y } = canvas.toSurface(point);
  // A pin off the surface is not drawn; it is never clamped onto it.
  const onSurface = x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height;
  return { x, y, detached, onSurface };
}
