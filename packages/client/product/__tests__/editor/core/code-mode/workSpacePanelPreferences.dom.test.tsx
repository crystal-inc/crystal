import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useEditorWorkSpacePanels } from '@/features/editor/core/hooks/useEditorWorkSpacePanels';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import type { EditorMode } from '@/features/editor/core/code-mode/codeModePresentation';

afterEach(() => {
  cleanup();
  localStorage.clear();
});
it('keeps independent native panel state and flushes both widths on unmount for the next launch', () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 480);
  const hook = renderHook(
    ({ mode }: { mode: EditorMode }) => useEditorWorkSpacePanels(mode),
    { initialProps: { mode: 'design' as EditorMode } },
  );
  expect(hook.result.current.active.state).toMatchObject({
    size: 480,
    collapsed: true,
  });
  act(() => {
    hook.result.current.active.actions.toggle();
    hook.result.current.active.actions.resize(504);
  });
  hook.rerender({ mode: 'code' });
  expect(hook.result.current.active.state).toMatchObject({
    size: 560,
    collapsed: false,
  });
  act(() => {
    hook.result.current.active.actions.resize(816);
    hook.result.current.active.actions.toggle();
  });
  hook.rerender({ mode: 'design' });
  expect(hook.result.current.active.state).toMatchObject({
    size: 504,
    collapsed: false,
  });
  hook.rerender({ mode: 'code' });
  expect(hook.result.current.active.state).toMatchObject({
    size: 816,
    collapsed: true,
  });
  hook.unmount();
  const next = renderHook(
    ({ mode }: { mode: EditorMode }) => useEditorWorkSpacePanels(mode),
    { initialProps: { mode: 'design' as EditorMode } },
  );
  expect(next.result.current.active.state).toMatchObject({
    size: 504,
    collapsed: false,
  });
  next.rerender({ mode: 'code' });
  expect(next.result.current.active.state).toMatchObject({
    size: 816,
    collapsed: true,
  });
});
it('clamps corrupt or oversized mode widths and resets both profiles', () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceWidth, 'invalid');
  editorStorage.set(EDITOR_STORAGE_KEYS.codeWorkSpaceWidth, 5000);
  const { result, rerender } = renderHook(
    ({ mode }: { mode: EditorMode }) => useEditorWorkSpacePanels(mode),
    { initialProps: { mode: 'code' as EditorMode } },
  );
  expect(result.current.active.state.size).toBe(900);
  act(() => result.current.reset());
  expect(result.current.active.state).toMatchObject({
    size: 560,
    collapsed: false,
  });
  rerender({ mode: 'design' });
  expect(result.current.active.state).toMatchObject({
    size: 420,
    collapsed: true,
  });
});
it('opens a route-selected Design conversation without overriding the stored Code profile', () => {
  editorStorage.set(EDITOR_STORAGE_KEYS.workSpaceCollapsed, true);
  editorStorage.set(EDITOR_STORAGE_KEYS.codeWorkSpaceCollapsed, true);
  const { result, rerender } = renderHook(
    ({ mode }: { mode: EditorMode }) =>
      useEditorWorkSpacePanels(mode, { openInitially: true }),
    { initialProps: { mode: 'design' as EditorMode } },
  );
  expect(result.current.active.state.collapsed).toBe(false);
  rerender({ mode: 'code' });
  expect(result.current.active.state.collapsed).toBe(true);
});
