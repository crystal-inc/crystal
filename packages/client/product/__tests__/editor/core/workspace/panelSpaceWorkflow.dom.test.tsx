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
import { useAgentEditorContext } from '@/features/agent/hooks/useAgentEditorContext';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useBrowserTool } from '@/features/editor/ui/editor/components/useBrowserTool';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createEditorTabsStorage } from '@/features/editor/core/storage/editorTabsStorage';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import * as resourceOrigins from '@/features/editor/core/workspace/createEditorResourceOrigin';
import type { WorkspaceRealtimeOpenDocument } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  DARK_WORK_SURFACE_COLOR,
} from '@/shared/work-surface';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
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

it('adds agent Browser tabs to the chosen pane in the active Space', async () => {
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
  const addSpace = await screen.findByRole('button', { name: 'Add new space' });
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
});

it('captures each visible Space panel for the agent without using focus as its target', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  const firstPage = doc.getPages()[0]!;
  const { restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  const captured = vi.fn();
  function Capture() {
    const snapshot = useAgentEditorContext();
    return <button onClick={() => captured(snapshot())}>Capture Space</button>;
  }
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc], { children: <Capture /> }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));
  fireEvent.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
  fireEvent.click(
    within(pane(1)).getByRole('button', { name: firstPage.name }),
  );
  fireEvent.click(within(pane(2)).getByRole('button', { name: 'New browser' }));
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
});

it('closes the Space with its last New tab and returns to the last visited Page', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  doc.addPage('Later page');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));

  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));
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
});

it('returns to the first Page when a restored Space has no Page history', async () => {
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
  fireEvent.click(within(right).getByRole('button', { name: 'Close New tab' }));
  fireEvent.keyDown(window, { key: 'w', metaKey: true });

  expect(
    screen.getByRole('tab', { name: first!.name, selected: true }),
  ).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Pane 1' })).toBeNull();
});

it('reuses a page in the chosen pane and allows a separate view in another pane', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  doc.addPage('Sketches');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const measure = measuredSplitGeometry();
  render(persistedProduct([doc]));
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));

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
    fireEvent.pointerDown(otherView, { button: 0, clientX: 410, clientY: 25 });
    fireEvent.pointerMove(window, { clientX: 65, clientY: 25 });
    fireEvent.pointerUp(window, { clientX: 65, clientY: 25 });
  } finally {
    hit.mockRestore();
  }
  expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
  expect(left.getAllByRole('tab', { name: 'Sketches' })).toEqual([original]);
});

it('keeps open pages in Recent and deduplicates their multiple Space views', async () => {
  const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
  documents.push(doc);
  doc.addPage('Sketches');
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));

  for (const number of [1, 2]) {
    const panel = within(pane(number));
    fireEvent.click(panel.getByRole('button', { name: 'Open page' }));
    fireEvent.click(panel.getByRole('button', { name: 'Sketches' }));
    fireEvent.click(panel.getByRole('button', { name: 'Add tab' }));
  }
  const right = within(pane(2));
  const recent = () =>
    within(right.getByRole('group', { name: 'Recent pages' }));
  expect(recent().getAllByRole('button', { name: 'Sketches' })).toHaveLength(1);
  fireEvent.click(
    within(pane(1)).getByRole('button', { name: 'Close Sketches' }),
  );
  expect(recent().getAllByRole('button', { name: 'Sketches' })).toHaveLength(1);
  fireEvent.click(right.getByRole('button', { name: 'Close Sketches' }));
  expect(
    recent()
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  ).toEqual(['Sketches', doc.getPages()[0]!.name]);
});

it('keeps the newest canvas featured and shows earlier canvas and web visits', async () => {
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
  fireEvent.click(
    within(pane(2)).getByRole('button', { name: 'Close Browser' }),
  );
  fireEvent.click(recent.getByRole('button', { name: 'example.com' }));
  expect(within(pane(1)).getAllByRole('tab')).toHaveLength(1);
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ initialUrl: 'https://example.com/' }),
  );
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

it('opens another workspace in only the chosen Space pane', async () => {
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
  await user.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
  await user.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
  const leftCanvas = await waitFor(() => {
    const canvas = pane(1).querySelector('canvas');
    expect(canvas).not.toBeNull();
    return canvas;
  });
  const titlebar = screen.getByLabelText('Editor titlebar');
  const toolbar = await screen.findByRole('toolbar', { name: 'Editor tools' });
  const assertStable = () => {
    expect(window.location.pathname).toBe(path);
    expect(screen.getByLabelText('Editor titlebar')).toBe(titlebar);
    expect(screen.getByRole('toolbar', { name: 'Editor tools' })).toBe(toolbar);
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
});

it.each([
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

it('keeps the existing canvas visible while a newly opened split canvas waits for its first frame', async () => {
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
      receipts.push(() => resolve({ hostInstance: '1', sceneGeneration: '1' })),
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
});

it('resizes the columns and the stacked right panels independently', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `resize-space-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  const addSpace = await screen.findByRole('button', { name: 'Add new space' });
  fireEvent.click(addSpace);

  const width = (number: number) => Number.parseFloat(pane(number).style.width);
  const height = (number: number) =>
    Number.parseFloat(pane(number).style.height);
  const drag = (handle: HTMLElement, dx: number, dy: number) => {
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 400, clientY: 250 });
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
});

it('uses the default Canvas background for Recent, Tools, page lists, and empty browsers', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `space-surfaces-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const { restore } = installEmbeddedBrowserFixture(getClientHost());
  restoreBrowser = restore;
  const initialTheme = useAppThemeStore.getState().theme;
  const color = (value: string) => {
    const element = document.createElement('div');
    element.style.backgroundColor = value;
    return element.style.backgroundColor;
  };

  try {
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    render(persistedProduct([doc]));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    const left = within(pane(1));
    const right = within(pane(2));
    for (const [theme, expected] of [
      ['dark', DARK_WORK_SURFACE_COLOR],
      ['light', DEFAULT_WORK_SURFACE_COLOR],
    ] as const) {
      act(() => useAppThemeStore.setState({ theme }));
      expect(
        left.getByRole('img', { name: 'Canvas preview' }).style.backgroundColor,
      ).toBe(color(expected));
    }
    fireEvent.click(left.getByRole('button', { name: 'Open page' }));
    fireEvent.click(right.getByRole('button', { name: 'New browser' }));
    const browser = await right.findByRole('region', { name: 'Browser' });
    const outlet = left.getByRole('tabpanel').firstElementChild;

    for (const [theme, expected] of [
      ['light', DEFAULT_WORK_SURFACE_COLOR],
      ['dark', DARK_WORK_SURFACE_COLOR],
    ] as const) {
      act(() => useAppThemeStore.setState({ theme }));
      expect(outlet).toHaveProperty('style.backgroundColor', color(expected));
      expect(browser.style.backgroundColor).toBe(color(expected));
    }
  } finally {
    act(() => useAppThemeStore.setState({ theme: initialTheme }));
  }
});

it('adds a tab while the first tab still shows Tools', async () => {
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
});

it('fades the tab strip next to Add tab while tabs are clipped on the right', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `overflow-space-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));

  const strip = within(pane(1)).getByRole('tablist');
  Object.defineProperties(strip, {
    clientWidth: { value: 80 },
    scrollWidth: { value: 100 },
  });
  fireEvent.scroll(strip);
  expect(strip.style.getPropertyValue('--tab-strip-fade-right')).toBe('16px');

  strip.scrollLeft = 20;
  fireEvent.scroll(strip);
  expect(strip.style.getPropertyValue('--tab-strip-fade-right')).toBe('0px');
});

it('names a Space after its active tabs in panel order', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `named-space-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  for (const name of ['Left', 'Alternate', 'Right', 'Bottom'])
    doc.addPage(name);
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));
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
  expect(spaceTab('Left · Right · Bottom').getAttribute('title')).toBe(
    'Left · Right · Bottom',
  );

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
  expect(spaceTab('Left · Right · Bottom').getAttribute('aria-selected')).toBe(
    'false',
  );
});

it('renames Spaces and keeps their tabs when switching between workspaces', async () => {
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
  await user.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
  await user.click(within(pane(1)).getByRole('button', { name: 'Moodboard' }));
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
  await user.click(screen.getByRole('tab', { name: 'Design review' }));
  expect(within(pane(1)).getByRole('tab', { name: 'Moodboard' })).toBeTruthy();
  expect(within(pane(2)).getByRole('heading', { name: 'Tools' })).toBeTruthy();
  await user.click(
    await screen.findByRole('button', { name: 'Main project / Main document' }),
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
});

it('opens a chat preview card in its own Space and revisits it on repeat', async () => {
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
  fireEvent.click(await screen.findByRole('button', { name: 'Add new space' }));
  const original = spaceTab();
  const open = screen.getByRole('button', { name: 'Open' });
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
});

it('opens a fresh two-pane Space with Command T from Canvas and Browser', async () => {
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
      spaces().getByRole('tab', { name: 'New tab · New tab', selected: true }),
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

  fireEvent.click(within(pane(1)).getByRole('button', { name: 'New browser' }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  act(() => create.mock.calls[0]![0].onNewTab!());
  expectEmptySpace(2);

  fireEvent.keyDown(window, { key: 't', metaKey: true });
  expectEmptySpace(3);
});

it('opens Properties previews alone and returns to the same preview even after rapid repeated clicks', async () => {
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
  expect(within(pane(1)).getByRole('tab', { name: 'Prototype' })).toBeTruthy();
  const first = strip().getByRole('tab', { name: 'Prototype', selected: true });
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
});

it.each([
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

it('copies global pages into Space panels and moves or reorders their local tabs', async () => {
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
  await user.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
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
    const card = document.querySelector(`[data-space-dock-target="${target}"]`);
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
  const sketches = left.getByRole('tab', { name: 'Sketches', selected: false });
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
  expect(within(pane(1)).getByRole('tab', { name: 'Sketches' })).toBe(sketches);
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
});

it('fills and moves independent tabs, restores the Space and adds splits one at a time', async () => {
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

  await user.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
  await user.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
  await user.click(within(pane(1)).getByRole('button', { name: 'Add tab' }));
  const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  const measureElement = bounds.getMockImplementation()!;
  bounds.mockImplementation(function (this: HTMLElement) {
    const start = this.closest('[data-panel-space-pane="space-2"]') ? 410 : 12;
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
  const destinationTab = within(pane(2)).getByRole('tab', { name: 'New tab' });
  const hitTest = vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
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
  expect(within(pane(1)).getByRole('heading', { name: 'Tools' })).toBeTruthy();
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
});

it.each([1, 2, 3])(
  'keeps all %i Space panes mounted when swapping the app and the PiP',
  async (count) => {
    const doc = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
    documents.push(doc);
    doc.addPage('Sketches');
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    measuredSplitGeometry();
    render(persistedProduct([doc], { primaryLayout: true }));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add new space' }),
    );
    if (count === 1)
      fireEvent.click(
        within(pane(2)).getByRole('button', { name: 'Close New tab' }),
      );
    if (count === 3)
      fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Open page' }));
    fireEvent.click(within(pane(1)).getByRole('button', { name: 'Sketches' }));
    const panes = Array.from({ length: count }, (_, index) => pane(index + 1));
    const designPanelStyle = within(panes[0]!).getByRole('tabpanel').style;

    fireEvent.click(screen.getByRole('button', { name: 'Code' }));
    const preview = screen.getByRole('region', { name: 'Space preview' });
    const shellTray = document.querySelector('[data-pane-tray]');
    expect(shellTray).not.toBeNull();
    expect(preview.contains(shellTray)).toBe(false);
    // The tab strip sits directly on the tray; only its content panel casts a shadow.
    expect(document.querySelectorAll('[data-pane-shadow]')).toHaveLength(0);
    const app = within(screen.getByRole('region', { name: 'App pane' }));
    const appPanel = app.getByRole('tabpanel');
    expect(appPanel.style.borderRadius).toBe(designPanelStyle.borderRadius);
    expect(appPanel.style.boxShadow).toBe(designPanelStyle.boxShadow);
    expect(appPanel.parentElement?.style.backgroundColor).toBe(PANE_TRAY_FILL);
    const getPanes = () => [
      ...preview.querySelectorAll('[data-panel-space-pane]'),
    ];
    const group = preview.querySelector<HTMLElement>(
      '[data-code-canvas-group]',
    )!;
    const previewScale = group.style.transform;
    expect(getPanes()).toHaveLength(count);
    panes.forEach((panel, index) => expect(getPanes()[index]).toBe(panel));
    expect(previewScale).toMatch(/^scale\(0\./);

    fireEvent.click(
      within(preview).getByRole('button', { name: 'Show Space' }),
    );
    expect(screen.getByRole('region', { name: 'Main Space' })).toBe(preview);
    await waitFor(() => expect(group.style.transform).toBe(''));
    panes.forEach((panel, index) => expect(getPanes()[index]).toBe(panel));

    fireEvent.click(screen.getByRole('button', { name: 'Show app' }));
    expect(screen.getByRole('region', { name: 'Space preview' })).toBe(preview);
    await waitFor(() => expect(group.style.transform).toBe(previewScale));
    panes.forEach((panel, index) => expect(getPanes()[index]).toBe(panel));
  },
);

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
        ...['Review', 'Reference'].map((name) => ({
          id: name,
          title: name,
          resource: {
            kind: 'split' as const,
            splitId: name,
            primary: canvas,
            mainSide: 'left' as const,
            panelSpace: true as const,
          },
        })),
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
    if (!connected)
      createEditorSpaceStorage('test-user').write({
        version: 1,
        panes: [
          {
            id: 'space-1',
            anchor: 'split:Review',
            hidden: false,
            activeViewId: 'design-project',
            tabs: [
              {
                descriptor: {
                  viewId: 'design-project',
                  paneId: 'space-1',
                  resource: { kind: 'browser', key: 'design-project' },
                },
                title: 'App',
                viewState: {
                  url: null,
                  workspaceId: doc.id,
                  codeProject: { id: project.id, name: project.name },
                },
              },
            ],
          },
        ],
        layout: { shares: { main: 1 }, maximizedPaneId: null },
        mainViews: [],
      });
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

    const code = await screen.findByRole('button', { name: 'Code' });
    fireEvent.click(code);
    const app = screen.getByRole('region', { name: 'App pane' });
    const appContent = (surface: HTMLElement) =>
      connected
        ? within(surface).findByLabelText('Browser')
        : within(surface).findByText('Start a project');
    const projectView = await appContent(app);
    const bounds = app.style.cssText;
    const select = (name: string) => {
      const tab = screen.getByRole('tab', { name });
      fireEvent.click(tab);
      expect(tab.getAttribute('aria-selected')).toBe('true');
      expect(code.getAttribute('aria-pressed')).toBe('true');
    };

    select('Sketches');
    expect(screen.getByRole('region', { name: 'Canvas preview' })).toBeTruthy();
    select('Review');
    const spacePreview = screen.getByRole('region', { name: 'Space preview' });
    expect(spacePreview.contains(pane(1))).toBe(true);
    if (!connected) await within(spacePreview).findByLabelText('Browser');
    expect(await appContent(app)).toBe(projectView);
    expect(app.style.cssText).toBe(bounds);

    fireEvent.click(screen.getByRole('button', { name: 'Show Space' }));
    const pip = screen.getByRole('region', { name: 'App preview' });
    expect(pip).toBe(app);
    await waitFor(() => expect(pip.style.cssText).not.toBe(bounds));
    select('Reference');
    expect(
      screen.getByRole('region', { name: 'Main Space' }).contains(pane(1)),
    ).toBe(true);
    select('Sketches');
    expect(
      screen.getByRole('region', { name: 'Main canvas pane' }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(await appContent(app)).toBe(projectView);
    expect(create).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    if (!connected) {
      fireEvent.click(screen.getByRole('button', { name: 'Show app' }));
      select('Review');
      const designPreview = screen.getByRole('region', {
        name: 'Space preview',
      });
      const spaceBrowser = within(designPreview).getByLabelText('Browser');
      act(() => create.mock.calls[0]![0].onOpenUrl?.('https://popup.example/'));
      const strip = within(app).getByRole('tablist', {
        name: 'Code preview tabs',
      });
      await waitFor(() =>
        expect(
          within(strip)
            .getByRole('tab', { name: 'popup.example' })
            .getAttribute('aria-selected'),
        ).toBe('true'),
      );
      expect(designPreview.contains(spaceBrowser)).toBe(true);
      expect(within(strip).getAllByRole('tab')).toHaveLength(2);
      return;
    }

    expect(browserTool).toBeDefined();
    expect(showProject).toBeDefined();
    act(() => showProject!(project, new AbortController().signal));
    expect(
      screen
        .getByRole('tab', { name: 'Sketches' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(await appContent(app)).toBe(projectView);
    expect(create).toHaveBeenCalledOnce();
    let pending!: ReturnType<BrowserExecute>[];
    act(() => {
      pending = [
        browserTool!({ action: 'open', url: 'https://one.example/' }, 'one'),
        browserTool!({ action: 'open', url: 'https://two.example/' }, 'two'),
      ];
    });
    await Promise.all(pending);
    expect(screen.getByRole('region', { name: 'App preview' })).toBe(app);
    expect(within(app).queryByRole('tablist')).toBeNull();
    expect(
      screen
        .getByRole('tab', { name: 'Sketches' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    const listed = await browserTool!({ action: 'list' }, 'list');
    expect(listed.result).toMatchObject({
      views: expect.arrayContaining([
        expect.objectContaining({ viewId: 'browser:one', selected: false }),
        expect.objectContaining({ viewId: 'browser:two', selected: true }),
      ]),
    });

    act(() => showProject!(project, new AbortController().signal));
    fireEvent.click(screen.getByRole('button', { name: 'Show app' }));
    const strip = within(app).getByRole('tablist', {
      name: 'Code preview tabs',
    });
    expect(
      within(strip)
        .getByRole('tab', { name: 'App' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(create).toHaveBeenCalledTimes(3);
    fireEvent.click(within(strip).getByRole('tab', { name: 'one.example' }));
    select('Review');
    expect(
      within(strip)
        .getByRole('tab', { name: 'one.example' })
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

    fireEvent.click(
      within(strip).getByRole('button', { name: 'Close one.example' }),
    );
    expect(
      within(strip)
        .getByRole('tab', { name: 'two.example' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    const projectTab = within(strip).getByRole('tab', { name: 'App' });
    fireEvent.click(projectTab);
    expect(projectTab.getAttribute('aria-selected')).toBe('true');
    expect(close).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledTimes(3);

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
    const designPreview = screen.getByRole('region', {
      name: 'Space preview',
    });
    expect(within(designPreview).queryByLabelText('Browser')).toBeNull();
    expect(within(strip).getAllByRole('tab')).toHaveLength(3);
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
    expect(create).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalledOnce();
  },
);
