import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Panel, type PanelContextValue } from '@/shared/panel';

type DockedProps = ComponentProps<typeof Panel.Docked>;

function TestPanelProvider({
  children,
  collapsed = false,
}: {
  children: ReactNode;
  collapsed?: boolean;
}) {
  const value: PanelContextValue = {
    state: {
      collapsed,
      width: 240,
      side: 'left',
      offset: 8,
      topOffset: 8,
    },
    actions: {
      toggle: () => undefined,
      resize: () => undefined,
    },
    meta: {
      minWidth: 200,
      maxWidth: 600,
    },
  };
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function renderDocked(
  props: Partial<DockedProps> = {},
  options: { collapsed?: boolean } = {},
) {
  return render(
    <TestPanelProvider {...options}>
      <Panel.Docked {...props}>content</Panel.Docked>
    </TestPanelProvider>,
  );
}

afterEach(cleanup);

describe('Panel.Docked', () => {
  it('renders expanded content in a complementary landmark', () => {
    renderDocked();

    const panel = screen.getByRole('complementary');
    expect(panel.contains(screen.getByText('content'))).toBe(true);
  });

  it('omits the landmark and content while collapsed', () => {
    renderDocked({}, { collapsed: true });

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByText('content')).toBeNull();
  });

  it('can render a visual surface without adding a landmark', () => {
    renderDocked({ as: 'div' });

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('content').parentElement?.tagName).toBe('DIV');
  });
});
