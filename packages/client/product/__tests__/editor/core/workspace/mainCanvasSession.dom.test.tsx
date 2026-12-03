import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import '../../../features/onboarding/_existingAccountRpc';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { captureCanvasViewSnapshot } from '@/features/editor/core/workspace/canvasViewSnapshot';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { restoreWorkspaceCanvasContent } from '@/features/editor/core/workspace/workspaceCanvasContent';
import { setNumericPropertySource } from '@/features/editor/core/operations/values/setValueSource';
import * as componentSelection from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { SELECTION_KEY } from '@/features/editor/core/workspace/selectionSnapshot';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceRealtimeScope } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';
import { WorkSpaceTokens } from '@/features/editor/templates/primary/WorkSpaceTokens';
import { WorkspaceCanvas } from '@/features/editor/ui/editor/components/WorkspaceCanvas';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { RouterProvider } from '@/navigation/RouterProvider';
import * as platform from '@/platform';
import { ProductApp } from '@/ProductApp';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { __resetForMeasurement } from '@/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  buildTextDocFragment,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import {
  WorkspaceDoc,
  propagateValueSources,
  type WorkspaceId,
  type WorkspaceSummary,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { DecodedPoolV2 } from '../../../../../../renderer/__tests__/render-core/delta/_deltaDecodeV2';
import { addTestSet } from '../../../_tokenTestUtils';
import { signedInProductAuth } from '../../../features/auth/_testProductRuntime';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';

import {
  ActualSharedSidebar,
  DocumentEditor,
  ReplacingEditor,
  deferredImageClipboard,
  documents,
  fixture,
  measuredSplitGeometry,
  nativeScenes,
  nativeViewportCalls,
  nativeWork,
  openRestartPage,
  showMainLayers,
  showSideLayers,
  sideViewMenu,
  manageDocumentPages,
  selectSideView,
  closeActiveSideView,
  openWorkspaceMenu,
  persistedProduct,
  renderWorkspacePair,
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

it.skipIf(!SPACES_ENABLED)(
  'opens another Page beside main, creates independently with one toolbar, and closes only the view',
  async () => {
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
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
    await closeActiveSideView(user);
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
  },
);

it.skipIf(!SPACES_ENABLED)(
  'edits side text through its own overlay and exits it when the other canvas receives input',
  async () => {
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
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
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
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 260, clientY: 240 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(0),
    );
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.text?.doc.toString().includes('Reference only'),
      ),
    ).toBe(true);
    // A page's own tab shows it alone; the split, a space of its own, brings
    // both views back, edit and all.
    const pagesStrip = screen.getByRole('tablist', { name: 'Open views' });
    await user.click(within(pagesStrip).getByRole('tab', { name: 'Page 1' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await user.click(
      within(screen.getByRole('group', { name: 'Spaces' })).getByRole('tab', {
        name: 'Page 1 · Reference',
      }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'restores one focused Side text editor when shared history reopens editing on a Page also shown in Main',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'split-shared-text',
    });
    documents.push(doc);
    const side = doc.getPage(await doc.addPage('Reference'))!;
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready split-shared-text');
    const mainCanvas = document.querySelector('canvas')!;
    // Main shows Reference first: the split then belongs to Reference, and the
    // same Page is on screen in both canvases.
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name: 'Reference',
        },
      ),
    );
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    const editor = document.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    )!;
    await waitFor(() => expect(document.activeElement).toBe(editor));
    await user.paste('Side before navigation');
    await awaitWorkspaceActionsIdle(doc);
    const editingNodeId = doc.getLocalEditingNodeId();
    expect(editingNodeId).not.toBeNull();
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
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
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(doc.getLocalEditingNodeId() ? 1 : 0),
    );
    await user.keyboard(
      isApplePlatform
        ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
        : '{Control>}{Shift>}z{/Shift}{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(doc.getLocalEditingNodeId()).toBe(editingNodeId);
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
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
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(0),
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(
      side.sceneGraph
        .getNodeLive(editingNodeId!)
        ?.components.text?.doc.toString(),
    ).toContain('Owned after redo');
  },
);

it.skipIf(!SPACES_ENABLED)(
  'preserves a side image paste target through other-canvas focus and retains canonical bytes after close',
  async () => {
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
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
    await closeActiveSideView(user);
    expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
    expect(doc.getImage(image.imageHash)).toEqual(new Uint8Array(bytes));
  },
);

it.skipIf(!SPACES_ENABLED)(
  'places a resource chosen once in the shared toolbar on the clicked side Page',
  async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'split-picker' });
    documents.push(doc);
    const main = doc.getPages()[0]!;
    const side = doc.getPage(await doc.addPage('Reference'))!;
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#ff0000"/></svg>';
    const file = new File([svg], 'reference.svg', { type: 'image/svg+xml' });
    Object.defineProperty(file, 'text', { value: async () => svg });
    vi.spyOn(platform.getClientHost().files, 'pickFiles').mockResolvedValueOnce(
      {
        status: 'selected',
        files: [{ name: file.name, toFile: async () => file }],
      },
    );
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready split-picker');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await user.click(screen.getByRole('button', { name: 'Shapes menu' }));
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Image' }),
    );
    await screen.findByText('Click where you want to place · Escape to cancel');
    expect(
      screen
        .getByRole('button', { name: 'Image' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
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
    expect(
      screen.getByRole('button', { name: 'Move' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'routes keyboard zoom to the clicked canvas camera while keeping Main unchanged',
  async () => {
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
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
    await waitFor(() =>
      expect(sideCalls.at(-1)![2]).toBeGreaterThan(sideScale),
    );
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
  },
);

it.skipIf(!SPACES_ENABLED).each(['browser', 'Finder'] as const)(
  'accepts %s file drops into either unfocused canvas and focuses their receiving view',
  async (source) => {
    const listeners = new Set<(event: platform.LocalFileDragEvent) => void>();
    if (source === 'Finder') {
      const host = platform.getClientHost();
      vi.mocked(platform.getClientHost).mockReturnValue({
        ...host,
        files: {
          ...host.files,
          async subscribeLocalFileDrag(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      });
    }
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
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
      if (source === 'Finder') {
        const reference = { path: '/tmp/external.svg', name: file.name };
        Object.defineProperty(document, 'elementFromPoint', {
          configurable: true,
          value: () => canvas,
        });
        act(() => {
          for (const notify of listeners)
            notify({
              type: 'enter',
              position: { x: clientX, y: clientY },
            });
        });
        expect(
          canvas.parentElement?.querySelector('[data-canvas-drop-cursor]'),
        ).toBeNull();
        act(() => {
          for (const notify of listeners)
            notify({
              type: 'drop',
              position: { x: clientX, y: clientY },
              pickFiles: async () => [
                {
                  name: file.name,
                  localReference: reference,
                  toFile: async () => file,
                },
              ],
            });
        });
        return;
      }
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
    const mainScale = nativeViewportCalls[0]!.at(-1)![2];
    // No pointerdown precedes either receiving canvas's external drop.
    drop(sideCanvas);
    await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
    expect(main.sceneGraph.getRootIds()).toHaveLength(1);
    await user.keyboard(
      isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
    );
    await waitFor(() => expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1));
    expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(mainScale);
    // Drop on empty Main space, outside the earlier imported SVG container.
    drop(mainCanvas, 600, 500);
    await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(2));
    expect(side.sceneGraph.getRootIds()).toHaveLength(1);
    await user.keyboard(
      isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
    );
    await waitFor(() => expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1));
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'updates both same-Page renderer mirrors for edits from either canvas and shared Undo/Redo',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'same-page-mirrors',
    });
    documents.push(doc);
    const page = doc.getPages()[0]!;
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready same-page-mirrors');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: page.name }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    const expectMirrors = async (count: number) => {
      await waitFor(() =>
        expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
          count,
          count,
        ]),
      );
    };
    await expectMirrors(0);
    for (const [index, canvas] of canvases.entries()) {
      await user.click(screen.getByRole('button', { name: 'Shapes' }));
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 200 + index * 300, clientY: 180 + index * 200 },
      });
      await waitFor(() =>
        expect(page.sceneGraph.getRootIds()).toHaveLength(index + 1),
      );
      await expectMirrors(index + 1);
    }
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await expectMirrors(1);
    await user.keyboard(
      isApplePlatform
        ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
        : '{Control>}{Shift>}z{/Shift}{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await expectMirrors(2);
    await waitFor(() =>
      expect(nativeWork.map((work) => work.selection)).toEqual([1, 1]),
    );
    const width = screen.getByLabelText('Width');
    await user.clear(width);
    await user.type(width, '175{Enter}');
    const hasWidth = (scene: DecodedPoolV2) =>
      scene.sortedIds().some((id) => scene.get(id)?.w === 175);
    await waitFor(() =>
      expect(nativeScenes.map(hasWidth)).toEqual([true, true]),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[0]!,
      coords: { clientX: 700, clientY: 550 },
    });
    await waitFor(() =>
      expect(nativeWork.map((work) => work.selection)).toEqual([0, 1]),
    );
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(nativeScenes.map(hasWidth)).toEqual([false, false]),
    );
    await user.keyboard(
      isApplePlatform
        ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
        : '{Control>}{Shift>}z{/Shift}{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(nativeScenes.map(hasWidth)).toEqual([true, true]),
    );
    await doc.addPage('Other');
    // The split belongs to its page: Main leaving it takes the side canvas off
    // screen, and returning restores both mirrors of the same Page.
    await user.click(
      (await manageDocumentPages(user)).getByRole('button', {
        name: 'Other',
      }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name: page.name,
        },
      ),
    );
    // Coming back mounts the side view again, on a renderer host of its own.
    await waitFor(() =>
      expect(
        [nativeScenes[0]!, nativeScenes.at(-1)!].map(
          (scene) => scene.sortedIds().length,
        ),
      ).toEqual([2, 2]),
    );
  },
);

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

it.skipIf(!SPACES_ENABLED)(
  'delivers text edits from both same-Page overlays to both renderer mirrors',
  async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'same-page-text' });
    documents.push(doc);
    const page = doc.getPages()[0]!;
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready same-page-text');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: page.name }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    const texts = (scene: DecodedPoolV2) =>
      scene
        .sortedIds()
        .flatMap(
          (id) =>
            scene
              .get(id)
              ?.text?.paragraphs.flatMap((paragraph) =>
                paragraph.spans.map((span) => span.text),
              ) ?? [],
        )
        .join('');
    for (const [index, canvas] of [canvases[1]!, canvases[0]!].entries()) {
      await user.click(
        within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
          'button',
          { name: 'Text' },
        ),
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 160 + index * 300, clientY: 180 + index * 200 },
      });
      await waitFor(() =>
        expect(
          document.querySelectorAll('[contenteditable="true"]'),
        ).toHaveLength(1),
      );
      const editor = document.querySelector<HTMLElement>(
        '[contenteditable="true"]',
      )!;
      await waitFor(() => expect(document.activeElement).toBe(editor));
      await user.paste(index === 0 ? 'Side text' : 'Main text');
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => {
        for (const scene of nativeScenes)
          expect(texts(scene)).toContain(
            index === 0 ? 'Side text' : 'Main text',
          );
      });
      if (index === 1) {
        expect(
          [...page.sceneGraph.getAllNodes().values()].some((node) =>
            node.components.text?.doc.toString().includes('Main text'),
          ),
        ).toBe(true);
        await user.keyboard(
          isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
        );
        await awaitWorkspaceActionsIdle(doc);
        await waitFor(() =>
          expect(
            [...page.sceneGraph.getAllNodes().values()].some((node) =>
              node.components.text?.doc.toString().includes('Main text'),
            ),
          ).toBe(false),
        );
        await waitFor(() => {
          for (const scene of nativeScenes)
            expect(texts(scene)).not.toContain('Main text');
        });
        await user.keyboard(
          isApplePlatform
            ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
            : '{Control>}{Shift>}z{/Shift}{/Control}',
        );
        await awaitWorkspaceActionsIdle(doc);
        await waitFor(() => {
          for (const scene of nativeScenes)
            expect(texts(scene)).toContain('Main text');
        });
      }
      await user.keyboard('{Escape}');
      await awaitWorkspaceActionsIdle(doc);
    }
    await closeActiveSideView(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[0]!,
      coords: { clientX: 600, clientY: 450 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    const remainingEditor = document.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    )!;
    await waitFor(() => expect(document.activeElement).toBe(remainingEditor));
    await user.paste('After close');
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(texts(nativeScenes[0]!)).toContain('After close'),
    );
    expect(nativeWork[1]!.closed).toBe(true);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps the settled peer asleep through same-Page zoom and pan on either camera',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'same-page-camera',
    });
    documents.push(doc);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready same-page-camera');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: doc.getPages()[0]!.name }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    for (const [index, canvas] of canvases.entries()) {
      const peer = 1 - index;
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 700, clientY: 550 },
      });
      await waitFor(() =>
        expect(nativeViewportCalls[index]!.length).toBeGreaterThan(0),
      );
      // Frame barriers let pending host-independent rendering settle. No sleeps
      // or manual refresh: the production scheduler drives all work.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const peerWork = {
        renders: nativeWork[peer]!.renders,
        deltas: nativeWork[peer]!.deltas,
        camera: nativeViewportCalls[peer]!.at(-1),
      };
      const scale = nativeViewportCalls[index]!.at(-1)![2];
      await user.keyboard('++++');
      await waitFor(() =>
        expect(nativeViewportCalls[index]!.at(-1)![2]).toBeGreaterThan(scale),
      );
      const camera = nativeViewportCalls[index]!.at(-1)!;
      await user.pointer([
        {
          keys: '[MouseMiddle>]',
          target: canvas,
          coords: { clientX: 700, clientY: 500 },
        },
        { target: canvas, coords: { clientX: 740, clientY: 530 } },
        { keys: '[/MouseMiddle]', target: canvas },
      ]);
      await waitFor(() =>
        expect(nativeViewportCalls[index]!.at(-1)![0]).not.toBe(camera[0]),
      );
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      expect({
        renders: nativeWork[peer]!.renders,
        deltas: nativeWork[peer]!.deltas,
        camera: nativeViewportCalls[peer]!.at(-1),
      }).toEqual(peerWork);
    }
  },
);

it.skipIf(!SPACES_ENABLED)(
  'delivers shared image resources to both hosts and completes another paste after the peer closes',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'same-page-resources',
    });
    documents.push(doc);
    const page = doc.getPages()[0]!;
    const user = userEvent.setup();
    render(
      <>
        <input aria-label='Clipboard source' defaultValue='image' />
        <DocumentEditor doc={doc} />
      </>,
    );
    await screen.findByText('Ready same-page-resources');
    const first = await deferredImageClipboard(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: page.name }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const mainCanvas = document.querySelector('canvas')!;
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 400, clientY: 300 },
    });
    await user.paste(first.clipboard);
    await first.inFlight;
    first.release();
    await waitFor(() => {
      for (const work of nativeWork)
        expect(work.assets).toContainEqual(new Uint8Array(first.bytes));
    });
    await waitFor(() =>
      expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
        1, 1,
      ]),
    );
    const second = await deferredImageClipboard(user, 'sample-profile.jpg');
    let retiredWork: { renders: number; deltas: number; assets: number };
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 700, clientY: 550 },
    });
    await user.paste(second.clipboard);
    await second.inFlight;
    try {
      await closeActiveSideView(user);
      await waitFor(() => expect(nativeWork[1]!.closed).toBe(true));
      retiredWork = {
        renders: nativeWork[1]!.renders,
        deltas: nativeWork[1]!.deltas,
        assets: nativeWork[1]!.assets.length,
      };
    } finally {
      second.release();
    }
    await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(2));
    await waitFor(() => expect(nativeScenes[0]!.sortedIds()).toHaveLength(2));
    const imageCount = (scene: DecodedPoolV2) =>
      scene
        .sortedIds()
        .filter((id) =>
          scene.get(id)?.fills.some((fill) => 'assetId' in fill.paint),
        ).length;
    await waitFor(() => expect(nativeScenes.map(imageCount)).toEqual([2, 1]));
    await waitFor(() =>
      expect(nativeWork[0]!.assets).toContainEqual(
        new Uint8Array(second.bytes),
      ),
    );
    expect(nativeWork[1]!.assets).not.toContainEqual(
      new Uint8Array(second.bytes),
    );
    expect({
      renders: nativeWork[1]!.renders,
      deltas: nativeWork[1]!.deltas,
      assets: nativeWork[1]!.assets.length,
    }).toEqual(retiredWork!);
    const secondImage = page.sceneGraph.getNode(
      page.sceneGraph.getRootIds()[1]!,
    )?.components.fills?.fills[0]?.paint;
    if (!secondImage || secondImage.type !== 'image')
      throw new Error('Completed image must remain canonical');
    expect(doc.getImage(secondImage.imageHash)).toEqual(
      new Uint8Array(second.bytes),
    );
    expect(nativeWork[0]!.closed).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() => expect(nativeScenes[0]!.sortedIds()).toHaveLength(3));
  },
);

it.skipIf(!SPACES_ENABLED)(
  'opens another project through the workspace menu and routes creation, Delete and independent Undo to its clicked canvas',
  async () => {
    const main = await WorkspaceTesting.open({ workspaceId: 'cross-main' });
    const side = await WorkspaceTesting.open({ workspaceId: 'cross-side' });
    documents.push(main, side);
    const pair = renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready cross-main');
    const mainCanvas = document.querySelector('canvas')!;
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const sideCanvas = [...document.querySelectorAll('canvas')].find(
      (canvas) => canvas !== mainCanvas,
    )!;
    const mainPage = main.getPages()[0]!;
    const sidePage = side.getPages()[0]!;
    for (const canvas of [mainCanvas, sideCanvas]) {
      await user.click(screen.getByRole('button', { name: 'Shapes' }));
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 210, clientY: 190 },
      });
    }
    await waitFor(() =>
      expect([
        mainPage.sceneGraph.getRootIds().length,
        sidePage.sceneGraph.getRootIds().length,
      ]).toEqual([1, 1]),
    );
    const sideNode = sidePage.sceneGraph.getRootIds()[0]!;
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0),
    );
    expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1);
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await waitFor(() =>
      expect(sidePage.sceneGraph.getRootIds()).toEqual([sideNode]),
    );
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0),
    );
    // Undo restored the Side selection, so Delete applies again without a click.
    expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1);
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 500 },
    });
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await waitFor(() =>
      expect(mainPage.sceneGraph.getRootIds()).toHaveLength(0),
    );
    expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0);
    expect(pair.opened).toEqual([main.id, side.id]);
    expect(pair.connections).toEqual([main.id, side.id]);
    expect(pair.navigation).not.toHaveBeenCalled();
    await closeActiveSideView(user);
    await waitFor(() => expect(pair.retired).toEqual([side.id]));
    expect(nativeWork[0]!.closed).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 600, clientY: 400 },
    });
    await waitFor(() =>
      expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'retains text and cleans up empty text when switching between different workspace canvases',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'text-cross-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'text-cross-side',
    });
    documents.push(main, side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready text-cross-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    const textTool = () =>
      user.click(
        within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
          'button',
          { name: 'Text' },
        ),
      );
    for (const [index, canvas] of canvases.entries()) {
      await textTool();
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 160 + index * 300, clientY: 200 },
      });
      await waitFor(() =>
        expect(
          document.querySelectorAll('[contenteditable="true"]'),
        ).toHaveLength(1),
      );
      await waitFor(() =>
        expect(document.activeElement).toBe(
          document.querySelector('[contenteditable="true"]'),
        ),
      );
      await user.paste(index === 0 ? 'Main survives' : 'Side survives');
      if (index === 1) {
        await user.keyboard(
          isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
        );
        await waitFor(() =>
          expect(
            [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
              .map((node) => node.components.text?.doc.toString() ?? '')
              .join(''),
          ).not.toContain('Side survives'),
        );
        expect(
          [...main.getPages()[0]!.sceneGraph.getAllNodes().values()]
            .map((node) => node.components.text?.doc.toString() ?? '')
            .join(''),
        ).toContain('Main survives');
        await user.keyboard(
          isApplePlatform
            ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
            : '{Control>}{Shift>}z{/Shift}{/Control}',
        );
        await waitFor(() =>
          expect(
            [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
              .map((node) => node.components.text?.doc.toString() ?? '')
              .join(''),
          ).toContain('Side survives'),
        );
      }
    }
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[0]!,
      coords: { clientX: 700, clientY: 550 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(0),
    );
    const text = (doc: WorkspaceDoc) =>
      [...doc.getPages()[0]!.sceneGraph.getAllNodes().values()]
        .map((node) => node.components.text?.doc.toString() ?? '')
        .join('');
    expect(text(main)).toContain('Main survives');
    expect(text(side)).toContain('Side survives');
    await textTool();
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[1]!,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[0]!,
      coords: { clientX: 700, clientY: 550 },
    });
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    expect(text(side)).toContain('Side survives');
    // Re-enter Side and exercise its PM-consumed history. Main's text stays intact.
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[1]!,
      coords: { clientX: 700, clientY: 550 },
    });
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await awaitWorkspaceActionsIdle(side);
    expect(text(main)).toContain('Main survives');
  },
);

it.skipIf(!SPACES_ENABLED)(
  'leaves Main alive during a failed Side acquisition and deduplicates opening Main beside itself',
  async () => {
    const main = await WorkspaceTesting.open({ workspaceId: 'failure-main' });
    const side = await WorkspaceTesting.open({ workspaceId: 'failure-side' });
    documents.push(main, side);
    let fail!: (error: Error) => void;
    const pending = new Promise<WorkspaceDoc>((_resolve, reject) => {
      fail = reject;
    });
    const pair = renderWorkspacePair(main, side, { openSide: () => pending });
    const user = userEvent.setup();
    await screen.findByText('Ready failure-main');
    const canvas = document.querySelector('canvas')!;
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    expect(document.querySelector('canvas')).toBe(canvas);
    fail(new Error('Side load denied'));
    await screen.findByRole('alert');
    expect(document.querySelector('canvas')).toBe(canvas);
    expect(nativeWork[0]!.closed).toBe(false);
    expect(pair.navigation).not.toHaveBeenCalled();
    await closeActiveSideView(user);
    await openWorkspaceMenu(user, 'Main document');
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(pair.opened).toEqual([main.id, side.id]);
    expect(pair.connections).toEqual([main.id]);
    await closeActiveSideView(user);
    expect(pair.retired).toEqual([]);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

async function verifyRecoveredSideAndMainHistory(
  user: ReturnType<typeof userEvent.setup>,
  main: WorkspaceDoc,
  side: WorkspaceDoc,
  page: ReturnType<WorkspaceDoc['getPages']>[number],
  shape: ReturnType<typeof createNode>,
  mainCanvas: Element,
) {
  await showSideLayers(user);
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Recovered shape' },
    ),
  );
  await user.clear(screen.getByRole('textbox', { name: 'Width' }));
  await user.type(screen.getByRole('textbox', { name: 'Width' }), '321{Enter}');
  await waitFor(() =>
    expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
      321,
    ),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(side);
  await waitFor(() =>
    expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
      215,
    ),
  );
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 700, clientY: 550 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(main);
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
  );
  expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
    215,
  );
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(main);
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
}

it.skipIf(!SPACES_ENABLED).each(['close', 'retry'] as const)(
  'retries shared Side acquisition while retained failed siblings remain (%s old sibling)',
  async (oldSibling) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `retry-main-${oldSibling}`,
    });
    const side = await WorkspaceTesting.open({
      workspaceId: `retry-side-${oldSibling}`,
    });
    documents.push(main, side);
    const page = side.getPages()[0]!;
    const shape = createNode('rect', {
      transform: { width: 215, height: 100 },
    });
    shape.name = 'Recovered shape';
    page.sceneGraph.addNode(shape);
    let rejectOpen!: (error: Error) => void;
    const pending = new Promise<WorkspaceDoc>((_, reject) => {
      rejectOpen = reject;
    });
    let recovered = false;
    const destroy = vi.spyOn(side, 'destroy');
    const pair = renderWorkspacePair(main, side, {
      openSide: () => (recovered ? Promise.resolve(side) : pending),
    });
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    const mainCanvas = document.querySelector('canvas')!;
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    await openWorkspaceMenu(user);
    const strip = () => sideViewMenu(user);
    const tabs = (await strip()).getAllByRole('button', {
      name: 'Side document',
    });
    expect(tabs).toHaveLength(2);
    expect(pair.opened).toEqual([main.id, side.id]);
    act(() => rejectOpen(new Error('Temporary document open failure')));
    await screen.findByText('Temporary document open failure');
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    recovered = true;
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(
      (await strip()).getAllByRole('button', {
        name: 'Side document',
      }),
    ).toEqual(tabs);
    expect(pair.opened).toEqual([main.id, side.id, side.id]);
    expect(pair.connections).toEqual([main.id, side.id]);
    if (oldSibling === 'close') {
      await user.click(
        (await strip()).getAllByRole('button', {
          name: 'Close Side document',
        })[0]!,
      );
    } else {
      await selectSideView(user, tabs[0]!.textContent!, 0);
      await screen.findByText('Temporary document open failure');
      await user.click(
        screen.getByRole('button', { name: 'Retry connection' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
      expect(pair.opened).toEqual([main.id, side.id, side.id]);
      await user.click(
        (await strip()).getAllByRole('button', {
          name: 'Close Side document',
        })[1]!,
      );
    }
    expect(
      (await strip()).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(1);
    expect(pair.retired).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(nativeWork[0]!.closed).toBe(false);
    await verifyRecoveredSideAndMainHistory(
      user,
      main,
      side,
      page,
      shape,
      mainCanvas,
    );
    await user.click(
      (await strip()).getByRole('button', { name: 'Close Side document' }),
    );
    await waitFor(() => expect(pair.retired).toEqual([side.id]));
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

it.skipIf(!SPACES_ENABLED).each(['close', 'retry'] as const)(
  'retries shared Side authority while retained failed siblings remain (%s old sibling)',
  async (oldSibling) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `authority-main-${oldSibling}`,
    });
    const side = await WorkspaceTesting.open({
      workspaceId: `authority-side-${oldSibling}`,
      onFreshDocument: async () => 'await-authority',
    });
    documents.push(main, side);
    const authoritative = await WorkspaceTesting.open({
      workspaceId: `authority-source-${oldSibling}`,
    });
    documents.push(authoritative);
    const shape = createNode('rect', {
      transform: { width: 215, height: 100 },
    });
    shape.name = 'Recovered shape';
    authoritative.getPages()[0]!.sceneGraph.addNode(shape);
    let rejectAuthority!: () => void;
    let roomRecovered = false;
    const retries: string[] = [];
    const starts: string[] = [];
    const retired: string[] = [];
    const destroy = vi.spyOn(side, 'destroy');
    const pair = renderWorkspacePair(main, side, {
      createClient: ({ document, head }) => ({
        start: async () => {
          starts.push(document.id);
          if (document === side) {
            await new Promise<void>((resolve) => {
              rejectAuthority = () => {
                head.setConnectivity('failed', 'document-integrity');
                resolve();
              };
            });
          }
        },
        retryConnection: async () => {
          retries.push(document.id);
          head.setConnectivity('connecting');
          await Promise.resolve();
          if (!roomRecovered) {
            head.setConnectivity('failed', 'document-integrity');
            return;
          }
          Y.applyUpdate(
            document.ydoc,
            authoritative.captureSnapshot().update,
            'remote-authority',
          );
          head.publishApplied({
            generation: 1,
            serverSequence: 1,
            stateHash: `sha256:${'a'.repeat(64)}`,
          });
        },
        dispose: async () => {
          retired.push(document.id);
        },
      }),
    });
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    const mainCanvas = document.querySelector('canvas')!;
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    await openWorkspaceMenu(user);
    const strip = () => sideViewMenu(user);
    const tabs = (await strip()).getAllByRole('button', {
      name: 'Side document',
    });
    expect(tabs).toHaveLength(2);
    expect(pair.opened).toEqual([main.id, side.id]);
    act(() => rejectAuthority());
    await screen.findByText('Could not load this workspace from the server.');
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await screen.findByText('Could not load this workspace from the server.');
    expect(retries).toEqual([side.id]);
    expect(pair.opened).toEqual([main.id, side.id]);
    roomRecovered = true;
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(
      (await strip()).getAllByRole('button', {
        name: 'Side document',
      }),
    ).toEqual(tabs);
    expect(pair.opened).toEqual([main.id, side.id]);
    expect(starts).toEqual([main.id, side.id]);
    expect(retries).toEqual([side.id, side.id]);
    const page = side.getPages()[0]!;
    if (oldSibling === 'close') {
      await user.click(
        (await strip()).getAllByRole('button', {
          name: 'Close Side document',
        })[0]!,
      );
    } else {
      await selectSideView(user, tabs[0]!.textContent!, 0);
      // The canonical resource recovered both borrowers; the retained sibling
      // observes that shared authority rather than repeating a stale failure.
      await screen.findByRole('treeitem', { name: 'Recovered shape' });
      expect(
        screen.queryByText('Could not load this workspace from the server.'),
      ).toBeNull();
      expect(pair.opened).toEqual([main.id, side.id]);
      expect(retries).toEqual([side.id, side.id]);
      await user.click(
        (await strip()).getAllByRole('button', {
          name: 'Close Side document',
        })[1]!,
      );
    }
    expect(
      (await strip()).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(1);
    expect(retired).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(nativeWork[0]!.closed).toBe(false);
    await verifyRecoveredSideAndMainHistory(
      user,
      main,
      side,
      page,
      shape,
      mainCanvas,
    );
    await user.click(
      (await strip()).getByRole('button', { name: 'Close Side document' }),
    );
    await waitFor(() => expect(retired).toEqual([side.id]));
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps a delayed Side image paste and queued command in their document after Main receives focus',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'async-cross-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'async-cross-side',
    });
    documents.push(main, side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready async-cross-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    const image = await deferredImageClipboard(user);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await user.paste(image.clipboard);
    await image.inFlight;
    try {
      await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
      await user.pointer({
        keys: '[MouseLeft]',
        target: mainCanvas!,
        coords: { clientX: 650, clientY: 500 },
      });
    } finally {
      image.release();
    }
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await awaitWorkspaceActionsIdle(side);
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
    const authored = [...side.getPages()[0]!.sceneGraph.getAllNodes().values()];
    expect(
      authored.some((node) => node.components.componentSet !== undefined),
    ).toBe(true);
    const paint = authored
      .flatMap((node) => node.components.fills?.fills ?? [])
      .find((fill) => fill.paint.type === 'image')?.paint;
    if (!paint || paint.type !== 'image')
      throw new Error('The completed paste must retain its image');
    expect(side.getImage(paint.imageHash)).toEqual(new Uint8Array(image.bytes));
    expect(main.getImage(paint.imageHash)).toBeNull();
    await waitFor(() =>
      expect(nativeWork[1]!.assets).toContainEqual(new Uint8Array(image.bytes)),
    );
    expect(nativeWork[0]!.assets).not.toContainEqual(
      new Uint8Array(image.bytes),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'uses the existing Side authorization failure policy without routing or tearing down Main',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'permission-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'permission-side',
      onFreshDocument: async () => 'await-authority',
    });
    documents.push(main, side);
    const pair = renderWorkspacePair(main, side, {
      createClient: ({ document, head, roomId }) => ({
        start: async () => {
          expect(roomId).toBeUndefined();
          if (document === side) head.setConnectivity('revoked');
        },
        dispose: async () => undefined,
        retryConnection: async () => undefined,
      }),
    });
    const user = userEvent.setup();
    await screen.findByText('Ready permission-main');
    const mainCanvas = document.querySelector('canvas')!;
    await openWorkspaceMenu(user);
    await screen.findByText("You don't have access to this workspace.");
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    expect(pair.navigation).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'drains a Side document that resolves after close without mounting a canvas or starting its connection',
  async () => {
    const main = await WorkspaceTesting.open({ workspaceId: 'late-main' });
    const side = await WorkspaceTesting.open({ workspaceId: 'late-side' });
    documents.push(main, side);
    let resolveSide!: (document: WorkspaceDoc) => void;
    const pending = new Promise<WorkspaceDoc>((resolve) => {
      resolveSide = resolve;
    });
    const pair = renderWorkspacePair(main, side, { openSide: () => pending });
    const user = userEvent.setup();
    await screen.findByText('Ready late-main');
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    await closeActiveSideView(user);
    resolveSide(side);
    await waitFor(() => expect(pair.retired).toEqual([side.id]));
    expect(pair.connections).toEqual([main.id]);
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(nativeWork).toHaveLength(1);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps Undo on Side while its cancelled image intake settles after focus moves to Main',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'settlement-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'settlement-side',
    });
    documents.push(main, side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready settlement-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    const image = await deferredImageClipboard(user);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await user.paste(image.clipboard);
    await image.inFlight;
    try {
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: mainCanvas!,
        coords: { clientX: 650, clientY: 500 },
      });
    } finally {
      image.release();
    }
    await awaitWorkspaceActionsIdle(side);
    await waitFor(() => expect(side.undo.canRedo()).toBe(true));
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 700, clientY: 550 },
    });
    await user.keyboard(
      isApplePlatform
        ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
        : '{Control>}{Shift>}z{/Shift}{/Control}',
    );
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'renders colliding token paths through each workspace own canonical token context',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'tokens-cross-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'tokens-cross-side',
    });
    documents.push(main, side);
    const id = parseTokenId('width-token');
    for (const [index, doc] of [main, side].entries()) {
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      doc.tokenStore.setToken('tokens', id, {
        id,
        setId: 'tokens',
        path: 'size',
        name: 'size',
        type: 'number',
        value: { type: 'number', source: String(index === 0 ? 140 : 280) },
      });
      const node = createNode('rect', {
        transform: {
          x: 100,
          y: 100,
          width: index === 0 ? 140 : 280,
          height: 20,
          rotation: 0,
        },
      });
      node.id = 'same-node-id';
      node.components.valueSources = {
        sources: { 'transform:width': { source: '{size}' } },
      };
      doc.getPages()[0]!.sceneGraph.addNode(node);
    }
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready tokens-cross-main');
    await openWorkspaceMenu(user);
    await waitFor(() => expect(nativeScenes).toHaveLength(2));
    await waitFor(() =>
      expect(
        nativeScenes.map((scene) =>
          scene.sortedIds().map((id) => scene.get(id)?.w),
        ),
      ).toEqual([[140], [280]]),
    );
    await runWorkspaceAction(side, 'Canonical token update', (mutation) => {
      mutation.tokens().setToken('tokens', id, {
        id,
        setId: 'tokens',
        path: 'size',
        name: 'size',
        type: 'number',
        value: { type: 'number', source: '320' },
      });
      propagateValueSources(side, mutation, new Set(['size']));
    });
    await waitFor(() =>
      expect(
        nativeScenes.map((scene) =>
          scene.sortedIds().map((id) => scene.get(id)?.w),
        ),
      ).toEqual([[140], [320]]),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'persists the Side workspace independently while keeping Main canonical data and Undo alive',
  async () => {
    const main = await WorkspaceDoc.open({
      workspaceId: 'persistent-cross-main',
    });
    const side = await WorkspaceDoc.open({
      workspaceId: 'persistent-cross-side',
    });
    const sideReleased = new Promise<void>((resolve) =>
      side.ydoc.once('destroy', () => resolve()),
    );
    const pair = renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText('Ready persistent-cross-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    for (const canvas of [mainCanvas!, sideCanvas!]) {
      await user.click(screen.getByRole('button', { name: 'Shapes' }));
      await user.pointer({
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 210, clientY: 180 },
      });
    }
    await waitFor(() =>
      expect([
        main.getPages()[0]!.sceneGraph.getRootIds().length,
        side.getPages()[0]!.sceneGraph.getRootIds().length,
      ]).toEqual([1, 1]),
    );
    await closeActiveSideView(user);
    await sideReleased;
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
    const reopened = await WorkspaceDoc.open({ workspaceId: side.id });
    try {
      expect(reopened).not.toBe(side);
      expect(reopened.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
      expect(pair.connections).toEqual([main.id, side.id]);
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await waitFor(() =>
        expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
      );
      expect(reopened.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
    } finally {
      await reopened.destroy();
      pair.unmount();
    }
  },
);

it.skipIf(!SPACES_ENABLED).each([false, true])(
  'restores the invoking PM view after queued Undo settles across focus (same document: %s)',
  async (sameDocument) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `pm-queue-main-${sameDocument}`,
    });
    const side = sameDocument
      ? main
      : await WorkspaceTesting.open({ workspaceId: 'pm-queue-side' });
    documents.push(main);
    if (side !== main) documents.push(side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[contenteditable="true"]'),
      ),
    );
    await user.paste('Keep ');
    side.undo.stopCapturing();
    await user.paste('Undo');
    const text = () =>
      [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
        .map((node) => node.components.text?.doc.toString() ?? '')
        .join('');
    await waitFor(() => expect(text()).toContain('Keep Undo'));
    // Exercise the public canonical action queue while its application-owned
    // operation awaits external I/O. No history/selection/editor module is mocked.
    let releaseIO!: () => void;
    let enteredIO!: () => void;
    const externalIO = new Promise<void>((resolve) => {
      releaseIO = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredIO = resolve;
    });
    const pending = runWorkspaceAction(
      side,
      'Wait for external I/O',
      async () => {
        enteredIO();
        await externalIO;
      },
    );
    await entered;
    try {
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.pointer({
        keys: '[MouseLeft]',
        target: mainCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
      await waitFor(() =>
        expect(nativeWork.map((work) => work.selection)).toEqual([0, 0]),
      );
    } finally {
      releaseIO();
    }
    await pending;
    await awaitWorkspaceActionsIdle(side);
    await waitFor(() => expect(side.undo.canRedo()).toBe(true));
    // The queued exit is the latest tracked boundary. Undo retains typed text
    // while selection restoration must still belong to its invoking Side view.
    expect(text()).toContain('Keep Undo');
    // This host I/O fixture has no text-layout readback: point-created text
    // may retain zero bounds, so a chrome-outline count cannot observe selection.
    // A navigation click focuses Side without clearing selection; Delete must
    // then remove the text selected by the completed PM history operation.
    await user.pointer({
      keys: '[MouseMiddle]',
      target: sideCanvas!,
      coords: { clientX: 650, clientY: 500 },
    });
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'restores the invoking view after two PM requests queued behind external I/O',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'pm-multiple-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'pm-multiple-side',
    });
    documents.push(main, side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[contenteditable="true"]'),
      ),
    );
    await user.paste('Keep ');
    side.undo.stopCapturing();
    await user.paste('Undo');
    let releaseFirst!: () => void;
    let enteredFirst!: () => void;

    const firstIO = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstEntered = new Promise<void>((resolve) => {
      enteredFirst = resolve;
    });

    const first = runWorkspaceAction(side, 'First external I/O', async () => {
      enteredFirst();
      await firstIO;
    });
    await firstEntered;
    try {
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.pointer({
        keys: '[MouseLeft]',
        target: mainCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
    } finally {
      releaseFirst();
    }
    await first;
    const text = () =>
      [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
        .map((node) => node.components.text?.doc.toString() ?? '')
        .join('');
    await waitFor(() => expect(text()).not.toContain('Undo'));
    expect(text()).toContain('Keep');
    await user.pointer({
      keys: '[MouseMiddle]',
      target: sideCanvas!,
      coords: { clientX: 650, clientY: 500 },
    });
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps shared Properties field edits on the clicked Page and returns to Main after Side closes',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'shared-properties-pages',
    });
    documents.push(doc);
    const main = doc.getPages()[0]!;
    const side = doc.getPage(await doc.addPage('Reference'))!;
    const mainShape = createNode('rect');
    mainShape.id = 'main-shape';
    mainShape.name = 'Main shape';
    main.sceneGraph.addNode(mainShape);
    const sideShape = createNode('rect');
    sideShape.id = 'side-shape';
    sideShape.name = 'Side shape';
    side.sceneGraph.addNode(sideShape);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready shared-properties-pages');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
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
    await user.click(sideCanvas);
    await user.keyboard(
      isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
    );
    const width = await screen.findByRole('textbox', { name: 'Width' });
    await user.clear(width);
    await user.type(width, '240{Enter}');
    await waitFor(() =>
      expect(
        side.sceneGraph.getNode('side-shape')?.components.transform.width,
      ).toBe(240),
    );
    expect(
      main.sceneGraph.getNode('main-shape')?.components.transform.width,
    ).toBe(100);
    await user.click(mainCanvas);
    await user.keyboard(
      isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '180{Enter}',
    );
    await waitFor(() =>
      expect(
        main.sceneGraph.getNode('main-shape')?.components.transform.width,
      ).toBe(180),
    );
    expect(
      side.sceneGraph.getNode('side-shape')?.components.transform.width,
    ).toBe(240);
    await user.click(sideCanvas);
    await closeActiveSideView(user);
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Width' })).toHaveProperty(
        'value',
        '180',
      ),
    );
  },
);

it.skipIf(!SPACES_ENABLED).each([false, true])(
  'captures shared Properties scrub and queued fields while switching canvas target (same workspace: %s)',
  async (sameWorkspace) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `inspector-main-${sameWorkspace}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({ workspaceId: 'inspector-side' });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(await sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    for (const [page, name] of [
      [mainPage, 'Main shape'],
      [sidePage, 'Side shape'],
    ] as const) {
      const node = createNode('rect');
      node.id = 'colliding-shape';
      node.name = name;
      page.sceneGraph.addNode(node);
    }
    addTestSet(mainDoc.tokenStore, {
      id: 'core',
      name: 'Main tokens',
      tokens: {
        'space.seed': {
          name: 'space.seed',
          type: 'spacing',
          value: { type: 'spacing', source: '8' },
        },
      },
    });
    if (!sameWorkspace)
      addTestSet(sideDoc.tokenStore, {
        id: 'core',
        name: 'Side tokens',
        tokens: {
          'space.seed': {
            name: 'space.seed',
            type: 'spacing',
            value: { type: 'spacing', source: '16' },
          },
        },
      });
    const user = userEvent.setup();
    if (sameWorkspace)
      render(
        <DocumentEditor doc={mainDoc}>
          <WorkSpaceTokens />
        </DocumentEditor>,
      );
    else
      renderWorkspacePair(mainDoc, sideDoc, { children: <WorkSpaceTokens /> });
    await screen.findByText(`Ready inspector-main-${sameWorkspace}`);
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Open views' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
    } else await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(screen.queryByRole('tree', { name: 'Side layers' })).toBeNull();
    await showSideLayers(user);
    // The panel lists the focused canvas: reading a tree focuses its canvas.
    const mainTree = () => showMainLayers(user);
    const sideTree = () => showSideLayers(user);
    await user.click(
      within(await mainTree()).getByRole('treeitem', { name: 'Main shape' }),
    );
    await waitFor(() =>
      expect(nativeViewportCalls[0]?.length).toBeGreaterThan(0),
    );
    // Observe camera commands at the existing renderer I/O boundary.
    const mainCamera = [...nativeViewportCalls[0]!.at(-1)!];
    await user.click(
      within(await sideTree()).getByRole('treeitem', { name: 'Side shape' }),
    );
    expect(
      within(await mainTree())
        .getByRole('treeitem', { name: 'Main shape' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    // Reading Main's tree handed it the focus; the scrub below is the side's.
    await sideTree();
    const requestLock = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestPointerLock',
    );
    const exitLock = Object.getOwnPropertyDescriptor(
      document,
      'exitPointerLock',
    );
    const previousLockElement = Object.getOwnPropertyDescriptor(
      document,
      'pointerLockElement',
    );
    const pointerLockState: { element: HTMLElement | null } = { element: null };
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      get: () => pointerLockState.element,
    });
    Object.defineProperty(HTMLElement.prototype, 'requestPointerLock', {
      configurable: true,
      value: function (this: HTMLElement) {
        pointerLockState.element = this;
      },
    });
    Object.defineProperty(document, 'exitPointerLock', {
      configurable: true,
      value: () => {
        pointerLockState.element = null;
      },
    });
    try {
      await user.pointer({
        keys: '[MouseLeft>]',
        target: screen.getByText('W'),
      });
      // Browser pointer-lock movement is a host event userEvent cannot synthesize.
      const move = new MouseEvent('mousemove', { bubbles: true });
      Object.defineProperty(move, 'movementX', { value: 25 });
      fireEvent(window, move);
      expect(
        sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(100);
      expect(
        mainPage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(100);
      expect(screen.getByRole('textbox', { name: 'Width' })).toHaveProperty(
        'value',
        '125',
      );
      await user.pointer({
        keys: '[/MouseLeft]',
        target: screen.getByText('W'),
      });
      // Model the ui-kit scrub's pointer-lock release at the browser host boundary.
      fireEvent.mouseUp(window);
      await waitFor(() =>
        expect(
          sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
            .width,
        ).toBe(125),
      );
    } finally {
      if (requestLock)
        Object.defineProperty(
          HTMLElement.prototype,
          'requestPointerLock',
          requestLock,
        );
      else Reflect.deleteProperty(HTMLElement.prototype, 'requestPointerLock');
      if (exitLock)
        Object.defineProperty(document, 'exitPointerLock', exitLock);
      else Reflect.deleteProperty(document, 'exitPointerLock');
      if (previousLockElement)
        Object.defineProperty(
          document,
          'pointerLockElement',
          previousLockElement,
        );
      else Reflect.deleteProperty(document, 'pointerLockElement');
    }
    let finishHostWork!: () => void;
    const pendingHostWork = runWorkspaceAction(
      sideDoc,
      'External I/O',
      async () => {
        await new Promise<void>((resolve) => {
          finishHostWork = resolve;
        });
      },
    );
    await waitFor(() => expect(finishHostWork).toBeTypeOf('function'));
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '333{Enter}',
    );
    await user.dblClick(
      within(await sideTree()).getByRole('treeitem', { name: 'Side shape' }),
    );
    const layerName = screen.getByRole('textbox', { name: 'Layer name' });
    await user.clear(layerName);
    await user.type(layerName, 'Renamed side{Enter}');
    await user.click(
      within(await mainTree()).getByRole('treeitem', { name: 'Main shape' }),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '180{Enter}',
    );
    finishHostWork();
    await pendingHostWork;
    await awaitWorkspaceActionsIdle(sideDoc);
    await awaitWorkspaceActionsIdle(mainDoc);
    await waitFor(() =>
      expect(
        mainPage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(180),
    );
    expect(
      sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
        .width,
    ).toBe(333);
    expect(sidePage.sceneGraph.getNode('colliding-shape')!.name).toBe(
      'Renamed side',
    );
    expect(mainPage.sceneGraph.getNode('colliding-shape')!.name).toBe(
      'Main shape',
    );
    expect(nativeViewportCalls[0]!.at(-1)).toEqual(mainCamera);
    expect(
      within(await mainTree())
        .getByRole('treeitem', { name: 'Main shape' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await user.click(
      within(await sideTree()).getByRole('treeitem', { name: 'Renamed side' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Token binding: Corner radius' }),
    );
    await screen.findByRole('dialog', { name: 'Token picker' });
    expect(
      screen.queryByRole('button', { name: 'Create token from this value' }),
    ).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.type(within(dialog).getByLabelText('Name'), 'space.main');
    await user.type(within(dialog).getByLabelText('Value'), '24');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(mainDoc.tokenStore.getTokenAtPath('core', 'space.main').kind).toBe(
        'Found',
      ),
    );
    if (!sameWorkspace)
      expect(
        sideDoc.tokenStore.getTokenAtPath('core', 'space.main').kind,
      ).not.toBe('Found');
    expect(
      sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
        .width,
    ).toBe(333);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'reveals Side layers while Main is empty and selects the Side row for subsequent Properties edits',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'empty-main-layers',
    });
    documents.push(doc);
    const page = doc.getPage(await doc.addPage('Reference'))!;
    const node = createNode('rect');
    node.name = 'Reference shape';
    page.sceneGraph.addNode(node);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
    await screen.findByText('Ready empty-main-layers');
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Reference shape' },
      ),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '222{Enter}',
    );
    await waitFor(() =>
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
        222,
      ),
    );
    expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'names the listed page in the Layers heading only while the canvases are split',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'split-layers-title',
    });
    documents.push(doc);
    const main = createNode('rect');
    main.name = 'Main shape';
    doc.getPages()[0]!.sceneGraph.addNode(main);
    const reference = doc.getPage(await doc.addPage('Reference'))!;
    const node = createNode('rect');
    node.name = 'Reference shape';
    reference.sceneGraph.addNode(node);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
    await screen.findByText('Ready split-layers-title');
    expect(await screen.findByRole('heading', { name: 'Layers' })).toBeTruthy();

    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await showSideLayers(user);
    expect(
      await screen.findByRole('heading', { name: 'Layers (Reference)' }),
    ).toBeTruthy();
    await showMainLayers(user);
    expect(
      await screen.findByRole('heading', { name: 'Layers (Page 1)' }),
    ).toBeTruthy();
  },
);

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

it('shows either the inspector or the top-right zoom control as the selection changes', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `inspector-page-switch-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const origin = doc.getPages()[0]!;
  const destination = doc.getPage(doc.addPage('Destination'))!;
  const originNode = createNode('rect');
  originNode.name = 'Origin shape';
  origin.sceneGraph.addNode(originNode);
  const destinationNode = createNode('rect');
  destinationNode.name = 'Destination shape';
  destination.sceneGraph.addNode(destinationNode);
  const user = userEvent.setup();

  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc], { primaryLayout: true }));
  await user.click(
    within(await screen.findByRole('tree', { name: 'Main layers' })).getByRole(
      'treeitem',
      { name: 'Origin shape' },
    ),
  );
  const resizeHandle = () =>
    screen.queryByRole('separator', { name: 'Resize panel', hidden: true });
  const zoomControl = () =>
    screen.queryByRole('button', { name: /Open view options/ });
  expect(resizeHandle()).toBeTruthy();
  expect(zoomControl()).toBeNull();

  await user.click(screen.getByRole('tab', { name: 'Destination' }));
  expect(resizeHandle()).toBeNull();
  expect(screen.queryByRole('complementary', { name: 'Inspector' })).toBeNull();
  const zoom = zoomControl();
  expect(
    zoom
      ?.closest('[data-editor-chrome-enter]')
      ?.getAttribute('data-editor-chrome-enter'),
  ).toBe('right');
  expect(
    screen.getAllByRole('button', { name: /Open view options/ }),
  ).toHaveLength(1);

  await user.click(
    within(await screen.findByRole('tree', { name: 'Main layers' })).getByRole(
      'treeitem',
      { name: 'Destination shape' },
    ),
  );
  expect(resizeHandle()).toBeTruthy();
  expect(zoomControl()).toBeNull();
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
        within(
          await screen.findByRole('tree', { name: 'Main layers' }),
        ).getByRole('treeitem', {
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

const queuedPropertyActions = [
  'align',
  'distribute',
  'component',
  'preset',
] as const;
it
  .skipIf(!SPACES_ENABLED)
  .each(
    queuedPropertyActions.flatMap((action) =>
      [false, true].map((sameWorkspace) => ({ action, sameWorkspace })),
    ),
  )(
  'captures pending Properties $action owner and Undo selection (same workspace: $sameWorkspace)',
  async ({ action, sameWorkspace }) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `queued-ui-main-${action}-${sameWorkspace}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({
          workspaceId: `queued-ui-side-${action}`,
        });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(await sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    const mainNode = createNode('rect');
    mainNode.id = 'queued-shape-0';
    mainNode.name = 'Main shape';
    mainPage.sceneGraph.addNode(mainNode);
    for (let index = 0; index < 3; index++) {
      const node = createNode('rect', {
        transform: {
          x: [10, 60, 400][index]!,
          y: [10, 80, 200][index]!,
          width: 40,
          height: 40,
        },
      });
      node.id = `queued-shape-${index}`;
      node.name = `Side shape ${index}`;
      sidePage.sceneGraph.addNode(node);
    }
    const user = userEvent.setup();
    if (sameWorkspace) render(<DocumentEditor doc={mainDoc} />);
    else renderWorkspacePair(mainDoc, sideDoc);
    await screen.findByText(`Ready queued-ui-main-${action}-${sameWorkspace}`);
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Open views' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
    } else await openWorkspaceMenu(user);
    await showSideLayers(user);
    // The panel lists the focused canvas: reading a tree focuses its canvas.
    const mainTree = () => showMainLayers(user);
    const sideTree = () => showSideLayers(user);
    await user.click(
      within(await mainTree()).getByRole('treeitem', { name: 'Main shape' }),
    );
    await user.click(
      within(await sideTree()).getByRole('treeitem', { name: 'Side shape 0' }),
    );
    if (action !== 'component') {
      await user.keyboard('{Shift>}');
      await user.click(
        within(await sideTree()).getByRole('treeitem', {
          name: 'Side shape 1',
        }),
      );
      await user.click(
        within(await sideTree()).getByRole('treeitem', {
          name: 'Side shape 2',
        }),
      );
      await user.keyboard('{/Shift}');
    }
    const selectedCount = action === 'component' ? 1 : 3;
    for (let index = 0; index < selectedCount; index++)
      expect(
        within(await sideTree())
          .getByRole('treeitem', { name: `Side shape ${index}` })
          .getAttribute('aria-selected'),
      ).toBe('true');
    if (action === 'preset') await user.keyboard('f');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = runWorkspaceAction(sideDoc, 'External I/O', () => hold);
    try {
      const label =
        action === 'align'
          ? 'Align left'
          : action === 'distribute'
            ? 'Distribute vertical'
            : action === 'component'
              ? 'Create component'
              : 'iPhone 16 393 × 852';
      await user.click(await screen.findByRole('button', { name: label }));
      if (action === 'preset') await user.keyboard('v');
      await user.click(
        within(await mainTree()).getByRole('treeitem', { name: 'Main shape' }),
      );
      expect(sidePage.sceneGraph.getRootIds()).toHaveLength(3);
      release();
      await pending;
      await awaitWorkspaceActionsIdle(sideDoc);
      if (action === 'align')
        await waitFor(() =>
          expect(
            sidePage.sceneGraph.getNode('queued-shape-1')!.components.transform
              .x,
          ).toBe(10),
        );
      if (action === 'distribute')
        await waitFor(() =>
          expect(
            sidePage.sceneGraph.getNode('queued-shape-1')!.components.transform
              .y,
          ).toBe(105),
        );
      if (action === 'component')
        await waitFor(() =>
          expect(sidePage.sceneGraph.getRootIds()).not.toContain(
            'queued-shape-0',
          ),
        );
      if (action === 'preset')
        await waitFor(() =>
          expect(sidePage.sceneGraph.getRootIds()).toHaveLength(4),
        );
      expect(mainPage.sceneGraph.getRootIds()).toEqual(['queued-shape-0']);
      expect(
        mainPage.sceneGraph.getNode('queued-shape-0')!.components.transform.x,
      ).toBe(0);
      expect(
        within(await mainTree())
          .getByRole('treeitem', { name: 'Main shape' })
          .getAttribute('aria-selected'),
      ).toBe('true');
      const sideCanvas = [...document.querySelectorAll('canvas')].find(
        (canvas) =>
          canvas !==
          document.querySelector('[data-canvas-view="main-canvas"] canvas'),
      )!;
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.keyboard('{Escape}');
      // The side tree mounted afresh when the side canvas took the focus, so
      // a component's members may sit collapsed; nothing in it is selected.
      expect(
        within(await sideTree()).queryAllByRole('treeitem', { selected: true }),
      ).toHaveLength(0);
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await waitFor(() => expect(sideDoc.undo.canRedo()).toBe(true));
      await sideTree();
      await waitFor(() => {
        for (let index = 0; index < selectedCount; index++)
          expect(
            within(screen.getByRole('tree', { name: 'Side layers' }))
              .getByRole('treeitem', { name: `Side shape ${index}` })
              .getAttribute('aria-selected'),
          ).toBe('true');
      });
      expect(mainPage.sceneGraph.getRootIds()).toEqual(['queued-shape-0']);
    } finally {
      release();
      await pending;
    }
  },
);

it.each(SPACES_ENABLED ? [false, true] : [false])(
  'renames with F2 from the actual SidebarHomeView Main owner (Side visible: %s)',
  async (showSide) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `sidebar-f2-${showSide}`,
    });
    documents.push(doc);
    const mainPage = doc.getPages()[0]!;
    const main = createNode('rect');
    main.name = 'Main rename';
    mainPage.sceneGraph.addNode(main);
    const sidePage = showSide ? doc.getPage(doc.addPage('Reference'))! : null;
    const side = createNode('rect');
    side.name = 'Side rename';
    sidePage?.sceneGraph.addNode(side);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
    await screen.findByText(`Ready sidebar-f2-${showSide}`);
    if (showSide) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Open views' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
      await showSideLayers(user);
    }
    // The panel lists the focused canvas, so Main's tree is Main's focus.
    const mainTree = showSide
      ? await showMainLayers(user)
      : screen.getByRole('tree', { name: 'Main layers' });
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
    if (showSide) {
      const sideTree = await showSideLayers(user);
      await user.click(
        within(sideTree).getByRole('treeitem', { name: 'Side rename' }),
      );
      await user.keyboard('{F2}');
      const sideInput = await within(sideTree).findByRole('textbox', {
        name: 'Layer name',
      });
      // Main's tree is not on screen while the side canvas has the focus.
      expect(screen.queryByRole('tree', { name: 'Main layers' })).toBeNull();
      await user.clear(sideInput);
      await user.type(sideInput, 'Side renamed{Enter}');
      await awaitWorkspaceActionsIdle(doc);
      expect(sidePage!.sceneGraph.getNode(side.id)?.name).toBe('Side renamed');
      expect(mainPage.sceneGraph.getNode(main.id)?.name).toBe('Main renamed');
    }
  },
);

it
  .skipIf(!SPACES_ENABLED)
  .each(
    [false, true].flatMap((sameWorkspace) =>
      [false, true].map((pendingIO) => ({ sameWorkspace, pendingIO })),
    ),
  )(
  'detaches the bound Side text range on its captured source (same workspace: $sameWorkspace; I/O pending: $pendingIO)',
  async ({ sameWorkspace, pendingIO }) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `text-detach-main-${sameWorkspace}-${pendingIO}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({
          workspaceId: `text-detach-side-${pendingIO}`,
        });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    const mainId = 'bound-text';
    const sideId = sameWorkspace ? mainId : 'side-bound-text';
    for (const doc of new Set([mainDoc, sideDoc]))
      addTestSet(doc.tokenStore, {
        id: 'weights',
        name: 'Weights',
        tokens: {
          'weight.seed': {
            name: 'weight.seed',
            type: 'fontWeight',
            value: { type: 'fontWeight', source: '400' },
          },
        },
      });
    for (const [doc, page, id, name] of [
      [mainDoc, mainPage, mainId, 'Main bound text'],
      [sideDoc, sidePage, sideId, 'Side bound text'],
    ] as const) {
      const node = createNode('text', {
        transform: { x: 100, y: 100, width: 200, height: 40, rotation: 0 },
      });
      node.id = id;
      node.name = name;
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'Hello',
              marks: [
                {
                  type: 'fontFamily',
                  attrs: { value: 'Inter', tokenRef: null },
                },
                { type: 'fontWeight', attrs: { value: 400, tokenRef: null } },
                { type: 'fontSize', attrs: { value: 16, tokenRef: null } },
              ],
            },
          ],
        },
      ]);
      page.sceneGraph.addNode(node);
      expect(
        (
          await setNumericPropertySource({
            doc,
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: id },
            target: { kind: 'text', field: 'fontWeight' },
            text: '{weight.seed}',
          })
        ).ok,
      ).toBe(true);
    }
    const binding = (page: typeof mainPage, id: string) =>
      page.sceneGraph.getNode(id)?.components.valueSources?.sources[
        'text:fontWeight'
      ]?.source;
    const weight = () =>
      textFragmentToPmJson(
        sidePage.sceneGraph.getNode(sideId)!.components.text!.doc,
      ).content?.[0]?.content?.[0]?.marks?.find(
        (mark: { type: string; attrs?: Record<string, unknown> }) =>
          mark.type === 'fontWeight',
      )?.attrs?.value;
    const user = userEvent.setup();
    if (sameWorkspace) render(<DocumentEditor doc={mainDoc} />);
    else renderWorkspacePair(mainDoc, sideDoc);
    await screen.findByText(
      `Ready text-detach-main-${sameWorkspace}-${pendingIO}`,
    );
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Open views' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
    } else await openWorkspaceMenu(user);
    await showSideLayers(user);
    // The panel lists the focused canvas: reading a tree focuses its canvas.
    const mainTree = () => showMainLayers(user);
    const sideTree = () => showSideLayers(user);
    await user.click(
      within(await mainTree()).getByRole('treeitem', {
        name: 'Main bound text',
      }),
    );
    await user.click(
      within(await sideTree()).getByRole('treeitem', {
        name: 'Side bound text',
      }),
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(getActiveTextEditingContext()?.view.hasFocus()).toBe(true),
    );
    expect(getActiveTextEditingContext()?.fragment).toBe(
      sidePage.sceneGraph.getNode(sideId)!.components.text!.doc,
    );
    await user.keyboard(
      isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
    );
    expect(getActiveTextEditingContext()?.view.state.selection.empty).toBe(
      false,
    );
    await awaitWorkspaceActionsIdle(sideDoc);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = pendingIO
      ? runWorkspaceAction(sideDoc, 'External I/O', () => hold)
      : Promise.resolve();
    try {
      await user.click(
        await screen.findByRole('combobox', { name: 'Font weight' }),
      );
      await user.click(
        await screen.findByRole('option', { name: 'Semi Bold' }),
      );
      if (pendingIO) {
        expect(binding(sidePage, sideId)).toBe('{weight.seed}');
        expect(weight()).toBe(400);
      }
      await user.click(
        within(await mainTree()).getByRole('treeitem', {
          name: 'Main bound text',
        }),
      );
      release();
      await pending;
      await awaitWorkspaceActionsIdle(sideDoc);
      expect(binding(mainPage, mainId)).toBe('{weight.seed}');
      await waitFor(() => expect(binding(sidePage, sideId)).toBeUndefined());
      await waitFor(() => expect(weight()).toBe(600));
      expect(
        within(await mainTree())
          .getByRole('treeitem', { name: 'Main bound text' })
          .getAttribute('aria-selected'),
      ).toBe('true');
      const sideCanvas = [...document.querySelectorAll('canvas')].find(
        (canvas) =>
          canvas !==
          document.querySelector('[data-canvas-view="main-canvas"] canvas'),
      )!;
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.keyboard('{Escape}');
      const undo = async () => {
        await user.keyboard(
          isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
        );
        await awaitWorkspaceActionsIdle(sideDoc);
      };
      if (sideDoc.undo.peekUndoLabel() === 'Exit editing') await undo();
      await undo();
      await waitFor(() => expect(weight()).toBe(400));
      expect(binding(sidePage, sideId)).toBeUndefined();
      expect(sideDoc.undo.peekUndoLabel()).toBe('Unbind token');
      expect(
        sideDoc.undo.undoEntries().at(-1)?.meta.get(SELECTION_KEY),
      ).toMatchObject({
        targets: [{ kind: 'node', nodeId: sideId }],
      });
      await undo();
      await waitFor(() =>
        expect(binding(sidePage, sideId)).toBe('{weight.seed}'),
      );
      expect(binding(mainPage, mainId)).toBe('{weight.seed}');
      await sideTree();
      await waitFor(() =>
        expect(
          within(screen.getByRole('tree', { name: 'Side layers' }))
            .getByRole('treeitem', { name: 'Side bound text' })
            .getAttribute('aria-selected'),
        ).toBe('true'),
      );
    } finally {
      release();
      await pending;
    }
  },
);

it.skipIf(!SPACES_ENABLED)(
  'retains several Side Page views through Main Page navigation, hide, reopen and closing only views',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'durable-side-pages',
    });
    documents.push(doc);
    const first = doc.getPages()[0]!;
    const reference = doc.getPage(doc.addPage('Reference'))!;
    const detail = doc.getPage(doc.addPage('Detail'))!;
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready durable-side-pages');
    for (const name of ['Reference', 'Detail', 'Reference']) {
      await user.pointer({
        keys: '[MouseRight]',
        target: screen
          .getAllByRole('tab', { name })
          .find((tab) => !tab.closest('[aria-label="Side views"]'))!,
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
    }
    const strip = await sideViewMenu(user);
    expect(strip.getAllByRole('button', { name: /^Close / })).toHaveLength(3);
    await selectSideView(user, 'Detail');
    // Main navigation leaves the split with the page it belongs to, and coming
    // back finds every view it held.
    const pageTab = (name: string) =>
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name,
        },
      );
    await user.click(pageTab('Reference'));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await user.click(pageTab(first.name));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(
      (await sideViewMenu(user)).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await user.click(screen.getByRole('button', { name: 'Show side panel' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const restored = await sideViewMenu(user);
    expect(
      restored
        .getByRole('button', { name: 'Detail' })
        .getAttribute('aria-current'),
    ).toBe('page');
    await user.click(restored.getByRole('button', { name: 'Close Detail' }));
    expect(restored.getAllByRole('button', { name: /^Close / })).toHaveLength(
      2,
    );
    for (const close of restored.getAllByRole('button', {
      name: 'Close Reference',
    }))
      await user.click(close);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    expect(screen.queryByRole('button', { name: 'Side views' })).toBeNull();
    expect(doc.getPages().map((page) => page.id)).toEqual([
      first.id,
      reference.id,
      detail.id,
    ]);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'retains the real ProductApp Side view across Main workspace navigation and drains pending edits after closing it',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'product-tabs-main',
    });
    const next = await WorkspaceTesting.open({
      workspaceId: 'product-tabs-next',
    });
    documents.push(main, next);
    const page = main.getPage(main.addPage('Reference'))!;
    const node = createNode('rect');
    node.name = 'Retained shape';
    page.sceneGraph.addNode(node);
    const { catalog } = createFakeWorkspaceCatalog();
    const entries: WorkspaceSummary[] = [main, next].map((doc, index) => ({
      id: doc.id as WorkspaceId,
      name: index === 0 ? 'Main document' : 'Next document',
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      sortKey: doc.id,
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 1,
    }));
    catalog.getWorkspace = async (id) =>
      entries.find((entry) => entry.id === id) ?? null;
    catalog.listWorkspaces = async () => entries;
    catalog.listProjects = async () => [
      {
        id: fakeProjectId,
        teamId: fakeTeamId,
        name: 'Main project',
        sortKey: 'a',
        createdBy: fakeUserId,
        updatedBy: fakeUserId,
        createdAt: 1,
        updatedAt: 1,
        trashedAt: null,
      },
    ];
    vi.spyOn(WorkspaceDoc, 'open').mockImplementation(
      async ({ workspaceId }) => (workspaceId === main.id ? main : next),
    );
    // The I/O boundary stays offline; canonical acquisition, hydration and providers are real.
    class OfflineSocket extends EventTarget {
      readyState = 0;
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    vi.stubGlobal('WebSocket', OfflineSocket);
    const user = userEvent.setup();
    const local = createTestProductServices();
    function RoutedEditor() {
      const doc = useWorkspaceDoc();
      return (
        <DocumentEditor doc={doc}>
          <TopBarWorkspace panelCloseVisible={false} />
        </DocumentEditor>
      );
    }
    window.history.replaceState(null, '', `/editor/${main.id}`);
    const destroy = vi.spyOn(main, 'destroy');
    render(
      <ProductApp
        composition={createTestProductComposition({
          screens: { editor: RoutedEditor },
          services: {
            ...local,
            auth: signedInProductAuth(),
            workspaceCatalog: {
              ...local.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
            workspacePreview: {
              ...local.workspacePreview,
              createRenderer: () => null,
            },
          },
        })}
      />,
    );
    await screen.findByText(`Ready ${main.id}`);
    await user.pointer({
      keys: '[MouseRight]',
      target: within(
        screen.getByRole('tablist', { name: 'Open views' }),
      ).getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Retained shape' },
      ),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '123{Enter}',
    );
    await waitFor(() =>
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
        123,
      ),
    );
    const before = document
      .querySelector('[data-canvas-view]:not([data-canvas-view="main-canvas"])')
      ?.getAttribute('data-canvas-view');
    await user.click(
      await screen.findByRole('button', {
        name: 'Main project / Main document',
      }),
    );
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Next document' }),
    );
    await screen.findByText(`Ready ${next.id}`);
    // Another document's page is on screen now: the split's second canvas
    // leaves the screen, but the view — and the document it holds — stay.
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    expect(destroy).not.toHaveBeenCalled();
    await user.click(
      await screen.findByRole('button', {
        name: 'Main project / Next document',
      }),
    );
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Main document' }),
    );
    await screen.findByText(`Ready ${main.id}`);
    // Returning to the document returns to a page; the split waits in Spaces.
    await user.click(
      within(screen.getByRole('group', { name: 'Spaces' })).getAllByRole(
        'tab',
      )[0]!,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(
      document
        .querySelector(
          '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
        )
        ?.getAttribute('data-canvas-view'),
    ).toBe(before);
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Retained shape' },
      ),
    );
    expect(
      screen.getByRole('textbox', { name: 'Width' }).getAttribute('value'),
    ).toBe('123');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = runWorkspaceAction(main, 'External I/O', () => held);
    try {
      await user.clear(screen.getByRole('textbox', { name: 'Width' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Width' }),
        '234{Enter}',
      );
      await closeActiveSideView(user);
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(1),
      );
      expect(destroy).not.toHaveBeenCalled();
      release();
      await pending;
      await awaitWorkspaceActionsIdle(main);
      await waitFor(() =>
        expect(
          page.sceneGraph.getNode(node.id)?.components.transform.width,
        ).toBe(234),
      );
      // Main still holds this document, so closing its last side view does not.
      expect(destroy).not.toHaveBeenCalled();
    } finally {
      release();
      await pending;
      vi.unstubAllGlobals();
    }
  },
);

it.skipIf(!SPACES_ENABLED)(
  'restores independent camera and validated selection for two retained views of the same Page',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'same-page-retained-tabs',
    });
    documents.push(doc);
    const page = doc.getPage(doc.addPage('Reference'))!;
    const node = createNode('rect');
    node.name = 'Reference shape';
    page.sceneGraph.addNode(node);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready same-page-retained-tabs');
    const open = async () => {
      const tab = screen
        .getAllByRole('tab', { name: 'Reference' })
        .find((value) => !value.closest('[aria-label="Side views"]'))!;
      await user.pointer({ keys: '[MouseRight]', target: tab });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
    };
    await open();
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Reference shape' },
      ),
    );
    await waitFor(() =>
      expect(nativeViewportCalls[1]?.length).toBeGreaterThan(0),
    );
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const firstCamera = nativeViewportCalls[1]!.at(-1)!;
    await open();
    await waitFor(() =>
      expect(nativeViewportCalls[2]?.length).toBeGreaterThan(0),
    );
    expect(nativeViewportCalls[2]!.at(-1)![2]).toBe(1.25);
    await showSideLayers(user);
    expect(
      within(screen.getByRole('tree', { name: 'Side layers' }))
        .getByRole('treeitem', { name: 'Reference shape' })
        .getAttribute('aria-selected'),
    ).toBe('false');
    const tabs = (await sideViewMenu(user)).getAllByRole('button', {
      name: 'Reference',
    });
    await selectSideView(user, tabs[0]!.textContent!, 0);
    await waitFor(() =>
      expect(nativeViewportCalls[3]?.at(-1)).toEqual(firstCamera),
    );
    expect(
      within(screen.getByRole('tree', { name: 'Side layers' }))
        .getByRole('treeitem', { name: 'Reference shape' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await selectSideView(user, tabs[1]!.textContent!, 1);
    // Actual canonical mutation while the first view has no mounted subscriptions.
    await runWorkspaceAction(doc, 'Delete retained selection', () =>
      page.sceneGraph.removeNode(node.id),
    );
    await selectSideView(user, tabs[0]!.textContent!, 0);
    await waitFor(() =>
      expect(nativeViewportCalls[5]?.at(-1)).toEqual(firstCamera),
    );
    expect(
      screen.queryByRole('treeitem', { name: 'Reference shape' }),
    ).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Width' })).toBeNull();
    expect(nativeWork.filter((work) => !work.closed)).toHaveLength(2);
    expect(page.sceneGraph.getRootIds()).toHaveLength(0);
  },
);

it.skipIf(!SPACES_ENABLED).each([false, true])(
  'revalidates a retained Page after deletion and resource replacement with its camera (batched transactions: %s)',
  async (batched) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'retained-page-restore',
    });
    documents.push(doc);
    const page = doc.getPage(doc.addPage('Reference'))!;
    const shape = createNode('rect');
    shape.name = 'Restored shape';
    page.sceneGraph.addNode(shape);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready retained-page-restore');
    const mainTab = () =>
      screen
        .getAllByRole('tab', { name: 'Reference' })
        .find((tab) => !tab.closest('[aria-label="Side views"]'))!;
    await user.pointer({ keys: '[MouseRight]', target: mainTab() });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Restored shape' },
      ),
    );
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const camera = nativeViewportCalls[1]!.at(-1)!;
    const restore = () => {
      const restored = doc.getPage(doc.addPage('Reference', { id: page.id }))!;
      const current = createNode('rect', {
        transform: { width: 246, height: 100 },
      });
      current.id = shape.id;
      current.name = 'Restored shape';
      restored.sceneGraph.addNode(current);
    };
    if (batched) {
      // Production missingUpdates may apply separate canonical transactions before React commits.
      act(() => {
        doc.removePage(page.id);
        restore();
      });
    } else {
      const pages = await manageDocumentPages(user);
      await user.pointer({
        keys: '[MouseRight]',
        target: pages.getByRole('button', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Delete page' }),
      );
      await user.keyboard('{Escape}');
      await screen.findByRole('alert');
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(1),
      );
      await runWorkspaceAction(doc, 'Restore available Page', restore);
    }
    expect(doc.getPage(page.id)).not.toBe(page);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await waitFor(() =>
      expect(nativeViewportCalls.at(-1)?.at(-1)).toEqual(camera),
    );
    if (!batched) {
      await showSideLayers(user);
      await user.click(
        within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
          'treeitem',
          { name: 'Restored shape' },
        ),
      );
    } else {
      await waitFor(() =>
        expect(
          nativeWork.filter((work) => !work.closed).at(-1)?.selection,
        ).toBe(1),
      );
      // Runtime detach uses the existing Main focus fallback. Refocus the tab without reselecting a shape.
      await selectSideView(user, 'Reference');
    }
    // Batched replacement retains the valid selected ID without another row click.
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Width' }).getAttribute('value'),
      ).toBe('246'),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '321{Enter}',
    );
    await waitFor(() =>
      expect(
        doc.getPage(page.id)!.sceneGraph.getNode(shape.id)?.components.transform
          .width,
      ).toBe(321),
    );
    await waitFor(() => {
      const liveSide = nativeScenes.filter(
        (_, index) => index > 0 && !nativeWork[index]!.closed,
      );
      expect(liveSide).toHaveLength(1);
      expect(
        liveSide[0]!.sortedIds().some((id) => liveSide[0]!.get(id)?.w === 321),
      ).toBe(true);
    });
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(
        doc.getPage(page.id)!.sceneGraph.getNode(shape.id)?.components.transform
          .width,
      ).toBe(246),
    );
    expect(doc.getPages()).toHaveLength(2);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'drains pending Properties edits before releasing the last local pooled Side lease',
  async () => {
    const main = await WorkspaceDoc.open({
      workspaceId: `local-main-${crypto.randomUUID()}`,
    });
    const side = await WorkspaceDoc.open({
      workspaceId: `local-side-${crypto.randomUUID()}`,
    });
    documents.push(main, side);
    const page = side.getPages()[0]!;
    const node = createNode('rect');
    node.name = 'Local retained shape';
    page.sceneGraph.addNode(node);
    const { catalog } = createFakeWorkspaceCatalog();
    const entries: WorkspaceSummary[] = [main, side].map((doc, index) => ({
      id: doc.id as WorkspaceId,
      name: index === 0 ? 'Main document' : 'Side document',
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      sortKey: doc.id,
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 1,
    }));
    catalog.getWorkspace = async (id) =>
      entries.find((entry) => entry.id === id) ?? null;
    catalog.listWorkspaces = async () => entries;
    catalog.listProjects = async () => [
      {
        id: fakeProjectId,
        teamId: fakeTeamId,
        name: 'Main project',
        sortKey: 'a',
        createdBy: fakeUserId,
        updatedBy: fakeUserId,
        createdAt: 1,
        updatedAt: 1,
        trashedAt: null,
      },
    ];
    const local = createTestProductServices();
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <WorkspaceCatalogProvider
          service={{
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          }}
        >
          <RouterProvider>
            <DocumentEditor doc={main} canonical={false}>
              <TopBarWorkspace panelCloseVisible={false} />
            </DocumentEditor>
          </RouterProvider>
        </WorkspaceCatalogProvider>
      </QueryClientProvider>,
    );
    await screen.findByText(`Ready ${main.id}`);
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    // The fixture's initial pool lease is released. The actual local content owns the last lease.
    await side.destroy();
    documents.splice(documents.indexOf(side), 1);
    const destroy = vi.spyOn(side, 'destroy');
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Local retained shape' },
      ),
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = runWorkspaceAction(side, 'External I/O', () => held);
    try {
      await user.clear(screen.getByRole('textbox', { name: 'Width' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Width' }),
        '432{Enter}',
      );
      await closeActiveSideView(user);
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(1),
      );
      expect(destroy).not.toHaveBeenCalled();
      release();
      await pending;
      await awaitWorkspaceActionsIdle(side);
      await waitFor(() =>
        expect(
          page.sceneGraph.getNode(node.id)?.components.transform.width,
        ).toBe(432),
      );
      await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
    } finally {
      release();
      await pending;
    }
  },
);

it.skipIf(!SPACES_ENABLED)(
  'adjusts the split with pointer and keyboard without replacing either canvas or document',
  async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'adjustable-split',
    });
    documents.push(doc);
    const page = doc.getPage(doc.addPage('Reference'))!;
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready adjustable-split');
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    const separator = screen.getByRole('separator', {
      name: 'Resize side canvas',
    });
    const initial = Number(separator.getAttribute('aria-valuenow'));
    for (
      let step = 0;
      step < 60 && document.activeElement !== separator;
      step++
    )
      await user.tab();
    expect(document.activeElement).toBe(separator);
    await user.keyboard('{ArrowLeft}');
    expect(Number(separator.getAttribute('aria-valuenow'))).toBe(initial + 8);
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: separator,
        coords: { clientX: 500, clientY: 300 },
      },
      { target: separator, coords: { clientX: 420, clientY: 300 } },
      { keys: '[/MouseLeft]', target: separator },
    ]);
    expect(Number(separator.getAttribute('aria-valuenow'))).toBeCloseTo(
      initial + 88,
    );
    await user.keyboard('{Home}');
    expect(separator.getAttribute('aria-valuenow')).toBe(
      separator.getAttribute('aria-valuemin'),
    );
    await user.keyboard('{End}');
    expect(separator.getAttribute('aria-valuenow')).toBe(
      separator.getAttribute('aria-valuemax'),
    );
    expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
    expect(nativeWork).toHaveLength(2);
    expect(nativeWork.every((work) => !work.closed)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[1]!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(1));
    expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'maximizes Side in the same window and restores its partition, cards, cameras and first edit',
  async () => {
    const reconcile = measuredSplitGeometry();
    const doc = await WorkspaceTesting.open({ workspaceId: 'maximize-split' });
    documents.push(doc);
    const main = doc.getPages()[0]!;
    const side = doc.getPage(doc.addPage('Reference'))!;
    const shape = createNode('rect');
    shape.name = 'Reference shape';
    side.sceneGraph.addNode(shape);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready maximize-split');
    expect(nativeWork).toHaveLength(1);
    expect(nativeWork[0]!.budgets).toEqual([]);
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    const separator = screen.getByRole('separator', {
      name: 'Resize side canvas',
    });
    act(() => separator.focus());
    await user.keyboard('{ArrowLeft}');
    const partition = separator.getAttribute('aria-valuenow');
    reconcile();
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Reference shape' },
      ),
    );
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const camera = nativeViewportCalls[1]!.at(-1)!;
    await user.click(
      screen.getByRole('button', { name: 'Maximize side view' }),
    );
    expect(
      screen.queryByRole('separator', { name: 'Resize side canvas' }),
    ).toBeNull();
    expect(screen.queryByRole('tree', { name: 'Main layers' })).toBeNull();
    expect(screen.getByRole('tree', { name: 'Side layers' })).toBeTruthy();
    expect(
      document
        .querySelector('[data-canvas-view="main-canvas"]')
        ?.closest('[inert]'),
    ).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Restore split' }));
    expect(
      screen
        .getByRole('separator', { name: 'Resize side canvas' })
        .getAttribute('aria-valuenow'),
    ).toBe(partition);
    reconcile();
    expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
    expect(nativeWork).toHaveLength(2);
    expect(nativeViewportCalls[1]!.at(-1)).toEqual(camera);
    expect(
      (await sideViewMenu(user))
        .getByRole('button', { name: 'Reference' })
        .getAttribute('aria-current'),
    ).toBe('page');
    await selectSideView(user, 'Reference');
    const width = screen.getByRole('textbox', { name: 'Width' });
    await user.clear(width);
    await user.type(width, '321{Enter}');
    await waitFor(() =>
      expect(
        side.sceneGraph.getNode(shape.id)?.components.transform?.width,
      ).toBe(321),
    );
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await waitFor(() =>
      expect(
        side.sceneGraph.getNode(shape.id)?.components.transform?.width,
      ).not.toBe(321),
    );
    expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'publishes final split bounds and DPR through rapid reversal, maximize, restore and pending camera work',
  async () => {
    const reconcile = measuredSplitGeometry();
    vi.stubGlobal('devicePixelRatio', 2);
    const doc = await WorkspaceTesting.open({ workspaceId: 'split-geometry' });
    documents.push(doc);
    const main = doc.getPages()[0]!;
    const side = doc.getPage(doc.addPage('Reference'))!;
    for (const page of [main, side])
      for (let index = 0; index < 100; index++) {
        const node = createNode('rect', {
          transform: {
            x: index * 100,
            y: 200,
            width: 80,
            height: 60,
            rotation: 0,
          },
        });
        node.name = `${page === main ? 'Main' : 'Reference'} shape ${index}`;
        page.sceneGraph.addNode(node);
      }
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} geometry />);
    await screen.findByText('Ready split-geometry');
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'Reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() => expect(nativeWork).toHaveLength(2));
    reconcile();
    expect(nativeWork[0]!.rects.at(-1)).toMatchObject({
      x: 0,
      y: 0,
      width: 1024,
      height: 768,
      dpr: 2,
    });
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: 612,
      y: 24,
      width: 294,
      height: 588,
      dpr: 2,
    });
    expect(nativeWork[1]!.sizes.at(-1)).toEqual([588, 1176]);
    const canvases = [...document.querySelectorAll('canvas')];
    const deltas = nativeWork.map((work) => work.deltas);
    const separator = screen.getByRole('separator', {
      name: 'Resize side canvas',
    });
    expect(separator.getAttribute('aria-controls')).toBe('side-canvas-pane');
    await user.pointer({
      keys: '[MouseLeft>]',
      target: separator,
      coords: { clientX: 612, clientY: 300 },
    });
    for (const x of [112, 812, 212, 712, 412, 512, 412, 512, 612, 562]) {
      await user.pointer({
        target: separator,
        coords: { clientX: x, clientY: 300 },
      });
      reconcile();
    }
    await user.pointer({ keys: '[/MouseLeft]', target: separator });
    reconcile();
    expect(Number(separator.getAttribute('aria-valuenow'))).toBeCloseTo(344);
    expect(nativeWork[0]!.rects.at(-1)).toMatchObject({ width: 1024, dpr: 2 });
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: 562,
      width: 344,
      height: 588,
      dpr: 2,
    });
    expect(nativeWork[1]!.sizes.at(-1)).toEqual([688, 1176]);
    await user.pointer({
      keys: '[MouseMiddle>]',
      target: canvases[1]!,
      coords: { clientX: 700, clientY: 300 },
    });
    await user.pointer({
      target: canvases[1]!,
      coords: { clientX: 710, clientY: 320 },
    });
    await user.pointer({ keys: '[/MouseMiddle]', target: canvases[1]! });
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const camera = nativeViewportCalls[1]!.at(-1)!;
    await user.click(
      screen.getByRole('button', { name: 'Maximize side view' }),
    );
    reconcile();
    // Native output geometry requires a positive rect. Visibility owns suppression.
    expect(nativeWork[0]!.rects.at(-1)).toMatchObject({ width: 1024 });
    expect(nativeWork[0]!.active.at(-1)).toBe(false);
    expect(nativeWork[1]!.active.at(-1)).toBe(true);
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: 18,
      y: 24,
      width: 888,
      height: 588,
      dpr: 2,
    });
    expect(nativeWork[1]!.sizes.at(-1)).toEqual([1776, 1176]);
    await user.click(screen.getByRole('button', { name: 'Restore split' }));
    reconcile();
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: 562,
      width: 344,
      dpr: 2,
    });
    expect(nativeWork[0]!.active.at(-1)).toBe(true);
    const restoredViewport = nativeViewportCalls[1]!.at(-1)!;
    // Returning through a different viewport width adds only floating-point
    // roundoff to X; keep all other camera/output fields exactly unchanged.
    expect(restoredViewport[0]).toBeCloseTo(camera[0]!, 13);
    expect(restoredViewport.slice(1)).toEqual(camera.slice(1));
    expect(nativeWork.map((work) => work.deltas)).toEqual(deltas);
    expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      100, 100,
    ]);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[1]!,
      coords: { clientX: 700, clientY: 400 },
    });
    await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(101));
    expect(main.sceneGraph.getRootIds()).toHaveLength(100);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'explains Main-only Tokens during Side maximize and authors only Main after the public restore action',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'max-tokens-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'max-tokens-side',
    });
    documents.push(main, side);
    for (const [doc, name] of [
      [main, 'Main tokens'],
      [side, 'Side tokens'],
    ] as const)
      addTestSet(doc.tokenStore, {
        id: 'core',
        name,
        tokens: {
          'space.seed': {
            name: 'space.seed',
            type: 'spacing',
            value: { type: 'spacing', source: '8' },
          },
        },
      });
    renderWorkspacePair(main, side, { children: <WorkSpaceTokens /> });
    const user = userEvent.setup();
    await screen.findByText('Ready max-tokens-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(screen.getByRole('button', { name: 'Add token' })).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Maximize side view' }),
    );
    expect(screen.getByRole('status').textContent).toContain(
      'Tokens belong to Main. Restore the split to edit tokens.',
    );
    expect(screen.queryByRole('button', { name: 'Add token' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Restore split for Main Tokens' }),
    );
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.type(within(dialog).getByLabelText('Name'), 'space.main');
    await user.type(within(dialog).getByLabelText('Value'), '24');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(main.tokenStore.getTokenAtPath('core', 'space.main').kind).toBe(
        'Found',
      ),
    );
    expect(side.tokenStore.getTokenAtPath('core', 'space.main').kind).not.toBe(
      'Found',
    );
  },
);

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
it.skipIf(!SPACES_ENABLED)(
  'restores actual ProductApp cards, active canvas, split partition and camera in a new product lifetime',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `restart-main-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const page = doc.getPage(doc.addPage('Restart reference'))!;
    const node = createNode('rect');
    node.name = 'Current canonical shape';
    page.sceneGraph.addNode(node);
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc]);
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'Restart reference' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open in split' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const separator = screen.getByRole('separator', {
      name: 'Resize side canvas',
    });
    act(() => separator.focus());
    await user.keyboard('{ArrowLeft}');
    const partition = separator.getAttribute('aria-valuenow');
    await user.click(document.querySelectorAll('canvas')[0]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[0]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const mainCamera = nativeViewportCalls[0]!.at(-1)!.slice(0, 3);
    await user.click(document.querySelectorAll('canvas')[1]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const camera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
    const viewId = document
      .querySelector(
        '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
      )!
      .getAttribute('data-canvas-view');
    first.unmount();
    await doc.destroy();
    documents.splice(documents.indexOf(doc), 1);
    await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
    __resetForMeasurement();
    nativeViewportCalls.length = 0;
    // Destroy every lease and reopen from the real durable document store, as a fresh process would.
    const restarted = await WorkspaceDoc.open({ workspaceId: doc.id });
    documents.push(restarted);
    expect(restarted).not.toBe(doc);
    const currentPage = restarted.getPage(page.id)!;
    expect(currentPage.sceneGraph.getNode(node.id)).toBeTruthy();
    // A reload must resolve the CURRENT canonical Page, never a persisted content snapshot.
    currentPage.sceneGraph.updateNode(node.id, {
      name: 'Updated while the editor was closed',
    });
    render(persistedProduct([restarted]));
    await screen.findByText(`Ready ${doc.id}`);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(
      screen
        .getByRole('separator', { name: 'Resize side canvas' })
        .getAttribute('aria-valuenow'),
    ).toBe(partition);
    expect(
      document
        .querySelector(
          '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
        )!
        .getAttribute('data-canvas-view'),
    ).toBe(viewId);
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)!.slice(0, 3)).toEqual(camera),
    );
    await waitFor(() =>
      expect(nativeViewportCalls[0]!.at(-1)!.slice(0, 3)).toEqual(mainCamera),
    );
    await showSideLayers(user);
    expect(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Updated while the editor was closed' },
      ),
    ).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED).each(['maximized', 'hidden', 'closed'] as const)(
  'restores %s organization after a StrictMode product restart without changing Main Tokens ownership',
  async (organization) => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `restart-${organization}-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    doc.addPage('Reference');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = <StrictMode>{persistedProduct([doc])}</StrictMode>;
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Reference');
    const action =
      organization === 'maximized'
        ? 'Maximize side view'
        : organization === 'hidden'
          ? 'Hide side panel'
          : null;
    if (action) await user.click(screen.getByRole('button', { name: action }));
    else await closeActiveSideView(user);
    const [current] = await reopenProductDocuments(first, [doc]);
    render(<StrictMode>{persistedProduct([current!])}</StrictMode>);
    await screen.findByText(`Ready ${doc.id}`);
    if (organization === 'maximized') {
      await screen.findByRole('button', { name: 'Restore split' });
      expect(
        screen.queryByRole('separator', { name: 'Resize side canvas' }),
      ).toBeNull();
      expect(
        document
          .querySelector('[data-canvas-view="main-canvas"]')
          ?.closest('[inert]'),
      ).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Restore split' }));
      await screen.findByRole('separator', { name: 'Resize side canvas' });
    } else if (organization === 'hidden') {
      await screen.findByRole('button', { name: 'Show side panel' });
      expect(document.querySelectorAll('canvas')).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: 'Show side panel' }));
      await screen.findByRole('button', { name: 'Side views' });
    } else {
      expect(screen.queryByRole('button', { name: 'Side views' })).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Show side panel' }),
      ).toBeNull();
    }
    expect(current!.getPages()).toHaveLength(2);
  },
);

it.skipIf(!SPACES_ENABLED)(
  'restores ordered cards with their active view and separate same-Page cameras',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `restart-two-cameras-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    doc.addPage('Reference');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc]);
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Reference');
    await user.click(document.querySelectorAll('canvas')[1]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const firstCamera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
    await openRestartPage(user, 'Reference');
    await user.click(document.querySelectorAll('canvas')[1]!);
    await user.keyboard('++');
    await waitFor(() =>
      expect(nativeViewportCalls[2]!.at(-1)![2]).toBeGreaterThan(2),
    );
    const secondCamera = nativeViewportCalls[2]!.at(-1)!.slice(0, 3);
    const [current] = await reopenProductDocuments(first, [doc]);
    nativeViewportCalls.length = 0;
    render(persistedProduct([current!]));
    await screen.findByText(`Ready ${doc.id}`);
    const tabs = (await sideViewMenu(user)).getAllByRole('button', {
      name: 'Reference',
    });
    expect(tabs).toHaveLength(2);
    expect(tabs.map((tab) => tab.getAttribute('aria-current'))).toEqual([
      null,
      'page',
    ]);
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)!.slice(0, 3)).toEqual(secondCamera),
    );
    await selectSideView(user, tabs[0]!.textContent!, 0);
    await waitFor(() =>
      expect(nativeViewportCalls[2]!.at(-1)!.slice(0, 3)).toEqual(firstCamera),
    );
  },
);

it.skipIf(!SPACES_ENABLED).each([
  { accessibility: false, strict: false },
  { accessibility: true, strict: false },
  { accessibility: true, strict: true },
])(
  'returns from the real dashboard to the retained cards and current Main Page with its camera (accessibility: $accessibility; StrictMode: $strict)',
  async ({ accessibility, strict }) => {
    // Keyboard zoom anchors on the visible canvas, so the panes need a size.
    const reconcile = measuredSplitGeometry();
    useCanvasAccessibilityStore.getState().setEnabled(accessibility);
    const doc = await WorkspaceDoc.open({
      workspaceId: `dashboard-restore-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const firstPage = doc.getPages()[0]!;
    const pageId = doc.addPage('Reference');
    const reference = doc.getPage(pageId)!;
    const node = createNode('rect');
    node.name = 'Retained Reference shape';
    reference.sceneGraph.addNode(node);
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const renderer = platform.getClientHost().renderer;
    if (renderer.kind !== 'native')
      throw new Error('Native host fixture required');
    const createHost = vi.spyOn(renderer, 'createHost');
    const currentMainViewport = () => {
      const owner = createHost.mock.calls.findLastIndex(
        ([options], index) =>
          options.outputId === 'main-canvas' && !nativeWork[index]!.closed,
      );
      return nativeViewportCalls[owner]!.at(-1)!;
    };
    const product = persistedProduct([doc]);
    const mounted = render(
      strict ? <StrictMode>{product}</StrictMode> : product,
    );
    try {
      await screen.findByText(`Ready ${doc.id}`);
      // Main goes to Reference first, so the split — which belongs to the
      // page it is made on — is Reference's, with that Page in both canvases.
      await user.click(
        within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
          'tab',
          {
            name: 'Reference',
          },
        ),
      );
      await openRestartPage(user, 'Reference');
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
      reconcile();
      await user.click(document.querySelectorAll('canvas')[0]!);
      await user.keyboard('+');
      await waitFor(() =>
        expect(currentMainViewport()[2]).toBeGreaterThan(1.25),
      );
      const camera = currentMainViewport().slice(0, 3);
      const previousHosts = [...nativeWork];
      await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
      const returnLink = await screen.findByRole('link', {
        name: /Open Main document/,
      });
      await waitFor(() =>
        expect(previousHosts.every((host) => host.closed)).toBe(true),
      );
      expect(
        document.querySelector('[data-canvas-accessibility-root]'),
      ).toBeNull();
      await user.click(returnLink);
      await screen.findByText(`Ready ${doc.id}`);
      await screen.findByRole('button', { name: 'Side views' });
      // Main is back on Reference with its split on screen, so the split's
      // page tab is selected.
      expect(
        within(screen.getByRole('tablist', { name: 'Open views' }))
          .getByRole('tab', { name: 'Reference' })
          .getAttribute('aria-selected'),
      ).toBe('true');
      await waitFor(() =>
        expect(currentMainViewport().slice(0, 3)).toEqual(camera),
      );
      expect(doc.getPage(pageId)).toBeTruthy();
      if (accessibility) {
        await waitFor(() =>
          expect(
            document.querySelectorAll(`[data-node-id="${node.id}"]`),
          ).toHaveLength(2),
        );
        // Leaving the split's page takes both mirrors of the shape off screen;
        // coming back observes the current Page in both, not a stale one.
        const pageTab = (name: string) =>
          within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
            'tab',
            { name },
          );
        await user.click(pageTab(firstPage.name));
        await waitFor(() =>
          expect(
            document.querySelectorAll(`[data-node-id="${node.id}"]`),
          ).toHaveLength(0),
        );
        act(() =>
          reference.sceneGraph.updateNode(node.id, {
            name: 'Current Reference shape',
          }),
        );
        await user.click(pageTab('Reference'));
        await waitFor(() => {
          const mirrors = document.querySelectorAll(
            `[data-node-id="${node.id}"]`,
          );
          expect(mirrors).toHaveLength(2);
          for (const mirror of mirrors)
            expect(mirror.getAttribute('aria-label')).toBe(
              'Current Reference shape',
            );
        });
      }
      const sideHost = nativeWork.at(-1)!;
      await closeActiveSideView(user);
      await waitFor(() => {
        expect(document.querySelectorAll('canvas')).toHaveLength(1);
        expect(sideHost.closed).toBe(true);
      });
      await openRestartPage(user, 'Reference');
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
      // Main is on Reference too, so the shape is mirrored in both canvases.
      if (accessibility)
        await waitFor(() =>
          expect(
            document.querySelectorAll(`[data-node-id="${node.id}"]`),
          ).toHaveLength(2),
        );
    } finally {
      mounted.unmount();
      useCanvasAccessibilityStore.getState().setEnabled(false);
    }
  },
);

// The same round-trip without a split, so Main's own page and camera stay
// covered while Spaces are off.
it.skipIf(SPACES_ENABLED).each([
  { accessibility: false, strict: false },
  { accessibility: true, strict: false },
  { accessibility: true, strict: true },
])(
  'returns from the real dashboard to the current Main Page with its camera (accessibility: $accessibility; StrictMode: $strict)',
  async ({ accessibility, strict }) => {
    const reconcile = measuredSplitGeometry();
    useCanvasAccessibilityStore.getState().setEnabled(accessibility);
    const doc = await WorkspaceDoc.open({
      workspaceId: `dashboard-main-${crypto.randomUUID()}`,
    });
    const firstPage = doc.getPages()[0]!;
    const pageId = doc.addPage('Reference');
    const node = createNode('rect');
    node.name = 'Retained Reference shape';
    doc.getPage(pageId)!.sceneGraph.addNode(node);
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const renderer = platform.getClientHost().renderer;
    if (renderer.kind !== 'native')
      throw new Error('Native host fixture required');
    const createHost = vi.spyOn(renderer, 'createHost');
    const currentMainViewport = () => {
      const owner = createHost.mock.calls.findLastIndex(
        ([options], index) =>
          options.outputId === 'main-canvas' && !nativeWork[index]!.closed,
      );
      return nativeViewportCalls[owner]!.at(-1)!;
    };
    const pageTab = (name: string) =>
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        { name },
      );
    const product = persistedProduct([doc]);
    const mounted = render(
      strict ? <StrictMode>{product}</StrictMode> : product,
    );
    try {
      await screen.findByText(`Ready ${doc.id}`);
      // Only the product holds the document now, as in the app: leaving for
      // the dashboard may release it, and returning opens it again.
      await doc.destroy();
      await user.click(pageTab('Reference'));
      reconcile();
      expect(document.querySelectorAll('canvas')).toHaveLength(1);
      await user.click(document.querySelector('canvas')!);
      const initialScale = currentMainViewport()[2]!;
      await user.keyboard('+');
      await waitFor(() =>
        expect(currentMainViewport()[2]).toBeGreaterThan(initialScale),
      );
      const camera = currentMainViewport().slice(0, 3);
      const previousHosts = [...nativeWork];
      await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
      const returnLink = await screen.findByRole('link', {
        name: /Open Main document/,
      });
      await waitFor(() =>
        expect(previousHosts.every((host) => host.closed)).toBe(true),
      );
      expect(
        document.querySelector('[data-canvas-accessibility-root]'),
      ).toBeNull();
      await user.click(returnLink);
      await screen.findByText(`Ready ${doc.id}`);
      expect(pageTab('Reference').getAttribute('aria-selected')).toBe('true');
      expect(document.querySelectorAll('canvas')).toHaveLength(1);
      await waitFor(() =>
        expect(currentMainViewport().slice(0, 3)).toEqual(camera),
      );
      if (accessibility) {
        await waitFor(() =>
          expect(
            document.querySelectorAll(`[data-node-id="${node.id}"]`),
          ).toHaveLength(1),
        );
        // Leaving the page takes the shape off screen; coming back observes
        // the current Page, not a stale one.
        await user.click(pageTab(firstPage.name));
        await waitFor(() =>
          expect(
            document.querySelectorAll(`[data-node-id="${node.id}"]`),
          ).toHaveLength(0),
        );
        const current = mainCanvasSession.read()!.session.document;
        act(() =>
          current.getPage(pageId)!.sceneGraph.updateNode(node.id, {
            name: 'Current Reference shape',
          }),
        );
        await user.click(pageTab('Reference'));
        await waitFor(() => {
          const mirrors = document.querySelectorAll(
            `[data-node-id="${node.id}"]`,
          );
          expect(mirrors).toHaveLength(1);
          expect(mirrors[0]!.getAttribute('aria-label')).toBe(
            'Current Reference shape',
          );
        });
      }
    } finally {
      mounted.unmount();
      useCanvasAccessibilityStore.getState().setEnabled(false);
    }
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps a deleted restored Page unavailable instead of resurrecting its content or binding another Page',
  async () => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `deleted-restore-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const pageId = doc.addPage('Deleted reference');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc]);
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Deleted reference');
    const [current] = await reopenProductDocuments(first, [doc]);
    current!.removePage(pageId);
    render(persistedProduct([current!]));
    await screen.findByText(`Ready ${doc.id}`);
    await screen.findByText('This workspace has no available Page.');
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(
      (await sideViewMenu(user)).getByRole('button', {
        name: 'Deleted reference',
      }),
    ).toBeTruthy();
    expect(current!.getPage(pageId)).toBeUndefined();
  },
);

it.skipIf(!SPACES_ENABLED).each([
  ['revoked', "You don't have access to this workspace."],
  ['failed', 'Could not load this workspace from the server.'],
] as const)(
  'restores an unavailable workspace (%s) through existing authority rules while Main stays editable',
  async (connectivity, message) => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'restored-authorized-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'restored-unauthorized-side',
      onFreshDocument: async () => 'await-authority',
    });
    documents.push(main, side);
    createEditorSpaceStorage('restored-reader').write({
      version: 1,
      panes: [
        {
          id: 'side',
          activeViewId: 'saved-view',
          hidden: false,
          tabs: [
            {
              descriptor: {
                viewId: 'saved-view',
                paneId: 'side',
                resource: {
                  kind: 'canvas',
                  key: side.id,
                  workspaceId: side.id,
                },
              },
              title: 'Access changed',
              viewState: null,
            },
          ],
        },
      ],
      layout: { shares: { main: 2 / 3, side: 1 / 3 }, maximizedPaneId: null },
      mainViews: [],
    });
    const user = userEvent.setup();
    render(
      <RouterProvider>
        <WorkspaceRealtimeScope
          configuration={{
            endpoint: 'wss://crystal.test/realtime/workspace',
            webSocketProtocols: ['crystal-workspace-v2'],
            openDocument: async () => side,
            createClient: ({ head }) => ({
              start: async () => {
                head.setConnectivity(connectivity);
              },
              dispose: async () => {},
              retryConnection: async () => {},
            }),
          }}
        >
          <EditorSpaceProvider
            persistence={{
              ownerId: 'restored-reader',
              content: {
                canvas: (tab) =>
                  restoreWorkspaceCanvasContent(tab, (request) => (
                    <WorkspaceCanvas request={request} />
                  )),
              },
            }}
          >
            <DocumentEditor doc={main} />
          </EditorSpaceProvider>
        </WorkspaceRealtimeScope>
      </RouterProvider>,
    );
    await screen.findByText(`Ready ${main.id}`);
    await screen.findByText(message);
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(side.isAwaitingAuthority()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: document.querySelector('canvas')!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
  },
);

// A layout stored while Spaces were on still names a side pane; with Spaces
// off it must neither open that workspace nor stop Main.
it.skipIf(SPACES_ENABLED)(
  'ignores a stored side pane while Spaces are off and keeps Main editable',
  async () => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'stored-side-main',
    });
    documents.push(main);
    createEditorSpaceStorage('stored-side-reader').write({
      version: 1,
      panes: [
        {
          id: 'side',
          activeViewId: 'saved-view',
          hidden: false,
          tabs: [
            {
              descriptor: {
                viewId: 'saved-view',
                paneId: 'side',
                resource: {
                  kind: 'canvas',
                  key: 'stored-side-other',
                  workspaceId: 'stored-side-other',
                },
              },
              title: 'Stored side view',
              viewState: null,
            },
          ],
        },
      ],
      layout: { shares: { main: 2 / 3, side: 1 / 3 }, maximizedPaneId: null },
      mainViews: [],
    });
    const openDocument = vi.fn(async () => {
      throw new Error('A side workspace must not be opened');
    });
    const createClient = vi.fn(() => ({
      start: async () => {},
      dispose: async () => {},
      retryConnection: async () => {},
    }));
    const user = userEvent.setup();
    render(
      <RouterProvider>
        <WorkspaceRealtimeScope
          configuration={{
            endpoint: 'wss://crystal.test/realtime/workspace',
            webSocketProtocols: ['crystal-workspace-v2'],
            openDocument,
            createClient,
          }}
        >
          <EditorSpaceProvider
            persistence={{
              ownerId: 'stored-side-reader',
              content: {
                canvas: (tab) =>
                  restoreWorkspaceCanvasContent(tab, (request) => (
                    <WorkspaceCanvas request={request} />
                  )),
              },
            }}
          >
            <DocumentEditor doc={main} />
          </EditorSpaceProvider>
        </WorkspaceRealtimeScope>
      </RouterProvider>,
    );
    await screen.findByText(`Ready ${main.id}`);
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(
      screen.queryByRole('region', { name: 'Side canvas pane' }),
    ).toBeNull();
    expect(screen.queryByText('Stored side view')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: document.querySelector('canvas')!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    expect(openDocument).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  },
);

it.skipIf(!SPACES_ENABLED).each(['workspace', 'page'] as const)(
  'rejects a saved %s identity mismatch even when canonical Page and selection IDs collide',
  async (mismatch) => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `identity-main-${crypto.randomUUID()}`,
    });
    const foreign = await WorkspaceDoc.open({
      workspaceId: `identity-foreign-${crypto.randomUUID()}`,
    });
    documents.push(doc, foreign);
    const page = doc.getPage(
      doc.addPage('Reference', { id: 'colliding-page' }),
    )!;
    const otherPage = doc.getPage(doc.addPage('Other Page'))!;
    const foreignPage = foreign.getPage(
      foreign.addPage('Foreign Page', { id: page.id }),
    )!;
    const node = createNode('rect');
    node.name = 'Protected canonical shape';
    page.sceneGraph.addNode(node);
    otherPage.sceneGraph.addNode({ ...createNode('rect'), id: node.id });
    foreignPage.sceneGraph.addNode({ ...createNode('rect'), id: node.id });
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc, foreign]);
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Reference');
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: node.name },
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
    const [current, currentForeign] = await reopenProductDocuments(first, [
      doc,
      foreign,
    ]);
    const storage = createEditorSpaceStorage('test-user');
    const saved = storage.read();
    if (!saved) throw new Error('The public restart checkpoint must exist');
    const wrongSnapshot = {
      workspaceId: mismatch === 'workspace' ? foreign.id : doc.id,
      pageId: mismatch === 'workspace' ? page.id : otherPage.id,
      camera: { x: 300, y: 400, scale: 6 },
      selection: {
        targets: [{ kind: 'node', nodeId: node.id }],
        primaryKey: JSON.stringify(['node', node.id]),
      },
    };
    storage.write({
      ...saved,
      panes: saved.panes.map((pane) => ({
        ...pane,
        tabs: pane.tabs.map((tab) => ({
          ...tab,
          viewState: { pageId: page.id, snapshot: wrongSnapshot },
        })),
      })),
    });
    render(persistedProduct([current!, currentForeign!]));
    await screen.findByText(`Ready ${doc.id}`);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    // Focus through the card without hit-testing a rectangle at the canvas origin.
    await selectSideView(user, 'Reference');
    expect(screen.queryByRole('textbox', { name: 'Width' })).toBeNull();
    await user.keyboard('{Delete}');
    expect(current!.getPage(page.id)!.sceneGraph.getNode(node.id)).toBeTruthy();
    expect(
      current!.getPage(otherPage.id)!.sceneGraph.getNode(node.id),
    ).toBeTruthy();
    expect(
      currentForeign!.getPage(foreignPage.id)!.sceneGraph.getNode(node.id),
    ).toBeTruthy();
  },
);

it.skipIf(!SPACES_ENABLED)(
  'removes Side baseline layout with its live metrics after the unrelated Main host fails',
  async () => {
    const main = await WorkspaceTesting.open({ workspaceId: 'baseline-main' });
    const side = await WorkspaceTesting.open({ workspaceId: 'baseline-side' });
    documents.push(main, side);
    const mainPage = main.getPages()[0]!;
    const page = side.getPages()[0]!;
    const mainNode = createNode('rect');
    mainPage.sceneGraph.addNode(mainNode);
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'baseline' },
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    frame.name = 'Side baseline row';
    const small = createNode(
      'text',
      { transform: { x: 0, y: 0, width: 20, height: 12, rotation: 0 } },
      {
        content: { textContent: 'Small baseline' },
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 12,
        },
      },
    );
    const large = createNode(
      'text',
      { transform: { x: 0, y: 0, width: 20, height: 24, rotation: 0 } },
      {
        content: { textContent: 'Large baseline' },
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 24,
        },
      },
    );
    small.components.text!.autoResize = 'fixed';
    large.components.text!.autoResize = 'fixed';
    page.sceneGraph.addNode(frame);
    page.sceneGraph.addNode(small, frame.id);
    page.sceneGraph.addNode(large, frame.id);
    const requests: number[] = [];
    fixture.textMetrics = (owner) => (document, _width, _height, revision) => {
      requests.push(owner);
      const content = new TextDecoder().decode(document);
      const isSmall = content.includes('Small baseline');
      const bytes = new Uint8Array(28);
      const view = new DataView(bytes.buffer);
      view.setUint32(0, 1, true);
      view.setUint32(4, revision, true);
      view.setFloat32(8, 20, true);
      view.setFloat32(12, isSmall ? 12 : 24, true);
      view.setUint32(16, 1, true);
      view.setFloat32(20, isSmall ? 12 : 24, true);
      view.setFloat32(
        24,
        owner === 1 ? (isSmall ? 3 : 19) : isSmall ? 8 : 20,
        true,
      );
      return bytes;
    };
    const user = userEvent.setup();
    renderWorkspacePair(main, side);
    await screen.findByText('Ready baseline-main');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const sideViewId = document
      .querySelector(
        '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
      )!
      .getAttribute('data-canvas-view')!;
    const session = mainCanvasSession
      .read()!
      .space.getView(sideViewId)
      ?.canvasSession?.();
    if (!session)
      throw new Error('The Side layout requires its captured canvas session');
    await waitFor(() =>
      expect(
        session.getLocalScene()?.getEffectiveNode(small.id)?.components
          .transform.y,
      ).toBe(16),
    );
    // Raw fixture seeding has no authored geometry publication receipt: its
    // measured layout stays private until an admitted command materializes it.
    expect(page.sceneGraph.getNode(small.id)!.components.transform.y).toBe(0);
    const before = [small.id, large.id].map((id) => ({
      ...session.getLocalScene()!.getEffectiveNode(id)!.components.transform,
    }));
    await act(async () =>
      main.atomic('Main edit before host death', () =>
        mainPage.sceneGraph.updateComponent(mainNode.id, 'transform', { x: 4 }),
      ),
    );
    act(() => fixture.hostDeaths[0]!('fixture transport disconnected'));
    await waitFor(() => expect(nativeWork[0]!.closed).toBe(true));
    expect(nativeWork[1]!.closed).toBe(false);
    const afterMainDeath = requests.length;
    await act(async () =>
      side.atomic('Refresh Side text after Main host death', () => {
        page.sceneGraph.updateComponent(small.id, 'text', {
          doc: buildTextDocFragment([
            {
              runs: [
                {
                  text: 'Small baseline refreshed',
                  marks: [{ type: 'fontSize', attrs: { value: 12 } }],
                },
              ],
            },
          ]),
        });
      }),
    );
    await waitFor(() =>
      expect(requests.length).toBeGreaterThan(afterMainDeath),
    );
    expect(requests.slice(afterMainDeath)).toContain(1);
    expect(requests.slice(afterMainDeath).every((owner) => owner === 1)).toBe(
      true,
    );
    await waitFor(() =>
      expect(
        session.getLocalScene()?.getEffectiveNode(small.id)?.components
          .transform.y,
      ).toBe(16),
    );
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Side baseline row' },
      ),
    );
    const authoredBefore = [small.id, large.id].map((id) => ({
      ...page.sceneGraph.getNode(id)!.components.transform,
    }));
    await user.click(screen.getByRole('button', { name: 'No layout' }));
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode(frame.id)!.components.children!.flexLayout,
      ).toBeUndefined(),
    );
    expect(
      [small.id, large.id].map(
        (id) => page.sceneGraph.getNode(id)!.components.transform,
      ),
    ).toEqual(before);
    expect(requests.slice(afterMainDeath).every((owner) => owner === 1)).toBe(
      true,
    );
    const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
      side.captureSnapshot(),
    );
    documents.push(reopened);
    expect(
      [small.id, large.id].map(
        (id) =>
          reopened.getPages()[0]!.sceneGraph.getNode(id)!.components.transform,
      ),
    ).toEqual(before);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode(frame.id)!.components.children!.flexLayout,
      ).toMatchObject({ alignment: { vertical: 'baseline' } }),
    );
    expect(
      [small.id, large.id].map(
        (id) => page.sceneGraph.getNode(id)!.components.transform,
      ),
    ).toEqual(authoredBefore);
    await waitFor(() =>
      expect(
        [small.id, large.id].map(
          (id) =>
            session.getLocalScene()!.getEffectiveNode(id)!.components.transform,
        ),
      ).toEqual(before),
    );
    expect(
      mainPage.sceneGraph.getNode(mainNode.id)!.components.transform.x,
    ).toBe(4);
  },
);
