import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CommentAuthor, WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { CommentLayer } from '@/features/comments/ui/CommentLayer';
import { useCommentUiStore } from '@/features/comments/core/commentUiStore';
import { DEVICE_COMMENT_AUTHOR } from '@/features/comments/core/commentAuthor';
import {
  bindWorkspaceEditAuthority,
  createLocalWorkspaceEditAuthority,
  retireLocalWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { fireEvent } from '@testing-library/react';

const OTHER: CommentAuthor = {
  kind: 'person',
  accountId: 'other',
  name: 'Olga',
};

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `comments-dom-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'comments-view',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const state = owned.session.binding.state;
  state.page.getState().setActivePageId(page.id);
  state.viewportSize.getState().setOrigin(0, 0);
  state.viewportSize.getState().setSize(800, 600);
  state.viewport.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <WorkspaceDocProvider value={doc}>
        <CanvasSessionProvider value={owned.session}>
          {children}
        </CanvasSessionProvider>
      </WorkspaceDocProvider>
    </QueryClientProvider>
  );
  const view = render(<CommentLayer />, { wrapper });
  return { doc, page, state, view, close: owned.close };
}

let teardown: (() => Promise<void>) | null = null;
afterEach(async () => {
  act(() => {
    useToolStore.getState().setPresenting(false);
    useToolStore.getState().setTool('move');
    useCommentUiStore.setState({ open: null, draft: null });
  });
  await teardown?.();
  teardown = null;
});

async function open() {
  const fixture = await setup();
  teardown = async () => {
    fixture.view.unmount();
    fixture.close();
    await fixture.doc.destroy();
  };
  return fixture;
}

function catcher(container: HTMLElement): HTMLElement {
  return container.querySelector('[data-comment-layer] > [aria-hidden]')!;
}

function pins(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-comment-pin]')];
}

const point = (
  doc: WorkspaceDoc,
  pageId: string,
  x: number,
  y: number,
  author: CommentAuthor = DEVICE_COMMENT_AUTHOR,
) =>
  doc.comments.createThread({
    anchor: { kind: 'point', pageId, x, y },
    body: 'Hello',
    author,
  });

describe('CommentLayer', () => {
  it('the comment tool places a composer where clicked and Enter posts a thread', async () => {
    const { doc, page, view } = await open();
    const rect = createTestNode('rect', {
      transform: { x: 100, y: 100, width: 50, height: 50 },
    });
    page.sceneGraph.addNode(rect);
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.pointer({
      keys: '[MouseLeft]',
      target: catcher(view.container),
      coords: { clientX: 110, clientY: 120 },
    });
    const composer = await screen.findByRole('dialog', { name: 'New comment' });
    await user.type(
      within(composer).getByRole('textbox', { name: 'Comment' }),
      'Make it bolder{Enter}',
    );
    const threads = doc.comments.listThreads(page.id);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.messages[0]!.body).toBe('Make it bolder');
    expect(threads[0]!.anchor).toMatchObject({
      kind: 'node',
      nodeId: rect.id,
      offsetX: 10,
      offsetY: 20,
    });
    expect(screen.getByRole('dialog', { name: 'Comment thread' })).toBeTruthy();
  });

  it('Escape cancels without storing anything', async () => {
    const { doc, view } = await open();
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.pointer({
      keys: '[MouseLeft]',
      target: catcher(view.container),
      coords: { clientX: 300, clientY: 300 },
    });
    await user.type(
      screen.getByRole('textbox', { name: 'Comment' }),
      'draft{Escape}',
    );
    expect(screen.queryByRole('dialog', { name: 'New comment' })).toBeNull();
    expect(doc.comments.listThreads()).toEqual([]);
  });

  it('a pin previews its first message and opens its thread to reply', async () => {
    const { doc, page, view } = await open();
    const id = point(doc, page.id, 200, 200, OTHER);
    act(() => useToolStore.getState().setTool('comment'));
    const [pin] = pins(view.container);
    expect(pin!.textContent).toContain('Olga');
    expect(pin!.textContent).toContain('Hello');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Comment by Olga' }));
    const thread = screen.getByRole('dialog', { name: 'Comment thread' });
    await user.type(
      within(thread).getByRole('textbox', { name: 'Reply' }),
      'On it{Enter}',
    );
    expect(doc.comments.getThread(id)!.messages.map((m) => m.body)).toEqual([
      'Hello',
      'On it',
    ]);
    expect(
      within(thread).queryByRole('button', { name: /resolve/i }),
    ).toBeNull();
  });

  it('the author edits and deletes their own message from its menu', async () => {
    const { doc, page } = await open();
    const id = point(doc, page.id, 200, 200, OTHER);
    doc.comments.reply(id, { body: 'mine', author: DEVICE_COMMENT_AUTHOR });
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Comment by Olga/ }));
    expect(
      screen.getAllByRole('button', { name: 'Message actions' }),
    ).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Message actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const field = screen.getByRole('textbox', { name: 'Edit message' });
    await user.clear(field);
    await user.type(field, 'mine, edited');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(doc.comments.getThread(id)!.messages[1]!.body).toBe('mine, edited');
    await user.click(screen.getByRole('button', { name: 'Message actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(doc.comments.getThread(id)!.messages[1]!.deleted).toBe(true);
    expect(screen.getByText('Message deleted')).toBeTruthy();
  });

  it('pins follow the viewport', async () => {
    const { doc, page, state, view } = await open();
    point(doc, page.id, 100, 50);
    act(() => useToolStore.getState().setTool('comment'));
    const [pin] = pins(view.container);
    // The bubble's point (bottom-left) sits on the anchor.
    expect([pin!.style.left, pin!.style.top]).toEqual(['100px', '50px']);
    act(() =>
      state.viewport.getState().setViewport({ x: 40, y: 10, scale: 2 }),
    );
    expect([
      pins(view.container)[0]!.style.left,
      pins(view.container)[0]!.style.top,
    ]).toEqual(['240px', '110px']);
    act(() =>
      state.viewport.getState().setViewport({ x: -5000, y: 0, scale: 2 }),
    );
    expect(pins(view.container)).toHaveLength(0);
  });

  it('a thread resolved elsewhere stays out of view', async () => {
    const { doc, page, view } = await open();
    const id = point(doc, page.id, 100, 100);
    doc.comments.setStatus(id, 'resolved', DEVICE_COMMENT_AUTHOR);
    act(() => useToolStore.getState().setTool('comment'));
    expect(pins(view.container)).toHaveLength(0);
  });

  it('shows open threads with any tool, but places comments only with the comment tool', async () => {
    const { doc, page, view } = await open();
    expect(view.container.querySelector('[data-comment-layer]')).toBeNull();

    act(() => {
      point(doc, page.id, 100, 100);
      const resolved = point(doc, page.id, 300, 300);
      doc.comments.setStatus(resolved, 'resolved', DEVICE_COMMENT_AUTHOR);
    });
    expect(pins(view.container)).toHaveLength(1);
    expect(catcher(view.container)).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Comment by You' }));
    expect(screen.getByRole('dialog', { name: 'Comment thread' })).toBeTruthy();
  });

  it('shows no comment while the canvas is presented', async () => {
    const { doc, page, view } = await open();
    act(() => {
      point(doc, page.id, 100, 100);
    });
    expect(pins(view.container)).toHaveLength(1);
    act(() => useToolStore.getState().setPresenting(true));
    expect(view.container.querySelector('[data-comment-layer]')).toBeNull();
    act(() => useToolStore.getState().setPresenting(false));
    expect(pins(view.container)).toHaveLength(1);
  });

  it('draws nothing on a page without comments while the tool is off', async () => {
    const { view } = await open();
    expect(view.container.querySelector('[data-comment-layer]')).toBeNull();
  });

  it('a wheel over the thread stays in the thread instead of moving the canvas', async () => {
    const { doc, page, view } = await open();
    point(doc, page.id, 200, 200, OTHER);
    const onCanvasWheel = vi.fn();
    view.container.addEventListener('wheel', onCanvasWheel);
    act(() => useToolStore.getState().setTool('comment'));
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Comment by Olga' }));
    fireEvent.wheel(screen.getByRole('dialog', { name: 'Comment thread' }), {
      deltaY: 40,
    });
    expect(onCanvasWheel).not.toHaveBeenCalled();
  });

  it('keys typed or pressed inside the comment UI never reach editor shortcuts', async () => {
    const { doc, page } = await open();
    point(doc, page.id, 200, 200);
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    try {
      act(() => useToolStore.getState().setTool('comment'));
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Comment by You' }));
      await user.click(screen.getByRole('button', { name: 'Message actions' }));
      await user.keyboard('{Delete}r');
      expect(onWindowKey).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onWindowKey);
    }
  });

  it('after posting, the new thread focuses its reply box', async () => {
    const { view } = await open();
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.pointer({
      keys: '[MouseLeft]',
      target: catcher(view.container),
      coords: { clientX: 300, clientY: 300 },
    });
    await user.type(
      screen.getByRole('textbox', { name: 'Comment' }),
      'Hi{Enter}',
    );
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Reply' }),
    );
  });

  it('a draft and an open thread belong to their page', async () => {
    const { doc, page, state, view } = await open();
    const other = doc.addPage('Other');
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.pointer({
      keys: '[MouseLeft]',
      target: catcher(view.container),
      coords: { clientX: 300, clientY: 300 },
    });
    expect(
      screen.queryByRole('dialog', { name: 'New comment' }),
    ).not.toBeNull();
    act(() => state.page.getState().setActivePageId(other));
    expect(screen.queryByRole('dialog', { name: 'New comment' })).toBeNull();
    act(() => state.page.getState().setActivePageId(page.id));
    expect(screen.queryByRole('dialog', { name: 'New comment' })).toBeNull();
  });

  it('a half-written reply does not follow to another thread', async () => {
    const { doc, page } = await open();
    point(doc, page.id, 100, 100, OTHER);
    point(doc, page.id, 300, 300, {
      kind: 'person',
      accountId: 'p',
      name: 'Piotr',
    });
    act(() => useToolStore.getState().setTool('comment'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Comment by Olga' }));
    await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'for Olga');
    await user.click(screen.getByRole('button', { name: 'Comment by Piotr' }));
    expect(
      (screen.getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement)
        .value,
    ).toBe('');
  });

  it('someone who cannot edit the file reads threads but gets no writing controls', async () => {
    const { doc, page, view } = await open();
    point(doc, page.id, 200, 200, OTHER);
    const unbind = bindWorkspaceEditAuthority(
      doc,
      createLocalWorkspaceEditAuthority(doc),
    );
    try {
      act(() => retireLocalWorkspaceEditAuthority(doc));
      act(() => useToolStore.getState().setTool('comment'));
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Comment by Olga' }));
      expect(
        within(
          screen.getByRole('dialog', { name: 'Comment thread' }),
        ).getByText('Hello'),
      ).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Message actions' }),
      ).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      await user.pointer({
        keys: '[MouseLeft]',
        target: catcher(view.container),
        coords: { clientX: 400, clientY: 400 },
      });
      expect(screen.queryByRole('dialog', { name: 'New comment' })).toBeNull();
    } finally {
      unbind();
    }
  });
});
