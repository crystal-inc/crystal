import '../../../../packages/client/product/__tests__/features/onboarding/_existingAccountRpc';
import { useEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import type { NativeRenderCoreHost } from '@/platform';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '@repo/workspace';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { applyDeltaV2ToPool } from '../../../../packages/renderer/__tests__/render-core/delta/_deltaDecodeV2';
import '../../../../packages/client/product/__tests__/_setup/canvasTextMeasurement';
import '../../../../packages/client/product/__tests__/_setup/clientHost';
import '../../../../packages/client/product/__tests__/_setup/elementBox';
import '../../../../packages/client/product/__tests__/_setup/localStorage';
import '../../../../packages/client/product/__tests__/_setup/pointerEvents';
import '../../../../packages/client/product/__tests__/_setup/resizeObserver';
import '../../../../packages/client/product/__tests__/_setup/testingLibrary';

import {
  DocumentEditor,
  documents,
  fixture,
  measuredSplitGeometry,
  nativeBoundary,
  nativeScenes,
  nativeViewportCalls,
  nativeWork,
  setupProductCanvasHarness,
  showSideLayers,
  closeActiveSideView,
  persistedProduct,
  type ProductCanvasHostFactory,
} from '../../../../packages/client/product/__tests__/editor/core/workspace/_productCanvasHarness';
import { FRAME_RECORD } from '../../src/host/render-core/nativeFrameCodec';
import { createTauriRenderCoreHost } from '../../src/host/tauriRenderCoreHost';
import { inertTextMeasurement } from './_inertTextMeasurement';

// Exercise the opt-in split transport paths while the shipped UI stays gated.
vi.mock(
  import('@/features/editor/core/editor-tabs/spacesEnabled'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    SPACES_ENABLED: true,
  }),
);

const createHost: ProductCanvasHostFactory = ({
  work,
  scene,
  viewports,
  resourceSnapshot,
  setResourceTarget,
}) => {
  let canvasActivation = 0;
  const outputId =
    nativeWork.indexOf(work) === 0
      ? 'main-canvas'
      : `native-test-output-${nativeWork.indexOf(work)}`;
  const host = createTauriRenderCoreHost({
    outputId,
    textMeasurement: inertTextMeasurement(),
    invoke: async (command, args) => {
      nativeBoundary.push({
        owner: nativeWork.indexOf(work),
        command,
        args,
      });
      if (
        fixture.useProductionResourceBudget &&
        [
          'claim_canvas_resource_budget',
          'read_canvas_resource_budget',
          'set_canvas_resource_budget',
          'discard_canvas_derived_resources',
        ].includes(command)
      ) {
        if (command === 'set_canvas_resource_budget') {
          const intent = args as {
            revision: number;
            targetBytes: number;
          };
          setResourceTarget(intent.revision, intent.targetBytes);
          work.budgets.push(intent.targetBytes);
          if (fixture.pendingQuotaReply) {
            const pending = fixture.pendingQuotaReply;
            fixture.pendingQuotaReply = null;
            pending.entered(nativeWork.indexOf(work));
            await pending.reply;
          }
        }
        if (command === 'discard_canvas_derived_resources') work.discards++;
        return resourceSnapshot();
      }
      if (command === 'resize_surface') {
        const dimensions = args as { width: number; height: number };
        work.sizes.push([dimensions.width, dimensions.height]);
        return 0;
      } else if (command === 'set_canvas_output_rect') {
        const { rect } = args as {
          rect: (typeof work.rects)[number];
        };
        if (rect.width <= 0 || rect.height <= 0)
          throw new Error('invalid canvas output geometry');
        work.rects.push(rect);
      } else if (command === 'set_canvas_active') {
        const active = (args as { active: boolean }).active;
        work.active.push(active);
        return active
          ? nativeWork.indexOf(work) === 0
            ? String(++canvasActivation)
            : `${nativeWork.indexOf(work)}:${++canvasActivation}`
          : null;
      } else if (command === 'frame_commit') {
        const bytes = args as Uint8Array;
        const data = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        );
        let offset = 12;
        for (let index = 0; index < data.getUint16(6, true); index++) {
          const tag = data.getUint8(offset);
          const length = data.getUint32(offset + 4, true);
          const body = bytes.subarray(offset + 8, offset + 8 + length);
          const value = new DataView(
            body.buffer,
            body.byteOffset,
            body.byteLength,
          );
          if (tag === FRAME_RECORD.APPLY_DELTAS) {
            work.deltas++;
            applyDeltaV2ToPool(scene, body.slice().buffer);
          } else if (tag === FRAME_RECORD.SET_VIEWPORT)
            viewports.push([
              value.getFloat32(0, true),
              value.getFloat32(4, true),
              value.getFloat32(8, true),
              value.getFloat32(12, true),
              value.getFloat32(16, true),
              value.getFloat32(20, true),
            ]);
          else if (tag === FRAME_RECORD.SET_CHROME)
            work.selection = value.getUint16(0, true);
          offset += 8 + length;
        }
        work.renders++;
        if (nativeWork.indexOf(work) === 1 && fixture.pendingSideFrame) {
          const pending = fixture.pendingSideFrame;
          fixture.pendingSideFrame = null;
          pending.entered();
          return pending.reply;
        }
        return 0;
      }
      return undefined;
    },
  });
  const { resourceBudget, ...transport } = host;
  return {
    ...transport,
    ...(fixture.useProductionResourceBudget ? { resourceBudget } : {}),
    whenReady: fixture.prepareNativeHost,
    teardown() {
      host.teardown();
      if (outputId !== 'main-canvas') {
        // The production composition closes each secondary Metal output after
        // retiring its transport. A later mount receives a new output.
        nativeBoundary.push({
          owner: nativeWork.indexOf(work),
          command: 'close_canvas_output',
          args: { id: outputId },
        });
        work.closed = true;
      }
    },
  } satisfies NativeRenderCoreHost;
};
setupProductCanvasHarness(createHost);

/** A legacy split keeps Main's full-window backing surface and the Side output. */
function OpenLegacyCanvasSplit({
  workspaceId,
  pageId,
  title,
}: {
  workspaceId: string;
  pageId: string;
  title: string;
}) {
  const { createCanvas } = useEditorTabsOwner();
  const editor = useEditorSpace();
  return createElement(
    'button',
    {
      type: 'button',
      onClick: () => {
        const canvas = createCanvas(workspaceId, pageId, title);
        if (!editor || !canvas) throw new Error('Missing canvas split owner');
        editor.open(canvas);
      },
    },
    'Open legacy canvas split',
  );
}

it('closes a hidden split output and restores its partition, cameras and first edit on a new output', async () => {
  fixture.useProductionResourceBudget = true;
  const reconcile = measuredSplitGeometry();
  const doc = await WorkspaceTesting.open({ workspaceId: 'maximize-split' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  const shape = createNode('rect');
  shape.name = 'Reference shape';
  side.sceneGraph.addNode(shape);
  const user = userEvent.setup();
  render(
    createElement(
      DocumentEditor,
      { doc },
      createElement(OpenLegacyCanvasSplit, {
        workspaceId: doc.id,
        pageId: side.id,
        title: side.name,
      }),
    ),
  );
  await screen.findByText('Ready maximize-split');
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.budgets).toEqual([]);
  await user.click(
    screen.getByRole('button', { name: 'Open legacy canvas split' }),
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
  // Give the focused Side canvas a 100% camera through its real shortcut.
  // Its cold zoom is 10%, where the first + step would otherwise be 13%.
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1));
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!;
  const splitName = screen
    .getByRole('tab', { selected: true })
    .getAttribute('aria-label')!;
  await user.click(screen.getByRole('tab', { name: main.name }));
  await waitFor(() => expect(nativeWork[1]!.closed).toBe(true));
  expect(
    nativeBoundary.filter(
      (item) => item.owner === 1 && item.command === 'close_canvas_output',
    ),
  ).toHaveLength(1);
  expect(nativeWork[1]!.active.at(-1)).toBe(false);
  expect(
    nativeWork.every((work) =>
      work.budgets.every((bytes) => bytes <= 512 * 1024 * 1024),
    ),
  ).toBe(true);
  expect(
    screen.queryByRole('separator', { name: 'Resize side canvas' }),
  ).toBeNull();
  expect(screen.queryByRole('tree', { name: 'Side layers' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Side canvas pane' })).toBeNull();
  await user.click(screen.getByRole('tab', { name: splitName }));
  expect(
    screen
      .getByRole('separator', { name: 'Resize side canvas' })
      .getAttribute('aria-valuenow'),
  ).toBe(partition);
  reconcile();
  await waitFor(() =>
    expect(nativeWork[2]!.budgets.at(-1)).toBeGreaterThan(1024 * 1024),
  );
  expect(document.querySelectorAll('canvas')[0]).toBe(canvases[0]);
  expect(document.querySelectorAll('canvas')[1]).not.toBe(canvases[1]);
  expect(nativeWork).toHaveLength(3);
  expect(nativeWork.map((work) => work.closed)).toEqual([false, true, false]);
  expect(nativeViewportCalls[2]!.at(-1)).toEqual(camera);
  expect(
    screen.getByRole('tab', { selected: true }).getAttribute('aria-label'),
  ).toBe(splitName);
  await showSideLayers(user);
  const width = screen.getByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '321{Enter}');
  await waitFor(() =>
    expect(side.sceneGraph.getNode(shape.id)?.components.transform?.width).toBe(
      321,
    ),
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
});

it('retires an output before a preceding quota reply and preserves admission, geometry and first edit Undo', async () => {
  fixture.useProductionResourceBudget = true;
  const reconcile = measuredSplitGeometry();
  const doc = await WorkspaceTesting.open({ workspaceId: 'quota-reply-split' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  const shape = createNode('rect');
  shape.name = 'Reference shape';
  side.sceneGraph.addNode(shape);
  const user = userEvent.setup();
  const spaces: NonNullable<ReturnType<typeof useEditorSpace>>[] = [];
  function ObserveSpace() {
    const space = useEditorSpace();
    if (!space) throw new Error('Missing actual editor space');
    spaces.splice(0, 1, space);
    return null;
  }
  render(
    createElement(
      DocumentEditor,
      { doc },
      createElement(ObserveSpace),
      createElement(OpenLegacyCanvasSplit, {
        workspaceId: doc.id,
        pageId: side.id,
        title: side.name,
      }),
    ),
  );
  await screen.findByText('Ready quota-reply-split');
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.budgets).toEqual([]);
  await user.click(
    screen.getByRole('button', { name: 'Open legacy canvas split' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  reconcile();
  await waitFor(() =>
    expect(nativeWork.some((work) => work.budgets.length > 0)).toBe(true),
  );
  await showSideLayers(user);
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Reference shape' },
    ),
  );
  // Give the focused Side canvas a 100% camera through its real shortcut.
  // Its cold zoom is 10%, where the first + step would otherwise be 13%.
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1));
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!;
  const cameraOrigin = canvases[1]!.getBoundingClientRect();
  await spaces[0]!.resourceBudgets.whenIdle();
  expect(spaces[0]!.resourceBudgets.read().owners).toHaveLength(2);
  const canonical = JSON.stringify(
    doc.getPages().map((page) => [...page.sceneGraph.getAllNodes().values()]),
  );
  let releaseQuota = () => {};
  let quotaEntered = (_owner: number) => {};
  const entered = new Promise<number>((resolve) => {
    quotaEntered = resolve;
  });
  fixture.pendingQuotaReply = {
    entered: quotaEntered,
    reply: new Promise<void>((resolve) => {
      releaseQuota = resolve;
    }),
  };
  act(() => separator.focus());
  await user.keyboard('{ArrowLeft}');
  reconcile();
  const heldOwner = await entered;
  expect(nativeWork[heldOwner]!.budgets.length).toBeGreaterThan(0);
  const restoredPartition = separator.getAttribute('aria-valuenow');
  const splitName = screen
    .getByRole('tab', { selected: true })
    .getAttribute('aria-label')!;
  try {
    await user.click(screen.getByRole('tab', { name: main.name }));
    expect(
      nativeWork.every((work) =>
        work.budgets.every((bytes) => bytes <= 512 * 1024 * 1024),
      ),
    ).toBe(true);
    expect(
      screen.queryByRole('separator', { name: 'Resize side canvas' }),
    ).toBeNull();
    expect(screen.queryByRole('tree', { name: 'Side layers' })).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Side canvas pane' }),
    ).toBeNull();
    await user.click(screen.getByRole('tab', { name: splitName }));
  } finally {
    releaseQuota();
  }
  await waitFor(() => expect(nativeWork[2]!.active.at(-1)).toBe(true));
  expect(
    screen
      .getByRole('separator', { name: 'Resize side canvas' })
      .getAttribute('aria-valuenow'),
  ).toBe(restoredPartition);
  reconcile();
  await spaces[0]!.resourceBudgets.whenIdle();
  // Reference-envelope mode cannot borrow another owner's reservation. Main's
  // weighted demand exceeds its original 512 MiB while both panes are visible;
  // its valid original admission remains usable and expansion stays deferred.
  const mainAdmission = spaces[0]!.resourceBudgets
    .read()
    .owners.find((owner) => owner.identity.id === 'main-canvas');
  expect(mainAdmission?.appliedBytes).toBeGreaterThan(1024 * 1024);
  expect(spaces[0]!.resourceBudgets.read().policy.mode).toBe(
    'reference-envelope',
  );
  expect(mainAdmission?.failure).toBeNull();
  expect(mainAdmission?.appliedBytes).toBe(512 * 1024 * 1024);
  expect(mainAdmission?.observation?.configuredTargetBytes).toBe(
    mainAdmission?.appliedBytes,
  );
  expect(mainAdmission?.reservationBytes).toBe(mainAdmission?.appliedBytes);
  expect(mainAdmission!.targetBytes).toBeGreaterThan(
    mainAdmission!.reservationBytes,
  );
  expect(mainAdmission?.expansionDeferred).toBe(true);
  expect(document.querySelectorAll('canvas')[0]).toBe(canvases[0]);
  expect(document.querySelectorAll('canvas')[1]).not.toBe(canvases[1]);
  expect(nativeWork).toHaveLength(3);
  const returnedCamera = nativeViewportCalls[2]!.at(-1)!;
  const returnedRect = nativeWork[2]!.rects.at(-1)!;
  expect(returnedCamera[2]).toBe(camera[2]);
  expect(returnedRect.x + returnedCamera[0] * returnedCamera[2]).toBeCloseTo(
    cameraOrigin.x + camera[0] * camera[2],
    4,
  );
  expect(returnedRect.y + returnedCamera[1] * returnedCamera[2]).toBeCloseTo(
    cameraOrigin.y + camera[1] * camera[2],
    4,
  );
  expect(nativeWork[2]!.rects.at(-1)?.width).toBe(
    document.querySelectorAll('canvas')[1]!.getBoundingClientRect().width,
  );
  expect(nativeWork[2]!.sizes.at(-1)).toEqual([
    Math.round(document.querySelectorAll('canvas')[1]!.clientWidth),
    Math.round(document.querySelectorAll('canvas')[1]!.clientHeight),
  ]);
  expect(
    screen.getByRole('tab', { selected: true }).getAttribute('aria-label'),
  ).toBe(splitName);
  await showSideLayers(user);
  const width = screen.getByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '321{Enter}');
  await waitFor(() =>
    expect(side.sceneGraph.getNode(shape.id)?.components.transform?.width).toBe(
      321,
    ),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() =>
    expect(
      side.sceneGraph.getNode(shape.id)?.components.transform?.width,
    ).not.toBe(321),
  );
  await spaces[0]!.resourceBudgets.whenIdle();
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  expect(
    JSON.stringify(
      doc.getPages().map((page) => [...page.sceneGraph.getAllNodes().values()]),
    ),
  ).toBe(canonical);
  const hiddenBoundary = nativeBoundary.filter((item) => item.owner === 1);
  const hiddenIndex = hiddenBoundary.findIndex(
    (item) =>
      item.command === 'set_canvas_active' &&
      (item.args as { active: boolean }).active === false,
  );
  expect(hiddenIndex).toBeGreaterThan(-1);
  expect(
    hiddenBoundary
      .slice(hiddenIndex + 1)
      .some((item) => item.command === 'frame_commit'),
  ).toBe(false);
  expect(
    hiddenBoundary.filter((item) => item.command === 'close_canvas_output'),
  ).toHaveLength(1);
  expect(nativeWork.map((work) => work.closed)).toEqual([false, true, false]);
  expect(
    spaces[0]!.resourceBudgets
      .read()
      .owners.every(
        (owner) =>
          owner.geometry.visible &&
          owner.failure === null &&
          owner.appliedBytes <= owner.reservationBytes,
      ),
  ).toBe(true);
  // An obsolete quota acknowledgement cannot revive a closed output.
  expect(nativeWork[1]!.discards).toBe(0);
});

it('reconciles rapid split resize through the real native transport while a camera frame is pending', async () => {
  const reconcile = measuredSplitGeometry();
  vi.stubGlobal('devicePixelRatio', 2);
  const doc = await WorkspaceTesting.open({
    workspaceId: 'actual-native-split-queue',
  });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  for (const page of [main, side])
    for (let index = 0; index < 100; index++)
      page.sceneGraph.addNode(
        createNode('rect', {
          transform: {
            x: index * 100,
            y: 200,
            width: 80,
            height: 60,
            rotation: 0,
          },
        }),
      );
  const user = userEvent.setup();
  render(
    createElement(
      DocumentEditor,
      { doc, geometry: true },
      createElement(OpenLegacyCanvasSplit, {
        workspaceId: doc.id,
        pageId: side.id,
        title: side.name,
      }),
    ),
  );
  await screen.findByText('Ready actual-native-split-queue');
  await user.click(
    screen.getByRole('button', { name: 'Open legacy canvas split' }),
  );
  await waitFor(() => expect(nativeScenes[1]?.sortedIds().length).toBe(100));
  await waitFor(() =>
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      100, 100,
    ]),
  );
  reconcile();
  const canvases = [...document.querySelectorAll('canvas')];
  await showSideLayers(user);
  const sideBox = canvases[1]!.getBoundingClientRect();
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: {
      clientX: sideBox.left + sideBox.width / 2,
      clientY: sideBox.top + sideBox.height / 2,
    },
  });
  let enter = () => {};
  let release = (_value: number) => {};
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const reply = new Promise<number>((resolve) => {
    release = resolve;
  });
  fixture.pendingSideFrame = { entered: enter, reply };
  await user.keyboard('+');
  await entered;
  const initialViewport = nativeViewportCalls[1]!.at(-1)!;
  const initialRect = nativeWork[1]!.rects.at(-1)!;
  const initialScreenX =
    initialRect.x + (initialViewport[0] + 250) * initialViewport[2];
  // Like Tokens, the opening changes over an already painted full-window
  // Main surface. No new backing size may be required to reveal more pixels.
  const mainSurfaceStart = nativeWork[0]!.sizes.length;
  expect(nativeWork[0]!.sizes.at(-1)).toEqual([
    window.innerWidth * 2,
    window.innerHeight * 2,
  ]);
  const surfaceStart = nativeWork[1]!.sizes.length;
  const rectStart = nativeWork[1]!.rects.length;
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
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
  expect(nativeWork[1]!.sizes).toHaveLength(surfaceStart);
  const finalSideBox = canvases[1]!.getBoundingClientRect();
  const mainOpening = canvases[0]!.closest<HTMLElement>(
    '[data-canvas-opening]',
  );
  expect(mainOpening).not.toBeNull();
  const finalMainBox = mainOpening!.getBoundingClientRect();
  release(0);
  await waitFor(() =>
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: finalSideBox.left,
      y: finalSideBox.top,
      width: finalSideBox.width,
      height: finalSideBox.height,
      dpr: 2,
    }),
  );
  expect(nativeWork[1]!.sizes.slice(surfaceStart)).toEqual([
    [finalSideBox.width * 2, finalSideBox.height * 2],
  ]);
  expect(nativeWork[1]!.rects.slice(rectStart)).toHaveLength(1);
  // The actual encoded camera and delivered native rect must cancel the pane's
  // origin movement, even when intermediate geometry is coalesced behind a frame.
  await waitFor(() => {
    const camera = nativeViewportCalls[1]!.at(-1)!;
    const rect = nativeWork[1]!.rects.at(-1)!;
    expect(rect.x + (camera[0] + 250) * camera[2]).toBeCloseTo(
      initialScreenX,
      3,
    );
  });
  expect(nativeWork[0]!.sizes).toHaveLength(mainSurfaceStart);
  expect(nativeWork[0]!.rects.at(-1)).toMatchObject({
    x: 0,
    y: 0,
    width: window.innerWidth,
    height: window.innerHeight,
    clip: {
      x: finalMainBox.left,
      y: finalMainBox.top,
      width: finalMainBox.width,
      height: finalMainBox.height,
    },
  });
  expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
    100, 100,
  ]);
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 700, clientY: 400 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(101));
  expect(main.sceneGraph.getRootIds()).toHaveLength(100);
});

it('keeps copied canonical content through hidden-source output closure, then restores first edit Undo and closes to one host', async () => {
  fixture.useProductionResourceBudget = true;
  const a = await WorkspaceDoc.open({
    workspaceId: `discard-a-${crypto.randomUUID()}`,
  });
  const b = await WorkspaceDoc.open({
    workspaceId: `discard-b-${crypto.randomUUID()}`,
  });
  documents.push(a, b);
  const source = b.getPages()[0]!;
  const target = a.getPages()[0]!;
  const shape = createNode('rect', {
    transform: { x: 40, y: 50, width: 120, height: 80, rotation: 0 },
  });
  shape.name = 'Protected source';
  source.sceneGraph.addNode(shape);
  const reconcile = measuredSplitGeometry();
  // The public provider is observed through the existing Product harness; the
  // canonical document and normal UI remain the only mutation/transfer paths.
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${a.id}`);
  render(
    persistedProduct([a, b], {
      children: createElement(OpenLegacyCanvasSplit, {
        workspaceId: b.id,
        pageId: source.id,
        title: 'Side document',
      }),
    }),
  );
  await screen.findByText(`Ready ${a.id}`);
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.budgets).toEqual([]);
  await user.click(
    screen.getByRole('button', { name: 'Open legacy canvas split' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  reconcile();
  await showSideLayers(user);
  await user.keyboard(
    isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
  );
  window.getSelection()!.selectAllChildren(screen.getByText(`Ready ${a.id}`));
  const copied = await user.copy();
  if (!copied) throw new Error('No public clipboard');
  const splitId = screen.getByRole('tab', { selected: true }).dataset.pageTabId;
  expect(splitId).toBeTruthy();
  const sourceSnapshot = JSON.stringify([
    ...source.sceneGraph.getAllNodes().values(),
  ]);
  await user.click(screen.getByRole('tab', { name: target.name }));
  await waitFor(() => expect(nativeWork[1]!.closed).toBe(true));
  expect(
    nativeBoundary.filter(
      (item) => item.owner === 1 && item.command === 'close_canvas_output',
    ),
  ).toHaveLength(1);
  expect(JSON.stringify([...source.sceneGraph.getAllNodes().values()])).toBe(
    sourceSnapshot,
  );
  await user.click(
    document.querySelector('[data-canvas-view="main-canvas"] canvas')!,
  );
  await user.paste(copied);
  await waitFor(() => expect(target.sceneGraph.getRootIds()).toHaveLength(1));
  expect(
    target.sceneGraph.getNode(target.sceneGraph.getRootIds()[0]!)!.components
      .transform,
  ).toMatchObject({ x: 40, y: 50, width: 120, height: 80 }); // pasted in place
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() => expect(target.sceneGraph.getRootIds()).toHaveLength(0));
  // The ready Side session replaces its provisional file title with its Page name.
  const retainedSplit = await screen.findByRole('tab', {
    name: `${target.name} · ${source.name}`,
    selected: false,
  });
  expect(retainedSplit.dataset.pageTabId).toBe(splitId);
  await user.click(retainedSplit);
  reconcile();
  await showSideLayers(user);
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Protected source' },
    ),
  );
  const width = screen.getByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '321{Enter}');
  await waitFor(() =>
    expect(
      source.sceneGraph.getNode(shape.id)!.components.transform.width,
    ).toBe(321),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(b);
  await waitFor(() =>
    expect(
      source.sceneGraph.getNode(shape.id)!.components.transform.width,
    ).toBe(120),
  );
  await closeActiveSideView(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  expect(nativeWork[0]!.closed).toBe(false);
  expect(nativeWork).toHaveLength(3);
  expect(nativeWork[1]!.closed).toBe(true);
  expect(nativeWork[2]!.closed).toBe(true);
  // Quotas and JS ownership are source checks, not physical GPU reclaim evidence.
  expect(JSON.stringify([...source.sceneGraph.getAllNodes().values()])).toBe(
    sourceSnapshot,
  );
});
