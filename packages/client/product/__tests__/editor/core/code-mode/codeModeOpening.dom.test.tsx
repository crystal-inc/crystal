import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import * as platform from '@/platform';
import { RouterProvider } from '@/navigation/RouterProvider';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  CodeModeProvider,
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  EditorContentPresentation,
  useEditorSpace,
  EditorSpaceProvider,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { EditorModeSwitch } from '@/features/editor/templates/primary/EditorModeSwitch';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import {
  CODE_CANVAS_TAB,
  CODE_PROJECT_TAB,
  type CodeModePresentation,
} from '@/features/editor/core/code-mode/codeModePresentation';

const bounds = {
  application: { x: 0, y: 0, width: 1200, height: 800 },
  preview: { x: 400, y: 60, width: 780, height: 720 },
};
beforeEach(() => {
  // react-rnd reads its own placement to calculate the parent's coordinate origin.
  // jsdom has no layout, so provide that browser measurement at the DOM boundary.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const translate = this.style.transform.match(
        /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/,
      );
      return new DOMRect(
        Number(translate?.[1] ?? 0),
        Number(translate?.[2] ?? 0),
        Number.parseFloat(this.style.width) || 1200,
        Number.parseFloat(this.style.height) || 800,
      );
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps one canvas through mode changes and exposes read-only PiP after opening a preview', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'code-mode-opening' });
  const view = createPageCanvasSession(
    doc,
    doc.getPages()[0]!,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const page = doc.getPages()[0]!;
  const guest = createBrowserContent(
    { create: vi.fn(), openExternal: async () => {} },
    () => (
      <EditorContentPresentation>Project preview</EditorContentPresentation>
    ),
    null,
    {
      paneId: 'presentation',
      workspaceId: doc.id,
      codeProject: { id: 'app', name: 'App' },
    },
  )!;
  const user = userEvent.setup();
  const captured: { presentation: CodeModePresentation | null } = {
    presentation: null,
  };
  function Fixture() {
    const owner = useCodeModeOwner()!;
    const editor = useEditorSpace()!;
    const tabs = useEditorTabsOwner();
    useMountEffect(() => {
      captured.presentation = owner;
      tabs.controller.open(
        { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
        page.name,
      );
    });
    const mode = useEditorMode();
    return (
      <div style={{ position: 'relative', width: 1200, height: 800 }}>
        <EditorModeSwitch
          mode={mode}
          onChange={(next) => {
            owner?.setBounds(bounds);
            owner?.setMode(next);
          }}
        />
        <button
          onClick={() => {
            editor.present(
              guest,
              owner.isProjectVisible,
              undefined,
              owner,
              doc.id,
            );
            owner.placeViewInPip(CODE_PROJECT_TAB, [
              CODE_CANVAS_TAB,
              CODE_PROJECT_TAB,
            ]);
          }}
        >
          Open test preview
        </button>
        <EditorCanvases main={<canvas data-testid='live-canvas' />} />
      </div>
    );
  }
  const mounted = render(
    <WorkspaceDocProvider value={doc}>
      <CanvasSessionProvider value={view.session}>
        <EditorTabsProvider
          ownerId={crypto.randomUUID()}
          createCanvas={() => null}
          createBrowser={() => null}
        >
          <EditorSpaceProvider>
            <CodeModeProvider>
              <Fixture />
            </CodeModeProvider>
          </EditorSpaceProvider>
        </EditorTabsProvider>
      </CanvasSessionProvider>
    </WorkspaceDocProvider>,
  );
  try {
    const canvas = screen.getByTestId('live-canvas');
    const mode = screen.getByRole('switch', {
      name: 'Code mode',
      checked: false,
    });
    expect(
      screen.queryByText('Project previews are available in the desktop app.'),
    ).toBeNull();
    expect(document.querySelectorAll('[data-pane-shadow]')).toHaveLength(1);
    await user.click(mode);
    expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open test preview' }));
    await user.click(screen.getByRole('button', { name: 'Show app' }));
    act(() => captured.presentation?.finishTransition());
    expect(document.querySelectorAll('[data-pane-shadow]')).toHaveLength(0);
    expect(
      screen
        .getByRole('switch', { name: 'Code mode' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(screen.getByText('Project preview')).toBeTruthy();
    expect(screen.getByTestId('live-canvas')).toBe(canvas);
    expect(canvas.closest('[inert]')).not.toBeNull();
    const pip = screen.getByRole('region', { name: 'Canvas preview' });
    expect(pip.querySelector('header')).toBeNull();
    const navigation = screen.getByRole('button', {
      name: 'Show canvas',
    });
    act(() => captured.presentation?.move({ x: 30, y: 35 }));
    expect(pip.style.transform).toBe('translate(30px,35px)');
    const beforePan = view.session.binding.state.viewport.getState();
    const presentationScale = captured.presentation!.getCanvasTransform().scale;
    await user.keyboard('[Space>]');
    await user.pointer([
      {
        target: navigation,
        keys: '[MouseLeft>]',
        coords: { clientX: 40, clientY: 50 },
      },
      { coords: { clientX: 60, clientY: 80 } },
      { keys: '[/MouseLeft]' },
    ]);
    await user.keyboard('[/Space]');
    expect(pip.style.transform).toBe('translate(30px,35px)');
    const afterPan = view.session.binding.state.viewport.getState();
    expect((afterPan.x - beforePan.x) * presentationScale).toBeCloseTo(20);
    expect((afterPan.y - beforePan.y) * presentationScale).toBeCloseTo(30);
    await user.pointer([
      {
        target: navigation,
        keys: '[MouseLeft>]',
        coords: { clientX: 130, clientY: 100 },
      },
      { coords: { clientX: -20, clientY: 100 } },
    ]);
    expect(pip.style.transform).toBe('translate(-120px,35px)');
    await user.pointer({ keys: '[/MouseLeft]' });
    act(() => captured.presentation?.finishTransition());
    expect(pip.style.transform).toBe('translate(12px,12px)');
    expect(
      screen.queryByRole('button', { name: 'Restore picture-in-picture' }),
    ).toBeNull();

    await user.pointer([
      {
        target: navigation,
        keys: '[MouseLeft>]',
        coords: { clientX: 100, clientY: 100 },
      },
      { coords: { clientX: -75, clientY: 100 } },
      { keys: '[/MouseLeft]' },
    ]);
    act(() => captured.presentation?.finishTransition());
    const restore = screen.getByRole('button', {
      name: 'Restore picture-in-picture',
    });
    expect(screen.queryByRole('region', { name: 'Canvas preview' })).toBeNull();
    expect(screen.getByTestId('live-canvas')).toBe(canvas);
    const beforeDrag = Number.parseFloat(restore.style.top);
    await user.pointer([
      {
        target: restore,
        keys: '[MouseLeft>]',
        coords: { clientX: 10, clientY: 135 },
      },
      { coords: { clientX: 34, clientY: 220 } },
      { keys: '[/MouseLeft]' },
    ]);
    expect(Number.parseFloat(restore.style.top)).toBe(beforeDrag + 85);
    expect(screen.queryByRole('region', { name: 'Canvas preview' })).toBeNull();
    await user.click(restore);
    act(() => captured.presentation?.finishTransition());
    expect(captured.presentation?.getMainScreen()).toBe('app');
    expect(screen.getByRole('region', { name: 'Canvas preview' })).toBe(pip);
    expect(pip.style.transform).toBe('translate(12px,97px)');
    act(() => {
      captured.presentation?.park('left');
      captured.presentation?.finishTransition();
    });
    const leftHandle = screen.getByRole('button', {
      name: 'Restore picture-in-picture',
    });
    await user.pointer([
      {
        target: leftHandle,
        keys: '[MouseLeft>]',
        coords: { clientX: 10, clientY: 220 },
      },
      { coords: { clientX: 100, clientY: 220 } },
    ]);
    expect(pip.style.transform).toBe('translate(-210px,97px)');
    expect(screen.getByRole('region', { name: 'Canvas preview' })).toBe(pip);
    expect(getComputedStyle(pip).visibility).toBe('visible');
    expect(leftHandle.getAttribute('aria-hidden')).toBe('true');
    await user.pointer({ keys: '[/MouseLeft]' });
    act(() => captured.presentation?.finishTransition());
    expect(captured.presentation?.getMainScreen()).toBe('app');
    expect(screen.getByRole('region', { name: 'Canvas preview' })).toBe(pip);
    expect(pip.style.transform).toBe('translate(12px,97px)');
    await user.click(screen.getByRole('button', { name: 'Show canvas' }));
    expect(captured.presentation?.getMainScreen()).toBe('canvas');
    act(() => captured.presentation?.finishTransition());
    await user.click(screen.getByRole('button', { name: 'Show app' }));
    act(() => {
      captured.presentation?.finishTransition();
      captured.presentation?.park('right');
      captured.presentation?.finishTransition();
    });
    await user.click(screen.getByRole('tab', { name: page.name }));
    expect(captured.presentation?.getMainScreen()).toBe('canvas');
    expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
    const rightHandle = screen.getByRole('button', {
      name: 'Restore picture-in-picture',
    });
    expect(rightHandle.style.right).toBe('0px');
    await user.pointer([
      {
        target: rightHandle,
        keys: '[MouseLeft>]',
        coords: { clientX: 1190, clientY: 220 },
      },
      { coords: { clientX: 800, clientY: 220 } },
    ]);
    const appPip = screen.getByRole('region', { name: 'App preview' });
    expect(getComputedStyle(appPip).visibility).toBe('visible');
    expect(appPip.style.transform).toBe('translate(810px,97px)');
    expect(rightHandle.getAttribute('aria-hidden')).toBe('true');
    await user.pointer({ keys: '[/MouseLeft]' });
    act(() => captured.presentation?.finishTransition());
    expect(captured.presentation?.getMainScreen()).toBe('canvas');
    expect(
      screen.getByRole('region', { name: 'App preview' }).style.transform,
    ).toBe('translate(810px,97px)');
    await user.click(screen.getByRole('switch', { name: 'Code mode' }));
    expect(
      screen.queryByText('Project previews are available in the desktop app.'),
    ).toBeNull();
    expect(screen.getByTestId('live-canvas')).toBe(canvas);
    expect(canvas.closest('[inert]')).toBeNull();
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
  } finally {
    mounted.unmount();
    guest.close();
    view.close();
    await doc.destroy();
  }
});

// Borrowing needs a browser beside Main, which only Spaces can open.
it.skipIf(!SPACES_ENABLED).each([
  { overMain: false, late: false },
  { overMain: true, late: false },
  { overMain: false, late: true },
])(
  'borrows the existing side browser in Code without a new session (%j)',
  async ({ overMain, late }) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'code-mode-browser',
    });
    const page2 = doc.getPage(doc.addPage('Page 2'))!;
    const view = createPageCanvasSession(
      doc,
      page2,
      {
        viewId: 'main-canvas',
        paneId: 'main',
        resource: { kind: 'canvas', key: doc.id },
      },
      () => true,
    );
    const state: BrowserState = {
      url: 'http://localhost:3000',
      title: 'Project',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      errorUrl: null,
      notice: null,
      focused: false,
      profilePersistent: false,
      documentId: 0,
      picking: false,
      selection: null,
    };
    const closed = vi.fn(async () => {});
    const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
    const host: BrowserHost = {
      openExternal: async () => {},
      create: vi.fn(() => ({
        readiness: Promise.resolve(),
        getSnapshot: () => state,
        subscribe: () => () => {},
        navigate: async () => {},
        back: async () => {},
        forward: async () => {},
        reload: async () => {},
        stop: async () => {},
        focus: async () => {},
        updateView: async () => {},
        screenshot: async () => image,
        close: closed,
      })),
    };
    const restoreHost = vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...platform.getClientHost(),
      browser: host,
      localAi: {
        bindPrincipal: async () => {},
        deviceId: async () => 'device',
        publicKey: async () => 'key',
        signDeviceChallenge: async () => 'signature',
        discover: async () => ({ models: [], diagnostics: [] }),
        execute: () => ({
          [Symbol.asyncIterator]: () => ({
            next: async () => ({ done: true, value: undefined }),
          }),
        }),
        acknowledge: async () => {},
        status: async () => null,
        dispose: async () => {},
        codeProject: async (_workspace, input) => {
          if (input.action !== 'reserve')
            throw new Error('Unexpected preview request');
          return {
            reservation: {
              leaseId: null,
              project: {
                id: 'app-1',
                name: 'App',
                directory: '/app',
                status: 'ready',
              },
            },
          };
        },
      },
    });
    const ownerId = crypto.randomUUID();
    let tabs!: ReturnType<typeof useEditorTabsOwner>;
    let paneOwner!: NonNullable<ReturnType<typeof useEditorSpace>>;
    let presentation!: CodeModePresentation;
    function Browser({ request }: { request: BrowserContentRequest }) {
      const editor = useEditorSpace();
      useMountEffect(() => {
        const unregister = editor?.space.register(request.adapter);
        request.start(() => {});
        return unregister;
      });
      return (
        <EditorContentPresentation>
          <div
            data-testid={
              request.codeProject ? 'existing-browser' : 'regular-browser'
            }
          >
            {request.codeProject ? 'Project preview' : 'Regular browser'}
          </div>
        </EditorContentPresentation>
      );
    }
    const browser = createBrowserContent(
      host,
      (request) => <Browser request={request} />,
      'http://localhost:3000',
      {
        paneId: 'side',
        workspaceId: doc.id,
        codeProject: { id: 'app-1', name: 'App' },
      },
    )!;
    const regular = createBrowserContent(
      host,
      (request) => <Browser request={request} />,
      'http://localhost:4000',
      { paneId: 'main', workspaceId: doc.id },
    )!;
    function Fixture() {
      const fixtureTabs = useEditorTabsOwner();
      const fixtureEditor = useEditorSpace()!;
      const owner = useCodeModeOwner()!;
      useMountEffect(() => {
        tabs = fixtureTabs;
        paneOwner = fixtureEditor;
        presentation = owner;
        tabs.controller.open(
          {
            kind: 'canvas',
            workspaceId: doc.id,
            pageId: doc.getPages()[0]!.id,
          },
          'Page 1',
        );
        tabs.controller.open(
          { kind: 'canvas', workspaceId: doc.id, pageId: page2.id },
          'Page 2',
        );
      });
      const mode = useEditorMode();
      const editor = useEditorSpace();
      return (
        <div style={{ position: 'relative', width: 1200, height: 800 }}>
          <button onClick={() => editor?.open(browser)}>Open preview</button>
          <button
            onClick={() => {
              void editor
                ?.openCodeProjectPreview(
                  { id: 'app-1', name: 'App', workspaceId: doc.id },
                  true,
                  true,
                )
                .then((opened) => {
                  if (opened)
                    owner.placeViewInPip(CODE_PROJECT_TAB, [
                      CODE_CANVAS_TAB,
                      CODE_PROJECT_TAB,
                    ]);
                });
            }}
          >
            Bring preview into Code
          </button>
          <button onClick={() => editor?.open(regular)}>
            Open regular browser
          </button>
          <EditorModeSwitch
            mode={mode}
            onChange={(next) => {
              owner?.setBounds(bounds);
              owner?.setMode(next);
            }}
          />
          <EditorCanvases main={<canvas />} />
        </div>
      );
    }
    const mounted = render(
      <RouterProvider>
        <WorkspaceDocProvider value={doc}>
          <CanvasSessionProvider value={view.session}>
            <EditorTabsProvider
              ownerId={ownerId}
              createCanvas={() => null}
              createBrowser={(paneId, url, workspaceId, codeProject) =>
                createBrowserContent(
                  host,
                  (request) => <Browser request={request} />,
                  url,
                  { paneId, workspaceId, codeProject },
                )
              }
            >
              <EditorSpaceProvider persistence={{ ownerId, content: {} }}>
                <CodeModeProvider>
                  <Fixture />
                </CodeModeProvider>
              </EditorSpaceProvider>
            </EditorTabsProvider>
          </CanvasSessionProvider>
        </WorkspaceDocProvider>
      </RouterProvider>,
    );
    const user = userEvent.setup();
    try {
      if (overMain)
        await user.click(
          screen.getByRole('button', { name: 'Open regular browser' }),
        );
      if (late) {
        await user.click(screen.getByRole('switch', { name: 'Code mode' }));
        expect(host.create).not.toHaveBeenCalled();
      }
      await user.click(screen.getByRole('button', { name: 'Open preview' }));
      if (!late)
        expect(
          screen.getByTestId('existing-browser').closest('#side-canvas-pane'),
        ).not.toBeNull();
      expect(host.create).toHaveBeenCalledTimes(overMain ? 2 : 1);
      const session = browser.adapter.browser!.getSession();
      const beforeTabs = tabs.controller.getSnapshot();
      const beforePanes = paneOwner.getPanes();
      if (!late)
        await user.click(screen.getByRole('switch', { name: 'Code mode' }));
      await user.click(
        screen.getByRole('button', { name: 'Bring preview into Code' }),
      );
      await screen.findByRole('button', { name: 'Show app' });
      expect(tabs.controller.getSnapshot()).toBe(beforeTabs);
      expect(paneOwner.getPanes()).toBe(beforePanes);
      expect(view.session.binding.state.page.getState().activePageId).toBe(
        page2.id,
      );
      expect(
        screen.queryByText(
          'Project previews are available in the desktop app.',
        ),
      ).toBeNull();
      expect(
        screen.getByTestId('existing-browser').closest('#side-canvas-pane'),
      ).toBeNull();
      expect(browser.adapter.browser!.getSession()).toBe(session);
      expect(screen.queryByTestId('regular-browser')).toBeNull();
      const liveCanvas = mounted.container.querySelector('canvas');
      const liveBrowser = screen.getByTestId('existing-browser');
      act(() => paneOwner.space.focus(browser.adapter.descriptor.viewId));
      expect(paneOwner.space.getFocusedViewId()).toBe(
        browser.adapter.descriptor.viewId,
      );
      await user.click(screen.getByRole('button', { name: 'Show app' }));
      act(() => presentation.finishTransition());
      await user.click(screen.getByRole('button', { name: 'Show canvas' }));
      expect(
        screen.queryByRole('region', { name: 'Canvas preview' }),
      ).toBeNull();
      expect(liveBrowser.closest('[data-app-pip]')).not.toBeNull();
      act(() => presentation.finishTransition());
      expect(paneOwner.space.getFocusedViewId()).toBe('main-canvas');
      const browserLayout = liveBrowser.closest<HTMLElement>(
        '[data-scaled-browser-layout]',
      );
      expect(browserLayout?.style.width).toBe(`${bounds.preview.width}px`);
      expect(browserLayout?.style.height).toBe(`${bounds.preview.height}px`);
      expect(browserLayout?.style.transform).toMatch(/^scale\(0\./);
      expect(mounted.container.querySelector('canvas')).toBe(liveCanvas);
      expect(screen.getByTestId('existing-browser')).toBe(liveBrowser);
      expect(host.create).toHaveBeenCalledTimes(overMain ? 2 : 1);
      expect(tabs.controller.getSnapshot()).toBe(beforeTabs);
      expect(paneOwner.getPanes()).toBe(beforePanes);
      const show = vi.spyOn(paneOwner, 'show');
      const select = vi.spyOn(paneOwner, 'select');
      const execute = createBrowserToolExecution({
        workspaceId: doc.id,
        editor: {
          ...paneOwner,
          getFocusedViewId: paneOwner.space.getFocusedViewId,
        },
        create: () => null,
        assertAccess() {},
      });
      const viewId = browser.adapter.descriptor.viewId;
      const list = () => execute({ action: 'list' }, 'list');
      expect(await list()).toMatchObject({
        result: {
          views: expect.arrayContaining([
            expect.objectContaining({ viewId, visible: true }),
          ]),
        },
      });
      act(() => {
        presentation.finishTransition();
        presentation.move({ x: -200, y: 120 });
        presentation.park();
        presentation.finishTransition();
      });
      expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
      expect(await list()).toMatchObject({
        result: {
          views: expect.arrayContaining([
            expect.objectContaining({
              viewId,
              selected: true,
              visible: false,
              focused: false,
            }),
          ]),
        },
      });
      expect(
        await execute({ action: 'screenshot', viewId }, 'capture'),
      ).toMatchObject({
        result: { viewId, selected: true, visible: false, focused: false },
        image,
      });
      if (overMain) {
        const regularId = regular.adapter.descriptor.viewId;
        expect(
          await execute(
            { action: 'screenshot', viewId: regularId },
            'capture-behind-code',
          ),
        ).toMatchObject({
          result: { viewId: regularId, visible: false },
          image,
        });
      }
      expect(show).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      expect(presentation.getMainScreen()).toBe('canvas');
      expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
      await user.click(
        screen.getByRole('button', { name: 'Restore picture-in-picture' }),
      );
      act(() => presentation.finishTransition());
      expect(await list()).toMatchObject({
        result: {
          views: expect.arrayContaining([
            expect.objectContaining({ viewId, visible: true }),
          ]),
        },
      });
      screen
        .getByRole<HTMLButtonElement>('button', { name: 'Show app' })
        .focus();
      await user.keyboard('[Enter]');
      expect(
        screen.getByRole('region', { name: 'Canvas preview' }),
      ).toBeTruthy();
      expect(liveBrowser.closest('[data-app-pip]')).toBeNull();
      expect(browser.adapter.browser!.getSession()).toBe(session);
      if (overMain)
        await user.click(screen.getByRole('button', { name: 'Show canvas' }));
      await user.click(screen.getByRole('switch', { name: 'Code mode' }));
      expect(
        screen.getByTestId('existing-browser').closest('#side-canvas-pane'),
      ).not.toBeNull();
      expect(host.create).toHaveBeenCalledTimes(overMain ? 2 : 1);
      expect(closed).not.toHaveBeenCalled();
      expect(tabs.controller.getSnapshot()).toBe(beforeTabs);
      expect(paneOwner.getPanes()).toBe(beforePanes);
      expect(view.session.binding.state.page.getState().activePageId).toBe(
        page2.id,
      );
      if (overMain) expect(screen.getByTestId('regular-browser')).toBeTruthy();
    } finally {
      mounted.unmount();
      view.close();
      await doc.destroy();
      restoreHost.mockRestore();
    }
  },
);
