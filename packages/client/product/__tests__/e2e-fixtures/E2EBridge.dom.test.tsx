import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';

const rendererKind = vi.hoisted(() => ({
  current: 'wasm' as 'wasm' | 'native',
}));
const reset = vi.hoisted(() => {
  const snapshot = {
    state: 'ready' as const,
    scenarioId: 'empty' as const,
    viewport: { x: 275, y: -140, scale: 0.125 },
    sessionStorage: 'clear' as const,
    generation: 3,
    bootId: 'boot-1',
    engineId: 'engine-1',
    timings: {
      freeze: 1,
      preIdle: 1,
      cancel: 1,
      rebuild: 2,
      transient: 1,
      storage: 1,
      postIdle: 1,
      renderer: 2,
      accessibility: 2,
      validate: 1,
    },
  };
  return {
    request: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
    getSnapshot: vi.fn(() => snapshot),
  };
});

vi.mock('@/platform', async (importOriginal) => {
  const platform = await importOriginal<typeof import('@/platform')>();
  return {
    ...platform,
    getClientHost: () => ({ renderer: { kind: rendererKind.current } }),
  };
});

vi.mock('@/features/e2e-fixtures/reset', () => ({
  resetCoordinator: reset,
}));

import { E2EBridge } from '@/features/e2e-fixtures/E2EBridge';

describe('E2EBridge', () => {
  it('disables scenario mutations until the bound document grants edit authority', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'e2e-fixture-admission',
    });
    const authority = createWorkspaceEditAuthority({
      authorizationVersion: 'pending-head',
      capabilities: { canView: true, canEdit: false },
    });
    bindWorkspaceEditAuthority(doc, authority);
    useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' });
    try {
      render(
        <WorkspaceDocProvider value={doc}>
          <E2EBridge />
        </WorkspaceDocProvider>,
      );
      const button = screen.getByRole('button', {
        name: 'Prepare E2E scenario: empty',
      });
      expect(button).toBeInstanceOf(HTMLButtonElement);
      expect(button.hasAttribute('disabled')).toBe(true);
      fireEvent.click(button);
      expect(reset.request).not.toHaveBeenCalled();

      act(() =>
        authority.update({
          authorizationVersion: 'verified-head',
          capabilities: { canView: true, canEdit: true },
        }),
      );
      expect(button.hasAttribute('disabled')).toBe(false);
      fireEvent.click(button);
      expect(reset.request).toHaveBeenCalledOnce();

      act(() =>
        authority.update({
          authorizationVersion: 'rechecking',
          capabilities: { canView: true, canEdit: false },
        }),
      );
      expect(button.hasAttribute('disabled')).toBe(true);
      fireEvent.click(button);
      expect(reset.request).toHaveBeenCalledOnce();
    } finally {
      cleanup();
      await doc.destroy();
    }
  });

  beforeEach(() => {
    rendererKind.current = 'wasm';
    reset.request.mockClear();
    useCanvasViewportSizeStore.setState({
      width: 1200,
      height: 800,
      visible: { x: 240, y: 42, width: 948, height: 752 },
    });
    useEditingStore.setState({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    });
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
  });

  afterEach(cleanup);

  it('prepares an exact viewport and reports the applied precondition', async () => {
    render(<E2EBridge />);

    expect(screen.getByLabelText('Canvas renderer: Loading')).toBeDefined();
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }),
    );
    expect(screen.getByLabelText('Canvas renderer: WASM')).toBeDefined();

    const viewport = { x: 275, y: -140, scale: 0.125 };
    fireEvent.change(screen.getByLabelText('E2E viewport precondition'), {
      target: { value: JSON.stringify(viewport) },
    });
    await userEvent.setup().click(
      screen.getByRole('button', {
        name: 'Prepare E2E scenario: empty',
      }),
    );
    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: 'empty',
      viewport,
      sessionStorage: 'clear',
    });

    const status = screen.getByLabelText('E2E reset status');
    expect(status).toBeInstanceOf(HTMLInputElement);
    expect((status as HTMLInputElement).readOnly).toBe(true);
    expect(JSON.parse(status.getAttribute('value') ?? '')).toMatchObject({
      state: 'ready',
      scenarioId: 'empty',
      viewport,
      generation: 3,
      bootId: 'boot-1',
      engineId: 'engine-1',
    });
  });

  it('reads the viewport value written by WebDriver when preparation is activated immediately', () => {
    render(<E2EBridge />);

    const viewport = { x: 0, y: 0, scale: 192 };
    const control = screen.getByLabelText('E2E viewport precondition');
    expect(control).toBeInstanceOf(HTMLInputElement);
    (control as HTMLInputElement).value = JSON.stringify(viewport);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prepare E2E scenario: empty',
      }),
    );

    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: 'empty',
      viewport,
      sessionStorage: 'clear',
    });
  });

  it('exposes preserve as an explicit scenario request instead of discarding it', async () => {
    render(<E2EBridge />);

    await userEvent.setup().click(
      screen.getByRole('button', {
        name: 'Prepare E2E scenario preserving session storage: text-properties',
      }),
    );

    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: 'text-properties',
      viewport: { x: 0, y: 0, scale: 1 },
      sessionStorage: 'preserve',
    });
  });

  it('reports Metal through the same bridge for a ready native renderer', () => {
    rendererKind.current = 'native';
    useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' });

    render(<E2EBridge />);

    expect(screen.getByLabelText('Canvas renderer: Metal')).toBeDefined();
  });

  it('reports the current visible canvas rect as read-only geometry', () => {
    render(<E2EBridge />);

    const geometry = screen.getByLabelText('E2E canvas visible rect');
    expect(geometry).toBeInstanceOf(HTMLInputElement);
    expect((geometry as HTMLInputElement).readOnly).toBe(true);
    expect(JSON.parse(geometry.getAttribute('value') ?? '')).toEqual({
      x: 240,
      y: 42,
      width: 948,
      height: 752,
    });

    act(() =>
      useCanvasViewportSizeStore
        .getState()
        .setVisible(
          { x: 6, y: 42, width: 1188, height: 752 },
          { x: 6, y: 42, width: 1188, height: 752 },
        ),
    );

    expect(JSON.parse(geometry.getAttribute('value') ?? '')).toEqual({
      x: 6,
      y: 42,
      width: 1188,
      height: 752,
    });
  });

  it('reports live text selection state without controlling the editor', () => {
    render(<E2EBridge />);

    const state = screen.getByLabelText('E2E text editing state');
    expect(state).toBeInstanceOf(HTMLInputElement);
    expect((state as HTMLInputElement).readOnly).toBe(true);
    expect(JSON.parse(state.getAttribute('value') ?? '')).toEqual({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    });

    act(() =>
      useEditingStore.setState({
        nodeId: 'text-1',
        cursorPos: 4,
        selectionStart: null,
        selectionEnd: null,
      }),
    );

    expect(JSON.parse(state.getAttribute('value') ?? '')).toEqual({
      nodeId: 'text-1',
      cursorPos: 4,
      selectionStart: null,
      selectionEnd: null,
    });
  });
});
