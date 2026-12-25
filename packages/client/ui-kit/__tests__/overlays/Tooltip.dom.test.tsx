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
import { Tooltip } from '../../src/overlays/Tooltip';

afterEach(cleanup);

describe('<Tooltip>', () => {
  it('toggles a click tooltip without opening on hover or focus', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Tooltip description='Sign in again' triggerOn='click'>
          <button type='button'>Connection details</button>
        </Tooltip>
        <button type='button'>Outside</button>
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Connection details' });
    const tooltip = () => screen.queryByRole('tooltip', { hidden: true });

    await user.hover(trigger);
    await user.tab();
    expect(tooltip()).toBeNull();
    await user.keyboard('{Enter}');
    expect(tooltip()?.textContent).toBe('Sign in again');
    await user.unhover(trigger);
    expect(tooltip()).toBeTruthy();
    await user.click(trigger);
    expect(tooltip()).toBeNull();
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(tooltip()).toBeNull();
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(tooltip()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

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

    const trigger = screen.getByRole('button', { name: 'Frame' });
    expect(ref.current).toBe(trigger);
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Frame',
        description: 'Selected layer only F',
      }),
    ).toBe(trigger);

    const move = screen.getByRole('button', { name: 'Move selection' });
    expect(move.getAttribute('aria-label')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Frame selection' }),
    ).toBeTruthy();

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

  it('dismisses hover content when leaving the trigger, including toward the tooltip', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Tooltip label='Move'>
          <button type='button'>
            <svg aria-hidden='true' />
          </button>
        </Tooltip>
        <Tooltip text='Add new space'>
          <button type='button'>Add new space</button>
        </Tooltip>
      </>,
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

    const namedTrigger = screen.getByRole('button', { name: 'Add new space' });
    await user.hover(namedTrigger);
    const namedTooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(namedTooltip.classList.contains('pointer-events-none')).toBe(true);
    fireEvent.mouseLeave(namedTrigger, { relatedTarget: namedTooltip });
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
  });

  it('describes inline text and SVG anchors while preserving their own semantics', async () => {
    const user = userEvent.setup();
    const ref = createRef<SVGSVGElement>();
    render(
      <>
        <Tooltip description='Applies to every layer'>Opacity</Tooltip>
        <Tooltip description='Vector preview'>
          <svg aria-label='Thumbnail' ref={ref} role='img' />
        </Tooltip>
      </>,
    );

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
    await user.unhover(trigger);
    await waitFor(() =>
      expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull(),
    );

    const svg = screen.getByRole('img', {
      name: 'Thumbnail',
      description: 'Vector preview',
    });
    expect(ref.current).toBe(svg);
    await user.hover(svg);
    const svgTooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(svgTooltip.textContent).toBe('Vector preview');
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
