import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { PrototypeModeChip } from '@/features/editor/ui/editor/canvas/PrototypeModeChip';

afterEach(() => {
  cleanup();
  usePropertiesPanelModeStore.setState({ mode: 'design' });
  useToolStore.getState().setPresenting(false);
});

describe('PrototypeModeChip', () => {
  it('shows only in Prototype mode', () => {
    render(<PrototypeModeChip />);
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
    act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));
    expect(screen.getByRole('group', { name: 'Prototype mode' })).toBeTruthy();
  });

  it('is hidden while the canvas is played', () => {
    render(<PrototypeModeChip />);
    act(() => {
      usePropertiesPanelModeStore.setState({ mode: 'prototype' });
      useToolStore.getState().setPresenting(true);
    });
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
  });

  it('leaves the mode from its close button', async () => {
    render(<PrototypeModeChip />);
    act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Exit prototype mode' }),
    );
    expect(usePropertiesPanelModeStore.getState().mode).toBe('design');
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
  });
});
