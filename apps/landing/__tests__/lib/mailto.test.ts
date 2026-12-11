import { describe, expect, it } from 'vitest';
import { mailtoHref } from '../../src/lib/mailto';

describe('mailtoHref', () => {
  it('is the bare address with no headers', () => {
    expect(mailtoHref('hello@crystal.design')).toBe(
      'mailto:hello@crystal.design',
    );
  });

  it('percent-encodes headers, spaces as %20, and drops empty ones', () => {
    expect(
      mailtoHref('hello@crystal.design', {
        subject: 'Hi & bye',
        body: '',
      }),
    ).toBe('mailto:hello@crystal.design?subject=Hi%20%26%20bye');
    expect(
      mailtoHref('hello@crystal.design', {
        subject: 'A',
        body: 'Line 1\nLine 2',
      }),
    ).toBe('mailto:hello@crystal.design?subject=A&body=Line%201%0ALine%202');
  });
});
