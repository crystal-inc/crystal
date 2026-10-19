import { describe, expect, it } from 'vitest';
import { resolveActiveEditorPane } from '@/features/editor/core/workspace/useActiveEditorPane';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';

const tab = (viewId: string) =>
  ({
    adapter: { descriptor: { viewId, paneId: 'side' } },
  }) as unknown as EditorPaneContent;

describe('resolveActiveEditorPane', () => {
  const sidePane = { tabs: [tab('side-a'), tab('side-b')] };

  it('is the side pane when a side view holds focus', () => {
    expect(resolveActiveEditorPane('side-b', sidePane)).toBe('side');
  });

  it('is Main for the main canvas', () => {
    expect(resolveActiveEditorPane('main-canvas', sidePane)).toBe('main');
  });

  it('falls back to Main when nothing is focused or there is no side pane', () => {
    expect(resolveActiveEditorPane(null, sidePane)).toBe('main');
    expect(resolveActiveEditorPane('side-a', undefined)).toBe('main');
  });

  it('reads a focused view that is not in the side pane as Main', () => {
    expect(resolveActiveEditorPane('closed-view', sidePane)).toBe('main');
  });
});
