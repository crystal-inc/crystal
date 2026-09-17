import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@/features/editor/ui/editor';

const hooks = vi.hoisted(() => ({
  doc: {},
  useUndoKeyboard: vi.fn(),
  useUndoSelectionSidecar: vi.fn(),
  usePageChangeExitEditing: vi.fn(),
  useDuplicateKeyboard: vi.fn(),
  useSelectionShortcuts: vi.fn(),
}));

vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  // The layout asks for the realtime document the route may have opened; a
  // test shell opens none.
  useOptionalWorkspaceDoc: () => null,
  useWorkspaceDoc: () => hooks.doc,
}));

vi.mock('@/features/editor/core/workspace/useUndoKeyboard', () => ({
  useUndoKeyboard: hooks.useUndoKeyboard,
}));

vi.mock('@/features/editor/core/workspace/useUndo', () => ({
  useUndoSelectionSidecar: hooks.useUndoSelectionSidecar,
}));

vi.mock('@/features/editor/core/workspace/usePageChangeExitEditing', () => ({
  usePageChangeExitEditing: hooks.usePageChangeExitEditing,
}));

vi.mock('@/features/editor/core/workspace/useDuplicateKeyboard', () => ({
  useDuplicateKeyboard: hooks.useDuplicateKeyboard,
}));

vi.mock('@/features/editor/core/hooks/useSelectionShortcuts', () => ({
  useSelectionShortcuts: hooks.useSelectionShortcuts,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Editor.Provider', () => {
  it('installs editor workspace hooks and renders its children', () => {
    render(
      <Editor.Provider>
        <p>Editor workspace</p>
      </Editor.Provider>,
    );

    expect(screen.getByText('Editor workspace')).toBeTruthy();
    expect(hooks.useUndoKeyboard).toHaveBeenCalledWith(hooks.doc);
    expect(hooks.useUndoSelectionSidecar).toHaveBeenCalledWith(hooks.doc);
    expect(hooks.usePageChangeExitEditing).toHaveBeenCalledOnce();
    expect(hooks.useDuplicateKeyboard).toHaveBeenCalledOnce();
    expect(hooks.useSelectionShortcuts).toHaveBeenCalledOnce();
  });
});
