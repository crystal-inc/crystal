import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useEditorAgentsPanels } from '@/features/editor/core/hooks/useEditorAgentsPanels';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('keeps separate right-side chat widths for Design and Code and shares them across documents', () => {
  const mount = () =>
    renderHook(
      ({ mode }: { mode: EditorMode }) => useEditorAgentsPanels(mode),
      { initialProps: { mode: 'design' as EditorMode } },
    );
  const first = mount();
  expect(first.result.current.active.state.size).toBe(420);
  act(() => first.result.current.active.actions.resize(480));
  first.rerender({ mode: 'code' });
  expect(first.result.current.active.state.size).toBe(560);
  act(() => first.result.current.active.actions.resize(630));
  first.rerender({ mode: 'design' });
  expect(first.result.current.active.state.size).toBe(480);
  first.unmount();
  const second = mount();
  expect(second.result.current.active.state.size).toBe(480);
  second.rerender({ mode: 'code' });
  expect(second.result.current.active.state.size).toBe(630);
});

it('uses the existing Code width preference without narrowing the Tokens panel', () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 720);
  editorStorage.set(EDITOR_STORAGE_KEYS.codeWorkSpaceWidth, 640);
  const hook = renderHook(() => useEditorAgentsPanels('code'));
  expect(hook.result.current.active.state.size).toBe(640);
  act(() => hook.result.current.active.actions.resize(810));
  hook.unmount();
  expect(editorStorage.get(EDITOR_STORAGE_KEYS.workSpaceWidth, 0)).toBe(720);
  expect(editorStorage.get(EDITOR_STORAGE_KEYS.codeWorkSpaceWidth, 0)).toBe(
    810,
  );
});
