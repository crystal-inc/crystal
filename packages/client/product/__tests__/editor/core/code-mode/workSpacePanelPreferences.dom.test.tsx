import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useEditorAgentsPanel } from '@/features/editor/core/hooks/useEditorAgentsPanel';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('keeps and persists one Agents width through mode changes', () => {
  const first = renderHook((_mode: EditorMode) => useEditorAgentsPanel(), {
    initialProps: 'design' as EditorMode,
  });
  expect(first.result.current.state.size).toBe(420);
  act(() => first.result.current.actions.resize(480));
  first.rerender('code');
  expect(first.result.current.state.size).toBe(480);
  act(() => first.result.current.actions.resize(630));
  first.rerender('design');
  expect(first.result.current.state.size).toBe(630);
  first.unmount();
  const second = renderHook(() => useEditorAgentsPanel());
  expect(second.result.current.state.size).toBe(630);
});

it('uses the saved Design width and persists changes independently of Tokens', () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 720);
  editorStorage.set('panel:workSpace:code:width', 640);
  editorStorage.set(EDITOR_STORAGE_KEYS.agentsPanelWidth, 500);
  const hook = renderHook(() => useEditorAgentsPanel());
  expect(hook.result.current.state.size).toBe(500);
  act(() => hook.result.current.actions.resize(810));
  hook.unmount();
  expect(editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceWidth, 0)).toBe(720);
  expect(editorStorage.get(EDITOR_STORAGE_KEYS.agentsPanelWidth, 0)).toBe(810);
});
