import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { ContactDisclosure } from '../../src/components/contact-disclosure';

afterEach(cleanup);

it('dismisses on outside interaction or Escape, while keeping inside interactions available', async () => {
  const user = userEvent.setup();
  const { container, unmount } = render(
    <>
      <ContactDisclosure>
        <summary>Talk to the team</summary>
        <a href='mailto:hello@crystal.design'>hello@crystal.design</a>
      </ContactDisclosure>
      <button>Outside</button>
    </>,
  );
  const details = container.querySelector('details');
  const trigger = screen.getByText('Talk to the team');
  await user.click(trigger);
  expect(details?.open).toBe(true);
  fireEvent.pointerDown(screen.getByText('hello@crystal.design'));
  expect(details?.open).toBe(true);
  await user.click(screen.getByText('Outside'));
  expect(details?.open).toBe(false);
  await user.click(trigger);
  await user.tab();
  await user.keyboard('{Escape}');
  expect(details?.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  unmount();
  fireEvent.pointerDown(document.body);
  expect(details?.open).toBe(true);
});
