import userEvent from '@testing-library/user-event';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorLoadingSurface } from '@/features/editor/templates/primary/EditorLoadingSurface';
import { SIDEBAR_DEFAULT_WIDTH } from '@/shared/app-shell/sidebar/useSidebarPanel';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { MainCanvasLoadingPlaceholder } from '@/features/editor/templates/primary/MainCanvasLoadingPlaceholder';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import { APP_SHELL_BAR_HEIGHT, WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import { installSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';
import { confirmSceneMirrorPage } from '@/features/editor/core/render-mirror/sceneMirrorPreview';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';

// Main's saved view of the file, as the editor space would hand it over.
const savedViews = vi.hoisted(() => new Map<string, unknown>());
const warm = vi.hoisted(() => ({
  fonts: vi.fn(async () => {}),
  measurement: vi.fn(async () => {}),
}));
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: warm.fonts,
}));
vi.mock('@/platform/clientHostRegistry', async (original) => ({
  ...(await original<object>()),
  getOptionalClientHost: () => ({
    renderer: { kind: 'native', prepareTextMeasurement: warm.measurement },
  }),
}));
// Account authentication is covered by ProductApp.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));
vi.mock('@/features/editor/core/workspace/EditorSpaceContext', () => ({
  useEditorSpace: () => ({
    persistenceEnabled: true,
    getMainViewState: (key: string) => savedViews.get(key),
  }),
}));
const viewer = vi.hoisted(() => ({
  show: vi.fn(),
  teardown: vi.fn(),
  applyDeltas: vi.fn(async () => 0),
  registerFont: vi.fn(),
  registerAsset: vi.fn(),
  setBackground: vi.fn(),
}));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: async () => viewer,
}));

const recording = {
  wireVersion: 12,
  bulk: new Uint8Array([1]),
  deltas: [],
  fonts: [],
  assets: [],
  background: null,
  // The camera the picture was recorded through: not where Main opens now.
  byteLength: 1,
};
const savedView = (pageId: string) => ({
  workspaceId: 'file',
  pageId,
  camera: { x: -200, y: 100, scale: 0.5 },
  pageCameras: { other: { x: 0, y: 0, scale: 2 } },
  selection: { targets: [] },
});

afterEach(() => {
  cleanup();
  savedViews.clear();
  viewer.show.mockClear();
});

describe('EditorLoadingSurface', () => {
  it('starts shared fonts and measurement code before the local document exists', () => {
    warm.fonts.mockClear();
    warm.measurement.mockClear();
    const view = render(
      <EditorLoadingSurface
        onBack={() => {}}
        workspaceId='cold'
        reference={{
          workspaceId: 'cold',
          origin: { kind: 'local', libraryId: 'lib', accountId: 'reader' },
        }}
      />,
    );
    expect(warm.fonts).toHaveBeenCalledOnce();
    expect(warm.measurement).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('reads only the selected native library picture when document ids coincide', async () => {
    const reference = {
      workspaceId: 'same-id',
      origin: {
        kind: 'local' as const,
        accountId: 'reader',
        libraryId: 'selected-library',
      },
    };
    savedViews.set(workspaceViewIdentity('same-id', reference).key, {
      ...savedView('p'),
      workspaceId: 'same-id',
    });
    const read = vi.fn(async () => null);
    const release = installSceneMirrorStore({
      read,
      write: async () => {},
      readStill: async () => null,
      writeStill: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface
        onBack={() => {}}
        workspaceId='same-id'
        reference={reference}
      />,
    );
    try {
      await vi.waitFor(() =>
        expect(read).toHaveBeenCalledWith(
          workspaceViewIdentity('same-id', reference).key,
        ),
      );
      expect(read).not.toHaveBeenCalledWith('same-id');
    } finally {
      view.unmount();
      release();
    }
  });

  it('shows the picture through the camera Main opens its page with', async () => {
    savedViews.set('file', savedView('page'));
    const release = installSceneMirrorStore({
      read: async () => ({
        workspaceId: 'file',
        pageId: 'page',
        firstPage: true,
        savedAt: 1,
        recording,
      }),
      write: async () => {},
      readStill: async () => null,
      writeStill: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface onBack={() => {}} workspaceId='file' />,
    );
    try {
      // The editor camera in render-core's world units, like the canvas pushes it.
      await vi.waitFor(() =>
        expect(viewer.show).toHaveBeenCalledWith({
          x: -400,
          y: 200,
          scale: 0.5,
        }),
      );
    } finally {
      view.unmount();
      release();
    }
  });

  it('shows no picture of a page this device has no camera for', async () => {
    // The picture is of `page`, which Main never showed here: the canvas will
    // frame it anew, somewhere the picture cannot know.
    savedViews.set('second', { ...savedView('other'), workspaceId: 'second' });
    const read = vi.fn(async () => ({
      workspaceId: 'second',
      pageId: 'page',
      firstPage: true,
      savedAt: 1,
      recording,
    }));
    const release = installSceneMirrorStore({
      read,
      write: async () => {},
      readStill: async () => null,
      writeStill: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface onBack={() => {}} workspaceId='second' />,
    );
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(viewer.show).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      release();
    }
  });

  it('shows no picture kept before it was known to be of the first page', async () => {
    // Kept by an older build, of whichever page was shown last: the canvas
    // opens on the first page, which it may not be.
    savedViews.set('third', { ...savedView('page'), workspaceId: 'third' });
    const read = vi.fn(async () => ({
      workspaceId: 'third',
      pageId: 'page',
      savedAt: 1,
      recording,
    }));
    const release = installSceneMirrorStore({
      read,
      write: async () => {},
      readStill: async () => null,
      writeStill: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface onBack={() => {}} workspaceId='third' />,
    );
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(viewer.show).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      release();
    }
  });

  it('takes the picture away once the document opens on another page', async () => {
    // Kept as the first page; since then another page was moved above it.
    savedViews.set('fourth', { ...savedView('page'), workspaceId: 'fourth' });
    const release = installSceneMirrorStore({
      read: async () => ({
        workspaceId: 'fourth',
        pageId: 'page',
        firstPage: true,
        savedAt: 1,
        recording,
      }),
      write: async () => {},
      readStill: async () => null,
      writeStill: async () => {},
      close: () => {},
    });
    const view = render(
      <EditorLoadingSurface onBack={() => {}} workspaceId='fourth' />,
    );
    try {
      await vi.waitFor(() => expect(viewer.show).toHaveBeenCalled());
      viewer.teardown.mockClear();
      confirmSceneMirrorPage('fourth', 'page');
      expect(viewer.teardown).not.toHaveBeenCalled();
      confirmSceneMirrorPage('fourth', 'moved-up');
      expect(viewer.teardown).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      release();
    }
  });

  it('announces loading once and keeps the ways out available', async () => {
    const onBack = vi.fn();
    render(<EditorLoadingSurface onBack={onBack} />);

    const surface = screen.getByRole('region', { name: 'Opening file' });
    expect(surface.getAttribute('aria-busy')).toBe('true');
    // The canvas pane is decoration beside the single loading announcement.
    expect(screen.getAllByRole('status')).toEqual([
      screen.getByRole('status', { name: 'Opening file' }),
    ]);
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'Workspace actions' }),
    ).toBeNull();
    expect(screen.queryByText('Layers')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show inspector' })).toBeNull();
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    expect(
      Array.from(surface.querySelectorAll('button')).filter(
        (button) => !button.closest('[inert]'),
      ),
    ).toEqual([
      back,
      screen.getByRole('button', { name: "What's new" }),
      screen.getByRole('button', { name: 'Feedback' }),
      screen.getByRole('button', { name: 'Collapse sidebar' }),
    ]);
    expect(screen.getByRole('navigation', { name: 'Projects' })).toBeTruthy();

    const workSurface = [...surface.querySelectorAll<HTMLElement>('div')].find(
      (element) => element.style.top === `${APP_SHELL_BAR_HEIGHT}px`,
    );

    expect(workSurface).toBeDefined();
    // Where the container will be: past the sidebar, one gutter from each edge.
    expect(workSurface!.style.left).toBe(
      `${SIDEBAR_DEFAULT_WIDTH + WORK_SURFACE_GUTTER}px`,
    );
    expect(workSurface!.style.right).toBe(`${WORK_SURFACE_GUTTER}px`);
    expect(workSurface!.style.bottom).toBe(`${WORK_SURFACE_GUTTER}px`);

    await userEvent.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe('MainCanvasLoadingPlaceholder', () => {
  beforeEach(() => {
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
  });

  it('covers the canvas until the renderer reports the first painted frame', () => {
    render(<MainCanvasLoadingPlaceholder />);
    const placeholder = screen.getByRole('status', { name: 'Loading canvas' });
    expect(placeholder.classList.contains('pointer-events-none')).toBe(true);

    // Ready is engine initialization. Nothing is drawn yet.
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }),
    );
    expect(screen.getByRole('status', { name: 'Loading canvas' })).toBe(
      placeholder,
    );

    act(() => useRendererStatusStore.getState().markFirstFramePainted(null));
    expect(screen.queryByRole('status', { name: 'Loading canvas' })).toBeNull();
    // It fades rather than vanishing, then leaves the tree.
    expect(placeholder.classList.contains('opacity-0')).toBe(true);
    expect(placeholder.classList.contains('duration-150')).toBe(true);
    expect(
      placeholder.classList.contains('motion-reduce:transition-none'),
    ).toBe(true);
    expect(placeholder.isConnected).toBe(true);

    fireEvent.transitionEnd(placeholder);
    expect(placeholder.isConnected).toBe(false);
  });

  it('paints the colour a file states as a colour only', () => {
    const { rerender } = render(
      <EditorCanvasPlaceholder canvasColor='#123456' />,
    );
    const { style } = screen.getByRole('status', { name: 'Loading canvas' });
    expect(style.backgroundColor).toBe('rgb(18, 52, 86)');
    rerender(
      <EditorCanvasPlaceholder canvasColor='url(https://files.test/seen.png)' />,
    );
    expect(style.cssText).not.toContain('url(');
  });

  it('gives way to the fatal overlay when the renderer cannot run', () => {
    render(<MainCanvasLoadingPlaceholder />);

    act(() =>
      useRendererStatusStore
        .getState()
        .setRendererStatus({ kind: 'fatal', reason: 'no WebGL' }),
    );
    expect(screen.queryByRole('status', { name: 'Loading canvas' })).toBeNull();
  });
});
