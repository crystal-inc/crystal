import { createElement, useState } from 'react';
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
  createTestComponentIndex,
} from '@repo/engine/testing';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';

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
