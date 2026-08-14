import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { EditorImagePlacer } from '@/features/editor/ui/editor/canvas/EditorImagePlacer';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  useToolStore,
  type PendingDrop,
} from '@/features/editor/core/stores/tools';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';
import { getImageDimensions, readFileAsDataURL } from '@repo/shared';
import { parseSvg } from '@repo/engine/svg-import';
import { createTestNode } from '@repo/engine/testing';
import { InteractionLayer } from '@repo/renderer';
import {
  captureSceneSelection,
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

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

vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return {
    ...actual,
    readFileAsDataURL: vi.fn(),
    getImageDimensions: vi.fn(),
  };
});

const mockedInsertNodeAtPoint = vi.mocked(insertNodeAtPoint);
const mockedReadFileAsDataURL = vi.mocked(readFileAsDataURL);
const mockedGetImageDimensions = vi.mocked(getImageDimensions);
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

function imageDrop(): PendingDrop {
  return {
    kind: 'image',
    payload: {
      src: 'data:image/png;base64,AA==',
      naturalWidth: 20,
      naturalHeight: 10,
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
        primaryKey: useSelectionStore.getState().selection.primaryKey,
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
      track: <T,>(task: Promise<T>) => task,
    },
  } as never);
  return layer;
}

afterEach(() => {
  cleanup();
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
    useToolStore.getState().setPendingDrop(imageDrop());
    render(<EditorImagePlacer />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(mockedInsertNodeAtPoint).not.toHaveBeenCalled();
  });

  it('Escape invalidates image preparation before placement opens', async () => {
    const dataUrl = deferred<string>();
    const dimensions = deferred<{ width: number; height: number }>();
    mockedReadFileAsDataURL.mockReturnValue(dataUrl.promise);
    mockedGetImageDimensions.mockReturnValue(dimensions.promise);
    const { container } = render(<EditorImagePlacer />);
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;

    fireEvent.change(input, {
      target: {
        files: [new File(['image'], 'slow.png', { type: 'image/png' })],
      },
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    dataUrl.resolve('data:image/png;base64,AA==');
    dimensions.resolve({ width: 20, height: 10 });

    await waitFor(() =>
      expect(mockedGetImageDimensions).toHaveBeenCalledTimes(1),
    );
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();
  });

  it('Escape invalidates deferred SVG preparation before placement opens', async () => {
    const parsed = deferred<Awaited<ReturnType<typeof parseSvg>>>();
    mockedParseSvg.mockReturnValue(parsed.promise);
    const { container } = render(<EditorImagePlacer />);
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['<svg/>'], 'slow.svg', { type: 'image/svg+xml' });
    Object.defineProperty(file, 'text', {
      value: vi.fn().mockResolvedValue('<svg/>'),
    });

    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(mockedParseSvg).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: 'Escape' });
    parsed.resolve({
      tree: createTestNode('frame'),
      skipReport: { skipped: [] },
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

    expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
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
        expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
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
