import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Panel, usePanelController } from '@/shared/panel';

function TestPanelProvider({ children }: { children: React.ReactNode }) {
  const value = usePanelController({
    side: 'right',
    defaultWidth: 264,
    offset: 12,
    topOffset: 84,
    ownGlass: false,
  });
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function renderStack(children: React.ReactNode) {
  return render(
    <TestPanelProvider>
      <Panel.Stack>{children}</Panel.Stack>
    </TestPanelProvider>,
  );
}

const stack = () => document.querySelector('[data-panel-stack]');

describe('Panel.Stack', () => {
  afterEach(() => {
    cleanup();
  });

  it('owns the column geometry so its modules do not position themselves', () => {
    renderStack(
      <>
        <section data-testid='zoom'>Zoom</section>
        <FloatingContainer as='aside' className='flex min-h-0 flex-1 flex-col'>
          Properties
        </FloatingContainer>
      </>,
    );

    expect(stack()?.style.width).toBe('264px');
    expect(stack()?.style.top).toBe('84px');
    expect(stack()?.style.right).toBe('12px');
    expect(stack()?.style.bottom).toBe('12px');
    expect(stack()?.classList.contains('fixed')).toBe(true);
    expect(stack()?.classList.contains('flex-col')).toBe(true);
    expect(stack()?.classList.contains('gap-2')).toBe(true);

    // Modules are laid out by the stack, in order.
    const properties = screen.getByRole('complementary');
    expect(stack()?.children[0]).toBe(screen.getByTestId('zoom'));
    expect(stack()?.children[1]).toBe(properties);
    expect(properties.style.top).toBe('');
    expect(properties.style.right).toBe('');
    expect(properties.style.bottom).toBe('');
  });

  it('stays pointer-transparent so the canvas shows through its gaps', () => {
    renderStack(<section data-testid='zoom'>Zoom</section>);

    // The column spans the full viewport height; only the modules inside it may
    // take pointer input, or the empty space below Properties would eat clicks.
    expect(stack()?.classList.contains('pointer-events-none')).toBe(true);
    expect(stack()?.classList.contains('[&>*]:pointer-events-auto')).toBe(true);
  });

  it('renders a module on the shared floating surface', () => {
    renderStack(
      <FloatingContainer as='aside' radius={10}>
        Properties
      </FloatingContainer>,
    );

    const properties = screen.getByRole('complementary');
    expect(properties.dataset.floatingContainer).toBe('true');
    expect(properties.dataset.tone).toBe('light');
    expect(properties.style.borderRadius).toBe('10px');
    expect(properties.style.background).toBe('var(--floating-bg)');
    expect(properties.style.boxShadow).toBe('var(--floating-shadow)');
  });
});
