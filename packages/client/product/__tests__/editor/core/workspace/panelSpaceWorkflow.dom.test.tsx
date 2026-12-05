import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { sha256 } from '@repo/shared';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMountEffect } from '@repo/shared/react';
import { WorkspaceDoc } from '@repo/workspace';
import type {
  BrowserExecute,
  BrowserOpenPlacement,
  BrowserPage,
  CodeProject,
  CodeProjectPreviewState,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform/ClientHost';
import { afterEach, expect, it, vi } from 'vitest';
import { __resetForMeasurement } from '@/testing';
import { getClientHost } from '@/platform';
import { getClientHost as getRegisteredClientHost } from '@/platform/clientHostRegistry';
import { createNode } from '@repo/engine/nodes';
import { installEmbeddedBrowserFixture } from '@test/_embeddedBrowserFixture';
import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { NodeNameInput } from '@/features/editor/ui/properties/sections/NodeNameInput';
import { AgentChatWorkspaceComponent } from '@/features/editor/ui/agent-chat/cards/AgentChatWorkspaceComponent';
import {
  CodeModeProvider,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useAgentEditorContext } from '@/features/agent/hooks/useAgentEditorContext';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useBrowserTool } from '@/features/editor/ui/editor/components/useBrowserTool';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import { createEditorTabsStorage } from '@/features/editor/core/storage/editorTabsStorage';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import * as resourceOrigins from '@/features/editor/core/workspace/createEditorResourceOrigin';
import type { WorkspaceRealtimeOpenDocument } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  documents,
  fixture,
  measuredSplitGeometry,
  nativeWork,
  persistedProduct,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();
let restoreBrowser: (() => void) | undefined;
afterEach(() => {
  restoreBrowser?.();
  restoreBrowser = undefined;
});

const pane = (number: number) =>
  screen.getByRole('region', { name: `Pane ${number}` });
const spaceTab = (name = 'New tab · New tab') =>
  within(screen.getByRole('group', { name: 'Spaces' })).getByRole('tab', {
    name,
  });

it.skipIf(!SPACES_ENABLED)(
  'defaults Layers by the number of Space panes when each canvas opens',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Sketches'))!;
    first.sceneGraph.addNode({
      ...createNode('frame'),
      name: `${first.name} frame`,
    });

    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    render(persistedProduct([doc], { primaryLayout: true }));
    const openPage = (number: number, name: string) => {
      fireEvent.click(
        within(pane(number)).getByRole('button', { name: 'Open page' }),
      );
      fireEvent.click(within(pane(number)).getByRole('button', { name }));
    };
    const layers = () => within(screen.getByRole('region', { name: 'Layers' }));
    const expectLayers = (open: boolean) =>
      waitFor(() => {
        expect(
          layers().getByRole('button', { name: 'Layers', expanded: open }),
        ).toBeTruthy();
      });
    const toggleLayers = () =>
      fireEvent.click(layers().getByRole('button', { name: 'Layers' }));
    const focusPage = (number: number, name: string) =>
      fireEvent.click(within(pane(number)).getByRole('tab', { name }));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    fireEvent.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    measure();
    openPage(1, first.name);
    await expectLayers(true);

    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    openPage(1, second.name);
    await expectLayers(true);
    expect(
      screen.getByRole('region', { name: 'Layers' }).parentElement?.style.width,
    ).toBe('fit-content');
    expect(within(pane(1)).getAllByRole('tab')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    openPage(2, first.name);
    await expectLayers(false);

    focusPage(1, first.name);
    await expectLayers(true);
    focusPage(2, first.name);
    await expectLayers(false);
    toggleLayers();
    await expectLayers(true);
    focusPage(1, second.name);
    await expectLayers(true);
    toggleLayers();
    await expectLayers(false);
    focusPage(2, first.name);
    await expectLayers(true);
    focusPage(1, second.name);
    await expectLayers(false);

    const saved = createEditorSpaceStorage('test-user').read();
    const savedLayers = (id: string) =>
      saved?.panes
        .find((pane) => pane.id === id)
        ?.tabs.map((tab) => tab.viewState);
    expect(savedLayers('space-1')).toEqual([
      expect.objectContaining({ pageId: first.id, layersOpen: true }),
      expect.objectContaining({ pageId: second.id, layersOpen: false }),
    ]);
    expect(savedLayers('space-2')).toEqual([
      expect.objectContaining({ pageId: first.id, layersOpen: true }),
    ]);
  },
);

function codeBrowserTool() {
  const host = getClientHost();
  const restore = restoreBrowser;
  const create = vi.mocked(host.browser!.create);
  const createGuest = create.getMockImplementation()!;
  create.mockImplementation((options) => {
    const guest = createGuest(options);
    const snapshot = {
      ...guest.getSnapshot(),
      documentId: 1,
      ...(options.initialUrl === 'https://setup.example/'
        ? { title: 'Setup preview' }
        : {}),
    };
    return {
      ...guest,
      getSnapshot: () => snapshot,
      screenshot: async () => ({
        mediaType: 'image/png',
        base64: 'iVBORw0KGgo=',
      }),
    };
  });
  let execute: BrowserExecute | undefined;
  vi.mocked(getClientHost).mockReturnValue({
    ...host,
    localAi: {
      bindPrincipal: async () => {},
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      async *execute() {},
      acknowledge: async () => {},
      status: async () => null,
      dispose: async () => {},
      registerBrowserWorkspace(_workspace, _principal, run) {
        execute = run;
        return () => {
          if (execute === run) execute = undefined;
        };
      },
    },
  });
  restoreBrowser = () => {
    vi.mocked(getClientHost).mockReturnValue(host);
    restore?.();
  };
  return {
    async open(operationId: string, url = 'https://example.com/') {
      let result: ReturnType<BrowserExecute> | undefined;
      act(() => {
        result = execute!({ action: 'open', url }, operationId);
      });
      await result;
    },
  };
}

it.skipIf(!SPACES_ENABLED)(
  'refreshes and saves a restored Canvas tab title when its Page is renamed',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const pageId = doc.addPage('Sketches');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const first = render(persistedProduct([doc]));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
    measure();

    const storage = createEditorSpaceStorage('test-user');
    const savedTitle = () =>
      storage
        .read()
        ?.panes.flatMap(({ tabs }) => tabs)
        .find(({ descriptor }) => descriptor.resource.pageId === pageId)?.title;
    await waitFor(() => expect(savedTitle()).toBe('Sketches'));
    first.unmount();
    await doc.destroy();
    await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
    documents.splice(documents.indexOf(doc), 1);
    __resetForMeasurement();

    const reopened = await WorkspaceDoc.open({ workspaceId: doc.id });
    documents.push(reopened);
    reopened.renamePage(pageId, 'Updated sketches');
    render(persistedProduct([reopened]));
    const restoredPane = within(
      await screen.findByRole('region', { name: 'Pane 1' }),
    );
    await restoredPane.findByRole('tab', { name: 'Updated sketches' });
    await waitFor(() => expect(savedTitle()).toBe('Updated sketches'));

    act(() => reopened.renamePage(pageId, 'Final sketches'));
    await restoredPane.findByRole('tab', { name: 'Final sketches' });
    await waitFor(() => expect(savedTitle()).toBe('Final sketches'));
  },
);

it.skipIf(!SPACES_ENABLED)(
  'adds agent Browser tabs to the chosen pane in the active Space',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const createGuest = create.getMockImplementation()!;
    const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
    create.mockImplementation((options) => {
      const guest = createGuest(options);
      const snapshot = { ...guest.getSnapshot(), documentId: 1 };
      return {
        ...guest,
        getSnapshot: () => snapshot,
        screenshot: async () => image,
      };
    });
    let execute: BrowserExecute | undefined;
    function BrowserTool() {
      const browser = useBrowserTool(useWorkspaceDoc());
      useMountEffect(() => {
        execute = browser;
        return () => {
          execute = undefined;
        };
      });
      return null;
    }
    const open = async (
      operationId: string,
      position: BrowserPage['position'],
      placement?: BrowserOpenPlacement,
    ) => {
      let opened: ReturnType<BrowserExecute> | undefined;
      act(() => {
        opened = execute!(
          {
            action: 'open',
            url: 'https://example.com/',
            ...(placement ? { placement } : {}),
          },
          operationId,
        );
      });
      await expect(opened).resolves.toMatchObject({
        result: {
          viewId: `browser:${operationId}`,
          visible: true,
          position,
          spaceId: expect.stringMatching(/^split:/),
          paneId: expect.stringMatching(/^space-/),
        },
        image,
      });
    };
    const spaces = () =>
      within(screen.getByRole('group', { name: 'Spaces' })).getAllByRole('tab');
    const browserTab = (panel: number) =>
      within(pane(panel)).getByRole('tab', { name: 'Browser', selected: true });

    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc], { children: <BrowserTool /> }));
    const user = userEvent.setup();
    const addSpace = await screen.findByRole('button', {
      name: 'Add new space',
    });
    await open('fallback', 'single');
    expect(browserTab(1)).toBeTruthy();
    expect(spaces()).toHaveLength(1);
    await open('default-in-single-pane-space', 'right');
    expect(browserTab(2)).toBeTruthy();
    expect(spaces()).toHaveLength(1);

    await user.click(addSpace);
    const blank = within(pane(2)).getByRole('tab', { name: 'New tab' });
    await open('default', 'right');
    const upper = browserTab(2);
    expect(blank.isConnected).toBe(true);
    expect(spaces()).toHaveLength(2);
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
    await open('bottom', 'right-bottom', 'right-bottom');
    const bottom = browserTab(3);
    expect(browserTab(2)).toBe(upper);
    await open('left', 'left', 'left');
    expect(browserTab(1)).toBeTruthy();
    await open('default-in-split', 'right-top');
    expect(browserTab(2)).toBeTruthy();
    await open('bottom', 'right-bottom', 'new-space');
    expect(browserTab(3)).toBe(bottom);
    expect(spaces()).toHaveLength(2);

    await open('explicit-space', 'single', 'new-space');
    expect(browserTab(1)).toBeTruthy();
    expect(spaces()).toHaveLength(3);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'captures each visible Space panel for the agent without using focus as its target',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const firstPage = doc.getPages()[0]!;
    const { restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const captured = vi.fn();
    function Capture() {
      const snapshot = useAgentEditorContext();
      return (
        <button onClick={() => captured(snapshot())}>Capture Space</button>
      );
    }
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc], { children: <Capture /> }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
    fireEvent.click(
      within(pane(1)).getByRole('button', { name: firstPage.name }),
    );
    fireEvent.click(
      within(pane(2)).getByRole('button', { name: 'New browser' }),
    );
    const capture = screen.getByRole('button', { name: 'Capture Space' });
    fireEvent.click(capture);
    expect(captured).toHaveBeenLastCalledWith({
      pageId: null,
      selectedIds: [],
      mode: 'design',
      space: {
        id: expect.any(String),
        panes: [
          {
            id: 'space-1',
            position: 'left',
            view: expect.objectContaining({
              kind: 'canvas',
              documentId: doc.id,
              pageId: firstPage.id,
              title: firstPage.name,
              selectedIds: [],
            }),
          },
          {
            id: 'space-2',
            position: 'right',
            view: {
              kind: 'browser',
              viewId: expect.any(String),
              title: 'Browser',
              url: null,
            },
          },
        ],
      },
    });

    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    fireEvent.click(capture);
    expect(captured.mock.lastCall?.[0].space.panes[0].view).toEqual({
      kind: 'empty',
    });
  },
);

it.skipIf(!SPACES_ENABLED)(
  'closes the Space with its last New tab and returns to the last visited Page',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Later page');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    fireEvent.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    const space = spaceTab('New tab');
    const page = screen.getByRole('tab', { name: 'Later page' });
    fireEvent.click(page);
    fireEvent.click(space);
    fireEvent.click(
      within(pane(1)).getByRole('button', { name: 'Close New tab' }),
    );

    expect(page.getAttribute('aria-selected')).toBe('true');
    expect(space.isConnected).toBe(false);
    expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'returns to the first Page when a restored Space has no Page history',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Later page');
    const [first, later] = doc.getPages();
    const primary = {
      kind: 'canvas' as const,
      workspaceId: doc.id,
      pageId: later!.id,
    };
    createEditorTabsStorage('test-user').write({
      tabs: [
        {
          id: 'first',
          title: first!.name,
          resource: { ...primary, pageId: first!.id },
        },
        { id: 'later', title: later!.name, resource: primary },
        {
          id: 'space',
          title: 'New Space',
          resource: {
            kind: 'split',
            splitId: 'space',
            primary,
            mainSide: 'left',
            panelSpace: true,
          },
        },
      ],
      activeTabId: 'space',
    });
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    const right = await screen.findByRole('region', { name: 'Pane 2' });
    fireEvent.click(
      within(right).getByRole('button', { name: 'Close New tab' }),
    );
    fireEvent.keyDown(window, { key: 'w', metaKey: true });

    expect(
      screen.getByRole('tab', { name: first!.name, selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'reuses a page in the chosen pane and allows a separate view in another pane',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Sketches');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    render(persistedProduct([doc]));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );

    const left = within(pane(1));
    const right = within(pane(2));
    const openSketches = (panel: typeof left) => {
      fireEvent.click(panel.getByRole('button', { name: 'Open page' }));
      fireEvent.click(panel.getByRole('button', { name: 'Sketches' }));
    };
    openSketches(left);
    const original = left.getByRole('tab', { name: 'Sketches' });
    openSketches(right);
    const otherView = right.getByRole('tab', { name: 'Sketches' });
    expect(otherView.id).not.toBe(original.id);

    fireEvent.click(left.getByRole('button', { name: 'Add tab' }));
    openSketches(left);
    expect(left.getByRole('tab', { name: 'Sketches', selected: true })).toBe(
      original,
    );

    measure();
    const hit = vi
      .spyOn(document, 'elementFromPoint')
      .mockReturnValue(left.getByRole('tablist'));
    try {
      fireEvent.pointerDown(otherView, {
        button: 0,
        clientX: 410,
        clientY: 25,
      });
      fireEvent.pointerMove(window, { clientX: 65, clientY: 25 });
      fireEvent.pointerUp(window, { clientX: 65, clientY: 25 });
    } finally {
      hit.mockRestore();
    }
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    expect(left.getAllByRole('tab', { name: 'Sketches' })).toEqual([original]);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps open pages in Recent and deduplicates their multiple Space views',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Sketches');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );

    for (const number of [1, 2]) {
      const panel = within(pane(number));
      fireEvent.click(panel.getByRole('button', { name: 'Open page' }));
      fireEvent.click(panel.getByRole('button', { name: 'Sketches' }));
      fireEvent.click(panel.getByRole('button', { name: 'Add tab' }));
    }
    const right = within(pane(2));
    const recent = () =>
      within(right.getByRole('group', { name: 'Recent pages' }));
    expect(recent().getAllByRole('button', { name: 'Sketches' })).toHaveLength(
      1,
    );
    fireEvent.click(
      within(pane(1)).getByRole('button', { name: 'Close Sketches' }),
    );
    expect(recent().getAllByRole('button', { name: 'Sketches' })).toHaveLength(
      1,
    );
    fireEvent.click(right.getByRole('button', { name: 'Close Sketches' }));
    expect(
      recent()
        .getAllByRole('button')
        .map(
          (button) => button.getAttribute('aria-label') ?? button.textContent,
        ),
    ).toEqual(['Sketches', doc.getPages()[0]!.name]);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps the newest canvas featured and shows earlier canvas and web visits',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Sketches');
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    function OpenWeb() {
      const actions = useEditorTabActions();
      return (
        <button
          onClick={() => actions.openBrowser('space-2', 'https://example.com/')}
        >
          Visit example
        </button>
      );
    }
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc], { children: <OpenWeb /> }));
    fireEvent.click(
      await screen.findByRole('tab', { name: doc.getPages()[0]!.name }),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Sketches' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add new space' }));
    const right = within(pane(2));
    const newTab = right.getByRole('tab', { name: 'New tab', selected: true });
    fireEvent.click(screen.getByRole('button', { name: 'Visit example' }));
    expect(
      right.getByRole('tab', { name: 'Browser', selected: true }),
    ).toBeTruthy();
    expect(right.getByRole('tab', { name: 'New tab', selected: false })).toBe(
      newTab,
    );

    const recent = within(
      within(pane(1)).getByRole('group', { name: 'Recent pages' }),
    );
    const featured = recent.getByRole('button', { name: 'Sketches' });
    expect(
      within(featured).getByRole('img', { name: 'Canvas preview' }),
    ).toBeTruthy();
    expect(within(featured).getByText('Sketches')).toBeTruthy();
    expect(featured.querySelector('button')).toBeNull();
    expect(
      recent.getByRole('button', { name: doc.getPages()[0]!.name }),
    ).toBeTruthy();
    expect(recent.getByRole('button', { name: 'example.com' })).toBeTruthy();
    for (const tile of recent.getAllByRole('button')) {
      expect(tile.hasAttribute('data-tooltip-trigger')).toBe(false);
      expect(tile.hasAttribute('title')).toBe(false);
    }
    fireEvent.click(
      within(pane(2)).getByRole('button', { name: 'Close Browser' }),
    );
    fireEvent.click(recent.getByRole('button', { name: 'example.com' }));
    expect(within(pane(1)).getAllByRole('tab')).toHaveLength(1);
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialUrl: 'https://example.com/' }),
    );
  },
);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

it.skipIf(!SPACES_ENABLED)(
  'opens another workspace in only the chosen Space pane',
  async () => {
    const main = await WorkspaceDoc.open({
      workspaceId: `main-${crypto.randomUUID()}`,
    });
    const side = await WorkspaceDoc.open({
      workspaceId: `side-${crypto.randomUUID()}`,
    });
    documents.push(main, side);
    main.addPage('Sketches');
    side.addPage('References');
    const path = `/editor/${main.id}`;
    window.history.replaceState(null, '', path);
    const measure = measuredSplitGeometry();
    const user = userEvent.setup();
    const pickerAccess = deferred();
    const canvasAccess = deferred();
    const openForeignDocument = vi.fn();
    let accessChecks = 0;
    const origin = vi.mocked(resourceOrigins.createEditorResourceOrigin);
    const createOrigin = origin.getMockImplementation()!;
    origin.mockImplementation((session, workspaceId, linkId, endpoint) => {
      const resource = createOrigin(session, workspaceId, linkId, endpoint);
      return workspaceId === side.id
        ? {
            ...resource,
            readAccess: async () => {
              const access = accessChecks++ === 0 ? pickerAccess : canvasAccess;
              await access.promise;
              return { kind: 'legacy-realtime' };
            },
            openDocument: ((options) => {
              openForeignDocument();
              return WorkspaceDoc.open(options);
            }) satisfies WorkspaceRealtimeOpenDocument,
          }
        : resource;
    });
    render(persistedProduct([main, side], { primaryLayout: true }));
    await user.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    measure();
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Open page' }),
    );
    await user.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
    const leftCanvas = await waitFor(() => {
      const canvas = pane(1).querySelector('canvas');
      expect(canvas).not.toBeNull();
      return canvas;
    });
    const titlebar = screen.getByLabelText('Editor titlebar');
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Editor tools',
    });
    const assertStable = () => {
      expect(window.location.pathname).toBe(path);
      expect(screen.getByLabelText('Editor titlebar')).toBe(titlebar);
      expect(screen.getByRole('toolbar', { name: 'Editor tools' })).toBe(
        toolbar,
      );
      expect(pane(1).querySelector('canvas')).toBe(leftCanvas);
    };
    try {
      await user.click(
        within(pane(2)).getByRole('button', { name: 'From workspace' }),
      );
      await user.click(
        await within(pane(2)).findByRole('button', { name: 'Side document' }),
      );
      expect(within(pane(2)).getByText('Opening side workspace…')).toBeTruthy();
      assertStable();
      pickerAccess.resolve();
      await user.click(
        await within(pane(2)).findByRole('button', { name: 'References' }),
      );
      expect(
        within(pane(2)).getByRole('status', { name: 'Loading canvas' }),
      ).toBeTruthy();
      expect(
        within(pane(1)).queryByRole('status', { name: 'Loading canvas' }),
      ).toBeNull();
      assertStable();
    } finally {
      pickerAccess.resolve();
      canvasAccess.resolve();
    }
    await waitFor(() => expect(pane(2).querySelector('canvas')).not.toBeNull());
    expect(openForeignDocument).toHaveBeenCalledTimes(1);
    assertStable();
  },
);

it.skipIf(!SPACES_ENABLED).each([
  { side: 'left', x: 200, destination: 1, other: 2 },
  { side: 'right', x: 700, destination: 2, other: 1 },
])(
  'moves the live page into the $side split and back to Main',
  async ({ side, x, destination, other }) => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const measureElement = bounds.getMockImplementation()!;
    bounds.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('editor-tab-slot')
        ? new DOMRect(100, 0, 100, 42)
        : measureElement.call(this);
    });
    render(persistedProduct([doc], { primaryLayout: true }));
    const pageName = doc.getPages()[0]!.name;
    const main = await screen.findByRole('region', {
      name: 'Main canvas pane',
    });
    await waitFor(() =>
      expect(
        main
          .querySelector<HTMLElement>('[data-native-canvas-cover]')
          ?.style.getPropertyValue('--native-canvas-reveal'),
      ).toBe('transparent'),
    );
    const canvas = main.querySelector('canvas');
    const hosts = [...nativeWork];
    measure();

    const tab = within(
      screen.getByRole('tablist', { name: 'Open views' }),
    ).getByRole('tab', { name: pageName, selected: true });
    fireEvent.pointerDown(tab, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: x, clientY: 330 });
    fireEvent.pointerMove(window, { clientX: x, clientY: 330 });
    expect(
      document
        .querySelector(`[data-space-dock-target="${side}"]`)
        ?.hasAttribute('data-space-dock-hit'),
    ).toBe(true);
    fireEvent.pointerUp(window, { clientX: x, clientY: 330 });
    await waitFor(() =>
      expect(pane(destination).querySelector('canvas')).toBe(canvas),
    );
    expect(
      within(pane(other)).getByRole('tab', { name: 'New tab' }),
    ).toBeTruthy();
    expect(nativeWork).toEqual(hosts);

    fireEvent.click(tab);
    const returned = await screen.findByRole('region', {
      name: 'Main canvas pane',
    });
    expect(returned.querySelector('canvas')).toBe(canvas);
    expect(nativeWork).toEqual(hosts);
    expect(hosts.every((host) => !host.closed)).toBe(true);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps the existing canvas visible while a newly opened split canvas waits for its first frame',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `split-presentation-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    doc.addPage('Page 2');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const user = userEvent.setup();
    render(persistedProduct([doc]));
    const tab = await screen.findByRole('tab', { name: 'Page 2' });
    const main = screen.getByRole('region', { name: 'Main canvas pane' });
    await waitFor(() =>
      expect(
        main
          .querySelector<HTMLElement>('[data-native-canvas-cover]')
          ?.style.getPropertyValue('--native-canvas-reveal'),
      ).toBe('transparent'),
    );
    const mainCanvas = main.querySelector('canvas');
    const receipts: (() => void)[] = [];
    fixture.awaitNativePresentation = () =>
      new Promise((resolve) =>
        receipts.push(() =>
          resolve({ hostInstance: '1', sceneGeneration: '1' }),
        ),
      );

    await user.pointer({ keys: '[MouseRight]', target: tab });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    const cover = (index: number) =>
      pane(index).querySelector<HTMLElement>('[data-native-canvas-cover]');
    await screen.findByRole('region', { name: 'Pane 2' });
    const reveal = (index: number) =>
      cover(index)?.style.getPropertyValue('--native-canvas-reveal');
    expect(pane(1).querySelector('canvas')).toBe(mainCanvas);
    await waitFor(() => expect(receipts).toHaveLength(1));
    expect(reveal(1)).toBe('transparent');
    expect(reveal(2)).toBe('');
    await act(async () => receipts[0]!());
    expect(reveal(2)).toBe('transparent');

    const right = within(pane(2));
    const outlet = right.getByRole('tabpanel').firstElementChild as HTMLElement;
    await user.click(right.getByRole('button', { name: 'Add tab' }));
    expect(right.getByRole('region', { name: 'Choose a view' })).toBeTruthy();
    expect(outlet).toBe(right.getByRole('tabpanel').firstElementChild);
    expect(outlet.style.backgroundColor).toMatch(/^rgb/);
    expect(cover(2)).toBeNull();
    expect(reveal(1)).toBe('transparent');
  },
);

it.skipIf(!SPACES_ENABLED)(
  'resizes the columns and the stacked right panels independently',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `resize-space-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    const addSpace = await screen.findByRole('button', {
      name: 'Add new space',
    });
    fireEvent.click(addSpace);

    const width = (number: number) =>
      Number.parseFloat(pane(number).style.width);
    const height = (number: number) =>
      Number.parseFloat(pane(number).style.height);
    const drag = (handle: HTMLElement, dx: number, dy: number) => {
      fireEvent.pointerDown(handle, {
        pointerId: 1,
        clientX: 400,
        clientY: 250,
      });
      fireEvent.pointerMove(handle, {
        pointerId: 1,
        clientX: 400 + dx,
        clientY: 250 + dy,
      });
      fireEvent.pointerUp(handle, { pointerId: 1 });
    };
    const columns = () =>
      screen.getByRole('separator', { name: 'Resize Space columns' });
    const rows = () =>
      screen.queryByRole('separator', { name: 'Resize right panels' });

    expect(rows()).toBeNull();
    const initialWidth = width(1);
    drag(columns(), 64, 0);
    expect(width(1)).toBeCloseTo(initialWidth + 64);
    expect(width(2)).toBeCloseTo(initialWidth - 64);

    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    const initialHeight = height(2);
    expect(rows()?.getAttribute('aria-orientation')).toBe('horizontal');
    drag(rows()!, 0, 44);
    expect(height(2)).toBeCloseTo(initialHeight + 44);
    expect(height(3)).toBeCloseTo(initialHeight - 44);
    expect(width(3)).toBeCloseTo(width(2));
    expect(width(1)).toBeCloseTo(initialWidth + 64);

    fireEvent.keyDown(columns(), { key: 'ArrowLeft' });
    expect(width(1)).toBeCloseTo(initialWidth + 56);
    expect(height(2)).toBeCloseTo(initialHeight + 44);

    fireEvent.click(addSpace);
    expect(width(1)).toBeCloseTo(initialWidth);
    expect(rows()).toBeNull();
    fireEvent.click(spaceTab('New tab · New tab · New tab'));
    expect(width(1)).toBeCloseTo(initialWidth + 56);
    expect(height(2)).toBeCloseTo(initialHeight + 44);

    fireEvent.click(
      within(pane(3)).getByRole('button', { name: 'Close New tab' }),
    );
    expect(rows()).toBeNull();
    expect(width(1)).toBeCloseTo(initialWidth + 56);
    fireEvent.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    expect(
      screen.queryByRole('separator', { name: 'Resize Space columns' }),
    ).toBeNull();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'adds a tab while the first tab still shows Tools',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `empty-space-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    await user.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );

    const firstPane = within(pane(1));
    const original = firstPane.getByRole('tab', { name: 'New tab' });
    await user.click(firstPane.getByRole('button', { name: 'Add tab' }));

    expect(firstPane.getByRole('tab', { selected: false })).toBe(original);
    expect(firstPane.getByRole('tab', { selected: true })).not.toBe(original);
    expect(firstPane.getByRole('heading', { name: 'Tools' })).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'names a Space after its active tabs in panel order',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `named-space-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    for (const name of ['Left', 'Alternate', 'Right', 'Bottom'])
      doc.addPage(name);
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    expect(spaceTab()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));

    const open = async (number: number, name: string) => {
      const panel = within(pane(number));
      fireEvent.click(panel.getByRole('button', { name: 'Open page' }));
      fireEvent.click(await panel.findByRole('button', { name }));
    };
    await open(3, 'Bottom');
    await open(2, 'Right');
    await open(1, 'Left');
    expect(spaceTab('Left · Right · Bottom')).toBeTruthy();

    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    expect(spaceTab('New tab · Right · Bottom')).toBeTruthy();
    await open(1, 'Alternate');
    expect(spaceTab('Alternate · Right · Bottom')).toBeTruthy();
    fireEvent.click(within(pane(1)).getByRole('tab', { name: 'Left' }));
    expect(spaceTab('Left · Right · Bottom')).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        { name: doc.getPages()[0]!.name },
      ),
    );
    expect(
      spaceTab('Left · Right · Bottom').getAttribute('aria-selected'),
    ).toBe('false');
  },
);

it.skipIf(!SPACES_ENABLED)(
  'renames Spaces and keeps their tabs when switching between workspaces',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `owner-${crypto.randomUUID()}`,
    });
    const other = await WorkspaceDoc.open({
      workspaceId: `other-${crypto.randomUUID()}`,
    });
    documents.push(doc, other);
    doc.addPage('Moodboard');
    function SwitchWorkspaces() {
      const navigation = useNavigation();
      return (
        <>
          <button
            onClick={() =>
              navigation.navigate({ screen: 'editor', workspaceId: doc.id })
            }
          >
            Switch to owner
          </button>
          <button
            onClick={() =>
              navigation.navigate({ screen: 'editor', workspaceId: other.id })
            }
          >
            Switch to other
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc, other], { children: <SwitchWorkspaces /> }));
    await screen.findByText(`Ready ${doc.id}`, {}, { timeout: 10000 });
    await user.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Open page' }),
    );
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Moodboard' }),
    );
    await user.dblClick(spaceTab('Moodboard · New tab'));
    const title = within(
      screen.getByRole('tablist', { name: 'Open views' }),
    ).getByRole('textbox');
    await user.clear(title);
    await user.type(title, 'Design review{Enter}');
    await user.click(screen.getByRole('button', { name: 'Switch to other' }));
    await screen.findByText(`Ready ${other.id}`, {}, { timeout: 10000 });
    expect(screen.queryByRole('tab', { name: 'Design review' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Switch to owner' }));
    await screen.findByText(`Ready ${doc.id}`, {}, { timeout: 10000 });
    expect(
      screen.getByRole('tab', { name: 'Design review', selected: true }),
    ).toBeTruthy();
    expect(
      within(pane(1)).getByRole('tab', { name: 'Moodboard' }),
    ).toBeTruthy();
    expect(
      within(pane(2)).getByRole('heading', { name: 'Tools' }),
    ).toBeTruthy();
    await user.click(
      await screen.findByRole('button', {
        name: 'Main project / Main document',
      }),
    );
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Open Side document beside main',
      }),
    );
    expect(
      within(pane(2)).getByRole('tab', { name: 'Side document' }),
    ).toBeTruthy();
    expect(spaceTab('Design review')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'opens a chat preview card in its own Space and revisits it on repeat',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const url = 'https://example.com/preview';
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(
      persistedProduct([doc], {
        children: (
          <AgentChatWorkspaceComponent
            documentId={doc.id}
            artifact={{
              id: 'preview-card',
              kind: 'ui',
              component: 'action-card',
              title: 'Visit preview',
              action: { type: 'open-browser', url },
              references: [],
            }}
          />
        ),
      }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    const original = spaceTab();
    const open = screen.getByRole('button', { name: 'Show preview' });
    fireEvent.click(open);

    const preview = spaceTab('Browser');
    expect(preview.getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    await waitFor(() =>
      expect(create).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ initialUrl: url }),
      ),
    );

    fireEvent.click(original);
    expect(within(pane(2)).getByRole('tab', { name: 'New tab' })).toBeTruthy();
    fireEvent.click(open);
    expect(spaceTab('Browser')).toBe(preview);
    expect(preview.getAttribute('aria-selected')).toBe('true');
    expect(create).toHaveBeenCalledTimes(1);
  },
);

it('opens an ordinary chat browser card in Code and reuses its tab', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  const url = 'https://example.com/preview';
  function Card() {
    const mode = useCodeModeOwner()!;
    const editor = useEditorSpace()!;
    return (
      <>
        <button onClick={() => mode.setMode('code')}>Enter Code</button>
        <button
          onClick={() =>
            mode.openCanvasTab(mode.getDockLayout().canvasSourceId!)
          }
        >
          Show canvas
        </button>
        <output aria-label='Selected Code browser'>
          {editor.selectedCodeBrowser?.adapter.descriptor.viewId}
        </output>
        <output aria-label='Code browser count'>
          {editor.codeBrowserTabs.length}
        </output>
        <AgentChatWorkspaceComponent
          documentId={doc.id}
          artifact={{
            id: 'web-preview',
            kind: 'ui',
            component: 'action-card',
            title: 'Visit preview',
            action: { type: 'open-browser', url },
            references: [],
          }}
        />
      </>
    );
  }
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(
    persistedProduct([doc], {
      children: (
        <CodeModeProvider>
          <Card />
        </CodeModeProvider>
      ),
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Enter Code' }));
  const open = screen.getByRole('button', { name: 'Show preview' });
  fireEvent.click(open);
  const selected = screen.getByLabelText('Selected Code browser');
  const browser = selected.textContent;
  expect(browser).toBeTruthy();
  expect(screen.getByLabelText('Code browser count').textContent).toBe('1');
  expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
  await waitFor(() =>
    expect(create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ initialUrl: url }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show canvas' }));
  expect(selected.textContent).toBe('');
  fireEvent.click(open);
  expect(selected.textContent).toBe(browser);
  expect(screen.getByLabelText('Code browser count').textContent).toBe('1');
  expect(create).toHaveBeenCalledOnce();
});

it.skipIf(!SPACES_ENABLED)(
  'reveals a chat preview already open beside the canvas',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const url = 'https://example.com/preview';
    function PreviewActions() {
      const actions = useEditorTabActions();
      const editor = useEditorSpace();
      return (
        <>
          <button onClick={() => actions.openBrowser('side', url)}>
            Open beside canvas
          </button>
          <button onClick={() => editor?.hide()}>Hide preview pane</button>
          <AgentChatWorkspaceComponent
            documentId={doc.id}
            artifact={{
              id: 'side-preview-card',
              kind: 'ui',
              component: 'action-card',
              title: 'Visit preview',
              action: { type: 'open-browser', url },
              references: [],
            }}
          />
        </>
      );
    }
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc], { children: <PreviewActions /> }));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Open beside canvas' }),
    );
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    const views = within(screen.getByRole('tablist', { name: 'Open views' }));
    const split = views.getByRole('tab', { selected: true });
    const viewCount = views.getAllByRole('tab').length;
    fireEvent.click(screen.getByRole('button', { name: 'Hide preview pane' }));
    expect(
      screen.queryByRole('textbox', { name: 'Search or enter a URL' }),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    expect(views.getAllByRole('tab')).toHaveLength(viewCount);
    expect(views.getByRole('tab', { selected: true })).toBe(split);
    expect(
      await screen.findByRole('textbox', { name: 'Search or enter a URL' }),
    ).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'opens the linked code project after a preview card click, using its current project identity',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const host = getClientHost();
    const { create, restore } = installEmbeddedBrowserFixture(host);
    const original = Object.getOwnPropertyDescriptor(host, 'localAi');
    restoreBrowser = () => {
      restore();
      if (original) Object.defineProperty(host, 'localAi', original);
      else Reflect.deleteProperty(host, 'localAi');
    };
    const initialUrl = 'http://127.0.0.1:6101/';
    const project: CodeProject & { runtime: CodeProjectPreviewState } = {
      id: 'project-1',
      name: 'Demo project',
      directory: '/src/demo',
      workspaceId: doc.id,
      status: 'ready',
      runtime: {
        phase: 'ready',
        url: initialUrl,
        attemptId: 'preview-1',
        step: null,
        error: null,
        logs: '',
        pid: null,
        processGroupId: null,
        logFile: null,
      },
    };
    const codeProject = vi.fn(async () => ({
      project: { ...project, runtime: { ...project.runtime } },
    }));
    Object.defineProperty(host, 'localAi', {
      configurable: true,
      value: { ...host.localAi, codeProject },
    });
    const user = userEvent.setup();
    const writeLink = vi.spyOn(navigator.clipboard, 'writeText');
    const externalBrowsers = {
      list: vi.fn(async () => [{ id: 'safari', name: 'Safari' }]),
      open: vi.fn(async () => undefined),
    };
    const onNavigate = vi.fn();
    host.browser = {
      create(options) {
        const session = create(options);
        let snapshot = session.getSnapshot();
        return {
          ...session,
          getSnapshot: () => snapshot,
          async navigate(url) {
            snapshot = { ...snapshot, url };
            onNavigate(url);
          },
        };
      },
      openExternal: vi.fn(),
      externalBrowsers,
    };
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(
      persistedProduct([doc], {
        children: (
          <>
            <section aria-label='Linked project card'>
              <AgentChatWorkspaceComponent
                documentId={doc.id}
                artifact={{
                  id: 'project-preview-card',
                  kind: 'ui',
                  component: 'action-card',
                  title: project.name,
                  references: [`code-project:${project.id}`],
                  action: {
                    type: 'open-browser',
                    url: 'http://127.0.0.1:5173/',
                  },
                }}
              />
            </section>
            <section aria-label='Historical project card'>
              <AgentChatWorkspaceComponent
                documentId={doc.id}
                artifact={{
                  id: 'historical-preview-card',
                  kind: 'ui',
                  component: 'action-card',
                  title: project.name,
                  references: [],
                  action: { type: 'open-browser', url: initialUrl },
                }}
              />
            </section>
          </>
        ),
      }),
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    const originalSpace = spaceTab();
    const linked = within(
      screen.getByRole('region', { name: 'Linked project card' }),
    );
    expect(linked.queryByText('127.0.0.1:5173')).toBeNull();
    expect(codeProject).not.toHaveBeenCalledWith(
      doc.id,
      expect.objectContaining({ action: 'get' }),
      expect.any(String),
    );
    const open = linked.getByRole('button', { name: 'Show preview' });
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(open);
    await waitFor(() => expect(spaceTab(project.name)).toBeTruthy());
    const projectSpace = spaceTab(project.name);
    expect(codeProject).toHaveBeenCalledWith(
      doc.id,
      { action: 'preview_status', projectId: project.id, includeRecipe: true },
      expect.any(String),
    );
    expect(create).not.toHaveBeenCalledWith(
      expect.objectContaining({ initialUrl: 'http://127.0.0.1:5173/' }),
    );
    fireEvent.click(originalSpace);
    fireEvent.click(open);
    await waitFor(() =>
      expect(projectSpace.getAttribute('aria-selected')).toBe('true'),
    );
    expect(spaceTab(project.name)).toBe(projectSpace);

    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(initialUrl));
    fireEvent.click(originalSpace);
    const historical = within(
      screen.getByRole('region', { name: 'Historical project card' }),
    );
    fireEvent.click(historical.getByRole('button', { name: 'Show preview' }));
    expect(projectSpace.getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('tab', { name: 'Browser' })).toBeNull();

    await user.click(
      linked.getByRole('button', { name: 'Open in another browser' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    await waitFor(() => expect(writeLink).toHaveBeenCalledWith(initialUrl));

    project.runtime.url = 'http://127.0.0.1:6102/';
    await user.click(
      linked.getByRole('button', { name: 'Open in another browser' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Safari' }));
    await waitFor(() =>
      expect(externalBrowsers.open).toHaveBeenCalledExactlyOnceWith(
        'http://127.0.0.1:6102/',
        'safari',
      ),
    );

    project.runtime.phase = 'stopped';
    await user.click(
      linked.getByRole('button', { name: 'Open in another browser' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Open the project preview in Crystal first.',
    );
    expect(writeLink).toHaveBeenCalledOnce();
    writeLink.mockRestore();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'opens a fresh two-pane Space with Command T from Canvas and Browser',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    await screen.findByText(`Ready ${doc.id}`);

    const spaces = () => within(screen.getByRole('group', { name: 'Spaces' }));
    const expectEmptySpace = (count: number) => {
      expect(spaces().getAllByRole('tab')).toHaveLength(count);
      expect(
        spaces().getByRole('tab', {
          name: 'New tab · New tab',
          selected: true,
        }),
      ).toBeTruthy();
      for (const number of [1, 2]) {
        expect(
          within(pane(number)).getByRole('tab', {
            name: 'New tab',
            selected: true,
          }),
        ).toBeTruthy();
        expect(
          within(pane(number)).getByRole('heading', { name: 'Tools' }),
        ).toBeTruthy();
      }
      expect(screen.queryByRole('dialog', { name: 'Open a tab' })).toBeNull();
    };

    fireEvent.keyDown(window, { key: 't', metaKey: true });
    expectEmptySpace(1);

    fireEvent.click(
      within(pane(1)).getByRole('button', { name: 'New browser' }),
    );
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    act(() => create.mock.calls[0]![0].onNewTab!());
    expectEmptySpace(2);

    fireEvent.keyDown(window, { key: 't', metaKey: true });
    expectEmptySpace(3);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'opens Properties previews alone and returns to the same preview even after rapid repeated clicks',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `preview-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const { create, restore } = installEmbeddedBrowserFixture();
    restoreBrowser = restore;
    getClientHost().browser = getRegisteredClientHost().browser;
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createNode('frame'),
      id: 'frame-a',
      name: 'Prototype',
    });
    page.sceneGraph.addNode({
      ...createNode('frame'),
      id: 'frame-b',
      name: 'Prototype',
    });
    page.sceneGraph.addNode({ ...createNode('text'), id: 'text-a' }, 'frame-a');
    page.sceneGraph.addNode({ ...createNode('text'), id: 'text-b' }, 'frame-b');
    const user = userEvent.setup();
    const strip = () =>
      within(screen.getByRole('tablist', { name: 'Open views' }));
    const button = (label: string) =>
      within(screen.getByRole('region', { name: label })).getByRole('button', {
        name: 'Open in browser',
      });
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const mounted = render(
      persistedProduct([doc], {
        children: (
          <>
            <section aria-label='First selection'>
              <PropertyPanelSelectionHarness
                ids={['frame-a']}
                component={NodeNameInput}
              />
            </section>
            <section aria-label='Second selection'>
              <PropertyPanelSelectionHarness
                ids={['frame-b']}
                component={NodeNameInput}
              />
            </section>
          </>
        ),
      }),
    );
    await screen.findByText(`Ready ${doc.id}`);
    fireEvent.click(button('First selection'));
    fireEvent.click(button('First selection'));
    await screen.findByRole('region', { name: 'Pane 1' });
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    expect(
      within(pane(1)).getByRole('tab', { name: 'Prototype' }),
    ).toBeTruthy();
    const first = strip().getByRole('tab', {
      name: 'Prototype',
      selected: true,
    });
    expect(create).toHaveBeenCalledTimes(1);

    await user.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    await user.click(strip().getByRole('tab', { name: page.name }));
    act(() =>
      page.sceneGraph.updateNode('frame-a', { name: 'Prototype revised' }),
    );
    await user.click(button('First selection'));
    await within(pane(1)).findByRole('tab', {
      name: 'Prototype revised',
      selected: true,
    });
    expect(
      strip().getByRole('tab', { name: 'Prototype revised', selected: true }),
    ).toBe(first);
    expect(create).toHaveBeenCalledTimes(2);
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Close New tab' }),
    );

    await user.click(strip().getByRole('tab', { name: page.name }));
    await user.click(button('Second selection'));
    expect(
      strip().getByRole('tab', { name: 'Prototype', selected: true }),
    ).toBeTruthy();
    expect(strip().getByRole('tab', { name: 'Prototype revised' })).toBe(first);
    expect(create).toHaveBeenCalledTimes(3);
    await user.click(strip().getByRole('tab', { name: page.name }));
    await user.click(button('First selection'));
    await waitFor(() =>
      expect(
        strip().getByRole('tab', { name: 'Prototype revised', selected: true }),
      ).toBe(first),
    );
    expect(create).toHaveBeenCalledTimes(3);
    mounted.unmount();
    await doc.destroy();
    await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
    documents.splice(documents.indexOf(doc), 1);
    __resetForMeasurement();
    const reopened = await WorkspaceDoc.open({ workspaceId: doc.id });
    documents.push(reopened);
    render(persistedProduct([reopened]));
    await screen.findByText(`Ready ${doc.id}`);
    expect(strip().queryByRole('tab', { name: 'Prototype' })).toBeNull();
  },
);

it.skipIf(!SPACES_ENABLED).each([
  { neighbor: false, finish: 'drop' },
  { neighbor: true, finish: 'drop' },
  { neighbor: false, finish: 'cancel' },
  { neighbor: true, finish: 'miss' },
])(
  'preserves the Space after a top-level page drag ($finish, neighbor: $neighbor)',
  async ({ neighbor, finish }) => {
    const user = userEvent.setup();
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const pageName = doc.getPages()[0]!.name;
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const measureElement = bounds.getMockImplementation()!;
    bounds.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('editor-tab-slot')
        ? new DOMRect(100, 0, 100, 42)
        : measureElement.call(this);
    });
    render(persistedProduct([doc], { primaryLayout: true }));
    await user.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    measure();
    const left = within(pane(1));
    await user.click(left.getByRole('button', { name: 'Open page' }));
    await user.click(left.getByRole('button', { name: pageName }));
    if (neighbor) {
      await user.click(left.getByRole('button', { name: 'Add tab' }));
      await user.click(left.getByRole('tab', { name: pageName }));
    }
    const original = left.getByRole('tab', { name: pageName });
    const top = within(
      screen.getByRole('tablist', { name: 'Open views' }),
    ).getByRole('tab', { name: pageName });
    const clientX = finish === 'miss' ? 5 : 685;
    const clientY = finish === 'miss' ? 65 : 185;
    fireEvent.pointerDown(top, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(window, { clientX, clientY });
    if (finish === 'cancel') fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(window, { clientX, clientY });
    expect(within(pane(1)).getByRole('tab', { name: pageName })).toBe(original);
    const right = within(pane(2));
    const copied = right.queryByRole('tab', { name: pageName, selected: true });
    if (finish === 'drop') {
      expect(copied).toBeTruthy();
      expect(copied?.id).not.toBe(original.id);
    } else expect(copied).toBeNull();
    // WebKit can dispatch the captured release click in a later task.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.click(top, { detail: 1 });
    expect(within(pane(1)).getByRole('tab', { name: pageName })).toBe(original);
    expect(within(pane(2)).queryByRole('tab', { name: pageName })).toBe(copied);
    if (finish === 'drop') {
      // Repeating the same drop reuses the destination view, not a third copy.
      fireEvent.pointerDown(top, { button: 0, clientX: 150, clientY: 20 });
      fireEvent.pointerMove(window, { clientX, clientY });
      fireEvent.pointerUp(window, { clientX, clientY });
      fireEvent.click(top, { detail: 1 });
      expect(within(pane(2)).getAllByRole('tab', { name: pageName })).toEqual([
        copied,
      ]);
    }
    // A genuinely new press still opens the global Page normally.
    await user.click(top);
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    expect(
      screen.getByRole('region', { name: 'Main canvas pane' }),
    ).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'copies global pages into Space panels and moves or reorders their local tabs',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `dock-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    doc.addPage('Sketches');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const measureElement = bounds.getMockImplementation()!;
    bounds.mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-panel-space-tab-strip')) {
        return new DOMRect(12, 72, 391, 36);
      }
      if (this.hasAttribute('data-panel-space-tab')) {
        const index = Array.from(this.parentElement?.children ?? []).indexOf(
          this,
        );
        return new DOMRect(20 + index * 110, 80, 100, 28);
      }
      return this.classList.contains('editor-tab-slot')
        ? new DOMRect(100, 0, 100, 42)
        : measureElement.call(this);
    });
    render(persistedProduct([doc], { primaryLayout: true }));
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Add new space' },
        { timeout: 15_000 },
      ),
    );
    measure();
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Open page' }),
    );
    await user.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
    await user.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    const tab = within(
      screen.getByRole('tablist', { name: 'Open views' }),
    ).getByRole('tab', { name: 'Sketches', selected: false });
    const topSlot = tab.closest<HTMLElement>('.editor-tab-slot');
    fireEvent.pointerDown(tab, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 54 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 54 });
    const topGoal = document.querySelector<HTMLElement>(
      '[data-space-dock-target="left"]',
    );
    expect(topSlot?.style.transform).toContain('translateY');
    expect(topSlot?.hasAttribute('data-strip-detached')).toBe(false);
    expect(Number(topGoal?.style.scale)).toBeCloseTo(0.73);
    expect(topGoal?.hasAttribute('data-space-dock-hit')).toBe(false);
    fireEvent.pointerMove(window, { clientX: 150, clientY: 71 });
    expect(topSlot?.hasAttribute('data-strip-detached')).toBe(true);
    expect(topGoal?.style.scale).toBe('1');
    const liftedTop = document.querySelector<HTMLElement>(
      '[data-space-tab-lifted]',
    );
    expect(liftedTop?.style.left).toBe('100px');
    expect(liftedTop?.style.top).toBe('51px');
    expect(liftedTop?.style.width).toBe('100px');
    expect(liftedTop?.style.height).toBe('42px');
    fireEvent.pointerUp(window, { clientX: 150, clientY: 71 });
    const drag = (
      clientX: number,
      clientY: number,
      target: 'left' | 'below' | 'space-1' | 'space-2',
      hit: boolean,
      source = tab,
    ) => {
      fireEvent.pointerDown(source, { button: 0, clientX: 150, clientY: 20 });
      fireEvent.pointerMove(window, { clientX, clientY });
      fireEvent.pointerMove(window, { clientX, clientY });
      const card = document.querySelector(
        `[data-space-dock-target="${target}"]`,
      );
      expect(card).not.toBeNull();
      expect(card?.hasAttribute('data-space-dock-hit')).toBe(hit);
      fireEvent.pointerUp(window, { clientX, clientY });
    };
    drag(200, 330, 'left', true);
    expect(within(pane(1)).getByRole('tab', { name: 'Sketches' })).toBeTruthy();
    expect(within(pane(2)).getByRole('tab', { name: 'Sketches' })).toBeTruthy();
    const firstPage = doc.getPages()[0]!.name;
    const left = within(pane(1));
    await user.click(left.getByRole('button', { name: 'Add tab' }));
    await user.click(left.getByRole('button', { name: 'Open page' }));
    await user.click(left.getByRole('button', { name: firstPage }));
    const sketches = left.getByRole('tab', {
      name: 'Sketches',
      selected: false,
    });
    const tabOrder = left.getAllByRole('tab');
    fireEvent.pointerDown(sketches, { button: 0, clientX: 65, clientY: 92 });
    fireEvent.pointerMove(window, { clientX: 65, clientY: 111 });
    fireEvent.pointerMove(window, { clientX: 65, clientY: 111 });
    const spaceGoal = document.querySelector<HTMLElement>(
      '[data-space-dock-target]',
    );
    const smallScale = Number(spaceGoal?.style.scale);
    fireEvent.pointerMove(window, { clientX: 65, clientY: 118 });
    fireEvent.pointerMove(window, { clientX: 65, clientY: 118 });
    expect(Number(spaceGoal?.style.scale)).toBeGreaterThan(smallScale);
    expect(sketches.parentElement?.style.translate).not.toBe('');
    expect(document.querySelector('[data-space-tab-lifted]')).toBeNull();
    expect(document.querySelector('[data-space-dock-target]')).not.toBeNull();
    fireEvent.pointerMove(window, { clientX: 65, clientY: 122 });
    expect(document.querySelector('[data-space-tab-lifted]')).not.toBeNull();
    fireEvent.pointerUp(window, { clientX: 65, clientY: 122 });
    drag(200, 330, 'space-2', true, sketches);
    expect(left.getByRole('tab', { name: 'Sketches', selected: true })).toBe(
      sketches,
    );
    expect(left.getAllByRole('tab')).toEqual(tabOrder);
    await user.click(left.getByRole('tab', { name: firstPage }));
    drag(200, 330, 'space-2', true);
    expect(left.getByRole('tab', { name: 'Sketches', selected: true })).toBe(
      sketches,
    );
    expect(left.getAllByRole('tab')).toEqual(tabOrder);
    const hitStrip = vi
      .spyOn(document, 'elementFromPoint')
      .mockReturnValue(left.getByRole('tablist'));
    try {
      fireEvent.pointerDown(sketches, { button: 0, clientX: 65, clientY: 92 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 92 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 92 });
      const neighbor = tabOrder[1]?.parentElement;
      expect(neighbor?.style.transform).toMatch(/^translateX\(-/);
      expect(sketches.parentElement?.style.transform).toMatch(
        /^translateX\([1-9]/,
      );
      expect(document.querySelector('[data-space-tab-snap]')).toBeNull();
      expect(document.querySelector('[data-space-dock-target]')).not.toBeNull();
      fireEvent.pointerUp(window, { clientX: 220, clientY: 92 });
      expect(left.getAllByRole('tab')).toEqual([tabOrder[1], sketches]);
      expect(neighbor?.style.transform).toBe('');
    } finally {
      hitStrip.mockRestore();
    }
    await user.click(left.getByRole('button', { name: `Close ${firstPage}` }));
    const ownStrip = vi
      .spyOn(document, 'elementFromPoint')
      .mockReturnValue(left.getByRole('tablist'));
    try {
      fireEvent.pointerDown(sketches, { button: 0, clientX: 65, clientY: 92 });
      fireEvent.pointerMove(window, { clientX: 160, clientY: 92 });
      fireEvent.pointerMove(window, { clientX: 160, clientY: 92 });
      expect(sketches.parentElement?.hasAttribute('data-strip-dragging')).toBe(
        false,
      );
      fireEvent.pointerUp(window, { clientX: 160, clientY: 92 });
      expect(left.getAllByRole('tab')).toEqual([sketches]);
    } finally {
      ownStrip.mockRestore();
    }
    drag(390, 570, 'below', false);
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
    expect(within(pane(1)).getByRole('tab', { name: 'Sketches' })).toBeTruthy();
    drag(685, 480, 'below', true);
    expect(within(pane(3)).getByRole('tab', { name: 'Sketches' })).toBeTruthy();
    expect(within(pane(1)).getByRole('tab', { name: 'Sketches' })).toBe(
      sketches,
    );
    await waitFor(() =>
      expect(pane(3).hasAttribute('data-space-pane-arriving')).toBe(true),
    );
    drag(
      685,
      185,
      'space-1',
      true,
      within(pane(3)).getByRole('tab', { name: 'Sketches' }),
    );
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
    expect(within(pane(2)).getByRole('tab', { name: 'Sketches' })).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'fills and moves independent tabs, restores the Space and adds splits one at a time',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `space-${crypto.randomUUID()}`,
    });
    const other = await WorkspaceDoc.open({
      workspaceId: `other-${crypto.randomUUID()}`,
    });
    documents.push(doc, other);
    const initial = doc.getPages()[0]!;
    doc.addPage('Sketches');
    other.addPage('References');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const first = render(persistedProduct([doc, other]));
    await user.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );

    expect(spaceTab().getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('heading', { name: 'Tools' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Split' })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
    await user.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Split' }));
    expect(pane(2)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pane 3' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Split' }));
    expect(pane(3)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Split' })).toBeNull();
    await user.click(
      within(pane(3)).getByRole('button', { name: 'Close New tab' }),
    );

    await user.click(
      within(pane(1)).getByRole('button', { name: 'Open page' }),
    );
    await user.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
    await user.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const measureElement = bounds.getMockImplementation()!;
    bounds.mockImplementation(function (this: HTMLElement) {
      const start = this.closest('[data-panel-space-pane="space-2"]')
        ? 410
        : 12;
      if (this.hasAttribute('data-panel-space-tab-strip')) {
        return new DOMRect(start, 16, 390, 36);
      }
      if (this.hasAttribute('data-panel-space-tab')) {
        return new DOMRect(start + 8, 20, 100, 28);
      }
      if (this.hasAttribute('data-panel-space-tab-slot')) {
        const besideTab = !this.previousElementSibling?.hasAttribute('hidden');
        return new DOMRect(start + (besideTab ? 110 : 8), 20, 100, 28);
      }
      return measureElement.call(this);
    });
    measure();
    const sketches = within(pane(1)).getByRole('tab', { name: 'Sketches' });
    await user.click(sketches);
    await waitFor(() => expect(pane(1).querySelector('canvas')).not.toBeNull());
    const sketchesCanvas = pane(1).querySelector('canvas');
    const hostsBeforeMove = nativeWork.length;
    const destinationStrip = within(pane(2)).getByRole('tablist');
    const destinationTab = within(pane(2)).getByRole('tab', {
      name: 'New tab',
    });
    const hitTest = vi
      .spyOn(document, 'elementFromPoint')
      .mockReturnValue(null);
    try {
      fireEvent.pointerDown(sketches, { button: 0, clientX: 25, clientY: 25 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 160 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 160 });
      const lifted = document.querySelector('[data-space-tab-lifted]');
      expect(lifted).not.toBeNull();
      hitTest.mockReturnValue(destinationStrip);
      fireEvent.pointerMove(window, { clientX: 560, clientY: 35 });
      expect(document.querySelector('[data-space-tab-snap]')).toBe(lifted);
      expect(document.querySelector('[data-space-dock-target]')).not.toBeNull();
      expect(destinationTab.parentElement?.hidden).toBe(false);
      fireEvent.pointerMove(window, { clientX: 790, clientY: 35 });
      fireEvent.pointerMove(window, { clientX: 790, clientY: 35 });
      expect(document.querySelector('[data-space-tab-snap]')).toBeNull();
      expect(document.querySelector('[data-space-dock-target]')).not.toBeNull();
      fireEvent.pointerMove(window, { clientX: 560, clientY: 35 });
      expect(document.querySelector('[data-space-tab-snap]')).toBe(lifted);
      fireEvent.pointerUp(window, { clientX: 560, clientY: 35 });
    } finally {
      hitTest.mockRestore();
    }
    expect(
      within(pane(1)).getByRole('heading', { name: 'Tools' }),
    ).toBeTruthy();
    expect(
      within(pane(2)).getByRole('tab', { name: 'Sketches', selected: true }),
    ).toBeTruthy();
    expect(pane(2).querySelector('canvas')).toBe(sketchesCanvas);
    expect(nativeWork).toHaveLength(hostsBeforeMove);
    expect(
      within(pane(2)).getByRole('tab', { name: 'New tab', selected: false }),
    ).toBe(destinationTab);
    await user.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );
    const picker = within(pane(1)).getByRole('tab', { name: 'New tab' });
    const pickerId = picker.id;
    await user.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
    const pickerHit = vi
      .spyOn(document, 'elementFromPoint')
      .mockReturnValue(destinationStrip);
    try {
      fireEvent.pointerDown(picker, { button: 0, clientX: 25, clientY: 25 });
      fireEvent.pointerMove(window, { clientX: 430, clientY: 35 });
      fireEvent.pointerUp(window, { clientX: 430, clientY: 35 });
    } finally {
      pickerHit.mockRestore();
    }
    expect(
      within(pane(2)).getByRole('tab', { name: 'New tab', selected: true }).id,
    ).toBe(pickerId);
    expect(within(pane(1)).getByRole('tab', { name: 'New tab' }).id).not.toBe(
      pickerId,
    );
    await user.click(
      within(pane(2)).getByRole('button', { name: 'Close New tab' }),
    );

    await user.click(within(pane(2)).getByRole('button', { name: 'Add tab' }));
    await user.click(
      within(pane(2)).getByRole('button', { name: 'From workspace' }),
    );
    await user.click(
      await within(pane(2)).findByRole('button', { name: 'Side document' }),
    );
    await user.click(
      await within(pane(2)).findByRole('button', { name: 'References' }),
    );
    expect(within(pane(2)).getAllByRole('tab')).toHaveLength(2);
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        { name: initial.name },
      ),
    );
    expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
    await user.click(spaceTab('New tab · References'));
    expect(within(pane(2)).getAllByRole('tab')).toHaveLength(2);
    const previousPaneWidth = pane(1).style.width;
    fireEvent.keyDown(
      screen.getByRole('separator', { name: 'Resize Space columns' }),
      { key: 'ArrowRight' },
    );
    const savedPaneWidth = pane(1).style.width;
    expect(savedPaneWidth).not.toBe(previousPaneWidth);
    first.unmount();
    await doc.destroy();
    await other.destroy();
    await waitFor(() => {
      expect(doc.ydoc.isDestroyed).toBe(true);
      expect(other.ydoc.isDestroyed).toBe(true);
    });
    documents.splice(documents.indexOf(doc), 1);
    documents.splice(documents.indexOf(other), 1);
    __resetForMeasurement();
    const restoredDoc = await WorkspaceDoc.open({ workspaceId: doc.id });
    const restoredOther = await WorkspaceDoc.open({ workspaceId: other.id });
    documents.push(restoredDoc, restoredOther);
    render(persistedProduct([restoredDoc, restoredOther]));

    await screen.findByRole('region', { name: 'Pane 2' });
    expect(within(pane(2)).getAllByRole('tab')).toHaveLength(2);
    expect(pane(1).style.width).toBe(savedPaneWidth);
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Close New tab' }),
    );
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Close Sketches' }),
    );
    await user.click(
      within(pane(1)).getByRole('button', { name: 'Close References' }),
    );
    expect(
      screen.getByRole('tab', { name: initial.name, selected: true }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add new space' }));
    await user.click(within(pane(1)).getByRole('button', { name: 'New page' }));
    expect(
      await within(pane(1)).findByRole('tab', { name: 'Page 3' }),
    ).toBeTruthy();
  },
);

it.each([
  {
    label: 'a historical project ID',
    attemptId: undefined,
    connected: false,
    sameAttempt: false,
    replacement: false,
    view: 'Canvas',
  },
  {
    label: 'an expired attempt',
    attemptId: 'old-attempt',
    connected: false,
    sameAttempt: false,
    replacement: false,
    alreadyInCode: true,
    view: 'Canvas',
  },
  {
    label: 'a matching ready attempt',
    attemptId: 'ready-attempt',
    connected: false,
    sameAttempt: true,
    replacement: false,
    alreadyInCode: true,
    view: 'Preview',
  },
  {
    label: 'a compatible browser card for a matching ready attempt',
    attemptId: 'ready-attempt',
    connected: true,
    sameAttempt: true,
    replacement: false,
    browserCard: true,
    alreadyInCode: true,
    view: 'Preview',
  },
  {
    label: 'a compatible browser card for an expired attempt',
    attemptId: 'old-attempt',
    connected: true,
    sameAttempt: false,
    replacement: false,
    browserCard: true,
    alreadyInCode: true,
    view: 'Canvas',
  },
  {
    label: 'a matching ready main-project attempt',
    attemptId: 'ready-attempt',
    connected: true,
    sameAttempt: true,
    replacement: false,
    alreadyInCode: true,
    view: 'Preview',
  },
  {
    label: 'a ready project preview card while Design is active',
    attemptId: 'ready-attempt',
    connected: true,
    sameAttempt: true,
    replacement: false,
    browserCard: true,
    view: 'Design',
  },
  {
    label: 'a historical ready project preview card while Design is active',
    attemptId: 'ready-attempt',
    connected: true,
    sameAttempt: true,
    replacement: false,
    view: 'Design',
  },
  {
    label: 'a project-linked browser card without an attempt in Code',
    attemptId: undefined,
    connected: true,
    sameAttempt: true,
    replacement: false,
    browserCard: true,
    alreadyInCode: true,
    view: 'Preview',
  },
  {
    label: 'an attempt replaced while opening',
    attemptId: 'ready-attempt',
    connected: true,
    sameAttempt: true,
    replacement: true,
    alreadyInCode: true,
    view: 'Canvas',
  },
])(
  'shows $view after clicking $label without requesting startup',
  async ({
    attemptId,
    connected,
    sameAttempt,
    replacement,
    alreadyInCode,
    browserCard,
    view,
  }) => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const main: CodeProject = {
      id: 'shop',
      name: 'Shop',
      workspaceId: doc.id,
      directory: '/projects/shop',
      status: 'ready',
      ...(!connected ? { connected: true } : {}),
      preview: { command: 'npm run shop' },
      runtime: {
        phase: 'ready',
        attemptId: 'previous-attempt',
        url: 'http://localhost:5172/apps/shop',
        step: null,
        error: null,
        logs: '',
        pid: null,
        processGroupId: null,
        logFile: null,
      },
    };
    const extra: CodeProject = {
      id: 'admin',
      name: 'Admin',
      workspaceId: doc.id,
      directory: '/projects/admin',
      status: 'ready',
      preview: { command: 'npm run dev' },
      ...(connected ? { connected: true } : {}),
      runtime: {
        phase: 'ready',
        attemptId: 'ready-attempt',
        url: 'http://localhost:5173/apps/admin',
        step: null,
        error: null,
        logs: '',
        pid: null,
        processGroupId: null,
        logFile: null,
      },
    };
    let reads = 0;
    const codeProject = vi.fn<NonNullable<LocalAiHost['codeProject']>>(
      async (_workspace, input) => {
        if (input.action === 'list')
          return {
            projects: [main, extra].map(
              ({ id, name, directory, workspaceId, connected }) => ({
                id,
                name,
                directory,
                workspaceId,
                connected,
              }),
            ),
          };
        if (input.action === 'preview_status' && input.projectId === extra.id) {
          reads++;
          const replaced = replacement && reads > 1;
          return {
            project: {
              ...extra,
              runtime: {
                ...extra.runtime!,
                attemptId: replaced ? 'replacement-attempt' : 'ready-attempt',
                url: replaced
                  ? 'http://localhost:5174/apps/replacement'
                  : extra.runtime!.url,
              },
            },
            activePreviewRecipe: sha256(extra.preview!.command),
          };
        }
        if (input.action === 'preview_status' && input.projectId === main.id)
          return {
            project: main,
            activePreviewRecipe: sha256(main.preview!.command),
          };
        if (input.action === 'get' && input.projectId === extra.id)
          return { project: extra };
        throw new Error(`Unexpected project action: ${input.action}`);
      },
    );
    const localAi: LocalAiHost = {
      bindPrincipal: async () => {},
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      async *execute() {},
      acknowledge: async () => {},
      status: async () => null,
      dispose: async () => {},
      codeProject,
    };
    vi.mocked(getClientHost).mockReturnValue({ ...getClientHost(), localAi });
    const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const onOpenCodeMode = vi.fn();
    function Card() {
      const mode = useCodeModeOwner()!;
      const editor = useEditorSpace();
      return (
        <>
          {alreadyInCode ? (
            <button onClick={() => mode.setMode('code')}>Enter Code</button>
          ) : null}
          {replacement ? (
            <>
              <button
                onClick={async () => {
                  mode.setMode('code');
                  await editor?.openCodeProjectPreview(
                    {
                      id: main.id,
                      name: main.name,
                      workspaceId: doc.id,
                      previewRecipe: sha256(main.preview!.command),
                    },
                    true,
                    true,
                  );
                  mode.focusCanvas();
                }}
              >
                Save previous preview
              </button>
              <button onClick={() => editor?.selectCodeBrowser(null)}>
                Select saved preview
              </button>
              <output aria-label='Saved preview'>
                {
                  editor?.presentation?.content?.adapter.browser?.codeProject
                    ?.id
                }
              </output>
            </>
          ) : null}
          <AgentChatWorkspaceComponent
            documentId={doc.id}
            onOpenCodeMode={() => {
              onOpenCodeMode();
              mode.setMode('code');
              mode.focusCanvas();
            }}
            artifact={{
              id: 'open-admin',
              kind: 'ui',
              component: 'action-card',
              title: 'Open Admin in Code',
              action: browserCard
                ? {
                    type: 'open-browser',
                    url: 'http://localhost:5173/apps/admin',
                  }
                : {
                    type: 'open-code-mode',
                    projectId: 'admin',
                    ...(attemptId ? { previewAttemptId: attemptId } : {}),
                  },
              references: browserCard
                ? [
                    'code-project:admin',
                    ...(attemptId
                      ? [`code-project-preview-attempt:${attemptId}`]
                      : []),
                  ]
                : [],
            }}
          />
          <output aria-label='Code view'>
            {editor?.isCodePresentationActive()
              ? editor.selectedCodeBrowser
                ? 'Preview'
                : 'Canvas'
              : 'Design'}
          </output>
        </>
      );
    }
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(
      persistedProduct([doc], {
        children: (
          <CodeModeProvider>
            <Card />
          </CodeModeProvider>
        ),
      }),
    );
    if (replacement) {
      await screen.findByRole('button', { name: 'Save previous preview' });
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Save previous preview' }));
      await waitFor(() => expect(create).toHaveBeenCalledOnce());
    }
    const openLabel = browserCard ? 'Show preview' : 'Open';
    await screen.findByRole('button', { name: openLabel });
    if (alreadyInCode)
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Enter Code' }));
    expect(screen.getByLabelText('Code view').textContent).toBe(
      alreadyInCode ? 'Canvas' : 'Design',
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: openLabel }));
    if (view === 'Design') {
      expect(
        await screen.findByText('Open Code mode to view this project preview.'),
      ).toBeTruthy();
    } else if (attemptId && (!sameAttempt || replacement)) {
      const status = await screen.findByText(
        'This preview attempt is no longer running.',
      );
      expect(status.closest('[role="alert"]')).toBeTruthy();
    }
    await waitFor(() =>
      expect(screen.getByLabelText('Code view').textContent).toBe(view),
    );
    expect(onOpenCodeMode).toHaveBeenCalledTimes(
      attemptId || browserCard ? 0 : 1,
    );
    if (view === 'Design') {
      expect(reads).toBe(0);
      expect(create).not.toHaveBeenCalled();
    } else if (browserCard && !attemptId) {
      expect(reads).toBeGreaterThanOrEqual(1);
    } else if (sameAttempt && !replacement) {
      expect(reads).toBeGreaterThanOrEqual(2);
    } else if (attemptId) {
      expect(reads).toBe(replacement ? 2 : 1);
    } else {
      expect(
        codeProject.mock.calls.every(([, input]) => input.action === 'list'),
      ).toBe(true);
    }
    if (replacement) {
      expect(screen.getByLabelText('Saved preview').textContent).toBe(main.id);
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Select saved preview' }));
      await waitFor(() =>
        expect(screen.getByLabelText('Code view').textContent).toBe('Preview'),
      );
      expect(create).toHaveBeenCalledOnce();
    } else if (view === 'Canvas') {
      expect(create).not.toHaveBeenCalled();
    }
    expect(
      codeProject.mock.calls.some(
        ([, input]) =>
          input.action === 'start_preview' || input.action === 'open_preview',
      ),
    ).toBe(false);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'restores the chosen mode after visiting a Space and shares the Space tab controls',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const page = doc.getPages()[0]!;
    const secondPageId = doc.addPage('Draft');
    const { restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    measuredSplitGeometry();
    render(persistedProduct([doc], { primaryLayout: true }));

    fireEvent.click(
      await screen.findByRole(
        'switch',
        { name: 'Code mode' },
        { timeout: 8_000 },
      ),
    );
    const codeStrip = screen.getByRole('tablist', {
      name: 'Code preview tabs',
    });
    expect(
      within(codeStrip)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([page.name]);
    expect(
      within(codeStrip).getByRole('tab', { selected: true }).textContent,
    ).toContain(page.name);
    expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
    const pageTab = within(codeStrip).getByRole('tab', { name: page.name });
    const top = within(screen.getByRole('tablist', { name: 'Open views' }));
    fireEvent.click(top.getByRole('tab', { name: 'Draft' }));
    const draftTab = within(codeStrip).getByRole('tab', {
      name: 'Draft',
      selected: true,
    });
    expect(within(codeStrip).getByRole('tab', { name: page.name })).toBe(
      pageTab,
    );
    act(() => doc.renamePage(secondPageId, 'Concept'));
    expect(within(codeStrip).getByRole('tab', { name: 'Concept' })).toBe(
      draftTab,
    );
    fireEvent.click(top.getByRole('tab', { name: page.name }));
    fireEvent.click(top.getByRole('tab', { name: 'Concept' }));
    expect(within(codeStrip).getAllByRole('tab', { name: 'Concept' })).toEqual([
      draftTab,
    ]);
    fireEvent.click(pageTab);
    expect(pageTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(draftTab);
    expect(draftTab.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(top.getByRole('tab', { name: page.name }));

    const topTrayBand = (tray: Element | null | undefined) =>
      tray instanceof HTMLElement
        ? tray.style.backgroundSize
            .split(', ')
            .find((size) => size.startsWith('100% '))
        : undefined;
    const activeCodeTab = within(codeStrip).getByRole('tab', {
      selected: true,
    });
    const codeTabClass = activeCodeTab.className;
    const codeTabShellClass = activeCodeTab.parentElement?.className;
    const codeTray = topTrayBand(document.querySelector('[data-pane-tray]'));
    expect(codeTray).toBe('100% 34px');
    expect(
      screen.queryByRole('button', { name: 'Add browser tab' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Split' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add new space' }));
    const firstPane = await screen.findByRole('region', { name: 'Pane 1' });
    const spaceStrip = within(firstPane).getByRole('tablist');
    const active = within(spaceStrip).getByRole('tab', { selected: true });
    expect(active.className).toBe(codeTabClass);
    expect(active.parentElement?.className).toBe(codeTabShellClass);
    expect(topTrayBand(firstPane.parentElement?.firstElementChild)).toBe(
      codeTray,
    );
    expect(spaceStrip.parentElement?.style.cssText).toBe(
      codeStrip.parentElement?.style.cssText,
    );
    expect(
      within(firstPane).getByRole('button', { name: 'Add tab' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Split' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Code mode' })).toBeNull();
    expect(
      screen.queryByRole('tablist', { name: 'Code preview tabs' }),
    ).toBeNull();

    const openPage = () =>
      fireEvent.click(
        within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
          'tab',
          { name: page.name },
        ),
      );
    openPage();
    expect(
      screen
        .getByRole('switch', { name: 'Code mode' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      screen.getByRole('tablist', { name: 'Code preview tabs' }),
    ).toBeTruthy();

    fireEvent.click(spaceTab());
    expect(screen.queryByRole('switch', { name: 'Code mode' })).toBeNull();
    expect(
      screen.queryByRole('tablist', { name: 'Code preview tabs' }),
    ).toBeNull();
    openPage();
    expect(
      screen
        .getByRole('switch', { name: 'Code mode' })
        .getAttribute('aria-checked'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
    fireEvent.click(spaceTab());
    openPage();
    expect(
      screen
        .getByRole('switch', { name: 'Code mode' })
        .getAttribute('aria-checked'),
    ).toBe('false');
  },
);

it('restores Canvas controls and keeps Layers disclosure separate in Code', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode(createNode('rect'));
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  const first = render(persistedProduct([doc], { primaryLayout: true }));

  const layers = () => screen.getByRole('button', { name: 'Layers' });
  expect(
    (await screen.findByRole('button', { name: 'Layers' })).getAttribute(
      'aria-expanded',
    ),
  ).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
  await waitFor(() =>
    expect(layers().getAttribute('aria-expanded')).toBe('false'),
  );
  expect(
    screen.getByRole('button', { name: /open view options/i }),
  ).toBeTruthy();

  fireEvent.click(layers());
  expect(layers().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
  expect(layers().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(layers());
  expect(layers().getAttribute('aria-expanded')).toBe('false');

  first.unmount();
  await doc.destroy();
  await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
  documents.splice(documents.indexOf(doc), 1);
  __resetForMeasurement();
  const reopened = await WorkspaceDoc.open({ workspaceId: doc.id });
  documents.push(reopened);
  render(persistedProduct([reopened], { primaryLayout: true }));
  await waitFor(() =>
    expect(layers().getAttribute('aria-expanded')).toBe('false'),
  );
  fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
  const showCanvas = screen.queryByRole('button', { name: 'Show canvas' });
  if (showCanvas) fireEvent.click(showCanvas);
  await waitFor(() =>
    expect(layers().getAttribute('aria-expanded')).toBe('true'),
  );
});

it('shows the code toolbar on an empty canvas and restores the Design prompt on return', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(persistedProduct([doc], { primaryLayout: true }));

  const crystal = () => screen.getByRole('button', { name: 'Crystal' });
  expect(
    (await screen.findByRole('button', { name: 'Crystal' })).getAttribute(
      'aria-pressed',
    ),
  ).toBe('true');
  fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
  expect(screen.queryByRole('button', { name: 'Crystal' })).toBeNull();
  const bring = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Bring to code',
  });
  expect(bring.disabled).toBe(true);
  fireEvent.click(screen.getByRole('switch', { name: 'Code mode' }));
  expect(crystal().getAttribute('aria-pressed')).toBe('true');
});

it('adds a new page as the active Code canvas and lets the reader switch back', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const first = doc.getPages()[0]!;
  first.sceneGraph.addNode(createNode('rect'));
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(persistedProduct([doc], { primaryLayout: true }));

  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  const top = within(screen.getByRole('tablist', { name: 'Open views' }));
  const code = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );
  const firstTab = code.getByRole('tab', { name: first.name });
  fireEvent.click(top.getByRole('button', { name: 'New page' }));
  const second = await top.findByRole('tab', { name: 'Page 2' });
  await waitFor(() =>
    expect(
      code.getByRole('tab', { name: 'Page 2', selected: true }),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();

  fireEvent.click(top.getByRole('tab', { name: first.name }));
  expect(code.getByRole('tab', { name: first.name, selected: true })).toBe(
    firstTab,
  );
  fireEvent.click(second);
  expect(
    code.getByRole('tab', { name: 'Page 2', selected: true }),
  ).toBeTruthy();
});

it('keeps a newer Code page choice while an added page is still saving', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const first = doc.getPages()[0]!;
  doc.addPage('Sketches');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(persistedProduct([doc], { primaryLayout: true }));

  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  const top = within(screen.getByRole('tablist', { name: 'Open views' }));
  const code = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );
  const add = top.getByRole('button', { name: 'New page' });
  fireEvent.click(top.getByRole('tab', { name: first.name }));

  let finishSaving!: () => void;
  const save = new Promise<void>((resolve) => {
    finishSaving = resolve;
  });
  const original = workspaceActions.runWorkspaceAction;
  let pending: Promise<unknown> | undefined;
  const spy = vi
    .spyOn(workspaceActions, 'runWorkspaceAction')
    .mockImplementationOnce((...args) => {
      const operation = original(...args).then(async (value) => {
        await save;
        return value;
      });
      pending = operation;
      return operation;
    });
  try {
    fireEvent.click(add);
    await top.findByRole('tab', { name: 'Page 3' });
    fireEvent.click(top.getByRole('tab', { name: 'Sketches' }));
    expect(
      code.getByRole('tab', { name: 'Sketches', selected: true }),
    ).toBeTruthy();
    fireEvent.click(top.getByRole('tab', { name: first.name }));
    expect(
      code.getByRole('tab', { name: first.name, selected: true }),
    ).toBeTruthy();
  } finally {
    await act(async () => {
      finishSaving();
      await pending;
    });
    spy.mockRestore();
  }
  expect(
    code.getByRole('tab', { name: first.name, selected: true }),
  ).toBeTruthy();
  fireEvent.click(top.getByRole('tab', { name: 'Page 3' }));
  expect(
    code.getByRole('tab', { name: 'Page 3', selected: true }),
  ).toBeTruthy();
});

it('keeps Code tabs in sync when another editor action switches the canvas page', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const first = doc.getPages()[0]!;
  const second = doc.addPage('Sketches');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(persistedProduct([doc], { primaryLayout: true }));
  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  const code = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );

  fireEvent.click(code.getByRole('tab', { name: first.name }));
  expect(
    code.getByRole('tab', { name: first.name, selected: true }),
  ).toBeTruthy();
  act(() => useActivePageStore.getState().setActivePageId(second));
  expect(
    code.getByRole('tab', { name: 'Sketches', selected: true }),
  ).toBeTruthy();
  fireEvent.click(code.getByRole('tab', { name: first.name }));
  expect(useActivePageStore.getState().activePageId).toBe(first.id);
});

it.each([true, false])(
  'changes the Design surface while keeping the app side (connected=%s)',
  async (connected) => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Sketches');
    const [first, sketches] = doc.getPages();
    const canvas = {
      kind: 'canvas' as const,
      workspaceId: doc.id,
      pageId: first!.id,
    };
    createEditorTabsStorage('test-user').write({
      tabs: [
        { id: 'first', title: first!.name, resource: canvas },
        {
          id: 'sketches',
          title: 'Sketches',
          resource: { ...canvas, pageId: sketches!.id },
        },
      ],
      activeTabId: 'first',
    });
    const project: CodeProject = {
      id: 'app',
      name: 'App',
      workspaceId: doc.id,
      ...(connected ? { connected: true } : {}),
      status: 'ready',
      directory: '/projects/app',
      runtime: {
        phase: 'ready',
        attemptId: 'app-preview',
        url: 'http://localhost:4173',
        step: null,
        error: null,
        logs: '',
        pid: null,
        processGroupId: null,
        logFile: null,
      },
    };
    const codeProject = vi.fn<NonNullable<LocalAiHost['codeProject']>>(
      async (_workspace, input) => {
        if (input.action === 'list') {
          const { id, name, directory, connected, workspaceId } = project;
          return {
            projects: [{ id, name, directory, connected, workspaceId }],
          };
        }
        if (input.action === 'get' && input.projectId === project.id)
          return { project };
        throw new Error(`Unexpected project action: ${input.action}`);
      },
    );
    let browserTool: BrowserExecute | undefined;
    let showProject:
      | ((project: CodeProject, signal: AbortSignal) => void)
      | undefined;
    const host = getClientHost();
    const localAi: LocalAiHost = {
      bindPrincipal: async () => {},
      deviceId: async () => 'device',
      publicKey: async () => 'key',
      signDeviceChallenge: async () => 'signature',
      discover: async () => ({ models: [], diagnostics: [] }),
      async *execute() {},
      acknowledge: async () => {},
      status: async () => null,
      dispose: async () => {},
      codeProject,
      registerCodeProjectWorkspace(_workspace, _principal, open) {
        showProject = open;
        return () => {
          showProject = undefined;
        };
      },
      registerBrowserWorkspace(_workspace, _principal, execute) {
        browserTool = execute;
        return () => {
          browserTool = undefined;
        };
      },
    };
    vi.mocked(getClientHost).mockReturnValue({ ...host, localAi });
    const { create, close, restore } =
      installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    const createGuest = create.getMockImplementation()!;
    create.mockImplementation((options) => {
      const guest = createGuest(options);
      const snapshot = {
        ...guest.getSnapshot(),
        documentId: 1,
        title: options.initialUrl
          ? new URL(options.initialUrl).hostname
          : guest.getSnapshot().title,
      };
      return {
        ...guest,
        getSnapshot: () => snapshot,
        screenshot: async () => ({
          mediaType: 'image/png',
          base64: 'iVBORw0KGgo=',
        }),
      };
    });
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    measuredSplitGeometry();
    render(persistedProduct([doc], { primaryLayout: true }));

    const code = await screen.findByRole('switch', { name: 'Code mode' });
    fireEvent.click(code);
    await act(async () => showProject!(project, new AbortController().signal));
    const app = screen.getByRole('region', { name: 'App pane' });
    const stripForCanvas = within(
      screen.getByRole('tablist', { name: 'Code preview tabs' }),
    );
    fireEvent.click(
      stripForCanvas.getByRole('button', { name: `${first!.name} options` }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in PiP' }));
    const appContent = (surface: HTMLElement) =>
      within(surface).findByLabelText('Browser');
    const projectView = await appContent(app);
    const top = within(screen.getByRole('tablist', { name: 'Open views' }));
    const select = (name: string) => {
      const tab = top.getByRole('tab', { name });
      fireEvent.click(tab);
      expect(tab.getAttribute('aria-selected')).toBe('true');
      expect(code.getAttribute('aria-checked')).toBe('true');
    };

    select('Sketches');
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(await appContent(app)).toBe(projectView);
    select(first!.name);
    select('Sketches');
    expect(
      screen.getByRole('region', { name: 'Main canvas pane' }),
    ).toBeTruthy();
    expect(await appContent(app)).toBe(projectView);
    expect(close).not.toHaveBeenCalled();
    if (!connected) return;
    expect(create).toHaveBeenCalledOnce();

    expect(browserTool).toBeDefined();
    expect(showProject).toBeDefined();
    await act(async () => showProject!(project, new AbortController().signal));
    expect(
      top.getByRole('tab', { name: 'Sketches' }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(await appContent(app)).toBe(projectView);
    expect(create).toHaveBeenCalledOnce();
    select('Sketches');
    let pending!: ReturnType<BrowserExecute>[];
    act(() => {
      pending = [
        browserTool!({ action: 'open', url: 'https://one.example/' }, 'one'),
        browserTool!({ action: 'open', url: 'https://two.example/' }, 'two'),
      ];
    });
    await Promise.all(pending);
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(
      screen.getByRole('tablist', { name: 'Code preview tabs' }),
    ).toBeTruthy();
    expect(
      top.getByRole('tab', { name: 'Sketches' }).getAttribute('aria-selected'),
    ).toBe('false');
    const listed = await browserTool!({ action: 'list' }, 'list');
    expect(listed.result).toMatchObject({
      views: expect.arrayContaining([
        expect.objectContaining({ viewId: 'browser:one', selected: false }),
        expect.objectContaining({ viewId: 'browser:two', selected: true }),
      ]),
    });

    await act(async () => showProject!(project, new AbortController().signal));
    const strip = screen.getByRole('tablist', {
      name: 'Code preview tabs',
    });
    expect(
      within(strip)
        .getByRole('tab', { name: 'App' })
        .getAttribute('aria-selected'),
    ).toBe('false');
    fireEvent.click(within(strip).getByRole('tab', { name: 'two.example' }));
    expect(create).toHaveBeenCalledTimes(3);
    fireEvent.click(within(strip).getByRole('tab', { name: 'one.example' }));
    fireEvent.click(top.getByRole('tab', { name: first!.name }));
    expect(within(strip).getByRole('tab', { name: first!.name })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(
      within(strip)
        .getByRole('tab', { name: first!.name })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(create).toHaveBeenCalledTimes(3);
    expect(close).not.toHaveBeenCalled();
    const captured = await browserTool!(
      { action: 'screenshot', viewId: 'browser:two' },
      'capture',
    );
    expect(captured.result).toMatchObject({
      viewId: 'browser:two',
      visible: false,
    });

    expect(
      within(strip).queryByRole('button', { name: 'Close one.example' }),
    ).toBeNull();
    fireEvent.click(within(strip).getByRole('tab', { name: 'one.example' }));
    fireEvent.keyDown(window, { key: 'w', metaKey: true });
    expect(
      within(strip).getByRole('tab', { name: 'one.example', selected: true }),
    ).toBeTruthy();
    const expectCloseOption = (name: string, enabled: boolean) => {
      const options = within(strip).getByRole('button', {
        name: `${name} options`,
      });
      fireEvent.click(options);
      const closeTab = screen.queryByRole('menuitem', { name: 'Close tab' });
      expect(!!closeTab).toBe(enabled);
      fireEvent.click(closeTab ?? options);
    };
    expectCloseOption('one.example', false);
    fireEvent.click(within(strip).getByRole('button', { name: 'App options' }));
    expect(screen.getByRole('menuitem', { name: 'Close tab' })).toBeTruthy();
    fireEvent.click(within(strip).getByRole('button', { name: 'App options' }));
    const secondary = { ...project, id: 'secondary', name: 'Secondary' };
    delete secondary.connected;
    await act(async () =>
      showProject!(secondary, new AbortController().signal),
    );
    await within(strip).findByRole('tab', {
      name: 'Secondary',
      selected: true,
    });
    expect(
      within(strip).queryByRole('button', { name: 'Close Secondary' }),
    ).toBeNull();
    expectCloseOption('Secondary', true);
    expect(within(strip).queryByRole('tab', { name: 'Secondary' })).toBeNull();
    expect(
      within(strip).getByRole('tab', { name: 'one.example', selected: true }),
    ).toBeTruthy();
    fireEvent.click(within(strip).getByRole('button', { name: 'App options' }));
    expect(screen.getByRole('menuitem', { name: 'Close tab' })).toBeTruthy();
    fireEvent.click(within(strip).getByRole('button', { name: 'App options' }));
    const projectTab = within(strip).getByRole('tab', { name: 'App' });
    fireEvent.click(projectTab);
    expect(projectTab.getAttribute('aria-selected')).toBe('true');
    expect(close).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledTimes(4);

    let placed!: ReturnType<BrowserExecute>;
    act(() => {
      placed = browserTool!(
        {
          action: 'open',
          url: 'https://three.example/',
          placement: 'right',
        },
        'explicit-space-browser',
      );
    });
    await expect(placed).resolves.toMatchObject({
      result: {
        viewId: 'browser:explicit-space-browser',
        visible: true,
      },
      image: { mediaType: 'image/png', base64: 'iVBORw0KGgo=' },
    });
    expect(
      within(
        screen.getByRole('region', { name: 'App preview' }),
      ).getByLabelText('Browser'),
    ).toBeTruthy();
    expect(
      within(strip).getAllByRole('tab', { name: /\.example$/ }),
    ).toHaveLength(3);
    expect(
      within(strip).getAllByRole('tab', { name: first!.name }),
    ).toHaveLength(1);
    expect(
      within(strip)
        .getByRole('tab', { name: 'three.example' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      within(strip)
        .getByRole('tab', { name: 'two.example' })
        .getAttribute('aria-selected'),
    ).toBe('false');
    expect(projectTab.getAttribute('aria-selected')).toBe('false');
    expect(create).toHaveBeenCalledTimes(5);
    expect(close).toHaveBeenCalledOnce();
  },
);

it('keeps Code tabs in the strip when dragging them into PiP or replacing its content', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const pageName = doc.getPages()[0]!.name;
  doc.addPage('Sketches');
  doc.addPage('References');
  const { restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const measure = measuredSplitGeometry();
  const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  const measureElement = bounds.getMockImplementation()!;
  bounds.mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-picture-in-picture-floating')) {
      const [x = 0, y = 0] = (
        this.style.transform.match(/-?[\d.]+/g) ?? []
      ).map(Number);
      return new DOMRect(
        x,
        y,
        parseFloat(this.style.width),
        parseFloat(this.style.height),
      );
    }
    if (this.matches('[data-panel-space-tab], [data-panel-space-tab-slot]')) {
      const index = Array.from(this.parentElement?.children ?? []).indexOf(
        this,
      );
      return new DOMRect(110 + index * 92, 52, 90, 22);
    }
    return this.getAttribute('aria-label') === 'Code preview tabs' ||
      this.hasAttribute('data-code-preview-strip')
      ? new DOMRect(100, 50, 600, 28)
      : this.classList.contains('editor-tab-slot')
        ? new DOMRect(100, 0, 100, 42)
        : measureElement.call(this);
  });
  const browserTool = codeBrowserTool();
  render(persistedProduct([doc], { primaryLayout: true }));
  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  measure();
  const codeStrip = await screen.findByRole('tablist', {
    name: 'Code preview tabs',
  });
  const strip = within(codeStrip);
  await browserTool.open('drag-preview');
  const browserTab = await strip.findByRole('tab', { selected: true });
  await browserTool.open('setup-preview', 'https://setup.example/');
  const newTab = await strip.findByRole('tab', { name: 'Setup preview' });
  const canvasTab = strip.getByRole('tab', { name: pageName });
  fireEvent.click(strip.getByRole('button', { name: `${pageName} options` }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Open in PiP' }));
  const canvas = screen.getByRole('region', { name: 'Canvas preview' });
  expect(strip.queryByRole('button', { name: `Close ${pageName}` })).toBeNull();
  expect(
    strip.queryByRole('button', { name: 'Close Setup preview' }),
  ).toBeNull();
  const top = within(screen.getByRole('tablist', { name: 'Open views' }));
  expect(top.getByRole('tab', { name: pageName, selected: true })).toBeTruthy();
  expect(strip.getAllByRole('tab', { name: pageName })).toEqual([canvasTab]);

  const references = top.getByRole('tab', { name: 'References' });
  expect(strip.queryByRole('tab', { name: 'References' })).toBeNull();
  const hitTest = vi
    .spyOn(document, 'elementFromPoint')
    .mockReturnValue(codeStrip);
  try {
    const slot = codeStrip.querySelector<HTMLElement>(
      '[data-panel-space-tab-slot]',
    )!;
    const start = () =>
      fireEvent.pointerDown(references, {
        button: 0,
        clientX: 150,
        clientY: 20,
      });
    const move = (clientX: number) =>
      fireEvent.pointerMove(window, { clientX, clientY: 57 });
    const drop = (clientX: number) =>
      fireEvent.pointerUp(window, { clientX, clientY: 57 });
    start();
    move(420);
    move(420);
    expect(slot.hidden).toBe(false);
    expect(slot.textContent).toBe('References');
    expect(document.querySelector('[data-space-tab-snap]')).not.toBeNull();
    move(660);
    expect(slot.hidden).toBe(true);
    expect(document.querySelector('[data-space-tab-snap]')).toBeNull();
    move(420);
    // The release can land outside the slot without an intervening pointermove.
    drop(660);
    expect(strip.queryByRole('tab', { name: 'References' })).toBeNull();
    expect(slot.hidden).toBe(true);
    for (let pass = 0; pass < 2; pass++) {
      start();
      move(420);
      move(420);
      expect(slot.hidden).toBe(pass > 0);
      expect(document.querySelector('[data-space-tab-snap]')).not.toBeNull();
      drop(420);
      expect(slot.hidden).toBe(true);
    }
  } finally {
    hitTest.mockRestore();
  }
  const referencesTab = strip.getByRole('tab', {
    name: 'References',
    selected: true,
  });
  expect(strip.getAllByRole('tab', { name: 'References' })).toEqual([
    referencesTab,
  ]);
  expect(top.getByRole('tab', { name: 'References' })).toBe(references);
  expect(strip.getByRole('tab', { name: pageName })).toBe(canvasTab);
  fireEvent.click(newTab);
  expect(
    strip.getByRole('tab', { name: 'Setup preview', selected: true }),
  ).toBe(newTab);
  expect(screen.getByRole('region', { name: 'Canvas preview' })).toBe(canvas);

  const startDrag = (tab: HTMLElement) => {
    fireEvent.pointerDown(tab, { button: 0, clientX: 150, clientY: 62 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
  };
  const dragTo = (tab: HTMLElement, target: 'left' | 'pip' | 'right') => {
    startDrag(tab);
    const card = document.querySelector<HTMLElement>(
      `[data-space-dock-target="${target}"]`,
    )!;
    expect(card).not.toBeNull();
    const clientX =
      Number.parseFloat(card.style.left) +
      Number.parseFloat(card.style.width) / 2;
    const clientY =
      Number.parseFloat(card.style.top) +
      Number.parseFloat(card.style.height) / 2;
    fireEvent.pointerMove(window, { clientX, clientY });
    expect(
      card.hasAttribute('data-space-dock-hit') ||
        (target === 'pip' &&
          document.querySelector('[data-code-pip-drop-hit]') !== null),
    ).toBe(true);
    fireEvent.pointerUp(window, { clientX, clientY });
  };
  dragTo(newTab, 'pip');
  expect(strip.getByRole('tab', { name: 'Setup preview' })).toBe(newTab);
  expect(referencesTab.getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('region', { name: 'App preview' })).toBeTruthy();
  dragTo(canvasTab, 'pip');
  fireEvent.click(newTab);

  fireEvent.pointerDown(references, { button: 0, clientX: 150, clientY: 20 });
  fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
  fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
  const pipTarget = document.querySelector<HTMLElement>(
    '[data-space-dock-target="pip"]',
  )!;
  const pipCenter = {
    clientX:
      parseFloat(pipTarget.style.left) + parseFloat(pipTarget.style.width) / 2,
    clientY:
      parseFloat(pipTarget.style.top) + parseFloat(pipTarget.style.height) / 2,
  };
  fireEvent.pointerMove(window, pipCenter);
  fireEvent.pointerUp(window, pipCenter);
  expect(strip.getByRole('tab', { name: 'References' })).toBe(referencesTab);
  expect(
    strip.getByRole('tab', { name: 'Setup preview', selected: true }),
  ).toBe(newTab);

  dragTo(browserTab, 'pip');
  expect(strip.getByRole('tab', { name: 'Browser' })).toBe(browserTab);
  expect(strip.getByRole('tab', { name: pageName })).toBe(canvasTab);
  expect(
    strip.getByRole('tab', { name: 'Setup preview', selected: true }),
  ).toBe(newTab);
  expect(screen.queryByRole('region', { name: 'Canvas preview' })).toBeNull();
  expect(screen.getByRole('region', { name: 'App preview' })).toBe(canvas);
  expect(top.queryByRole('tab', { selected: true })).toBeNull();
  const sketches = top.getByRole('tab', { name: 'Sketches' });
  fireEvent.click(sketches);
  const sketchesTab = strip.getByRole('tab', { name: 'Sketches' });
  expect(sketchesTab.getAttribute('aria-selected')).toBe('true');
  expect(strip.getByRole('tab', { name: 'Browser' })).toBe(browserTab);
  expect(screen.getByRole('region', { name: 'App preview' })).toBeTruthy();
  const pageTab = sketchesTab;
  fireEvent.click(newTab);
  const appPip = screen.getByRole('region', { name: 'App preview' });
  await within(appPip).findByRole('button', {
    name: 'Close picture-in-picture',
  });
  const [x, y] = appPip.style.transform.match(/-?[\d.]+/g)!.map(Number);
  const center = {
    clientX: x! + Number.parseFloat(appPip.style.width) / 2,
    clientY: y! + Number.parseFloat(appPip.style.height) / 2,
  };
  startDrag(pageTab);
  fireEvent.pointerMove(window, center);
  expect(document.querySelector('[data-code-pip-drop-hit]')).not.toBeNull();
  fireEvent.pointerUp(window, center);
  expect(strip.getByRole('tab', { name: 'Sketches' })).toBe(pageTab);
  expect(strip.getByRole('tab', { name: 'Browser' })).toBe(browserTab);
  const canvasPip = screen.getByRole('region', { name: 'Canvas preview' });
  fireEvent.click(
    canvasPip.querySelector('[aria-label="Close picture-in-picture"]')!,
  );
  expect(strip.getByRole('tab', { name: 'Sketches' })).toBe(pageTab);
  fireEvent.click(browserTab);
  expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
  expect(browserTab.getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('button', { name: 'Split' })).toBeNull();

  expect(
    strip.queryByRole('button', { name: `Close ${browserTab.textContent}` }),
  ).toBeNull();
  expect(strip.getByRole('tab', { name: 'Setup preview' })).toBe(newTab);
});

it('closes Code canvases from their menus and keeps one available', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const first = doc.getPages()[0]!.name;
  doc.addPage('Sketches');
  doc.addPage('References');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  measuredSplitGeometry();
  render(persistedProduct([doc], { primaryLayout: true }));

  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  const top = within(screen.getByRole('tablist', { name: 'Open views' }));
  const strip = within(
    screen.getByRole('tablist', { name: 'Code preview tabs' }),
  );
  const selectPage = (name: string) =>
    fireEvent.click(top.getByRole('tab', { name }));
  const options = (name: string) =>
    strip.getByRole('button', { name: `${name} options` });
  const close = (name: string) => {
    fireEvent.click(options(name));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close tab' }));
    expect(strip.queryByRole('tab', { name })).toBeNull();
    expect(top.getByRole('tab', { name })).toBeTruthy();
  };
  selectPage('Sketches');
  selectPage('References');
  fireEvent.click(strip.getByRole('tab', { name: 'Sketches' }));
  fireEvent.click(strip.getByRole('tab', { name: first }));
  close(first);
  expect(
    strip.getByRole('tab', { name: 'Sketches', selected: true }),
  ).toBeTruthy();
  close('References');
  fireEvent.click(options('Sketches'));
  expect(screen.queryByRole('menuitem', { name: 'Close tab' })).toBeNull();
  fireEvent.click(options('Sketches'));
  selectPage(first);
  expect(strip.getByRole('tab', { name: first, selected: true })).toBeTruthy();
  expect(strip.getByRole('tab', { name: 'Sketches' })).toBeTruthy();
});

it.each([false, true])(
  'keeps the floating canvas when selecting a third page (base canvas in PiP: %s)',
  async (baseInPip) => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const first = doc.getPages()[0]!.name;
    doc.addPage('Sketches');
    doc.addPage('References');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const measureElement = bounds.getMockImplementation()!;
    bounds.mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-code-preview-strip'))
        return new DOMRect(100, 50, 800, 28);
      if (this.classList.contains('editor-tab-slot'))
        return new DOMRect(100, 0, 100, 42);
      return measureElement.call(this);
    });
    render(persistedProduct([doc], { primaryLayout: true }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
    measure();

    const top = within(screen.getByRole('tablist', { name: 'Open views' }));
    const strip = within(
      screen.getByRole('tablist', { name: 'Code preview tabs' }),
    );
    const sketches = top.getByRole('tab', { name: 'Sketches' });
    fireEvent.pointerDown(sketches, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200 });
    const target = document.querySelector<HTMLElement>(
      '[data-space-dock-target="pip"]',
    )!;
    expect(target).toBeTruthy();
    const clientX =
      Number.parseFloat(target.style.left) +
      Number.parseFloat(target.style.width) / 2;
    const clientY =
      Number.parseFloat(target.style.top) +
      Number.parseFloat(target.style.height) / 2;
    fireEvent.pointerMove(window, { clientX, clientY });
    fireEvent.pointerUp(window, { clientX, clientY });

    fireEvent.click(strip.getByRole('tab', { name: first }));
    if (baseInPip)
      fireEvent.click(
        await screen.findByRole('button', { name: 'Show canvas' }),
      );
    const mainPage = baseInPip ? 'Sketches' : first;
    const floatingPage = baseInPip ? first : 'Sketches';
    expect(
      strip.getByRole('tab', { name: mainPage, selected: true }),
    ).toBeTruthy();

    fireEvent.click(top.getByRole('tab', { name: 'References' }));
    expect(
      strip.getByRole('tab', { name: 'References', selected: true }),
    ).toBeTruthy();
    expect(strip.getByRole('tab', { name: mainPage })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Show canvas' }));
    expect(
      strip.getByRole('tab', { name: floatingPage, selected: true }),
    ).toBeTruthy();
  },
);

it('uses the last active Code tab when moving views into PiP', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const { restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const measure = measuredSplitGeometry();
  const browserTool = codeBrowserTool();
  render(persistedProduct([doc], { primaryLayout: true }));
  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  measure();
  const strip = within(
    await screen.findByRole('tablist', { name: 'Code preview tabs' }),
  );
  const add = async (id: string) => {
    await browserTool.open(id);
    return strip.getByRole('tab', { selected: true });
  };
  const a = await add('a');
  const b = await add('b');
  const c = await add('c');
  const active = () => strip.getByRole('tab', { selected: true }).id;
  const openInPip = (tab: HTMLElement) => {
    fireEvent.contextMenu(tab);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in PiP' }));
  };
  const closePip = async () =>
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Close picture-in-picture',
      }),
    );
  fireEvent.click(a);
  fireEvent.click(b);
  openInPip(b);
  expect(active()).toBe(a.id);
  expect(b.isConnected).toBe(true);
  await closePip();
  fireEvent.click(b);
  fireEvent.click(c);
  openInPip(c);
  expect(active()).toBe(b.id);
  fireEvent.click(a);
  expect(active()).toBe(a.id);
  fireEvent.click(screen.getByRole('button', { name: 'Show app' }));
  expect(active()).toBe(c.id);
  await closePip();
  expect(active()).toBe(c.id);
  expect(screen.queryByRole('region', { name: 'App preview' })).toBeNull();
});

it.skipIf(!SPACES_ENABLED)(
  'restores the last active tab in a Space pane after closing the active tab',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const measure = measuredSplitGeometry();
    render(persistedProduct([doc], { primaryLayout: true }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    measure();
    const first = await screen.findByRole('region', { name: 'Pane 1' });
    const pane = within(first);
    const a = pane.getByRole('tab', { selected: true });
    fireEvent.click(pane.getByRole('button', { name: 'Add tab' }));
    const b = pane.getByRole('tab', { selected: true });
    fireEvent.click(pane.getByRole('button', { name: 'Add tab' }));
    const c = pane.getByRole('tab', { selected: true });
    fireEvent.click(a);
    fireEvent.click(b);
    const close = b
      .closest('[data-panel-space-tab]')!
      .querySelector<HTMLButtonElement>('button[aria-label^="Close"]')!;
    fireEvent.click(close);
    expect(pane.getByRole('tab', { selected: true }).id).toBe(a.id);
    expect(c.isConnected).toBe(true);
  },
);

it('restores the active Code browser and closed PiP after reopening the document', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  doc.addPage('Sketches');
  const { create, restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const measure = measuredSplitGeometry();
  const browserTool = codeBrowserTool();
  const first = render(persistedProduct([doc], { primaryLayout: true }));
  fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
  const sketches = screen.getByRole('tab', { name: 'Sketches' });
  fireEvent.click(sketches);
  const savedPageTabId = sketches.getAttribute('data-page-tab-id');
  measure();
  await browserTool.open('docs');
  const strip = () =>
    within(screen.getByRole('tablist', { name: 'Code preview tabs' }));
  const browser = await strip().findByRole('tab', { selected: true });
  const browserId = browser.id;
  expect(browser.textContent).not.toBe('New tab');
  const url = 'https://example.com/';

  first.unmount();
  await doc.destroy();
  await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
  documents.splice(documents.indexOf(doc), 1);
  __resetForMeasurement();
  const reopened = await WorkspaceDoc.open({ workspaceId: doc.id });
  documents.push(reopened);
  create.mockClear();
  render(persistedProduct([reopened], { primaryLayout: true }));
  await screen.findByRole('tablist', { name: 'Code preview tabs' });
  expect(strip().getByRole('tab', { selected: true }).id).toBe(browserId);
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ initialUrl: url }),
    ),
  );
  expect(createEditorTabsStorage('test-user').read().activeTabId).toBe(
    savedPageTabId,
  );
  expect(screen.queryByRole('region', { name: 'Canvas preview' })).toBeNull();

  fireEvent.click(strip().getByRole('tab', { name: 'Sketches' }));
  expect(
    strip().getByRole('tab', { name: 'Sketches', selected: true }),
  ).toBeTruthy();
  expect(
    within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
      'tab',
      { name: 'Sketches', selected: true },
    ),
  ).toBeTruthy();
});

it.skipIf(!SPACES_ENABLED)(
  'shows PiP in Code tab menus and only a close button on Space tabs',
  async () => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    const pageName = doc.getPages()[0]!.name;
    const { restore } = installEmbeddedBrowserFixture(getClientHost());
    restoreBrowser = restore;
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    measuredSplitGeometry();
    const browserTool = codeBrowserTool();
    render(persistedProduct([doc], { primaryLayout: true }));

    fireEvent.click(await screen.findByRole('switch', { name: 'Code mode' }));
    const strip = within(
      await screen.findByRole('tablist', { name: 'Code preview tabs' }),
    );
    await browserTool.open('setup-preview', 'https://setup.example/');
    fireEvent.click(
      strip.getByRole('button', { name: 'Setup preview options' }),
    );
    expect(
      screen.queryByRole('menuitem', { name: 'Open in split' }),
    ).toBeNull();
    const newTab = strip.getByRole('tab', { name: 'Setup preview' });
    const openNewTabInPip = screen.getByRole('menuitem', {
      name: 'Open in PiP',
    });
    expect(openNewTabInPip.hasAttribute('disabled')).toBe(false);
    fireEvent.click(openNewTabInPip);
    expect(
      strip.getByRole('tab', { name: pageName, selected: true }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'App preview' })).toBeTruthy();
    expect(strip.getByRole('tab', { name: 'Setup preview' })).toBe(newTab);
    fireEvent.click(newTab);

    const canvasOptions = strip.getByRole('button', {
      name: `${pageName} options`,
    });
    const pageTab = strip.getByRole('tab', { name: pageName });
    fireEvent.click(canvasOptions);
    const canvasMenu = screen.getByRole('menu', {
      name: `${pageName} options`,
    });
    expect(canvasMenu.closest('[data-popover-surface="bare"]')).toBeTruthy();
    expect(
      within(canvasMenu).queryByRole('menuitem', { name: 'Open in split' }),
    ).toBeNull();
    fireEvent.click(
      within(canvasMenu).getByRole('menuitem', { name: 'Open in PiP' }),
    );
    expect(strip.getByRole('tab', { name: pageName })).toBe(pageTab);
    fireEvent.click(pageTab);
    expect(strip.getByRole('tab', { name: pageName, selected: true })).toBe(
      pageTab,
    );
    expect(screen.getByRole('region', { name: 'App preview' })).toBeTruthy();
    fireEvent.click(strip.getByRole('tab', { name: 'Setup preview' }));
    fireEvent.click(
      await within(
        screen.getByRole('region', { name: 'Canvas preview' }),
      ).findByRole('button', { name: 'Close picture-in-picture' }),
    );

    await browserTool.open('docs');
    const browser = strip.getByRole('tab', { selected: true });
    expect(strip.getByRole('button', { name: 'Browser options' })).toBeTruthy();
    expect(strip.queryByRole('button', { name: 'Close Browser' })).toBeNull();
    fireEvent.contextMenu(browser);
    expect(
      screen.queryByRole('menuitem', { name: 'Open in split' }),
    ).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Close tab' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in PiP' }));
    expect(strip.getByRole('tab', { name: 'Browser' })).toBe(browser);
    expect(screen.getByRole('region', { name: 'App preview' })).toBeTruthy();
    fireEvent.click(browser);
    expect(strip.getByRole('tab', { name: 'Browser', selected: true })).toBe(
      browser,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add new space' }));
    const space = within(await screen.findByRole('region', { name: 'Pane 1' }));
    fireEvent.click(space.getByRole('button', { name: 'New browser' }));
    const spaceBrowser = await space.findByRole('tab', { name: 'Browser' });
    expect(space.queryByRole('button', { name: 'Browser options' })).toBeNull();
    fireEvent.contextMenu(spaceBrowser);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(space.getByRole('button', { name: 'Close Browser' }));
    expect(spaceBrowser.isConnected).toBe(false);

    fireEvent.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        { name: pageName },
      ),
    );
    expect(
      within(
        screen.getByRole('tablist', { name: 'Code preview tabs' }),
      ).getByRole('tab', { name: 'Browser' }).id,
    ).toBe(browser.id);
  },
);
