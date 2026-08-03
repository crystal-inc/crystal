import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { EditorImagePlacer } from '@/features/editor/ui/editor/canvas/EditorImagePlacer';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore, type PendingDrop } from '@/features/editor/core/stores/tools';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';

vi.mock('@/features/editor/core/operations/insertNodeAtPoint', () => ({
  insertNodeAtPoint: vi.fn(),
}));

const mockedInsertNodeAtPoint = vi.mocked(insertNodeAtPoint);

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
    payload: { src: 'data:image/png;base64,AA==', naturalWidth: 20, naturalHeight: 10 },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useToolStore.setState({ pendingDrop: null });
  useSelectionStore.setState({ selectedIds: new Set() });
});

describe('EditorImagePlacer', () => {
  it('leaves pending placement untouched when focused input owns Escape', () => {
    const localEscape = vi.fn();
    const placement = imageDrop();
    useToolStore.getState().setPendingDrop(placement);
    const { getByLabelText } = render(
      <>
        <input aria-label="Local editor input" onKeyDown={localEscape} />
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
        <div role="dialog" tabIndex={-1} onKeyDown={localEscape} />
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
      expect([...useSelectionStore.getState().selectedIds]).toEqual(['image-1']);
    });
  });

  it('cancels a pending image before the user chooses its location', () => {
    useToolStore.getState().setPendingDrop(imageDrop());
    render(<EditorImagePlacer />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(mockedInsertNodeAtPoint).not.toHaveBeenCalled();
  });

  it('consumes Escape and prevents duplicate placement after insertion starts', async () => {
    const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
    mockedInsertNodeAtPoint.mockReturnValue(insertion.promise);
    useToolStore.getState().setPendingDrop(imageDrop());
    const { container } = render(<EditorImagePlacer />);

    const placementSurface = container.querySelector('.absolute.inset-0')!;
    fireEvent.click(placementSurface, { clientX: 40, clientY: 60 });

    expect(mockedInsertNodeAtPoint).toHaveBeenCalledTimes(1);
    expect(useToolStore.getState().pendingDrop).toBeNull();
    expect(container.querySelector('.absolute.inset-0')).toBeNull();

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    window.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);

    insertion.resolve({ ok: true, data: { nodeId: 'image-1' } });

    await waitFor(() => {
      expect([...useSelectionStore.getState().selectedIds]).toEqual(['image-1']);
    });
  });

  it('releases placement after a failed insertion without restoring the pending drop', async () => {
    const insertion = deferred<{ ok: true; data: { nodeId: string } }>();
    const placementError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedInsertNodeAtPoint.mockReturnValueOnce(insertion.promise);
    useToolStore.getState().setPendingDrop(imageDrop());
    const { container } = render(<EditorImagePlacer />);

    fireEvent.click(container.querySelector('.absolute.inset-0')!, { clientX: 40, clientY: 60 });
    insertion.reject(new Error('insert failed'));

    await waitFor(() => {
      expect(placementError).toHaveBeenCalled();
    });
    expect(useToolStore.getState().pendingDrop).toBeNull();

    mockedInsertNodeAtPoint.mockResolvedValueOnce({ ok: true, data: { nodeId: 'image-2' } });
    useToolStore.getState().setPendingDrop(imageDrop());
    await waitFor(() => {
      expect(container.querySelector('.absolute.inset-0')).not.toBeNull();
    });
    fireEvent.click(container.querySelector('.absolute.inset-0')!, { clientX: 40, clientY: 60 });

    await waitFor(() => {
      expect([...useSelectionStore.getState().selectedIds]).toEqual(['image-2']);
    });
  });
});
