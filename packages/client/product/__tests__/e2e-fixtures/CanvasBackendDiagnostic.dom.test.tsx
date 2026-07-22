import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { CanvasBackendDiagnostic } from '@/features/e2e-fixtures/CanvasBackendDiagnostic';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';

const rendererKind = vi.hoisted(() => ({ current: 'wasm' as 'wasm' | 'native' }));

vi.mock('@/platform', async (importOriginal) => {
  const platform = await importOriginal<typeof import('@/platform')>();
  return {
    ...platform,
    getClientHost: () => ({ renderer: { kind: rendererKind.current } }),
  };
});

describe('CanvasBackendDiagnostic', () => {
  beforeEach(() => {
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
    rendererKind.current = 'wasm';
  });

  afterEach(() => {
    cleanup();
  });

  it('derives the web diagnostic from the production renderer status', () => {
    render(<CanvasBackendDiagnostic />);

    expect(screen.getByLabelText('Canvas renderer: Loading')).toBeDefined();

    act(() => useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }));
    expect(screen.getByLabelText('Canvas renderer: WASM')).toBeDefined();

    act(() =>
      useRendererStatusStore.getState().setRendererStatus({
        kind: 'fatal',
        reason: 'lost context',
      }),
    );
    expect(screen.getByLabelText('Canvas renderer: Unavailable')).toBeDefined();
  });

  it('reports Metal for a ready Tauri renderer', () => {
    rendererKind.current = 'native';
    useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' });

    render(<CanvasBackendDiagnostic />);

    expect(screen.getByLabelText('Canvas renderer: Metal')).toBeDefined();
  });
});
