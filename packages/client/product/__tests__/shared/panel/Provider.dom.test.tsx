import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Panel, type PanelContextValue } from '@/shared/panel';

describe('Panel.Provider', () => {
  afterEach(() => {
    cleanup();
  });

  it('composes a titled action row over a reachable scroll body', () => {
    const bodyRef = createRef<HTMLDivElement>();
    const value: PanelContextValue = {
      state: {
        collapsed: false,
        width: 321,
        side: 'right',
        offset: 17,
        topOffset: 42,
      },
      actions: {
        toggle: vi.fn(),
        resize: vi.fn(),
      },
      meta: { minWidth: 200, maxWidth: 600 },
    };

    render(
      <Panel.Provider {...value}>
        <Panel.Docked>
          <Panel.Content>
            <Panel.Header title='Properties'>
              <button type='button'>Add property</button>
            </Panel.Header>
            <Panel.Body
              ref={bodyRef}
              id='panel-scroll-body'
              role='region'
              aria-label='Panel content'
            >
              <p>Scrollable settings</p>
            </Panel.Body>
          </Panel.Content>
        </Panel.Docked>
      </Panel.Provider>,
    );

    expect(screen.getByText('Properties')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add property' })).toBeTruthy();
    const body = screen.getByRole('region', { name: 'Panel content' });
    expect(body.id).toBe('panel-scroll-body');
    expect(bodyRef.current).toBe(body);
    expect(body.contains(screen.getByText('Scrollable settings'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Collapse panel' })).toBeNull();
  });

  it('keeps collapse controls out of the shared header', () => {
    render(<Panel.Header title='Layers' />);

    expect(screen.getByText('Layers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Collapse panel' })).toBeNull();
  });
});
