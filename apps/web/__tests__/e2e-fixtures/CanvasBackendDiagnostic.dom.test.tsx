import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { CanvasBackendDiagnostic } from '@/features/e2e-fixtures/CanvasBackendDiagnostic';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';

describe('CanvasBackendDiagnostic', () => {
  beforeEach(() => {
    useRendererStatusStore.getState().setRendererStatus({ kind: 'pending' });
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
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
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      value: {},
    });
    useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' });

    render(<CanvasBackendDiagnostic />);

    expect(screen.getByLabelText('Canvas renderer: Metal')).toBeDefined();
  });
});
