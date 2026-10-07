import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StrictMode, useState } from 'react';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { __resetForMeasurement } from '@/testing';
import * as platform from '@/platform';
import type { NativeRenderCoreHost } from '@/platform';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { Editor } from '@/features/editor/ui/editor';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
let prepareNativeHost = () => Promise.resolve();

beforeEach(() => {
  __resetForMeasurement();
  prepareNativeHost = () => Promise.resolve();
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
      createHost: () =>
        ({
          whenReady: prepareNativeHost,
          applyDeltas: () => 0,
          setViewport() {},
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
        }) satisfies NativeRenderCoreHost,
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
          <Editor.Canvas />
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
