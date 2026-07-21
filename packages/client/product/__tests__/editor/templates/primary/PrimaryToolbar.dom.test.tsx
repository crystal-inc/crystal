import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { Toolbar } from '@/features/editor/ui/toolbar';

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
    const firstChevron = container.querySelector('.lucide-chevron-down')?.closest('button');
    expect(firstChevron).toBeInstanceOf(HTMLButtonElement);
    const moveSelectionWrapper = moveTrigger?.parentElement?.parentElement;
    expect(moveSelectionWrapper?.contains(firstChevron as HTMLButtonElement)).toBe(true);
    expect(moveSelectionWrapper?.querySelector('[data-toolbar-selection-bubble]')).not.toBeNull();

    const textButton = screen.getByRole('button', { name: 'Text (T)' });
    await user.click(textButton);
    expect(useToolStore.getState().activeTool).toBe('text');
    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(1);
    expect(textButton.querySelector('[data-toolbar-selection-bubble]')).not.toBeNull();
    expect(moveSelectionWrapper?.querySelector('[data-toolbar-selection-bubble]')).toBeNull();

    await user.click(moveTrigger as HTMLButtonElement);
    expect(useToolStore.getState().activeTool).toBe('move');
    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(1);
    expect(textButton.querySelector('[data-toolbar-selection-bubble]')).toBeNull();
    expect(moveSelectionWrapper?.querySelector('[data-toolbar-selection-bubble]')).not.toBeNull();
    expect(moveSelectionWrapper?.contains(firstChevron as HTMLButtonElement)).toBe(true);

    await user.click(firstChevron as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: /Hand/ }));
    expect(useToolStore.getState().activeSubTools.move).toBe('hand');

    const frameChevron = container.querySelectorAll('.lucide-chevron-down')[1]?.closest('button');
    expect(frameChevron).toBeInstanceOf(HTMLButtonElement);
    const framePrimaryTrigger = frameChevron?.previousElementSibling;
    const frameSelectionWrapper = frameChevron?.parentElement?.parentElement;
    expect(framePrimaryTrigger).toBeInstanceOf(HTMLButtonElement);
    expect(frameSelectionWrapper?.contains(framePrimaryTrigger as HTMLButtonElement)).toBe(true);
    expect(frameSelectionWrapper?.contains(frameChevron as HTMLButtonElement)).toBe(true);

    await user.click(frameChevron as HTMLButtonElement);
    await user.click(screen.getByRole('button', { name: /Section/ }));
    expect(useToolStore.getState().activeTool).toBe('section');
    expect(nativeSurfaces(container, 'selection')).toHaveLength(1);
    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(1);
    expect(frameSelectionWrapper?.querySelector('[data-toolbar-selection-bubble]')).not.toBeNull();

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

  it('keeps selection bubbles out of vertical and compact legacy controls', () => {
    const controls = (
      <>
        <Toolbar.Button active title="Standalone tool"><span>Tool</span></Toolbar.Button>
        <Toolbar.Menu active>
          <Toolbar.Menu.Trigger><span>Menu</span></Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items><Toolbar.Button>Item</Toolbar.Button></Toolbar.Menu.Items>
        </Toolbar.Menu>
      </>
    );
    const { container, rerender } = render(
      <Toolbar.Provider orientation="vertical">{controls}</Toolbar.Provider>,
    );

    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(0);
    expect(screen.getByTitle('Standalone tool').querySelector('[aria-hidden]')).not.toBeNull();
    expect(container.querySelector('.bg-primary')).not.toBeNull();

    rerender(
      <Toolbar.Provider orientation="horizontal" variant="compact">{controls}</Toolbar.Provider>,
    );

    expect(container.querySelectorAll('[data-toolbar-selection-bubble]')).toHaveLength(0);
    expect(screen.getByTitle('Standalone tool').querySelector('[aria-hidden]')).toBeNull();
    expect(container.querySelector('.bg-primary')).toBeNull();
  });
});
