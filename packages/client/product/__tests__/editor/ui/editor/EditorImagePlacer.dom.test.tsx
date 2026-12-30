import { markInputDismissal } from '@repo/shared';
import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react';
import { EditorImagePlacer } from '@/features/editor/ui/editor/canvas/EditorImagePlacer';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  useToolStore,
  type PendingDrop,
} from '@/features/editor/core/stores/tools';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { computeImageHash } from '@repo/shared';
import {
  convertImage,
  type ConvertedImage,
} from '@/shared/images/convertImage';
import { parseSvg } from '@repo/engine/svg-import';
import { createTestNode } from '@repo/engine/testing';
import { InteractionLayer } from '@repo/renderer';
import {
  captureSceneSelection,
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';
import type { PickFilesResult } from '@/platform';

const selectedNodeIds = () =>
  sceneSelectionNodeIds(useSelectionStore.getState().selection);

const nodeSelectionSnapshot = (ids: Iterable<string>) =>
  captureSceneSelection(createSceneSelection(nodeSceneTargets(ids)));

vi.mock('@/features/editor/core/operations/insertNodeAtPoint', () => ({
  insertNodeAtPoint: vi.fn(),
}));

vi.mock('@repo/engine/svg-import', () => ({
  parseSvg: vi.fn(),
}));

vi.mock('@/shared/images/convertImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/images/convertImage')>()),
  convertImage: vi.fn(),
}));

const mockedInsertNodeAtPoint = vi.mocked(insertNodeAtPoint);
const mockedConvertImage = vi.mocked(convertImage);

/** What converting a picked image answers: its bytes and size. */
function converted(
  seed: number,
  width: number,
  height: number,
): ConvertedImage {
  return {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, seed]),
    mimeType: 'image/png',
    width,
    height,
    converted: false,
  };
}
const mockedParseSvg = vi.mocked(parseSvg);

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const PLACED_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);

function imageDrop(): PendingDrop {
  return {
    kind: 'image',
    payload: {
      key: computeImageHash(PLACED_BYTES),
      bytes: PLACED_BYTES,
      width: 20,
      height: 10,
    },
  };
}

function svgDrop(): PendingDrop {
  return {
    kind: 'svg',
    payload: { tree: createTestNode('frame') },
  };
}

function attachEscapeCoordinator(): InteractionLayer {
  const canvas = document.createElement('canvas');
  const graph = {};
  const layer = new InteractionLayer();
  layer.initAll({
    canvas,
    state: {
      getActivePageId: () => 'page-1',
      getGraph: () => graph,
      getActiveTool: () => {
        const tools = useToolStore.getState();
        return {
          activeTool: tools.activeTool,
          activeSubTool: tools.activeSubTools[tools.activeTool] ?? '',
        };
      },
      setActiveSubTool: (tool: string, subTool: string) => {
        useToolStore.getState().setSubTool(tool as never, subTool);
      },
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getEditingPathId: () => null,
      setEditingPathId: () => {},
      getSelection: () => ({
        targets: useSelectionStore.getState().selection.targets,
        hoveredTarget: null,
        dropTargetFrameId: null,
      }),
      clearSelection: () => useSelectionStore.getState().clearSelection(),
      subscribe: () => () => {},
    },
    keyboard: {
      onKeydown: (listener: (event: KeyboardEvent) => void) => {
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
      },
    },
    interactionTasks: {
      canStart: () => true,
      cancelPresentation: () => false,
      track: <T,>(task: Promise<T>) => task,
    },
  } as never);
  return layer;
}

afterEach(() => {
  cleanup();
  // `restoreAllMocks` restores only spies: drop the module mocks' answers so a
  // test's results cannot reach the next one.
  mockedInsertNodeAtPoint.mockReset();
  mockedConvertImage.mockReset();
  mockedParseSvg.mockReset();
  vi.restoreAllMocks();
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
    pendingDrop: null,
  });
  useSelectionStore.setState({ selection: createSceneSelection() });
});

describe('EditorImagePlacer', () => {
  it('leaves pending placement untouched when focused input owns Escape', () => {
    const localEscape = vi.fn();
    const placement = imageDrop();
    useToolStore.getState().setPendingDrop(placement);
    const { getByLabelText } = render(
      <>
        <input aria-label='Local editor input' onKeyDown={localEscape} />
        <EditorImagePlacer />
      </>,
    );

    fireEvent.keyDown(getByLabelText('Local editor input'), { key: 'Escape' });

    expect(localEscape).toHaveBeenCalledTimes(1);
    expect(useToolStore.getState().pendingDrop).toEqual(placement);
  });

  it('leaves an open dialog in control of Escape during insertion', async () => {
    const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
    const localEscape = vi.fn();
    mockedInsertNodeAtPoint.mockReturnValue(insertion.promise);
    useToolStore.getState().setPendingDrop(imageDrop());
    const { container, getByRole } = render(
      <>
        <div role='dialog' tabIndex={-1} onKeyDown={localEscape} />
        <EditorImagePlacer />
      </>,
    );
    fireEvent.click(container.querySelector('.absolute.inset-0')!, {
      clientX: 40,
      clientY: 60,
    });

    fireEvent.keyDown(getByRole('dialog'), { key: 'Escape' });

    expect(localEscape).toHaveBeenCalledTimes(1);

    insertion.resolve({ ok: true, data: { nodeId: 'image-1' } });
    await waitFor(() => {
      expect([...selectedNodeIds()]).toEqual(['image-1']);
    });
  });

  it('cancels a pending image before the user chooses its location', () => {
    useToolStore.getState().setSubTool('move', 'hand');
    useToolStore.getState().setPendingDrop(imageDrop());
    render(<EditorImagePlacer />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('move');
    expect(useToolStore.getState().activeSubTools.move).toBe('move');
    expect(mockedInsertNodeAtPoint).not.toHaveBeenCalled();
  });

  it('keeps the picture with the document once it is placed, and names it by key on the layer', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'place-image' });
    setCurrentDoc(doc);
    try {
      mockedInsertNodeAtPoint.mockResolvedValue({
        ok: true,
        data: { nodeId: 'image-1' },
      });
      const image = converted(4, 40, 20);
      mockedConvertImage.mockResolvedValue(image);
      const key = computeImageHash(image.bytes);
      hostPickFiles.mockResolvedValueOnce({
        status: 'selected',
        files: [
          { name: 'photo.png', toFile: async () => new File([], 'photo.png') },
        ],
      });
      const { findByRole } = render(<EditorImagePlacer />);

      openImagePicker();
      const surface = await findByRole('button', {
        name: 'Place image on canvas',
      });
      expect(doc.hasImage(key)).toBe(false);
      fireEvent.click(surface, { clientX: 40, clientY: 60 });

      await waitFor(() =>
        expect(mockedInsertNodeAtPoint).toHaveBeenCalledOnce(),
      );
      expect(
        mockedInsertNodeAtPoint.mock.calls[0]![0].node.components,
      ).toMatchObject({ image: { src: key } });
      expect(doc.getImage(key)).toEqual(image.bytes);
    } finally {
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('Escape invalidates image preparation before placement opens', async () => {
    const image = deferred<ConvertedImage>();
    mockedConvertImage.mockReturnValue(image.promise);
    const file = new File(['image'], 'slow.png', { type: 'image/png' });
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: file.name, toFile: async () => file }],
    });
    const { container } = render(<EditorImagePlacer />);

    openImagePicker();
    await waitFor(() => expect(mockedConvertImage).toHaveBeenCalledOnce());
    fireEvent.keyDown(window, { key: 'Escape' });
    image.resolve(converted(0, 20, 10));

    await waitFor(() => expect(mockedConvertImage).toHaveBeenCalledTimes(1));
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();
  });

  it('Escape invalidates a native file read before image preparation starts', async () => {
    const materialized = deferred<File>();
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: 'slow.png', toFile: () => materialized.promise }],
    });
    const { container } = render(<EditorImagePlacer />);

    openImagePicker();
    await waitFor(() => expect(hostPickFiles).toHaveBeenCalledOnce());
    fireEvent.keyDown(window, { key: 'Escape' });
    materialized.resolve(
      new File(['image'], 'slow.png', { type: 'image/png' }),
    );

    await Promise.resolve();
    expect(mockedConvertImage).not.toHaveBeenCalled();
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();
  });

  it('keeps the tool the user selects while the image is still decoding', async () => {
    const image = deferred<ConvertedImage>();
    mockedConvertImage.mockReturnValueOnce(image.promise);
    const file = new File(['image'], 'slow.png', { type: 'image/png' });
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: file.name, toFile: async () => file }],
    });
    render(<EditorImagePlacer />);
    openImagePicker();
    await waitFor(() =>
      expect(mockedConvertImage).toHaveBeenCalledWith(file, expect.anything()),
    );

    await act(async () => {
      useToolStore.getState().setTool('text');
      image.resolve(converted(0, 20, 10));
    });

    expect(useToolStore.getState().activeTool).toBe('text');
    expect(useToolStore.getState().pendingDrop).toBeNull();
  });

  it('ignores a slower selection after a newer image has been prepared', async () => {
    const first = deferred<File>();
    const second = new File(['second'], 'second.png', { type: 'image/png' });
    hostPickFiles
      .mockResolvedValueOnce({
        status: 'selected',
        files: [{ name: 'first.png', toFile: () => first.promise }],
      })
      .mockResolvedValueOnce({
        status: 'selected',
        files: [{ name: second.name, toFile: async () => second }],
      });
    const image = converted(2, 40, 20);
    mockedConvertImage.mockResolvedValue(image);
    render(<EditorImagePlacer />);

    openImagePicker();
    await waitFor(() => expect(hostPickFiles).toHaveBeenCalledTimes(1));
    openImagePicker();
    await waitFor(() =>
      expect(useToolStore.getState().pendingDrop).toEqual({
        kind: 'image',
        payload: {
          key: computeImageHash(image.bytes),
          bytes: image.bytes,
          width: 40,
          height: 20,
        },
      }),
    );

    first.resolve(new File(['first'], 'first.png', { type: 'image/png' }));
    await Promise.resolve();

    expect(mockedConvertImage).toHaveBeenCalledOnce();
  });

  it('keeps the first dialog valid when its action is invoked again while opening', async () => {
    const picker = deferred<PickFilesResult>();
    const file = new File(['image'], 'chosen.png', { type: 'image/png' });
    hostPickFiles.mockReturnValueOnce(picker.promise);
    const image = converted(3, 30, 15);
    mockedConvertImage.mockResolvedValue(image);
    render(<EditorImagePlacer />);

    openImagePicker();
    openImagePicker();
    expect(hostPickFiles).toHaveBeenCalledOnce();

    picker.resolve({
      status: 'selected',
      files: [{ name: file.name, toFile: async () => file }],
    });

    await waitFor(() =>
      expect(useToolStore.getState().pendingDrop).toEqual({
        kind: 'image',
        payload: {
          key: computeImageHash(image.bytes),
          bytes: image.bytes,
          width: 30,
          height: 15,
        },
      }),
    );
  });

  it('Escape invalidates deferred SVG preparation before placement opens', async () => {
    const parsed = deferred<Awaited<ReturnType<typeof parseSvg>>>();
    mockedParseSvg.mockReturnValue(parsed.promise);
    const file = new File(['<svg/>'], 'slow.svg', { type: 'image/svg+xml' });
    Object.defineProperty(file, 'text', {
      value: vi.fn().mockResolvedValue('<svg/>'),
    });

    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [{ name: file.name, toFile: async () => file }],
    });
    const { container } = render(<EditorImagePlacer />);

    openImagePicker();
    await waitFor(() => expect(mockedParseSvg).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: 'Escape' });
    parsed.resolve({
      tree: createTestNode('frame'),
      skipReport: { skipped: [] },
      intrinsicSize: { width: 100, height: 100 },
      viewBox: null,
      contentBounds: null,
    });

    await waitFor(() => expect(mockedParseSvg).toHaveBeenCalledTimes(1));
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();
  });

  it('releases Escape to the normal editor hierarchy after insertion starts', async () => {
    const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
    mockedInsertNodeAtPoint.mockReturnValue(insertion.promise);
    useToolStore.getState().setPendingDrop(imageDrop());
    const { container } = render(<EditorImagePlacer />);

    const placementSurface = container.querySelector('.absolute.inset-0')!;
    fireEvent.click(placementSurface, { clientX: 40, clientY: 60 });

    await waitFor(() =>
      expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1),
    );
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();

    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);

    insertion.resolve({ ok: true, data: { nodeId: 'image-1' } });

    await waitFor(() => {
      expect([...selectedNodeIds()]).toEqual(['image-1']);
    });
  });

  it.each([
    ['image', imageDrop],
    ['SVG', svgDrop],
  ] as const)(
    '%s insertion continues once while the same Escape advances one coordinator fallback state',
    async (_kind, makeDrop) => {
      const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
      mockedInsertNodeAtPoint.mockReturnValue(insertion.promise);
      useToolStore.setState((state) => ({
        activeTool: 'shapes',
        activeSubTools: { ...state.activeSubTools, shapes: 'rect' },
      }));
      useSelectionStore
        .getState()
        .restoreSelection(nodeSelectionSnapshot(['existing']));
      useToolStore.getState().setPendingDrop(makeDrop());
      const layer = attachEscapeCoordinator();
      const { container } = render(<EditorImagePlacer />);

      try {
        fireEvent.click(container.querySelector('.absolute.inset-0')!, {
          clientX: 40,
          clientY: 60,
        });
        await waitFor(() =>
          expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1),
        );
        expect(useToolStore.getState().pendingDrop).toBeNull();

        const escape = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        });
        window.dispatchEvent(escape);

        expect(escape.defaultPrevented).toBe(true);
        const tools = useToolStore.getState();
        expect({
          activeTool: tools.activeTool,
          activeSubTool: tools.activeSubTools[tools.activeTool],
        }).toEqual({ activeTool: 'move', activeSubTool: 'move' });
        expect(selectedNodeIds()).toEqual(new Set(['existing']));

        insertion.resolve({ ok: true, data: { nodeId: 'inserted-1' } });
        await waitFor(() =>
          expect(selectedNodeIds()).toEqual(new Set(['inserted-1'])),
        );
        expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
      } finally {
        layer.destroy();
      }
    },
  );

  it('releases placement after a failed insertion without restoring the pending drop', async () => {
    const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
    const placementError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mockedInsertNodeAtPoint.mockReturnValueOnce(insertion.promise);
    useToolStore.getState().setPendingDrop(imageDrop());
    const { container } = render(<EditorImagePlacer />);

    fireEvent.click(container.querySelector('.absolute.inset-0')!, {
      clientX: 40,
      clientY: 60,
    });
    insertion.reject(new Error('insert failed'));

    await waitFor(() => {
      expect(placementError).toHaveBeenCalled();
    });
    expect(useToolStore.getState().pendingDrop).toBeNull();

    mockedInsertNodeAtPoint.mockResolvedValueOnce({
      ok: true,
      data: { nodeId: 'image-2' },
    });
    useToolStore.getState().setPendingDrop(imageDrop());
    await waitFor(() => {
      expect(container.querySelector('.absolute.inset-0')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('.absolute.inset-0')!, {
      clientX: 40,
      clientY: 60,
    });

    await waitFor(() => {
      expect([...selectedNodeIds()]).toEqual(['image-2']);
    });
  });
});

it('keeps pending image placement when a click only dismisses the chat, then places on the next click', async () => {
  mockedInsertNodeAtPoint.mockResolvedValueOnce({
    ok: true,
    data: { nodeId: 'placed-after-dismissal' },
  });
  const placement = imageDrop();
  useToolStore.getState().setPendingDrop(placement);
  const { getByRole } = render(<EditorImagePlacer />);
  const button = getByRole('button', { name: 'Place image on canvas' });
  const press = new PointerEvent('pointerdown', {
    bubbles: true,
    pointerId: 1,
    clientX: 40,
    clientY: 60,
    buttons: 1,
  });
  markInputDismissal(press);
  fireEvent(button, press);
  fireEvent.click(button, { clientX: 40, clientY: 60, detail: 1 });
  expect(mockedInsertNodeAtPoint).not.toHaveBeenCalled();
  expect(useToolStore.getState().pendingDrop).toEqual(placement);
  fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 60 });
  fireEvent.click(button, { clientX: 40, clientY: 60, detail: 1 });
  await waitFor(() =>
    expect(selectedNodeIds()).toEqual(new Set(['placed-after-dismissal'])),
  );
  expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
});

it('allows dragging an image into place on the press that dismisses the chat', async () => {
  mockedInsertNodeAtPoint.mockResolvedValueOnce({
    ok: true,
    data: { nodeId: 'placed-by-drag' },
  });
  useToolStore.getState().setPendingDrop(imageDrop());
  const { getByRole } = render(<EditorImagePlacer />);
  const button = getByRole('button', { name: 'Place image on canvas' });
  const press = new PointerEvent('pointerdown', {
    bubbles: true,
    pointerId: 1,
    clientX: 40,
    clientY: 60,
    buttons: 1,
  });
  markInputDismissal(press);
  fireEvent(button, press);
  fireEvent.pointerMove(button, {
    pointerId: 1,
    clientX: 80,
    clientY: 90,
    buttons: 1,
  });
  fireEvent.click(button, { clientX: 80, clientY: 90, detail: 1 });
  await waitFor(() =>
    expect(selectedNodeIds()).toEqual(new Set(['placed-by-drag'])),
  );
  expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
});
