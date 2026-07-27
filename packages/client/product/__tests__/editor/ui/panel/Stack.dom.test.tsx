import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Panel } from '@/features/editor/ui/panel';

describe('Panel.Stack', () => {
  afterEach(() => {
    cleanup();
  });

  it('stacks modules above a contained right panel within provider geometry', () => {
    render(
      <Panel.Provider
        side='right'
        defaultWidth={264}
        offset={12}
        topOffset={84}
        ownGlass={false}
      >
        <Panel.Stack>
          <section data-testid='module'>Zoom</section>
          <Panel.Root variant='contained'>Properties</Panel.Root>
        </Panel.Stack>
      </Panel.Provider>,
    );

    const stack = document.querySelector('[data-panel-stack]');
    const module = screen.getByTestId('module');
    const properties = screen.getByRole('complementary');

    expect(stack).not.toBeNull();
    expect(stack?.style.width).toBe('264px');
    expect(stack?.style.top).toBe('84px');
    expect(stack?.style.right).toBe('12px');
    expect(stack?.style.bottom).toBe('12px');
    expect(stack?.classList.contains('fixed')).toBe(true);
    expect(stack?.classList.contains('flex')).toBe(true);
    expect(stack?.classList.contains('flex-col')).toBe(true);
    expect(stack?.classList.contains('gap-2')).toBe(true);
    expect(stack?.classList.contains('min-h-0')).toBe(true);
    expect(stack?.classList.contains('pointer-events-none')).toBe(true);
    expect(stack?.classList.contains('[&>*]:pointer-events-auto')).toBe(true);
    expect(stack?.children[0]).toBe(module);
    expect(stack?.children[1]).toBe(properties);

    expect(properties.classList.contains('fixed')).toBe(false);
    expect(properties.classList.contains('relative')).toBe(true);
    expect(properties.classList.contains('flex-1')).toBe(true);
    expect(properties.classList.contains('min-h-0')).toBe(true);
    expect(properties.style.width).toBe('100%');
    expect(properties.style.top).toBe('');
    expect(properties.style.right).toBe('');
    expect(properties.style.bottom).toBe('');
    expect(properties.classList.contains('bg-editor-surface')).toBe(true);
    expect(properties.style.borderStyle).toBe('none');
    expect(properties.style.borderRadius).toBe('');
    expect(properties.classList.contains('rounded-[10px]')).toBe(true);
    expect(properties.style.boxShadow).toBe('var(--editor-surface-shadow)');
    expect(properties.style.backdropFilter).toBe('none');
  });

  it('remains pointer-transparent after its contained panel collapses', () => {
    render(
      <Panel.Provider
        side='right'
        defaultWidth={264}
        offset={12}
        topOffset={84}
        ownGlass={false}
      >
        <Panel.Stack>
          <section data-testid='module'>Zoom</section>
          <Panel.Root variant='contained'>
            <Panel.Header title='Properties' />
          </Panel.Root>
        </Panel.Stack>
      </Panel.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));

    const stack = document.querySelector('[data-panel-stack]');
    const module = screen.getByTestId('module');

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(stack?.classList.contains('pointer-events-none')).toBe(true);
    expect(stack?.classList.contains('[&>*]:pointer-events-auto')).toBe(true);
    expect(stack?.children).toHaveLength(1);
    expect(stack?.children[0]).toBe(module);
  });

  it('keeps a default right root fixed to the viewport', () => {
    render(
      <Panel.Provider
        side='right'
        defaultWidth={264}
        offset={12}
        topOffset={84}
        ownGlass={false}
      >
        <Panel.Root>Properties</Panel.Root>
      </Panel.Provider>,
    );

    const properties = screen.getByRole('complementary');

    expect(properties.classList.contains('fixed')).toBe(true);
    expect(properties.style.width).toBe('264px');
    expect(properties.style.top).toBe('84px');
    expect(properties.style.right).toBe('12px');
    expect(properties.style.bottom).toBe('12px');
  });
});
