import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';

vi.mock('@/features/editor/templates/primary/toolbarGlass', () => ({
  useNativeToolbarGlass: vi.fn(),
}));

function nativeSurfaces(container: HTMLElement, role: string) {
  return container.querySelectorAll(`[data-native-toolbar-glass="${role}"]`);
}

beforeEach(() => {
  useAiModeStore.setState({ aiActive: false });
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: { move: 'move', frame: 'frame', shapes: 'rect', pen: 'pen' },
    pendingDrop: null,
  });
});

afterEach(() => cleanup());

describe('PrimaryToolbar', () => {
  it('keeps one base bar and moves its sole selection to AI while chat stays auxiliary', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    expect(nativeSurfaces(container, 'bar')).toHaveLength(1);
    expect(nativeSurfaces(container, 'selection')).toHaveLength(1);
    expect(nativeSurfaces(container, 'surface')).toHaveLength(0);
    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(1);
    expect(nativeSurfaces(container, 'auxiliary')).toHaveLength(0);

    const aiButton = screen.getByRole('button', { name: 'AI' });
    const baseBar = nativeSurfaces(container, 'bar')[0];
    expect(baseBar.contains(aiButton)).toBe(true);

    const moveTrigger = container.querySelector('.lucide-mouse-pointer-2')?.closest('button');
    expect(moveTrigger).toBeInstanceOf(HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: 'Text (T)' }));
    expect(useToolStore.getState().activeTool).toBe('text');
    await user.click(moveTrigger as HTMLButtonElement);
    expect(useToolStore.getState().activeTool).toBe('move');

    const firstChevron = container.querySelector('.lucide-chevron-down')?.closest('button');
    expect(firstChevron).toBeInstanceOf(HTMLButtonElement);
    await user.click(firstChevron as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: /Hand/ }));
    expect(useToolStore.getState().activeSubTools.move).toBe('hand');

    await user.click(aiButton);

    expect(nativeSurfaces(container, 'bar')).toHaveLength(1);
    expect(nativeSurfaces(container, 'selection')).toHaveLength(1);
    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(1);
    const auxiliary = nativeSurfaces(container, 'auxiliary');
    expect(auxiliary).toHaveLength(1);
    expect(auxiliary[0].parentElement?.className).toContain('bottom-full');
    expect(nativeSurfaces(container, 'surface')).toHaveLength(0);
    expect(baseBar).toBe(nativeSurfaces(container, 'bar')[0]);
    expect(baseBar.contains(aiButton)).toBe(true);
    expect(aiButton.querySelector('[data-toolbar-selection-bubble]')).not.toBeNull();
  });
});
