import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FIRST_PANEL_SPACE_PANE } from '@/features/editor/core/editor-space/panelSpacePanes';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';

// Where a code project preview opens is decided by openCodeProject (a780686e1);
// the editor space, tab owner and host are its only collaborators here.
const mock = vi.hoisted(() => {
  const content = { close: vi.fn() };
  const preview = { open: vi.fn() };
  return {
    content,
    preview,
    createBrowser: vi.fn((): typeof content | null => content),
    entry: vi.fn(() => preview),
    focusBrowserSpace: vi.fn((_match: (adapter: unknown) => boolean) => false),
    openBrowserSpace: vi.fn((_content: unknown) => true),
    open: vi.fn((_content: unknown, _options: unknown) => true),
  };
});
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useEditorTabsOwner: () => ({
    controller: {},
    createBrowser: mock.createBrowser,
    previews: { entry: mock.entry },
  }),
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({
    focusBrowserSpace: mock.focusBrowserSpace,
    openBrowserSpace: mock.openBrowserSpace,
    open: mock.open,
  }),
}));
vi.mock('@/features/editor/core/workspace/WorkspaceDocContext', () => ({
  useWorkspaceDoc: () => ({ id: 'canvas' }),
  useOptionalWorkspaceDocumentBinding: () => null,
}));
vi.mock('@/features/workspace-runtime/workspaceDocumentReferences', () => ({
  getWorkspaceDocumentRef: () => undefined,
}));
vi.mock('@/features/workspace-runtime/WorkspaceRuntimeProvider', () => ({
  useOptionalWorkspaceDocumentService: () => null,
}));
vi.mock('@/features/workspace-catalog', () => ({
  useOptionalWorkspaceCatalog: () => null,
  workspaceReferenceForCatalog: vi.fn(),
}));
vi.mock('@/features/editor/core/workspace/workspaceViewIdentity', () => ({
  useWorkspaceViewIdentity: () => ({ key: 'canvas' }),
}));
vi.mock('@/features/editor/core/hooks/useCanvasState', () => ({
  useCanvasPorts: () => ({}),
}));
vi.mock('@/features/editor/core/hooks/usePage', () => ({
  usePageActions: () => ({}),
}));
vi.mock('@/features/editor/core/hooks/useEditorNavigationIntent', () => ({
  useEditorNavigationIntent: () => () => undefined,
}));
vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({}),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({ browser: {} }),
}));

afterEach(() => {
  vi.clearAllMocks();
  mock.createBrowser.mockImplementation(() => mock.content);
  mock.focusBrowserSpace.mockImplementation(() => false);
  mock.openBrowserSpace.mockImplementation(() => true);
});

const project = { id: 'project', name: 'Storefront', workspaceId: 'canvas' };
const openCodeProject = () =>
  renderHook(() => useEditorTabActions()).result.current.openCodeProject;

it('opens a new preview in a Space beside the design, leaving Main alone', () => {
  expect(openCodeProject()(project)).toBe(true);
  expect(mock.createBrowser).toHaveBeenCalledExactlyOnceWith(
    FIRST_PANEL_SPACE_PANE,
    null,
    'canvas',
    project,
  );
  expect(mock.openBrowserSpace).toHaveBeenCalledExactlyOnceWith(mock.content);
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.entry).toHaveBeenCalledWith(project);
  expect(mock.preview.open).toHaveBeenCalledOnce();
});

it('reuses the view already showing this project instead of opening another', () => {
  mock.focusBrowserSpace.mockImplementation(() => true);
  expect(openCodeProject()(project)).toBe(true);
  expect(mock.createBrowser).not.toHaveBeenCalled();
  expect(mock.openBrowserSpace).not.toHaveBeenCalled();
  expect(mock.preview.open).toHaveBeenCalledOnce();
  // It looks for this project of this workspace, and nothing else.
  const matches = mock.focusBrowserSpace.mock.calls[0]![0];
  const view = (workspaceId: string, id: string) => ({
    browser: { workspaceId, codeProject: { id } },
  });
  expect(matches(view('canvas', 'project'))).toBe(true);
  expect(matches(view('canvas', 'other'))).toBe(false);
  expect(matches(view('other', 'project'))).toBe(false);
  expect(matches({ browser: { workspaceId: 'canvas' } })).toBeFalsy();
});

it('closes the new view and reports failure when no Space can take it', () => {
  mock.openBrowserSpace.mockImplementation(() => false);
  expect(openCodeProject()(project)).toBe(false);
  expect(mock.content.close).toHaveBeenCalledOnce();
  expect(mock.preview.open).not.toHaveBeenCalled();
});

it('replaces the requested view without looking for another one', () => {
  const target = {
    paneId: FIRST_PANEL_SPACE_PANE,
    anchor: null,
    viewId: 'recent',
  };
  expect(openCodeProject()(project, target)).toBe(true);
  expect(mock.focusBrowserSpace).not.toHaveBeenCalled();
  expect(mock.open).toHaveBeenCalledExactlyOnceWith(mock.content, {
    replace: target,
  });
  expect(mock.openBrowserSpace).not.toHaveBeenCalled();
  expect(mock.preview.open).toHaveBeenCalledOnce();
});
