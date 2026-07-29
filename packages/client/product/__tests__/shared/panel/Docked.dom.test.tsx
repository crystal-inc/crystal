import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Panel,
  usePanelController,
  type PanelControllerOptions,
} from '@/shared/panel';

type DockedProps = ComponentProps<typeof Panel.Docked>;

function TestPanelProvider({
  children,
  ...options
}: PanelControllerOptions & { children: ReactNode }) {
  const value = usePanelController(options);
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function renderDocked(props: Partial<DockedProps> = {}) {
  return render(
    <TestPanelProvider side='left' defaultWidth={240}>
      <Panel.Docked {...props}>content</Panel.Docked>
    </TestPanelProvider>,
  );
}

afterEach(cleanup);

describe('Panel.Docked', () => {
  it('fills its flex parent at the controlled width', () => {
    renderDocked();

    const panel = screen.getByRole('complementary');
    expect(panel.style.width).toBe('240px');
    expect(panel.style.top).toBe('');
    expect(panel.style.right).toBe('');
    expect(panel.style.bottom).toBe('');
    expect(panel.style.boxShadow).toBe('');
  });

  it('accepts composed classes for platform-specific insets', () => {
    renderDocked({
      className: 'app-shell-titlebar-inset custom-shell',
    });

    const panel = screen.getByRole('complementary');
    expect(panel.classList.contains('app-shell-titlebar-inset')).toBe(true);
    expect(panel.classList.contains('custom-shell')).toBe(true);
  });

  it('can render a visual surface without adding a landmark', () => {
    renderDocked({ as: 'div' });

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('content').parentElement?.tagName).toBe('DIV');
  });
});
