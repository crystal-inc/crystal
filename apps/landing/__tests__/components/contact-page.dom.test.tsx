import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ContactPage } from '../../src/components/contact-page';
import { landingCopy } from '../../src/content/landing-copy';
import { mailtoHref } from '../../src/lib/mailto';

afterEach(cleanup);

describe('ContactPage', () => {
  const copy = landingCopy.contact;
  const message = copy.message;

  it('titles the page as the landing sets its sections', () => {
    render(<ContactPage locale='en' />);
    expect(
      screen.getByRole('heading', { level: 1, name: copy.heading }),
    ).toBeTruthy();
  });

  it('sends an untouched message to the team with the default subject', () => {
    render(<ContactPage locale='en' />);
    const form = within(screen.getByRole('form', { name: message.label }));
    expect(
      form.getByRole('link', { name: message.send }).getAttribute('href'),
    ).toBe(mailtoHref(message.to, { subject: message.subject }));
  });

  it('hands what the reader writes to their mail app', async () => {
    const user = userEvent.setup();
    render(<ContactPage locale='en' />);
    const form = within(screen.getByRole('form', { name: message.label }));

    await user.type(form.getByLabelText(message.subjectLabel), 'Team plan');
    await user.type(
      form.getByLabelText(message.bodyLabel),
      'We are six designers.',
    );

    expect(
      form.getByRole('link', { name: message.send }).getAttribute('href'),
    ).toBe(
      mailtoHref(message.to, {
        subject: 'Team plan',
        body: 'We are six designers.',
      }),
    );
  });

  it('offers the team address and X as pills, X in a new tab', () => {
    render(<ContactPage locale='en' />);
    const pills = within(
      screen.getByRole('list', { name: copy.channelsLabel }),
    ).getAllByRole('link');
    expect(pills.map((pill) => pill.getAttribute('href'))).toEqual([
      `mailto:${message.to}`,
      landingCopy.xHref,
    ]);
    expect(pills[1].getAttribute('target')).toBe('_blank');
    expect(pills[1].getAttribute('aria-label')).toBe(copy.xLabel);
  });

  it('offers support by mail and bug reports on GitHub in a new tab', () => {
    render(<ContactPage locale='en' />);
    expect(
      screen
        .getByRole('link', { name: copy.support.address })
        .getAttribute('href'),
    ).toBe(`mailto:${copy.support.address}`);
    const bug = screen.getByRole('link', { name: copy.bug.action });
    expect(bug.getAttribute('href')).toBe(copy.bug.href);
    expect(bug.getAttribute('target')).toBe('_blank');
  });
});
