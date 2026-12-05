import { createNativeLocalAiHost } from '../../../../../../../apps/native/src/host/localAiHost';
import { expect, it, vi } from 'vitest';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { withBrowserMcpExecution } from '@/features/mcp-host/application/browserMcpExecution';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import type { PickedElement } from '@repo/web-capture/bridge/protocol';
import type {
  EditorPane,
  EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';

const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
function fixture({
  managed = false,
  splitOnOpen = false,
  workspaceKey = managed
    ? '["workspace","local","account","library","workspace"]'
    : 'workspace',
  placeOnCanvas,
  elementAt,
}: {
  managed?: boolean;
  splitOnOpen?: boolean;
  workspaceKey?: string;
  placeOnCanvas?: Parameters<
    typeof createBrowserToolExecution
  >[0]['placeOnCanvas'];
  elementAt?: (x: number, y: number) => Promise<PickedElement | null>;
} = {}) {
  let anchor = `page:${workspaceKey}:main`;
  let mainAnchor: string | undefined;
  let currentWorkspaceKey = workspaceKey;
  const paneWorkspaceKeys = new Map<string | null, string>();
  let maximizedPaneId: string | null = null;
  let focusedViewId: string | null = null;
  let accessAllowed = true;
  let nextGuestStartsLoading = false;
  const panes: EditorPane[] = [];
  let codePip: EditorPaneContent | undefined;
  const screenshots: unknown[] = [];
  const guests: {
    state: BrowserState;
    emit(): void;
    finishReload?: () => void;
  }[] = [];
  const requests = new Map<
    string,
    import('@/features/editor/core/browser/browserContent').BrowserContentRequest
  >();
  const host: BrowserHost = {
    async openExternal() {},
    create(options) {
      const listeners = new Set<() => void>();
      const loading = nextGuestStartsLoading;
      nextGuestStartsLoading = false;
      const guest: {
        state: BrowserState;
        emit(): void;
        finishReload?: () => void;
      } = {
        state: {
          url: options.initialUrl ?? null,
          title: 'My app',
          loading,
          canGoBack: false,
          canGoForward: false,
          error: null,
          errorUrl: null,
          notice: null,
          focused: false,
          profilePersistent: false,
          documentId: loading ? 0 : 1,
          picking: false,
          selection: null,
        },
        emit: () => {
          for (const listener of listeners) listener();
        },
        finishReload: undefined,
      };
      guests.push(guest);
      return {
        readiness: Promise.resolve(),
        getSnapshot: () => guest.state,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        async navigate(url) {
          guest.state = {
            ...guest.state,
            url,
            documentId: guest.state.documentId + 1,
          };
          guest.emit();
        },
        async reload() {
          guest.state = { ...guest.state, loading: true };
          guest.emit();
          guest.finishReload = () => {
            guest.state = {
              ...guest.state,
              title: 'Reloaded',
              loading: false,
              documentId: guest.state.documentId + 1,
            };
            guest.emit();
          };
        },
        ...(elementAt ? { elementAt } : {}),
        async screenshot(options) {
          screenshots.push(options);
          return image;
        },
        async back() {},
        async forward() {},
        async stop() {},
        async focus() {},
        async updateView() {},
        async close() {},
      };
    },
  };
  const create = (url: string, id: string, workspaceId = 'workspace') =>
    createBrowserContent(
      host,
      (request) => {
        requests.set(id, request);
        return null;
      },
      url,
      { viewId: id, workspaceId, ...(managed ? { paneId: 'space-1' } : {}) },
    );
  const open = (tab: EditorPaneContent) => {
    const id = tab.adapter.descriptor.viewId;
    if (splitOnOpen && !mainAnchor) {
      mainAnchor = anchor;
      anchor = 'split:preview';
    }
    panes.push({
      id: tab.adapter.descriptor.paneId,
      tabs: [tab],
      activeViewId: id,
      hidden: false,
      anchor,
    });
    requests.get(id)!.start(() => {});
  };
  const dependencies = {
    workspaceId: 'workspace',
    workspaceKey,
    editor: {
      tabsOwned: managed,
      getWorkspaceKey: () => currentWorkspaceKey,
      getPanes: () => panes,
      getContents: (requestedWorkspaceKey?: string) =>
        panes
          .filter(
            (pane) =>
              !managed ||
              !requestedWorkspaceKey ||
              paneWorkspaceKeys.get(pane.anchor) === requestedWorkspaceKey,
          )
          .flatMap((pane) => pane.tabs)
          .concat(codePip ? [codePip] : []),
      getVisibleContents: () =>
        panes.flatMap((pane) =>
          !pane.hidden &&
          (pane.anchor === null ||
            pane.anchor ===
              (pane.id === 'main' ? (mainAnchor ?? anchor) : anchor)) &&
          (maximizedPaneId === null || maximizedPaneId === pane.id)
            ? pane.tabs.filter(
                (tab) => tab.adapter.descriptor.viewId === pane.activeViewId,
              )
            : [],
        ),
      getAnchor: () => anchor,
      getMainAnchor: () => mainAnchor ?? anchor,
      getFocusedViewId: () => focusedViewId,
      open,
      getBrowserOpenTarget() {
        return {
          paneId: 'space-1',
          open(tab: EditorPaneContent) {
            anchor = `split:${tab.adapter.descriptor.viewId}`;
            paneWorkspaceKeys.set(anchor, workspaceKey);
            open(tab);
            return true;
          },
        };
      },
      revealSpaceView(viewId: string) {
        if (!managed) return false;
        const index = panes.findIndex((pane) =>
          pane.tabs.some((tab) => tab.adapter.descriptor.viewId === viewId),
        );
        if (index === -1) return false;
        const pane = panes[index]!;
        anchor = pane.anchor!;
        maximizedPaneId = null;
        focusedViewId = viewId;
        panes[index] = { ...pane, activeViewId: viewId, hidden: false };
        return true;
      },
      show() {},
      select() {},
    },
    assertAccess() {
      if (!accessAllowed) throw new Error('access-denied');
    },
  };
  const captureScreenshot = vi.fn(async () => ({ ok: true as const, image }));
  const execute = createBrowserToolExecution({
    ...dependencies,
    captureScreenshot,
    ...(placeOnCanvas ? { placeOnCanvas } : {}),
    create: (url, id) => create(url, id),
  });
  return {
    execute,
    captureScreenshot,
    screenshots,
    panes,
    guests,
    requests,
    create,
    open,
    tuckInCodePip(tab: EditorPaneContent) {
      codePip = tab;
      requests.get(tab.adapter.descriptor.viewId)!.start(() => {});
    },
    holdNextLoad() {
      nextGuestStartsLoading = true;
    },
    setWorkspaceKey(value: string) {
      currentWorkspaceKey = value;
      paneWorkspaceKeys.set(anchor, value);
    },
    setAnchor: (value: string) => {
      anchor = value;
    },
    maximize: (value: string | null) => {
      maximizedPaneId = value;
    },
    focus: (value: string | null) => {
      focusedViewId = value;
    },
    denyAccess: () => {
      accessAllowed = false;
    },
    allowAccess: () => {
      accessAllowed = true;
    },
    changeWorkspace: () => {
      anchor = 'page:other:main';
    },
  };
}

it('captures a URL without creating an editor guest or publishing a view id', async () => {
  const f = fixture({ managed: true });
  const url = 'http://127.0.0.1:5219/';
  const viewport = { width: 390, height: 844 };
  await expect(
    f.execute({ action: 'screenshot_url', url, viewport }, 'hidden'),
  ).resolves.toEqual({ result: { url, visible: false }, image });
  expect(f.captureScreenshot).toHaveBeenCalledExactlyOnceWith({
    url,
    viewport: { ...viewport, pixelRatio: 1 },
    signal: expect.any(AbortSignal),
  });
  expect(f.guests).toHaveLength(0);
  expect(f.panes).toHaveLength(0);
});

it('opens in a managed Space and returns to its moved tab when the operation is retried', async () => {
  const f = fixture({ managed: true });
  const input = { action: 'open' as const, url: 'http://localhost:5173/' };
  const first = await f.execute(input, 'operation');
  expect(f.panes[0]).toMatchObject({
    id: 'space-1',
    anchor: 'split:browser:operation',
  });
  f.panes[0] = {
    ...f.panes[0]!,
    id: 'space-2',
    activeViewId: 'another-tab',
    hidden: true,
  };
  f.setAnchor('split:another-space');
  expect(await f.execute(input, 'operation')).toEqual({
    ...first,
    result: { ...first.result, paneId: 'space-2' },
  });
  expect(f.panes[0]).toMatchObject({
    id: 'space-2',
    activeViewId: 'browser:operation',
    hidden: false,
  });
  expect(f.guests).toHaveLength(1);
});

it('rejects browsers and active Spaces owned by another origin with the same workspace ID', async () => {
  const f = fixture({ managed: true });
  f.setAnchor('split:other-library');
  f.setWorkspaceKey(
    '["workspace","local","account","other-library","workspace"]',
  );
  f.open(f.create('http://localhost:7000/', 'foreign')!);
  await expect(f.execute({ action: 'list' }, 'list')).rejects.toThrow(
    'workspace-unavailable',
  );
  f.setAnchor('split:own-library');
  f.setWorkspaceKey('["workspace","local","account","library","workspace"]');
  f.open(f.create('http://localhost:5173/', 'own')!);
  expect(await f.execute({ action: 'list' }, 'list')).toMatchObject({
    result: { views: [{ viewId: 'own' }] },
  });
  await expect(
    f.execute({ action: 'screenshot', viewId: 'foreign' }, 'shot'),
  ).rejects.toThrow('unknown-view');
});

it('opens once for a durable invocation and returns existing manually opened tabs with real images in MCP', async () => {
  const f = fixture();
  const manual = f.create('http://localhost:7000/', 'manual')!;
  f.open(manual);
  const first = await f.execute(
    { action: 'open', url: 'http://localhost:5173/' },
    'operation',
  );
  expect(first).toEqual({
    result: {
      viewId: 'browser:operation',
      url: 'http://localhost:5173/',
      title: 'My app',
      loading: false,
      selected: true,
      visible: true,
      focused: false,
    },
    image,
  });
  await f.execute(
    { action: 'open', url: 'http://localhost:5173/' },
    'operation',
  );
  expect(f.panes).toHaveLength(2);
  expect(f.guests[1]!.state.documentId).toBe(1);
  const mcp = withBrowserMcpExecution(
    {
      async execute() {
        throw new Error('unexpected canvas request');
      },
    },
    f.execute,
  );
  const result = await mcp.execute(
    'browser',
    { action: 'screenshot', viewId: 'manual' },
    { connectionId: 'mcp', signal: new AbortController().signal },
  );
  expect(result.structuredContent).toMatchObject({
    viewId: 'manual',
    url: 'http://localhost:7000/',
  });
  expect(result.content).toContainEqual({
    type: 'image',
    mimeType: 'image/png',
    data: image.base64,
  });
  expect(f.guests).toHaveLength(2);
  expect(await f.execute({ action: 'list' }, 'list')).toMatchObject({
    result: { views: [{ viewId: 'manual' }, { viewId: 'browser:operation' }] },
  });
});

it.each([
  '["workspace","local","account","library","workspace"]',
  '["workspace","hosted","account","https://example.test/",null,"workspace"]',
])('lists tabs from the exact open document %s', async (workspaceKey) => {
  const f = fixture({ workspaceKey });
  await expect(f.execute({ action: 'list' }, 'list')).resolves.toEqual({
    result: { views: [] },
  });
  f.setAnchor(
    'page:["workspace","local","account","other-library","workspace"]:main',
  );
  await expect(f.execute({ action: 'list' }, 'foreign')).rejects.toThrow(
    'workspace-unavailable',
  );
});

it('captures the preview after opening it in a split beside the current canvas', async () => {
  const f = fixture({ splitOnOpen: true });
  await expect(
    f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'open'),
  ).resolves.toMatchObject({ result: { visible: true }, image });
  await expect(f.execute({ action: 'list' }, 'list')).resolves.toMatchObject({
    result: { views: [{ viewId: 'browser:open', visible: true }] },
  });
});

it('waits for the reload it requested instead of reporting the previous document', async () => {
  const f = fixture();
  await f.execute(
    { action: 'open', url: 'http://localhost:5173/' },
    'operation',
  );
  let finished = false;
  const work = f
    .execute({ action: 'reload', viewId: 'browser:operation' }, 'reload')
    .then((result) => {
      finished = true;
      return result;
    });
  await vi.waitFor(() =>
    expect(f.guests[0]!.finishReload).toBeTypeOf('function'),
  );
  expect(finished).toBe(false);
  f.guests[0]!.finishReload!();
  expect(await work).toMatchObject({
    result: { title: 'Reloaded', loading: false },
    image,
  });
});

it('returns the current screenshot while loading and refuses closed, foreign and invalid targets', async () => {
  const f = fixture();
  await f.execute(
    { action: 'open', url: 'http://localhost:5173/' },
    'operation',
  );
  f.guests[0]!.state = { ...f.guests[0]!.state, loading: true };
  expect(
    await f.execute(
      { action: 'screenshot', viewId: 'browser:operation' },
      'capture',
    ),
  ).toMatchObject({ result: { loading: true }, image });
  await expect(
    f.execute({ action: 'screenshot', viewId: 'missing' }, 'bad'),
  ).rejects.toThrow('unknown-view');
  await expect(
    f.execute({ action: 'open', url: 'file:///etc/passwd' }, 'bad'),
  ).rejects.toThrow('HTTP');
  f.requests.get('browser:operation')!.signal.throwIfAborted();
  f.panes[0]!.tabs[0]!.close();
  await expect(
    f.execute({ action: 'screenshot', viewId: 'browser:operation' }, 'closed'),
  ).rejects.toThrow('unknown-view');
  f.changeWorkspace();
  await expect(f.execute({ action: 'list' }, 'foreign')).rejects.toThrow(
    'workspace-unavailable',
  );
});

it('ends a pending reload when cancelled and keeps the tab available', async () => {
  const f = fixture();
  await f.execute(
    { action: 'open', url: 'http://localhost:5173/' },
    'operation',
  );
  const abort = new AbortController();
  const work = f.execute(
    { action: 'reload', viewId: 'browser:operation' },
    'reload',
    abort.signal,
  );
  const rejected = expect(work).rejects.toThrow();
  await vi.waitFor(() =>
    expect(f.guests[0]!.finishReload).toBeTypeOf('function'),
  );
  abort.abort();
  await rejected;
  expect(f.panes).toHaveLength(1);
});

it('keeps a tab in its own workspace when a shared pane is re-anchored', async () => {
  const f = fixture();
  f.open(f.create('http://localhost:7000/', 'foreign', 'other-workspace')!);
  f.open(f.create('http://localhost:5173/', 'own')!);
  expect(await f.execute({ action: 'list' }, 'list')).toMatchObject({
    result: { views: [{ viewId: 'own' }] },
  });
  await expect(
    f.execute({ action: 'screenshot', viewId: 'foreign' }, 'foreign'),
  ).rejects.toThrow('unknown-view');
});

it('reports a slow reload as still loading with its current viewport', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    await f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'open');
    const work = f.execute(
      { action: 'reload', viewId: 'browser:open' },
      'reload',
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await work).toMatchObject({ result: { loading: true }, image });
  } finally {
    vi.useRealTimers();
  }
});

it('passes screenshot options through app and MCP to the same browser session', async () => {
  const f = fixture();
  await f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'open');
  const options = {
    viewport: { width: 390, height: 844 },
    target: { selector: 'main' },
  };
  await f.execute(
    { action: 'screenshot', viewId: 'browser:open', ...options },
    'shot',
  );
  expect(f.screenshots.at(-1)).toEqual(options);
  const mcp = withBrowserMcpExecution(
    {
      async execute() {
        throw new Error('unexpected canvas request');
      },
    },
    f.execute,
  );
  await mcp.execute(
    'browser',
    {
      action: 'screenshot',
      viewId: 'browser:open',
      viewport: 'user',
      target: 'page',
    },
    { connectionId: 'mcp', signal: new AbortController().signal },
  );
  expect(f.screenshots.at(-1)).toEqual({ viewport: 'user', target: 'page' });
});

it('reports selected, visible and focused tabs from their live pane layout through app and MCP', async () => {
  const f = fixture();
  f.open(f.create('http://localhost:5173/', 'own')!);
  f.focus('own');
  const list = () => f.execute({ action: 'list' }, 'list');
  expect(await list()).toMatchObject({
    result: {
      views: [{ viewId: 'own', selected: true, visible: true, focused: true }],
    },
  });
  const pane = f.panes[0]!;
  f.panes[0] = { ...pane, hidden: true };
  expect(await list()).toMatchObject({
    result: { views: [{ selected: true, visible: false, focused: false }] },
  });
  f.panes[0] = { ...pane, activeViewId: 'another-tab' };
  expect(await list()).toMatchObject({
    result: { views: [{ selected: false, visible: false, focused: false }] },
  });
  f.panes[0] = { ...pane, anchor: 'page:workspace:another-page' };
  expect(await list()).toMatchObject({
    result: { views: [{ visible: false }] },
  });
  f.panes[0] = pane;
  f.maximize('main');
  const mcp = withBrowserMcpExecution(
    {
      async execute() {
        throw new Error('unexpected');
      },
    },
    f.execute,
  );
  const result = await mcp.execute(
    'browser',
    { action: 'list' },
    { connectionId: 'mcp', signal: new AbortController().signal },
  );
  expect(result.structuredContent).toMatchObject({
    views: [{ viewId: 'own', selected: true, visible: false, focused: false }],
  });
});

it('captures an existing hidden Space browser without revealing or focusing its tab', async () => {
  const f = fixture({ managed: true });
  await f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'hidden');
  const pane = { ...f.panes[0]!, hidden: true, activeViewId: 'another-tab' };
  f.panes[0] = pane;
  f.focus('another-tab');
  f.maximize('another-pane');

  expect(
    await f.execute({ action: 'screenshot', viewId: 'browser:hidden' }, 'shot'),
  ).toMatchObject({
    result: { selected: false, visible: false, focused: false },
    image,
  });
  expect(f.panes[0]).toBe(pane);
  expect(await f.execute({ action: 'list' }, 'list')).toMatchObject({
    result: { views: [{ selected: false, visible: false, focused: false }] },
  });
  expect(f.guests).toHaveLength(1);
});

it('reloads a hidden browser without revealing its space or changing the selected tab', async () => {
  const f = fixture({ managed: true });
  await f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'hidden');
  const pane = { ...f.panes[0]!, hidden: true, activeViewId: 'another-tab' };
  f.panes[0] = pane;
  f.setAnchor('split:another-space');
  f.focus('another-tab');

  const work = f.execute(
    { action: 'reload', viewId: 'browser:hidden' },
    'reload-hidden',
  );
  const result = expect(work).resolves.toMatchObject({
    result: {
      title: 'Reloaded',
      selected: false,
      visible: false,
      focused: false,
    },
    image,
  });
  await vi.waitFor(() =>
    expect(f.guests[0]!.finishReload).toBeTypeOf('function'),
  );
  f.guests[0]!.finishReload!();
  await result;
  expect(f.panes[0]).toBe(pane);
  expect(f.guests).toHaveLength(1);
});

it('leaves an unloaded background tab alone when asked to reload', async () => {
  const f = fixture({ managed: true });
  await f.execute({ action: 'open', url: 'http://localhost:5173/' }, 'active');
  const unloaded = f.create('http://localhost:5173/settings', 'unloaded')!;
  const active = f.panes[0]!;
  const pane = { ...active, tabs: [...active.tabs, unloaded] };
  f.panes[0] = pane;

  await expect(
    f.execute({ action: 'reload', viewId: 'unloaded' }, 'reload-unloaded'),
  ).rejects.toThrow('the browser tab has not loaded yet');
  expect(f.panes[0]).toBe(pane);
  expect(f.guests).toHaveLength(1);
});

it('reloads the live browser in a tucked Code PiP without selecting it', async () => {
  const f = fixture({ managed: true });
  const tab = f.create('http://localhost:5173/', 'project-preview')!;
  f.tuckInCodePip(tab);
  const work = f.execute(
    { action: 'reload', viewId: 'project-preview' },
    'reload-preview',
  );
  const result = expect(work).resolves.toMatchObject({
    result: {
      viewId: 'project-preview',
      title: 'Reloaded',
      visible: false,
      focused: false,
    },
    image,
  });
  await vi.waitFor(() =>
    expect(f.guests[0]!.finishReload).toBeTypeOf('function'),
  );
  f.guests[0]!.finishReload!();
  await result;
  expect(f.panes).toHaveLength(0);
  expect(f.guests).toHaveLength(1);
});

it('starts a cold tab and reloads or navigates it without selecting it for the chat agent', async () => {
  const f = fixture({ managed: true });
  const url = 'http://localhost:5173/';
  await f.execute({ action: 'open', url }, 'active');
  const cold = f.create(url, 'cold')!;
  const pane = { ...f.panes[0]!, tabs: [...f.panes[0]!.tabs, cold] };
  f.panes[0] = pane;
  f.focus('browser:active');

  expect(cold.adapter.browser?.getSession()).toBeNull();
  f.holdNextLoad();
  const shot = f.execute(
    { action: 'screenshot', viewId: 'cold' },
    'shot',
    undefined,
    'background',
  );
  await vi.waitFor(() => expect(f.guests[1]?.state.loading).toBe(true));
  expect(f.screenshots).toHaveLength(1);
  const guest = f.guests[1]!;
  guest.state = { ...guest.state, loading: false, documentId: 1 };
  guest.emit();
  await expect(shot).resolves.toMatchObject({
    image,
    result: { viewId: 'cold', selected: false, focused: false },
  });
  const nextUrl = `${url}details`;
  await expect(
    f.execute(
      { action: 'open', viewId: 'cold', url: nextUrl },
      'navigate',
      undefined,
      'background',
    ),
  ).resolves.toMatchObject({
    result: { url: nextUrl, selected: false, visible: false },
  });
  const reload = f.execute(
    { action: 'reload', viewId: 'cold' },
    'reload',
    undefined,
    'background',
  );
  await vi.waitFor(() => expect(f.guests[1]?.finishReload).toBeDefined());
  f.guests[1]!.finishReload!();
  await expect(reload).resolves.toMatchObject({
    result: { title: 'Reloaded', focused: false },
  });
  expect(f.panes[0]).toBe(pane);
  expect(f.guests).toHaveLength(2);
});

it('leaves a hidden tab on its current URL when the host cannot capture it', async () => {
  const f = fixture({ managed: true });
  const url = 'http://localhost:5173/';
  await f.execute({ action: 'open', url }, 'hidden');
  const pane = { ...f.panes[0]!, hidden: true };
  f.panes[0] = pane;
  delete pane.tabs[0]!.adapter.browser!.getSession()!.screenshot;

  await expect(
    f.execute(
      { action: 'open', viewId: 'browser:hidden', url: `${url}details` },
      'navigate',
      undefined,
      'background',
    ),
  ).rejects.toThrow('screenshot-unavailable');
  expect(f.guests[0]!.state.url).toBe(url);
  expect(f.panes[0]).toBe(pane);
});

it('rejects a completed capture after its tab leaves the workspace', async () => {
  const f = fixture();
  const tab = f.create('http://localhost:5173/', 'own')!;
  f.open(tab);
  const session = tab.adapter.browser!.getSession()!;
  let finish!: (value: typeof image) => void;
  const screenshot = vi
    .fn(async () => image)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  session.screenshot = screenshot;
  const pending = f.execute({ action: 'screenshot', viewId: 'own' }, 'shot');
  await vi.waitFor(() => expect(screenshot).toHaveBeenCalledOnce());
  f.panes.splice(0);
  finish(image);
  await expect(pending).rejects.toThrow(
    'unknown-view: browser tab no longer belongs to this workspace',
  );
});

it('allows the current owned main browser while denying foreign, closed and revoked main browsers', async () => {
  const f = fixture();
  const content = f.create('http://localhost:5173/', 'own')!;
  const codeProject = { id: 'project', name: 'My app' };
  const owned = {
    ...content,
    adapter: {
      ...content.adapter,
      descriptor: { ...content.adapter.descriptor, paneId: 'main' },
      browser: { ...content.adapter.browser!, codeProject },
    },
  };
  f.open(owned);
  f.setAnchor('browser:own');
  f.panes[0] = { ...f.panes[0]!, id: 'main', anchor: 'browser:own' };
  f.focus('own');
  expect(await f.execute({ action: 'list' }, 'list')).toMatchObject({
    result: {
      views: [
        {
          viewId: 'own',
          selected: true,
          visible: true,
          focused: true,
          codeProject,
        },
      ],
    },
  });
  expect(
    await f.execute({ action: 'screenshot', viewId: 'own' }, 'capture'),
  ).toMatchObject({ result: { viewId: 'own', visible: true }, image });
  expect(
    await f.execute(
      { action: 'open', viewId: 'own', url: 'http://localhost:5173/settings' },
      'navigate-project',
    ),
  ).toMatchObject({
    result: {
      viewId: 'own',
      url: 'http://localhost:5173/settings',
      codeProject,
    },
    image,
  });
  expect(f.panes).toHaveLength(1);
  expect(f.guests).toHaveLength(1);
  f.open(f.create('http://localhost:7000/', 'foreign', 'other-workspace')!);
  f.setAnchor('browser:foreign');
  await expect(f.execute({ action: 'list' }, 'foreign')).rejects.toThrow(
    'workspace-unavailable',
  );
  f.setAnchor('browser:own');
  f.denyAccess();
  await expect(f.execute({ action: 'list' }, 'revoked')).rejects.toThrow(
    'access-denied',
  );
  f.allowAccess();
  owned.close();
  await expect(f.execute({ action: 'list' }, 'closed')).rejects.toThrow(
    'workspace-unavailable',
  );
});

it('rechecks workspace ownership when a reload completes after navigation away', async () => {
  const f = fixture();
  f.open(f.create('http://localhost:5173/', 'own')!);
  f.setAnchor('browser:own');
  f.panes[0] = { ...f.panes[0]!, id: 'main', anchor: 'browser:own' };
  const work = f.execute({ action: 'reload', viewId: 'own' }, 'reload');
  const rejected = expect(work).rejects.toThrow('workspace-unavailable');
  await vi.waitFor(() =>
    expect(f.guests[0]!.finishReload).toBeTypeOf('function'),
  );
  f.changeWorkspace();
  f.guests[0]!.finishReload!();
  await rejected;
});

it('local native browser list, open and screenshot reuse the registered executor and operation tab', async () => {
  const f = fixture();
  const invoke = vi.fn(async (command: string) => {
    if (command !== 'local_ai_bind_principal')
      throw new Error(`unexpected broker call: ${command}`);
    return null;
  });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  host.registerBrowserWorkspace!('workspace', 'owner', f.execute);
  await host.bindPrincipal('owner');
  const execute = (
    input: import('@repo/api-contracts').BrowserInput,
    id = 'operation',
  ) => host.executeBrowserWorkspace!('workspace', 'owner', input, id);
  await expect(execute({ action: 'list' })).resolves.toEqual({
    result: { views: [] },
  });
  const first = await execute({ action: 'open', url: 'https://example.com' });
  await execute({ action: 'open', url: 'https://example.com' });
  expect(f.panes).toHaveLength(1);
  expect(first.image).toEqual(image);
  const shot = await execute(
    { action: 'screenshot', viewId: 'browser:operation' },
    'screenshot',
  );
  expect(shot.image).toEqual(image);
  expect(f.screenshots).toHaveLength(3);
  expect(invoke).toHaveBeenCalledTimes(1);
});

const placement = { name: 'Example', pageId: 'page-1', rootIds: ['root-1'] };

it('places a page from an address it loads hidden, returning only ids', async () => {
  const placeOnCanvas = vi.fn(async () => placement);
  const { execute } = fixture({ placeOnCanvas });
  const { result, image } = await execute(
    { action: 'place_on_canvas', url: 'https://example.com/' },
    'op-1',
  );
  expect(image).toBeUndefined();
  expect(result).toEqual({
    placed: { url: 'https://example.com/', ...placement },
  });
  expect(placeOnCanvas).toHaveBeenCalledWith(
    expect.objectContaining({ capturer: null, element: null }),
    expect.any(AbortSignal),
  );
});

it('places the element a selector names, or the one under a point of a tab', async () => {
  const picked: PickedElement = {
    name: 'Pricing',
    tag: 'section',
    path: 'main > section:nth-of-type(2)',
    rect: { x: 0, y: 300, width: 1200, height: 600 },
  };
  const elementAt = vi.fn(async () => picked);
  const placeOnCanvas = vi.fn(async () => placement);
  const { execute, create, open } = fixture({ placeOnCanvas, elementAt });
  open(create('https://example.com/', 'view-1')!);
  await execute(
    { action: 'place_on_canvas', viewId: 'view-1', element: { selector: '#pricing' } },
    'op-1',
  );
  expect(placeOnCanvas).toHaveBeenLastCalledWith(
    expect.objectContaining({ element: { kind: 'selector', selector: '#pricing' } }),
    expect.any(AbortSignal),
  );
  await execute(
    { action: 'place_on_canvas', viewId: 'view-1', element: { point: { x: 40, y: 320 } } },
    'op-2',
  );
  expect(elementAt).toHaveBeenCalledWith(40, 320);
  expect(placeOnCanvas).toHaveBeenLastCalledWith(
    expect.objectContaining({
      element: { kind: 'selection' },
      state: expect.objectContaining({ selection: picked }),
    }),
    expect.any(AbortSignal),
  );
});

it('refuses a point with nothing under it and an unknown tab, placing nothing', async () => {
  const placeOnCanvas = vi.fn(async () => placement);
  const { execute, create, open } = fixture({
    placeOnCanvas,
    elementAt: async () => null,
  });
  open(create('https://example.com/', 'view-1')!);
  await expect(
    execute(
      { action: 'place_on_canvas', viewId: 'view-1', element: { point: { x: 1, y: 1 } } },
      'op-1',
    ),
  ).rejects.toThrow(/^element-not-found/);
  await expect(
    execute({ action: 'place_on_canvas', viewId: 'missing' }, 'op-2'),
  ).rejects.toThrow(/^unknown-view/);
  expect(placeOnCanvas).not.toHaveBeenCalled();
});
