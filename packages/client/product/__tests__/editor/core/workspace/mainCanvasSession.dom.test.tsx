import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StrictMode, useState } from 'react';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { __resetForMeasurement } from '@/testing';
import { isApplePlatform } from '@/shared/utils/keyboard';
import * as platform from '@/platform';
import type { NativeRenderCoreHost } from '@/platform';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { Editor } from '@/features/editor/ui/editor';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';

const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
const originalElementFromPoint = Object.getOwnPropertyDescriptor(
  document,
  'elementFromPoint',
);
const originalRangeRects = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getClientRects',
);
const originalRangeBounds = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getBoundingClientRect',
);
let prepareNativeHost = () => Promise.resolve();
const nativeViewportCalls: Parameters<NativeRenderCoreHost['setViewport']>[][] =
  [];

beforeEach(() => {
  __resetForMeasurement();
  nativeViewportCalls.length = 0;
  prepareNativeHost = () => Promise.resolve();
  // Existing PM DOM fixture seam: jsdom omits browser text geometry. Native
  // observations supply actual geometry; this fixture only permits real PM input.
  if (typeof document.elementFromPoint !== 'function')
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => null,
    });
  if (typeof Range.prototype.getClientRects !== 'function')
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => document.createElement('span').getClientRects(),
    });
  if (typeof Range.prototype.getBoundingClientRect !== 'function')
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    });
  // Real font bytes through the network I/O seam; bootstrap/font registration stay real.
  axios.defaults.adapter = async (config) => {
    const name = config.url?.split('/').at(-1)?.split('?')[0];
    if (!name?.endsWith('.ttf'))
      throw new Error(`Unexpected network request: ${config.url}`);
    const bytes = await readFile(
      resolve(process.cwd(), 'src/assets/fonts', name),
    );
    return {
      data: bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ),
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    renderer: {
      kind: 'native',
      createHost: () => {
        const viewports: Parameters<NativeRenderCoreHost['setViewport']>[] = [];
        nativeViewportCalls.push(viewports);
        return {
          whenReady: prepareNativeHost,
          applyDeltas: () => 0,
          setViewport: (...viewport) => viewports.push(viewport),
          setChrome() {},
          setBackground() {},
          resizeSurface() {},
          setModifier() {},
          setModifierBox() {},
          setModifierCorner() {},
          cleanModifiers() {},
          registerFont() {},
          registerAsset() {},
          render: () => 0,
          isContextLost: () => false,
          layoutSnapshot: () => null,
          samplePixel: () => null,
          setCanvasActive() {},
          teardown() {},
        } satisfies NativeRenderCoreHost;
      },
    },
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const captures = new WeakMap<HTMLElement, number>();
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: {
      configurable: true,
      value: function (this: HTMLElement, id: number) {
        captures.set(this, id);
      },
    },
    hasPointerCapture: {
      configurable: true,
      value: function (this: HTMLElement, id: number) {
        return captures.get(this) === id;
      },
    },
    releasePointerCapture: {
      configurable: true,
      value: function (this: HTMLElement) {
        captures.delete(this);
      },
    },
  });
  vi.spyOn(
    HTMLCanvasElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => new DOMRect(0, 0, 800, 600));
  document.documentElement.style.setProperty('--selection', '#0099ff');
  document.documentElement.style.setProperty('--canvas-dot', '#e0e0e0');
});

afterEach(async () => {
  cleanup();
  axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  for (const [owner, key, original] of [
    [document, 'elementFromPoint', originalElementFromPoint],
    [Range.prototype, 'getClientRects', originalRangeRects],
    [Range.prototype, 'getBoundingClientRect', originalRangeBounds],
  ] as const) {
    if (original) Object.defineProperty(owner, key, original);
    else Reflect.deleteProperty(owner, key);
  }
  for (const name of [
    'setPointerCapture',
    'hasPointerCapture',
    'releasePointerCapture',
  ])
    Reflect.deleteProperty(HTMLElement.prototype, name);
  for (const doc of documents.splice(0)) await doc.destroy();
  __resetForMeasurement();
});

function DocumentEditor({ doc }: { doc: WorkspaceDoc }) {
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <Editor.Provider>
          <p>Ready {doc.id}</p>
          <PageTabWorkSurfaceBridge canvasColor='#242424'>
            <TopBarPages />
          </PageTabWorkSurfaceBridge>
          <PrimaryToolbar />
          <EditorCanvases main={<Editor.Canvas />} />
          <PrimaryPropertiesPanel />
        </Editor.Provider>
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

function DeferredDocumentEditor({ doc }: { doc: WorkspaceDoc }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  const [visible, show] = useState(false);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <p>Ready {doc.id}</p>
        <button onClick={() => show(true)}>Show replacement canvas</button>
        {visible ? (
          <Editor.Provider>
            <PrimaryToolbar />
            <Editor.Canvas />
            <PrimaryPropertiesPanel />
          </Editor.Provider>
        ) : (
          <p>Preparing replacement canvas</p>
        )}
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

function ReplacingEditor({
  previous,
  current,
  deferCurrent = false,
}: {
  previous: WorkspaceDoc;
  current: WorkspaceDoc;
  deferCurrent?: boolean;
}) {
  const [replacing, replace] = useState(false);
  const [retainPrevious, retain] = useState(true);
  return (
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <button onClick={() => replace(true)}>Open replacement workspace</button>
      <button onClick={() => retain(false)}>Close previous editor</button>
      {retainPrevious ? (
        <section hidden={replacing} aria-label='Previous editor'>
          <DocumentEditor doc={previous} />
        </section>
      ) : null}
      {replacing ? (
        <section aria-label='Current editor'>
          {deferCurrent ? (
            <DeferredDocumentEditor doc={current} />
          ) : (
            <DocumentEditor doc={current} />
          )}
        </section>
      ) : null}
    </>
  );
}

async function deferredImageClipboard(
  user: ReturnType<typeof userEvent.setup>,
) {
  // Obtain the public clipboard data object through a normal browser copy action.
  await user.click(screen.getByRole('textbox', { name: 'Clipboard source' }));
  await user.keyboard('{Control>}a{/Control}');
  const clipboard = await user.copy();
  if (!clipboard) throw new Error('Browser clipboard did not supply data');
  clipboard.items.clear();
  let release = () => {};
  let entered = () => {};
  const inFlight = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const fileRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bytes = await readFile(resolve(process.cwd(), 'src/assets/img/bg.png'));
  const file = new File([bytes], 'image.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => {
      entered();
      await fileRead;
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      );
    },
  });
  clipboard.items.add(file);
  return { clipboard, inFlight, release, bytes };
}

it.each([false, true])(
  'keeps the replacement canvas editable when the previous editor releases its resources (StrictMode: %s)',
  async (strict) => {
    const previous = await WorkspaceTesting.open({
      workspaceId: 'previous-main',
    });
    const current = await WorkspaceTesting.open({
      workspaceId: 'current-main',
    });
    documents.push(previous, current);
    const user = userEvent.setup();
    const content = <ReplacingEditor previous={previous} current={current} />;
    render(strict ? <StrictMode>{content}</StrictMode> : content);
    await screen.findByText('Ready previous-main');
    await user.click(
      screen.getByRole('button', { name: 'Open replacement workspace' }),
    );
    await screen.findByText('Ready current-main');
    await user.click(
      screen.getByRole('button', { name: 'Close previous editor' }),
    );
    const editor = screen.getByRole('region', { name: 'Current editor' });
    await user.click(within(editor).getByRole('button', { name: 'Shapes' }));
    const canvas = editor.querySelector('canvas');
    if (!canvas) throw new Error('The real canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 200, clientY: 150 },
      },
    ]);
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
    expect(
      document.documentElement.classList.contains('native-canvas-active'),
    ).toBe(true);
  },
);

it.each([false, true])(
  'keeps an image paste and its queued component command in their originating view (same document: %s)',
  async (sameDocument) => {
    const previous = await WorkspaceTesting.open({
      workspaceId: 'queued-main',
    });
    const current = sameDocument
      ? previous
      : await WorkspaceTesting.open({ workspaceId: 'replacement-main' });
    documents.push(previous);
    if (current !== previous) documents.push(current);
    const user = userEvent.setup();
    render(<ReplacingEditor previous={previous} current={current} />);
    await screen.findByText('Ready queued-main');
    const { clipboard, inFlight, release, bytes } =
      await deferredImageClipboard(user);
    const editor = screen.getByRole('region', { name: 'Previous editor' });
    await user.click(within(editor).getByRole('button', { name: 'Shapes' }));
    const canvas = editor.querySelector('canvas');
    if (!canvas) throw new Error('The real canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 200, clientY: 150 },
      },
    ]);
    await waitFor(() =>
      expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await user.paste(clipboard);
    await inFlight;
    try {
      await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
      await user.click(
        screen.getByRole('button', { name: 'Open replacement workspace' }),
      );
      await within(
        screen.getByRole('region', { name: 'Current editor' }),
      ).findByText(`Ready ${current.id}`);
    } finally {
      release();
    }
    await waitFor(() => {
      const authored = [
        ...previous.getPages()[0]!.sceneGraph.getAllNodes().values(),
      ];
      expect(
        authored.some((node) => node.components.componentSet !== undefined),
      ).toBe(true);
      expect(
        authored.some((node) =>
          node.components.fills?.fills.some(
            (fill) => fill.paint.type === 'image',
          ),
        ),
      ).toBe(true);
    });
    const paint = [...previous.getPages()[0]!.sceneGraph.getAllNodes().values()]
      .flatMap((node) => node.components.fills?.fills ?? [])
      .find((fill) => fill.paint.type === 'image')?.paint;
    if (paint?.type !== 'image')
      throw new Error('Original image paint missing');
    expect(previous.getImage(paint.imageHash)).toEqual(new Uint8Array(bytes));
    if (!sameDocument) expect(current.getImage(paint.imageHash)).toBeNull();
    await awaitWorkspaceActionsIdle(previous);
    const replacementRoots = sameDocument ? 1 : 0;
    expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
      replacementRoots,
    );
    const currentEditor = screen.getByRole('region', {
      name: 'Current editor',
    });
    if (sameDocument)
      expect(
        within(currentEditor).getByRole('button', {
          name: 'Rename selected layer',
        }).textContent,
      ).toBe('Rectangle');
    else
      expect(
        within(currentEditor).queryByRole('button', {
          name: 'Rename selected layer',
        }),
      ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Close previous editor' }),
    );
    const replacement = screen.getByRole('region', { name: 'Current editor' });
    await user.click(
      within(replacement).getByRole('button', { name: 'Shapes' }),
    );
    const replacementCanvas = replacement.querySelector('canvas');
    if (!replacementCanvas) throw new Error('Replacement canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: replacementCanvas,
        coords: { clientX: 300, clientY: 250 },
      },
    ]);
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
        replacementRoots + 1,
      ),
    );
    expect(
      within(replacement).getByRole('button', { name: 'Rename selected layer' })
        .textContent,
    ).toBe('Rectangle');
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
        replacementRoots,
      ),
    );
    expect(
      previous.getPages()[0]!.sceneGraph.getAllNodes().size,
    ).toBeGreaterThan(1);
  },
);

it('keeps pending image and keyboard edits on their original page after public page navigation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'pending-page' });
  documents.push(doc);
  const original = doc.getPages()[0]!;
  const secondId = doc.addPage('Second page');
  const second = doc.getPage(secondId)!;
  const user = userEvent.setup();
  render(
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <DocumentEditor doc={doc} />
    </>,
  );
  await screen.findByText('Ready pending-page');
  const { clipboard, inFlight, release } = await deferredImageClipboard(user);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  const canvas = document.querySelector('canvas');
  if (!canvas) throw new Error('Real canvas did not mount');
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 200, clientY: 150 },
    },
  ]);
  await waitFor(() => expect(original.sceneGraph.getRootIds()).toHaveLength(1));
  await user.paste(clipboard);
  await inFlight;
  try {
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    await user.click(screen.getByRole('tab', { name: 'Second page' }));
    expect(
      screen
        .getByRole('tab', { name: 'Second page' })
        .getAttribute('aria-selected'),
    ).toBe('true');
  } finally {
    release();
  }
  await waitFor(() => {
    const authored = [...original.sceneGraph.getAllNodes().values()];
    expect(
      authored.some((node) => node.components.componentSet !== undefined),
    ).toBe(true);
    expect(
      authored.some((node) =>
        node.components.fills?.fills.some(
          (fill) => fill.paint.type === 'image',
        ),
      ),
    ).toBe(true);
  });
  expect(second.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 300, clientY: 250 },
    },
  ]);
  await waitFor(() => expect(second.sceneGraph.getRootIds()).toHaveLength(1));
  expect(
    screen.getByRole('button', { name: 'Rename selected layer' }).textContent,
  ).toBe('Rectangle');
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(second.sceneGraph.getRootIds()).toHaveLength(0));
  expect(original.sceneGraph.getAllNodes().size).toBeGreaterThan(1);
});

it('rejects old native readiness after replacement bootstrap and before replacement canvas registration', async () => {
  const previous = await WorkspaceTesting.open({
    workspaceId: 'preparing-native',
  });
  const current = await WorkspaceTesting.open({
    workspaceId: 'deferred-native',
  });
  documents.push(previous, current);
  let release = () => {};
  let entered = () => {};
  const requested = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const preparation = new Promise<void>((resolve) => {
    release = resolve;
  });
  // A real host's public readiness receipt, not a feature-internal callback.
  prepareNativeHost = () => {
    entered();
    return preparation;
  };
  const user = userEvent.setup();
  render(
    <ReplacingEditor previous={previous} current={current} deferCurrent />,
  );
  await screen.findByText('Ready preparing-native');
  await requested;
  prepareNativeHost = () => Promise.resolve();
  await user.click(
    screen.getByRole('button', { name: 'Open replacement workspace' }),
  );
  await screen.findByText('Ready deferred-native');
  expect(screen.getByText('Preparing replacement canvas')).toBeTruthy();
  release();
  // The engine installed its .then before this await: its completion has run.
  await preparation;
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(false);
  await user.click(
    screen.getByRole('button', { name: 'Show replacement canvas' }),
  );
  const replacement = screen.getByRole('region', { name: 'Current editor' });
  await user.click(within(replacement).getByRole('button', { name: 'Shapes' }));
  const canvas = replacement.querySelector('canvas');
  if (!canvas) throw new Error('Replacement canvas did not mount');
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 200, clientY: 150 },
    },
  ]);
  await waitFor(() =>
    expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(
    screen.getByRole('button', { name: 'Close previous editor' }),
  );
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(true);
});

it('opens another Page beside main, creates independently with one toolbar, and closes only the view', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-pages' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-pages');
  const originalMainCanvas = document.querySelector('canvas');
  if (!originalMainCanvas) throw new Error('Main canvas must mount');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  );
  expect(mainCanvas).toBe(originalMainCanvas);
  const canvases = [...document.querySelectorAll('canvas')];
  if (!mainCanvas || canvases.length !== 2)
    throw new Error('Both canvases must mount');
  const otherCanvas = canvases.find((canvas) => canvas !== mainCanvas)!;
  expect(screen.getAllByRole('button', { name: 'Shapes' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: otherCanvas,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 300, clientY: 230 },
  });
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(1));
  expect(side.sceneGraph.getRootIds()).toHaveLength(1);
  await user.pointer({
    keys: '[MouseLeft]',
    target: otherCanvas,
    coords: { clientX: 600, clientY: 500 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
  );
  await user.keyboard('{Delete}');
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(0));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  expect(document.querySelector('canvas')).toBe(originalMainCanvas);
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: originalMainCanvas,
    coords: { clientX: 350, clientY: 280 },
  });
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(2));
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(true);
});

it('edits side text through its own overlay and exits it when the other canvas receives input', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-text' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  await doc.addPage('Other');
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-text');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Text' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 160, clientY: 180 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const editor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  expect(
    editor.closest('[data-canvas-view]')?.getAttribute('data-canvas-view'),
  ).not.toBe('main-canvas');
  await waitFor(() => expect(document.activeElement).toBe(editor));
  await user.paste('Reference only');
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.text?.doc.toString().includes('Reference only'),
      ),
    ).toBe(true),
  );
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('tab', { name: 'Other' }));
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const remainingEditor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  await user.click(remainingEditor);
  await user.paste(' still side');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    [...side.sceneGraph.getAllNodes().values()].some((node) =>
      node.components.text?.doc.toString().includes('still side'),
    ),
  ).toBe(true);
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 260, clientY: 240 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    ),
  );
  expect(
    [...side.sceneGraph.getAllNodes().values()].some((node) =>
      node.components.text?.doc.toString().includes('Reference only'),
    ),
  ).toBe(true);
});

it('restores one focused Side text editor when shared history reopens editing on a Page also shown in Main', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-shared-text' });
  documents.push(doc);
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-shared-text');
  const mainCanvas = document.querySelector('canvas')!;
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Text' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 160, clientY: 180 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const editor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  await waitFor(() => expect(document.activeElement).toBe(editor));
  await user.paste('Side before navigation');
  await awaitWorkspaceActionsIdle(doc);
  const editingNodeId = doc.getLocalEditingNodeId();
  expect(editingNodeId).not.toBeNull();
  await user.click(screen.getByRole('tab', { name: 'Reference' }));
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  await user.click(
    document.querySelector<HTMLElement>('[contenteditable="true"]')!,
  );
  await user.paste(' continued Side');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('continued Side');
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      doc.getLocalEditingNodeId() ? 1 : 0,
    ),
  );
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  expect(doc.getLocalEditingNodeId()).toBe(editingNodeId);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const restoredEditor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  expect(
    restoredEditor
      .closest('[data-canvas-view]')
      ?.getAttribute('data-canvas-view'),
  ).not.toBe('main-canvas');
  await user.click(restoredEditor);
  await user.paste('Owned after redo');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('Owned after redo');
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 260, clientY: 240 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    ),
  );
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('Owned after redo');
});

it('preserves a side image paste target through other-canvas focus and retains canonical bytes after close', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-image' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <DocumentEditor doc={doc} />
    </>,
  );
  await screen.findByText('Ready split-image');
  const { clipboard, inFlight, release, bytes } =
    await deferredImageClipboard(user);
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 400, clientY: 300 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  await user.paste(clipboard);
  await inFlight;
  try {
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 400, clientY: 300 },
    });
  } finally {
    release();
  }
  await waitFor(() =>
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.fills?.fills.some(
          (fill) => fill.paint.type === 'image',
        ),
      ),
    ).toBe(true),
  );
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  const image = [...side.sceneGraph.getAllNodes().values()]
    .flatMap((node) => node.components.fills?.fills ?? [])
    .map((fill) => fill.paint)
    .find((paint) => paint.type === 'image');
  if (!image || image.type !== 'image')
    throw new Error('Side image paint must exist');
  expect(doc.getImage(image.imageHash)).toEqual(new Uint8Array(bytes));
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
  expect(doc.getImage(image.imageHash)).toEqual(new Uint8Array(bytes));
});

it('places a resource chosen once in the shared toolbar on the clicked side Page', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-picker' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#ff0000"/></svg>';
  const file = new File([svg], 'reference.svg', { type: 'image/svg+xml' });
  Object.defineProperty(file, 'text', { value: async () => svg });
  vi.spyOn(platform.getClientHost().files, 'pickFiles').mockResolvedValueOnce({
    status: 'selected',
    files: [{ name: file.name, toFile: async () => file }],
  });
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-picker');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  await user.click(screen.getByRole('button', { name: 'Shapes menu' }));
  await user.click(await screen.findByRole('menuitemradio', { name: 'Image' }));
  await screen.findByText('Click where you want to place · Escape to cancel');
  const sideRoot = document.querySelector<HTMLElement>(
    '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
  )!;
  await user.pointer({
    keys: '[MouseLeft]',
    target: within(sideRoot).getByRole('button', {
      name: 'Place image on canvas',
    }),
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
});

it('routes keyboard zoom to the clicked canvas camera while keeping Main unchanged', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'split-keyboard-zoom',
  });
  documents.push(doc);
  await doc.addPage('Reference');
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-keyboard-zoom');
  const mainCanvas = document.querySelector('canvas')!;
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await waitFor(() => expect(nativeViewportCalls).toHaveLength(2));
  const mainCalls = nativeViewportCalls[0]!;
  const sideCalls = nativeViewportCalls[1]!;
  await waitFor(() =>
    expect(mainCalls.length > 0 && sideCalls.length > 0).toBe(true),
  );
  const mainScale = mainCalls.at(-1)![2];
  const sideScale = sideCalls.at(-1)![2];
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 200, clientY: 250 },
  });
  await user.keyboard('+');
  await waitFor(() => expect(sideCalls.at(-1)![2]).toBeGreaterThan(sideScale));
  expect(mainCalls.at(-1)![2]).toBe(mainScale);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(sideCalls.at(-1)![2]).toBe(1));
  expect(mainCalls.at(-1)![2]).toBe(mainScale);
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 200, clientY: 250 },
  });
  await user.keyboard('-');
  await waitFor(() => expect(mainCalls.at(-1)![2]).toBeLessThan(mainScale));
  expect(sideCalls.at(-1)![2]).toBe(1);
});

it('accepts public file drops into either unfocused canvas and focuses their receiving view', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'split-unfocused-drop',
  });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-unfocused-drop');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector<HTMLCanvasElement>(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="#f00"/></svg>';
  const drop = (canvas: HTMLCanvasElement, clientX = 200, clientY = 180) => {
    const file = new File([svg], 'external.svg', { type: 'image/svg+xml' });
    // jsdom lacks File.text/DragEvent. Keep the public file bytes and mouse
    // coordinates at the DOM I/O boundary; the actual importer/handler is real.
    if (typeof file.text !== 'function')
      Object.defineProperty(file, 'text', { value: async () => svg });
    const event = new MouseEvent('drop', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    });
    Object.defineProperty(event, 'dataTransfer', {
      value: { types: ['Files'], files: [file] },
    });
    fireEvent(canvas, event);
  };
  // Warm the same public SVG intake while Main initially owns focus.
  drop(mainCanvas);
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(1));
  expect(side.sceneGraph.getRootIds()).toHaveLength(0);
  // No pointerdown precedes either receiving canvas's external drop.
  drop(sideCanvas);
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1));
  expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1.25);
  // Drop on empty Main space, outside the earlier imported SVG container.
  drop(mainCanvas, 600, 500);
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(2));
  expect(side.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1));
  expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1);
});
