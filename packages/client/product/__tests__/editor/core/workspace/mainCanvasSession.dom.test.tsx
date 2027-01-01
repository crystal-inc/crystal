import '../../../features/onboarding/_existingAccountRpc';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { captureCanvasViewSnapshot } from '@/features/editor/core/workspace/canvasViewSnapshot';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import * as componentSelection from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import * as platform from '@/platform';
import { __resetForMeasurement } from '@/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  buildTextDocFragment,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  ActualSharedSidebar,
  DocumentEditor,
  ReplacingEditor,
  deferredImageClipboard,
  documents,
  fixture,
  nativeScenes,
  nativeWork,
  persistedProduct,
  setupProductCanvasHarness,
} from './_productCanvasHarness';
setupProductCanvasHarness();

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
    // Child canvas effects run before Main's parent registration effect.
    // Ready CSS must permit backend preparation without requiring publication yet.
    expect(document.querySelector('canvas')).not.toBeNull();
    await waitFor(() => {
      const current = mainCanvasSession.read()?.session;
      expect(current?.document).toBe(previous);
      expect(current?.getEngine()).toBeTruthy();
    });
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
      ).toBe('Rectangle 1');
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
    ).toBe(sameDocument ? 'Rectangle 2' : 'Rectangle 1');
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
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name: 'Second page',
        },
      ),
    );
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
  ).toBe('Rectangle 1');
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
  fixture.prepareNativeHost = () => {
    entered();
    return preparation;
  };
  const user = userEvent.setup();
  render(
    <ReplacingEditor previous={previous} current={current} deferCurrent />,
  );
  await screen.findByText('Ready preparing-native');
  await requested;
  fixture.prepareNativeHost = () => Promise.resolve();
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

it('submits a duplicated text Page and its background on the first real Side renderer drive', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'copied-text-first-frame',
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const text = createNode('text');
  text.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Copied text',
          marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
        },
      ],
    },
    {
      runs: [
        {
          text: 'Second line',
          marks: [{ type: 'fontStyle', attrs: { value: 'italic' } }],
        },
      ],
    },
  ]);
  page.sceneGraph.addNode(text);
  const original = page.sceneGraph.getNode(text.id)!.components.text!.doc;
  const expected = textFragmentToPmJson(original);
  const copy = doc.getPage(doc.duplicatePage(page.id))!;
  const side = createPageCanvasSession(
    doc,
    copy,
    {
      viewId: 'copied-text-side',
      paneId: 'side',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => false,
  );
  const releaseSide = side.attach();
  const renderer = platform.getClientHost().renderer;
  if (renderer.kind !== 'native')
    throw new Error('The native host fixture is required');
  const host = renderer.createHost({
    outputId: side.session.descriptor.viewId,
    onReady: () => {},
    onHostDead: (reason) => {
      throw new Error(reason);
    },
  });
  const background = vi.spyOn(host, 'setBackground');
  const submit = vi.spyOn(host, 'render');
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.append(canvas);
  document.body.append(container);
  const engine = side.session.createRenderCoreEngine(host, canvas);
  try {
    await host.whenReady?.();
    engine.init(container, side.session.state, side.session.presence);
    // The public drive uses the real graph binding, text serializer and push path.
    // An IPC host acknowledges submission here; native presentation is tested in E2E.
    expect(() => engine.settleToFull()).not.toThrow();
    expect(background).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();
    expect(background.mock.invocationCallOrder[0]).toBeLessThan(
      submit.mock.invocationCallOrder[0]!,
    );
    const scene = nativeScenes[0]!;
    expect(scene.sortedIds()).toHaveLength(1);
    expect(
      scene
        .get(scene.sortedIds()[0]!)
        ?.text?.paragraphs.map((paragraph) =>
          paragraph.spans.map((span) => span.text).join(''),
        ),
    ).toEqual(['Copied text', 'Second line']);
    const copied = copy.sceneGraph.getNode(copy.sceneGraph.getRootIds()[0]!)!
      .components.text!.doc;
    expect(copied).toBeInstanceOf(Y.XmlFragment);
    expect(textFragmentToPmJson(copied)).toEqual(expected);
    expect(textFragmentToPmJson(original)).toEqual(expected);
  } finally {
    engine.destroy();
    host.teardown();
    releaseSide();
    side.close();
    container.remove();
  }
});

it('retains the auto-layout field owner through another action awaiting external I/O', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'layout-field-pending',
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const node = createNode('frame', {
    children: {
      clipContent: true,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed', gap: 8 },
      },
    },
  });
  node.id = 'layout-frame';
  node.name = 'Layout frame';
  page.sceneGraph.addNode(node);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready layout-field-pending');
  await user.click(
    within(screen.getByRole('tree', { name: 'Main layers' })).getByRole(
      'treeitem',
      { name: 'Layout frame' },
    ),
  );
  const gap = await screen.findByRole('textbox', { name: 'Gap' });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = runWorkspaceAction(doc, 'External I/O', () => hold);
  try {
    await user.clear(gap);
    await user.type(gap, '24{Enter}');
    expect(
      page.sceneGraph.getNode(node.id)!.components.children!.flexLayout!
        .distribution.gap,
    ).toBe(8);
    release();
    await pending;
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode(node.id)!.components.children!.flexLayout!
          .distribution.gap,
      ).toBe(24),
    );
  } finally {
    release();
    await pending;
  }
});

it.each([false, true])(
  'keeps the destination Page selection when a queued component command finishes on the originating Page (StrictMode: %s)',
  async (strict) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `queued-component-page-switch-${strict}`,
    });
    documents.push(doc);
    const origin = doc.getPages()[0]!;
    const destination = doc.getPage(await doc.addPage('Destination'))!;
    const originNode = createNode('rect');
    originNode.name = 'Origin component shape';
    origin.sceneGraph.addNode(originNode);
    const destinationNode = createNode('rect');
    destinationNode.name = 'Destination selection';
    destination.sceneGraph.addNode(destinationNode);
    const create = vi.spyOn(componentSelection, 'createComponentFromSelection');
    const user = userEvent.setup();
    const editor = <DocumentEditor doc={doc} />;
    render(strict ? <StrictMode>{editor}</StrictMode> : editor);
    await screen.findByText(`Ready queued-component-page-switch-${strict}`);
    await user.click(
      within(
        await screen.findByRole('tree', { name: 'Main layers' }),
      ).getByRole('treeitem', {
        name: 'Origin component shape',
      }),
    );
    const owner = mainCanvasSession.read()!.session;
    expect(owner.binding.getGraph()).toBe(origin.sceneGraph);
    let release!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const pending = runWorkspaceAction(doc, 'External I/O', async () => {
      entered();
      await held;
    });
    await started;
    try {
      await user.click(
        screen.getByRole('button', { name: 'Create component' }),
      );
      await user.click(
        within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
          'tab',
          {
            name: 'Destination',
          },
        ),
      );
      await user.click(
        await within(
          await screen.findByRole('tree', { name: 'Main layers' }),
        ).findByRole('treeitem', {
          name: 'Destination selection',
        }),
      );
      expect(mainCanvasSession.read()!.session).toBe(owner);
      expect(owner.binding.isCurrent()).toBe(true);
      expect(owner.binding.getGraph()).toBe(destination.sceneGraph);
      const selection = owner.binding.state.selection.getState().selection;
      expect(origin.sceneGraph.getRootIds()).toEqual([originNode.id]);
      release();
      await pending;
      await awaitWorkspaceActionsIdle(doc);
      expect(create).toHaveBeenCalledOnce();
      const result = await create.mock.results[0]!.value;
      expect(result.ok).toBe(true);
      if (!result.ok || !result.data)
        throw new Error('Component creation did not return its authored IDs');
      expect(origin.sceneGraph.getRootIds()).toEqual([result.data.setId]);
      for (const variantId of result.data.variantIds)
        expect(
          origin.sceneGraph.getNode(variantId)?.components.componentVariant,
        ).toBeDefined();
      expect(destination.sceneGraph.getRootIds()).toEqual([destinationNode.id]);
      expect(owner.binding.state.selection.getState().selection).toEqual(
        selection,
      );
      expect(
        within(await screen.findByRole('tree', { name: 'Main layers' }))
          .getByRole('treeitem', { name: 'Destination selection' })
          .getAttribute('aria-selected'),
      ).toBe('true');
    } finally {
      release();
      await pending;
    }
  },
);

/** A process restart drops every document lease before rebuilding its product services. */
it('renames with F2 from the actual SidebarHomeView Main owner', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'sidebar-f2' });
  documents.push(doc);
  const mainPage = doc.getPages()[0]!;
  const main = createNode('rect');
  main.name = 'Main rename';
  mainPage.sceneGraph.addNode(main);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
  await screen.findByText('Ready sidebar-f2');
  await user.click(screen.getByRole('button', { name: 'Layers' }));
  const mainTree = screen.getByRole('tree', { name: 'Main layers' });
  await user.click(
    within(mainTree).getByRole('treeitem', { name: 'Main rename' }),
  );
  await user.keyboard('{F2}');
  const input = await within(mainTree).findByRole('textbox', {
    name: 'Layer name',
  });
  await user.clear(input);
  await user.type(input, 'Main renamed{Enter}');
  await awaitWorkspaceActionsIdle(doc);
  expect(mainPage.sceneGraph.getNode(main.id)?.name).toBe('Main renamed');
});

it.each([false, true])(
  'restores Main selection without recapturing empty text after a failed session write and reload (StrictMode: %s)',
  async (strict) => {
    const bold = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontWeight: 700,
      fontSize: 30,
      lineHeight: { unit: 'px', value: 24 },
      letterSpacing: { unit: 'percent', value: 5 },
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    } as const;
    const doc = await WorkspaceDoc.open({
      workspaceId: `passive-main-selection-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const page = doc.getPages()[0]!;
    const source = createNode(
      'text',
      {
        transform: { x: 100, y: 100, width: 200, height: 70, rotation: 0 },
      },
      { creationProperties: bold, content: { textContent: 'Bold source' } },
    );
    source.name = 'Bold source';
    page.sceneGraph.addNode(source);
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc]);
    const first = render(strict ? <StrictMode>{product}</StrictMode> : product);
    let firstMounted = true;
    let second: ReturnType<typeof render> | undefined;
    const fault = vi
      .spyOn(Object.getPrototypeOf(window.sessionStorage), 'setItem')
      .mockImplementation(() => {
        throw new Error('Session writes unavailable');
      });
    try {
      await screen.findByText(`Ready ${doc.id}`);
      await user.click(
        within(screen.getByRole('tree', { name: 'Main layers' })).getByRole(
          'treeitem',
          { name: source.name },
        ),
      );
      expect(creationPropertyMemory.get('text')).toEqual(bold);
      await user.click(
        within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
          'button',
          { name: 'Text' },
        ),
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: document.querySelector('canvas')!,
        coords: { clientX: 500, clientY: 400 },
      });
      await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(2));
      const emptyId = page.sceneGraph
        .getRootIds()
        .find((id) => id !== source.id)!;
      await waitFor(() =>
        expect(getActiveTextEditingContext()?.nodeId).toBe(emptyId),
      );
      expect(creationPropertyMemory.get('text')).toEqual(bold);
      const selected = { targets: [{ kind: 'node', nodeId: emptyId }] };
      expect(
        captureCanvasViewSnapshot(mainCanvasSession.read()!.session).selection,
      ).toEqual(selected);
      expect(
        window.sessionStorage.getItem('editor:creationPropertyMemory:text'),
      ).toBeNull();

      first.unmount();
      firstMounted = false;
      await waitFor(() =>
        expect(nativeWork.every((host) => host.closed)).toBe(true),
      );
      await doc.destroy();
      documents.splice(documents.indexOf(doc), 1);
      await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
      fault.mockRestore();
      // Model fresh module state after a WebView reload; durable view UI remains in localStorage.
      __resetForMeasurement();
      expect(creationPropertyMemory.get('text')).toEqual(
        DEFAULT_TEXT_CREATION_PROPERTIES,
      );
      const restarted = await WorkspaceDoc.open({ workspaceId: doc.id });
      documents.push(restarted);
      expect(restarted).not.toBe(doc);
      const restoredEmpty = restarted
        .getPage(page.id)!
        .sceneGraph.getNode(emptyId)!.components.text!;
      expect(restoredEmpty.verticalAlign).toBe('bottom');
      expect(textFragmentToPmJson(restoredEmpty.doc)).toMatchObject({
        content: [{ attrs: { textAlign: 'right' } }],
      });
      const reopened = persistedProduct([restarted]);
      second = render(strict ? <StrictMode>{reopened}</StrictMode> : reopened);
      await screen.findByText(`Ready ${restarted.id}`);
      const restored = mainCanvasSession.read()!.session;
      expect(restored.document).toBe(restarted);
      expect(restored.binding.isCurrent()).toBe(true);
      expect(captureCanvasViewSnapshot(restored).selection).toEqual(selected);
      expect(creationPropertyMemory.get('text')).toEqual(
        DEFAULT_TEXT_CREATION_PROPERTIES,
      );

      await user.click(
        within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
          'button',
          { name: 'Text' },
        ),
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: document.querySelector('canvas')!,
        coords: { clientX: 650, clientY: 450 },
      });
      const graph = restarted.getPage(page.id)!.sceneGraph;
      await waitFor(() => expect(graph.getRootIds()).toHaveLength(3));
      const createdId = graph
        .getRootIds()
        .find((id) => id !== source.id && id !== emptyId)!;
      await waitFor(() =>
        expect(getActiveTextEditingContext()?.nodeId).toBe(createdId),
      );
      const created = graph.getNode(createdId)!.components.text!;
      expect(created.verticalAlign).toBe('top');
      expect(textFragmentToPmJson(created.doc)).toMatchObject({
        content: [{ attrs: { textAlign: 'left' } }],
      });
      expect(creationPropertyMemory.get('text')).toEqual(
        DEFAULT_TEXT_CREATION_PROPERTIES,
      );
      // A subsequent user choice still captures that source's complete styling.
      await user.click(
        within(screen.getByRole('tree', { name: 'Main layers' })).getByRole(
          'treeitem',
          { name: source.name },
        ),
      );
      await waitFor(() =>
        expect(creationPropertyMemory.get('text')).toEqual(bold),
      );
    } finally {
      fault.mockRestore();
      second?.unmount();
      if (firstMounted) first.unmount();
    }
  },
);

/** Reload exercises a new product lifetime with the same real durable document pool. */
it('opens a file on its first page after a restart, whichever page was shown last', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `first-page-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const firstPage = doc.getUserPages()[0]!;
  const reference = doc.addPage('Reference');
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const first = render(persistedProduct([doc]));
  await screen.findByText(`Ready ${doc.id}`);
  await user.click(
    within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  );
  await waitFor(() =>
    expect(mainCanvasSession.read()?.session.binding.getPage()?.id).toBe(
      reference,
    ),
  );

  const [restarted] = await reopenProductDocuments(first, [doc]);
  if (!restarted) throw new Error('Expected the reopened document');
  render(persistedProduct([restarted]));
  await screen.findByText(`Ready ${restarted.id}`);
  await waitFor(() => {
    expect(mainCanvasSession.read()?.session.binding.getPage()?.id).toBe(
      firstPage.id,
    );
    expect(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        { name: firstPage.name, selected: true },
      ),
    ).toBeTruthy();
  });
});

/** A process restart drops every document lease before rebuilding its product services. */
async function reopenProductDocuments(
  mounted: { unmount(): void },
  previous: readonly WorkspaceDoc[],
) {
  mounted.unmount();
  for (const doc of previous) {
    await doc.destroy();
    documents.splice(documents.indexOf(doc), 1);
    await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
  }
  __resetForMeasurement();
  const current = await Promise.all(
    previous.map((doc) => WorkspaceDoc.open({ workspaceId: doc.id })),
  );
  documents.push(...current);
  return current;
}
