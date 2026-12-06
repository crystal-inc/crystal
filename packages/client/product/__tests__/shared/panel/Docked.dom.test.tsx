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
      size: 240,
      side: 'left',
      offset: 8,
      topOffset: 8,
    },
    actions: {
      toggle: () => undefined,
      resize: () => undefined,
    },
    meta: {
      minSize: 200,
      maxSize: 600,
    },
  };
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function docked(props: Partial<DockedProps> = {}, collapsed = false) {
  return (
    <TestPanelProvider collapsed={collapsed}>
      <Panel.Docked {...props}>content</Panel.Docked>
    </TestPanelProvider>
  );
}

afterEach(cleanup);

describe('Panel.Docked', () => {
  it('only exposes an open panel as a landmark when its surface is semantic', () => {
    const { rerender } = render(docked());
    const panel = screen.getByRole('complementary');
    expect(panel.contains(screen.getByText('content'))).toBe(true);

    rerender(docked({}, true));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByText('content')).toBeNull();

    rerender(docked({ as: 'div' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('content')).toBeTruthy();
  });
});
