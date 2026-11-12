import { canvasReference, splitCanvasReferences } from '@repo/api-contracts';
import { createElement, createRef, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { page, userEvent } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import {
  InteractionTaskScope,
  KeyboardHandler,
  type SharedEngineContext,
} from '@repo/renderer';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { AgentUserMessageText } from '@/features/editor/ui/agent-chat/AgentUserMessageText';
import { nodeSceneTargets } from '@repo/engine/scene';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useCanvasChatReferences } from '@/features/editor/ui/ai/composer/useCanvasChatReferences';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';

it('deletes chat text while canvas keyboard shortcuts are active', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const graph = createStandaloneSceneGraph();
  const interactionTasks = new InteractionTaskScope();
  const changed = vi.fn();
  const handler = new KeyboardHandler();
  handler.init({
    interactionTasks,
    keyboard: {
      onKeydown: (listener: (event: KeyboardEvent) => void) => {
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
      },
    },
    state: {
      getEditingState: () => ({ nodeId: null }),
      getGraph: () => graph,
      getSelection: () => ({ targets: new Map() }),
      getActivePageId: () => 'page',
      getComponentIndex: () => createTestComponentIndex(graph),
      isEditable: () => false,
    },
  } as unknown as SharedEngineContext);

  function Harness() {
    const [value, setValue] = useState('abcd');
    return createElement(AiChatInput, {
      id: 'keyboard-input',
      surface: 'work-surface',
      value,
      onValueChange: (next: string) => {
        changed(next);
        setValue(next);
      },
      onSubmit: vi.fn(),
      onAttachFiles: () => [],
    });
  }

  const selectText = (start: number, end = start) => {
    const text = host.querySelector('.ProseMirror p')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  };

  try {
    flushSync(() => root.render(createElement(Harness)));
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    await input.click();
    selectText(4);
    await userEvent.keyboard('{Backspace}');
    await expect.poll(() => changed.mock.lastCall?.[0]).toBe('abc');
    await expect.element(input).toHaveTextContent('abc');

    // Forward deletion and selected-text deletion must keep working too.
    selectText(1);
    await userEvent.keyboard('{Delete}');
    await expect.poll(() => changed.mock.lastCall?.[0]).toBe('ac');
    selectText(0, 2);
    await userEvent.keyboard('{Backspace}');
    await expect.poll(() => changed.mock.lastCall?.[0]).toBe('');
  } finally {
    handler.destroy();
    await interactionTasks.awaitCurrentTasks();
    flushSync(() => root.unmount());
    host.remove();
  }
});

it('edits a canvas reference as one inline item without taking focus from the canvas', async () => {
  const host = document.createElement('div');
  const canvas = document.createElement('button');
  canvas.textContent = 'Canvas';
  document.body.append(host, canvas);
  const root = createRoot(host);
  const editor = createRef<AiPromptEditorHandle>();
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'hero', name: 'Hero' });
  graph.addNode({ ...createTestNode('frame'), id: 'footer', name: 'Footer' });
  graph.addNode({ ...createTestNode('frame'), id: 'nav', name: 'Navigation' });
  const detach = attachSceneGraph(graph);
  const selection = useSelectionStore.getState();
  const select = (ids: string[]) =>
    selection.setSelection(nodeSceneTargets(ids));
  const submitted = vi.fn();

  function Harness() {
    const [value, setValue] = useState('AB');
    useCanvasChatReferences(editor);
    return createElement(AiChatInput, {
      id: 'canvas-reference-input',
      surface: 'work-surface',
      value,
      onValueChange: setValue,
      editorRef: editor,
      onSubmit: (text) => {
        submitted(text);
        setValue('');
      },
    });
  }

  try {
    flushSync(() => root.render(createElement(Harness)));
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    await input.click();
    await userEvent.keyboard('{End}{ArrowLeft}');
    canvas.focus();

    const finishSelection = selection.beginSelectionInteraction();
    flushSync(() =>
      selection.setSelection(nodeSceneTargets(['hero']), 'preview'),
    );
    await expect.element(input).toHaveTextContent('AB');
    flushSync(() => finishSelection(true));
    expect(document.activeElement).toBe(canvas);
    await expect.element(input).toHaveTextContent('AHeroB');

    flushSync(() => select(['hero', 'footer']));
    await expect.element(input).toHaveTextContent('A2 nodesB');

    editor.current!.focus();
    await userEvent.keyboard('{ArrowLeft}X');
    await expect.element(input).toHaveTextContent('AX2 nodesB');
    canvas.focus();
    flushSync(() => select(['hero', 'footer', 'nav']));
    await expect.element(input).toHaveTextContent('AX3 nodes2 nodesB');
    editor.current!.focus();
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}{Backspace}');
    await expect.element(input).toHaveTextContent('AX2 nodesB');
    const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expect.element(input).toHaveTextContent('AX3 nodes2 nodesB');

    await page.getByRole('button', { name: 'Send' }).click();
    expect(submitted).toHaveBeenCalledWith(
      'AX[3 nodes](crystal-node:hero,footer,nav)[2 nodes](crystal-node:hero,footer)B',
    );
    expect(useSelectionStore.getState().selection.targets.size).toBe(3);
    flushSync(() => {
      select([]);
      select(['nav', 'footer', 'hero']);
    });
    await expect.element(input).toHaveTextContent('');
    flushSync(() => select(['footer']));
    await expect.element(input).toHaveTextContent('Footer');
  } finally {
    flushSync(() => root.unmount());
    selection.clearSelection();
    detach();
    host.remove();
    canvas.remove();
  }
});

it.each([false, true])(
  'removes deleted canvas context from the draft after typing: %s',
  async (typed) => {
    const host = document.createElement('div');
    const canvas = document.createElement('button');
    document.body.append(host, canvas);
    const root = createRoot(host);
    const editor = createRef<AiPromptEditorHandle>();
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('frame'), id: 'hero', name: 'Hero' });
    graph.addNode({ ...createTestNode('frame'), id: 'footer', name: 'Footer' });
    const detach = attachSceneGraph(graph);
    const submitted = vi.fn();
    function Harness() {
      const [value, setValue] = useState('Help ');
      useCanvasChatReferences(editor);
      return createElement(AiChatInput, {
        id: 'deleted-reference-input',
        surface: 'work-surface',
        value,
        onValueChange: setValue,
        editorRef: editor,
        onSubmit: submitted,
      });
    }
    try {
      flushSync(() => root.render(createElement(Harness)));
      const input = page.getByRole('textbox', { name: 'Ask AI' });
      editor.current!.focus('end');
      canvas.focus();
      flushSync(() =>
        useSelectionStore
          .getState()
          .setSelection(nodeSceneTargets(['hero', 'footer'])),
      );
      await expect.element(input).toHaveTextContent('Help 2 nodes');
      if (typed) {
        editor.current!.focus('end');
        await userEvent.keyboard(' please');
        canvas.focus();
      }
      flushSync(() => graph.removeNode('hero'));
      await expect
        .element(input)
        .toHaveTextContent(typed ? 'Help Footer please' : 'Help Footer');
      flushSync(() => graph.removeNode('footer'));
      await expect
        .element(input)
        .toHaveTextContent(typed ? 'Help please' : 'Help');
      expect(
        input.element().querySelector('.chat-inline-canvas-reference'),
      ).toBeNull();
      expect(document.activeElement).toBe(canvas);
      await page.getByRole('button', { name: 'Send' }).click();
      expect(submitted.mock.lastCall?.[0]).not.toContain('crystal-node:');
    } finally {
      flushSync(() => root.unmount());
      useSelectionStore.getState().clearSelection();
      detach();
      host.remove();
      canvas.remove();
    }
  },
);

it('follows the same canvas node in the draft and sent message across pages', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const doc = await WorkspaceTesting.open({ workspaceId: 'reference-rename' });
  const otherDoc = await WorkspaceTesting.open({
    workspaceId: 'other-document',
  });
  const firstPage = doc.getPages()[0]!;
  const secondPage = doc.getPage(doc.addPage('Other page'))!;
  const node = { ...createTestNode('frame'), id: 'hero', name: 'Hero' };
  firstPage.sceneGraph.addNode(node);
  otherDoc
    .getPages()[0]!
    .sceneGraph.addNode({ ...node, name: 'Unrelated Hero' });
  const draft = 'See [Hero](crystal-node:hero).';
  const editor = createRef<AiPromptEditorHandle>();

  function Harness({
    workspace,
    initial,
  }: {
    workspace: typeof doc;
    initial: string;
  }) {
    const [value, setValue] = useState(initial);
    // eslint-disable-next-line react/no-children-prop -- This provider requires children in createElement's typed props.
    return createElement(WorkspaceDocProvider, {
      value: workspace,
      children: [
        createElement(AiChatInput, {
          key: 'composer',
          id: 'rename-reference-input',
          surface: 'work-surface',
          value,
          onValueChange: setValue,
          editorRef: editor,
        }),
        createElement(AgentUserMessageText, { key: 'message', text: draft }),
      ],
    });
  }

  try {
    flushSync(() =>
      root.render(createElement(Harness, { workspace: doc, initial: draft })),
    );
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    const pill = input.getByText('Hero', { exact: true });
    await pill.click();
    expect(host.querySelector('.ProseMirror-selectednode')).toBeNull();

    flushSync(() => {
      firstPage.sceneGraph.removeNode(node.id);
      secondPage.sceneGraph.addNode({ ...node, name: 'New Hero' });
    });
    await expect.element(input).toHaveTextContent('See New Hero.');
    await expect
      .poll(
        () =>
          [...host.querySelectorAll('.chat-inline-canvas-reference')].filter(
            (reference) => reference.textContent === 'New Hero',
          ).length,
      )
      .toBe(2);

    const longName =
      'A very long title for the renamed frame on another canvas page';
    flushSync(() =>
      secondPage.sceneGraph.updateNode(node.id, { name: longName }),
    );
    await expect
      .poll(() => {
        const label = input
          .getByText(longName, { exact: true })
          .element().parentElement!;
        const style = getComputedStyle(label);
        return style.maskImage !== 'none' && style.textOverflow !== 'ellipsis';
      })
      .toBe(true);

    flushSync(() => secondPage.sceneGraph.removeNode(node.id));
    await expect.element(input).toHaveTextContent('See Hero.');
    flushSync(() =>
      secondPage.sceneGraph.addNode({ ...node, name: 'Restored Hero' }),
    );
    await expect.element(input).toHaveTextContent('See Restored Hero.');
    await expect
      .poll(() => {
        const label = input
          .getByText('Restored Hero', { exact: true })
          .element().parentElement!;
        return getComputedStyle(label).maskImage;
      })
      .toBe('none');

    editor.current!.focus();
    const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
    await userEvent.keyboard(`{${mod}>}a{/${mod}}`);
    const clipboardData = new DataTransfer();
    input.element().dispatchEvent(
      new ClipboardEvent('copy', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(clipboardData.getData('text/plain')).toBe('See [Restored Hero].');

    flushSync(() =>
      root.render(
        createElement(Harness, {
          key: 'other',
          workspace: otherDoc,
          initial: '',
        }),
      ),
    );
    input.element().dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.element(input).toHaveTextContent('See [Restored Hero].');
    expect(
      input.element().querySelector('.chat-inline-canvas-reference'),
    ).toBeNull();
  } finally {
    flushSync(() => root.unmount());
    await doc.destroy();
    await otherDoc.destroy();
    host.remove();
  }
});

it('places the focus hint beside the placeholder and fades only clipped text', async () => {
  const host = document.createElement('div');
  host.style.width = '230px';
  document.body.append(host);
  const root = createRoot(host);
  const placeholder =
    'Describe what you would like to create or edit in this document';

  try {
    flushSync(() =>
      root.render(
        createElement(AiChatInput, {
          id: 'focus-hint-chat',
          surface: 'work-surface',
          value: '',
          onValueChange: () => {},
          editorRef: createRef<AiPromptEditorHandle>(),
          placeholder,
          focusHint: '⌘E to focus',
        }),
      ),
    );
    const hint = page.getByText('⌘E to focus');
    const prompt = host.querySelector<HTMLElement>('.overflow-fade-text')!;
    expect(prompt).not.toBeNull();
    await expect.poll(() => prompt.hasAttribute('data-overflowing')).toBe(true);
    const promptRect = prompt.getBoundingClientRect();
    const hintRect = hint.element().getBoundingClientRect();
    expect(hintRect.left).toBeGreaterThanOrEqual(promptRect.right);
    expect(Math.abs(hintRect.top - promptRect.top)).toBeLessThan(2);

    host.style.width = '850px';
    await expect
      .poll(() => prompt.hasAttribute('data-overflowing'))
      .toBe(false);
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    await input.click();
    await expect.element(hint).not.toBeVisible();
    expect(input.element().getAttribute('aria-placeholder')).toBe(placeholder);
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});

it('restores the canvas selection on opening without duplicating the draft or the sent reference', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame'), id: 'hero', name: 'Hero' });
  graph.addNode({ ...createTestNode('frame'), id: 'footer', name: 'Footer' });
  const detach = attachSceneGraph(graph);
  const selection = useSelectionStore.getState();
  const select = (id: string) => selection.setSelection(nodeSceneTargets([id]));
  const canvasReferenceState = { submittedIds: null };

  function Composer({
    value,
    setValue,
  }: {
    value: string;
    setValue(value: string): void;
  }) {
    const editor = useRef<AiPromptEditorHandle>(null);
    useCanvasChatReferences(editor);
    // eslint-disable-next-line react-hooks/refs -- Passes the ref as a prop without reading its current value.
    return createElement(AiChatInput, {
      id: 'reopened-chat',
      surface: 'work-surface',
      value,
      onValueChange: setValue,
      editorRef: editor,
      canvasReferenceState,
      focusHint: '⌘E to focus',
      onSubmit: () => setValue(''),
    });
  }

  function Harness() {
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState('Inspect ');
    return [
      createElement(
        'button',
        { key: 'toggle', onClick: () => setOpen(!open) },
        'Toggle chat',
      ),
      createElement(
        'button',
        {
          key: 'recover',
          onClick: () => setValue((current) => 'Recovered request\n' + current),
        },
        'Recover request',
      ),
      open && createElement(Composer, { key: 'chat', value, setValue }),
    ];
  }

  try {
    flushSync(() => root.render(createElement(Harness)));
    select('hero');
    const toggle = page.getByRole('button', { name: 'Toggle chat' });
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    await toggle.click();
    await expect.element(input).toHaveTextContent('Inspect Hero');
    const hint = page.getByText('⌘E to focus');
    expect(hint.query()).toBeNull();
    await toggle.click();
    await toggle.click();
    await expect.element(input).toHaveTextContent('Inspect Hero');

    await toggle.click();
    selection.clearSelection();
    await toggle.click();
    await expect.element(input).toHaveTextContent('Inspect');

    select('hero');
    await expect.element(input).toHaveTextContent('Inspect Hero');
    await input.click();
    expect(hint.query()).toBeNull();
    await userEvent.keyboard('{End} please');
    await toggle.click();
    selection.clearSelection();
    await toggle.click();
    await expect.element(input).toHaveTextContent('Inspect Hero please');

    await toggle.click();
    select('footer');
    await toggle.click();
    await expect.element(input).toHaveTextContent('Inspect Hero pleaseFooter');

    await page.getByRole('button', { name: 'Send' }).click();
    await expect.element(input).toHaveTextContent('');
    await toggle.click();
    await toggle.click();
    await expect.element(input).toHaveTextContent('');
    await expect.element(hint).toBeVisible();

    await toggle.click();
    select('hero');
    await toggle.click();
    await expect.element(input).toHaveTextContent('Hero');
    await page.getByRole('button', { name: 'Recover request' }).click();
    await expect.element(input).toHaveTextContent('Recovered requestHero');
    await toggle.click();
    selection.clearSelection();
    await toggle.click();
    await expect.element(input).toHaveTextContent('Recovered request');
    await expect.element(input.getByText('Hero')).not.toBeInTheDocument();
  } finally {
    flushSync(() => root.unmount());
    selection.clearSelection();
    detach();
    host.remove();
  }
});

it('keeps same-ID references from separate workspaces distinct through draft restore and submission', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const localPage = doc.getPages()[0]!;
  localPage.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: 'hero',
    name: 'Local Hero',
  });
  const local = {
    label: 'Local Hero',
    nodeIds: ['hero'],
    source: { documentId: doc.id, pageId: localPage.id },
  };
  const foreign = {
    label: 'Foreign Hero',
    nodeIds: ['hero'],
    source: { documentId: 'other-workspace', pageId: 'other-page' },
  };
  const editor = createRef<AiPromptEditorHandle>();
  const submitted = vi.fn();
  function Harness() {
    const [value, setValue] = useState('');
    // eslint-disable-next-line react/no-children-prop -- This provider requires children in createElement's typed props.
    return createElement(WorkspaceDocProvider, {
      value: doc,
      children: createElement(AiChatInput, {
        id: 'scoped-reference-input',
        surface: 'work-surface',
        value,
        onValueChange: setValue,
        editorRef: editor,
        onSubmit: (text) => {
          submitted(text);
          setValue('');
        },
      }),
    });
  }
  try {
    flushSync(() => root.render(createElement(Harness)));
    const input = page.getByRole('textbox', { name: 'Ask AI' });
    flushSync(() => {
      editor.current!.updateCanvasReference(local);
      editor.current!.commitCanvasReference();
      editor.current!.updateCanvasReference(foreign, true);
    });
    await expect.element(input).toHaveTextContent('Local HeroForeign Hero');
    await page.getByRole('button', { name: 'Send' }).click();
    expect(splitCanvasReferences(submitted.mock.lastCall![0])).toEqual([
      local,
      foreign,
    ]);
    expect(submitted).toHaveBeenCalledWith(
      canvasReference(local) + canvasReference(foreign),
    );
    flushSync(() => editor.current!.updateCanvasReference(foreign, true));
    await expect.element(input).toHaveTextContent('');
    flushSync(() => editor.current!.updateCanvasReference(local, true));
    await expect.element(input).toHaveTextContent('Local Hero');
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    await doc.destroy();
  }
});
