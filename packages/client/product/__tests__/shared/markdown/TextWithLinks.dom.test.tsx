import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';

afterEach(cleanup);

it('preserves source order when Markdown moves footnote links to a footer', () => {
  const text =
    '[^note]: https://example.com/first\n\nSee https://example.com/later and note[^note].';
  const view = render(<TextWithLinks text={text} />);
  expect(view.container.textContent).toBe(text);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(
    screen
      .getByRole('link', { name: 'https://example.com/first' })
      .getAttribute('href'),
  ).toBe('https://example.com/first');
  expect(
    screen
      .getByRole('link', { name: 'https://example.com/later' })
      .getAttribute('href'),
  ).toBe('https://example.com/later');
});

it('preserves punctuation, line breaks and balanced URL parentheses', () => {
  const text =
    'Pomoc (https://example.com/help_(account)),\nhttp://localhost:3211/?a=1&b=2! Mail: help@example.com.';
  const view = render(
    <p>
      <TextWithLinks text={text} />
    </p>,
  );
  expect(
    screen.getAllByRole('link').map((link) => link.getAttribute('href')),
  ).toEqual([
    'https://example.com/help_(account)',
    'http://localhost:3211/?a=1&b=2',
    'mailto:help@example.com',
  ]);
  expect(view.container.textContent).toBe(text);
});

it('keeps unsafe protocols, HTML and Markdown as literal text without executing them', () => {
  const text =
    '**Error** <img src=x onerror=alert(1)> [bad](javascript:alert%281%29) [data](data:text/html,test) [file](file:///tmp/private).';
  const view = render(<TextWithLinks text={text} />);
  expect(view.container.textContent).toBe(text);
  expect(screen.queryByRole('link')).toBeNull();
  expect(view.container.querySelector('img, strong, script')).toBeNull();
});

it('updates links when a message changes', () => {
  const view = render(<TextWithLinks text='https://example.com/one' />);
  view.rerender(<TextWithLinks text='https://example.com/two' />);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    'https://example.com/two',
  );
});
