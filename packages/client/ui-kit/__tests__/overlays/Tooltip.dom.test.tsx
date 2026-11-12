import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tooltip, TooltipSizeProvider } from '../../src/overlays/Tooltip';

afterEach(cleanup);

describe('<Tooltip>', () => {
  it('opens on keyboard focus and describes the shortcut without repeating the trigger name', async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <>
        <p id='scope'>Selected layer only</p>
        <Tooltip label='Frame' shortcut='F'>
          <button
            aria-describedby='scope'
            onClick={onClick}
            ref={ref}
            type='button'
          >
            <svg aria-hidden='true' />
          </button>
        </Tooltip>
      </>,
    );

    const trigger = screen.getByRole('button', { name: 'Frame' });
    expect(ref.current).toBe(trigger);
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Frame',
        description: 'Selected layer only F',
      }),
    ).toBe(trigger);

    await user.tab();
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Frame F');
    expect(tooltip.querySelector('kbd')?.textContent).toBe('F');
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Frame',
        description: 'Selected layer only F',
      }),
    ).toBe(trigger);
    expect(document.activeElement).toBe(trigger);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('opens after a pointer hover and dismisses after leaving the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip label='Move'>
        <button type='button'>
          <svg aria-hidden='true' />
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Move' });
    expect(trigger.getAttribute('aria-describedby')).toBeNull();
    await user.hover(trigger);
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();

    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Move');
    expect(tooltip.querySelector('kbd')).toBeNull();

    await user.unhover(trigger);
    await waitFor(() =>
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull(),
    );
  });

  it('closes immediately when the pointer leaves the trigger toward the tooltip', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip text='Add new space'>
        <button type='button'>Add new space</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Add new space' });
    await user.hover(trigger);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.classList.contains('pointer-events-none')).toBe(true);

    fireEvent.mouseLeave(trigger, { relatedTarget: tooltip });

    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
  });

  it('preserves a name the trigger already supplies', () => {
    render(
      <>
        <span id='tool-name'>Move selection</span>
        <Tooltip label='Move'>
          <button type='button' aria-labelledby='tool-name'>
            <svg aria-hidden='true' />
          </button>
        </Tooltip>
        <Tooltip label='Frame'>
          <button type='button' aria-label='Frame selection'>
            <svg aria-hidden='true' />
          </button>
        </Tooltip>
      </>,
    );

    const move = screen.getByRole('button', { name: 'Move selection' });
    expect(move.getAttribute('aria-label')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Frame selection' }),
    ).toBeTruthy();
  });

  it('renders a compact tooltip with the same name and shortcut behavior', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip label='Zoom in' shortcut='+' size='compact'>
        <button type='button'>
          <svg aria-hidden='true' />
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Zoom in',
      description: '+',
    });
    await user.tab();
    expect(document.activeElement).toBe(trigger);

    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.classList.contains('text-caption')).toBe(true);
    expect(tooltip.classList.contains('text-label')).toBe(false);
    expect(tooltip.querySelector('kbd')?.textContent).toBe('+');
  });

  it('inherits a compact size only inside the configured surface', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Tooltip text='New space'>
          <button type='button'>New space</button>
        </Tooltip>
        <TooltipSizeProvider size='compact'>
          <Tooltip text='Width'>
            <button type='button'>Width</button>
          </Tooltip>
          <Tooltip text='Preview' size='default'>
            <button type='button'>Preview</button>
          </Tooltip>
        </TooltipSizeProvider>
      </>,
    );

    const expectedTooltips = [
      ['New space', 'text-label'],
      ['Width', 'text-caption'],
      ['Preview', 'text-label'],
    ] as const;
    for (const [label, sizeClass] of expectedTooltips) {
      await user.tab();
      const tooltip = await screen.findByRole('tooltip', { hidden: true });
      expect(tooltip.textContent).toBe(label);
      expect(tooltip.classList.contains(sizeClass)).toBe(true);
    }
  });

  it('shows a description for plain inline text without adding it to the tab order', async () => {
    const user = userEvent.setup();
    render(<Tooltip description='Applies to every layer'>Opacity</Tooltip>);

    const trigger = screen.getByText('Opacity');
    expect(trigger.getAttribute('aria-label')).toBeNull();
    expect(trigger.getAttribute('tabindex')).toBeNull();
    const descriptionId = trigger.getAttribute('aria-describedby');
    expect(document.getElementById(descriptionId ?? '')?.textContent).toBe(
      'Applies to every layer',
    );
    await user.hover(trigger);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Applies to every layer');
  });

  it('anchors to an SVG and preserves its ref', async () => {
    const user = userEvent.setup();
    const ref = createRef<SVGSVGElement>();
    render(
      <Tooltip description='Vector preview'>
        <svg aria-label='Thumbnail' ref={ref} role='img' />
      </Tooltip>,
    );

    const trigger = screen.getByRole('img', {
      name: 'Thumbnail',
      description: 'Vector preview',
    });
    expect(ref.current).toBe(trigger);
    await user.hover(trigger);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Vector preview');
  });

  it('opens a section tooltip on its own focus without reacting to descendant focus', async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    render(
      <Tooltip description='Changes apply to the selected layer'>
        <section aria-label='Layout' onFocus={onFocus} tabIndex={0}>
          <button type='button'>Align left</button>
        </section>
      </Tooltip>,
    );

    const section = screen.getByRole('region', {
      name: 'Layout',
      description: 'Changes apply to the selected layer',
    });
    await user.tab();
    expect(document.activeElement).toBe(section);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Changes apply to the selected layer');

    await user.keyboard('{Escape}');
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Align left' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull(),
    );
    expect(onFocus).toHaveBeenCalledTimes(2);
  });

  it('closes on descendant focus and ignores later hovers while focus stays inside', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip text='Width' hideOnInputFocus>
        <div>
          <input aria-label='Width' />
        </div>
      </Tooltip>,
    );
    const input = screen.getByRole('textbox', { name: 'Width' });
    await user.hover(input);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent).toBe('Width');

    await user.tab();
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();

    await user.unhover(input);
    await user.hover(input);
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
  });
});
