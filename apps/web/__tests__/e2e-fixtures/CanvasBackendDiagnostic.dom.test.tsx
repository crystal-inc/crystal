import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { CanvasBackendDiagnostic } from '@/features/e2e-fixtures/CanvasBackendDiagnostic';
import { canvasBackendStatus } from '@/features/editor/core/engine/canvasBackendStatus';

describe('CanvasBackendDiagnostic', () => {
  beforeEach(() => {
    canvasBackendStatus.set('loading');
  });

  it('renders the readable loading state and follows successful backend publications', () => {
    render(<CanvasBackendDiagnostic />);

    expect(screen.getByLabelText('Canvas renderer: Loading')).toBeDefined();

    act(() => canvasBackendStatus.set('render-core'));
    expect(screen.getByLabelText('Canvas renderer: WASM')).toBeDefined();

    act(() => canvasBackendStatus.set('render-core-native'));
    expect(screen.getByLabelText('Canvas renderer: Metal')).toBeDefined();

    act(() => canvasBackendStatus.set('pixi'));
    expect(screen.getByLabelText('Canvas renderer: Pixi')).toBeDefined();
  });
});
