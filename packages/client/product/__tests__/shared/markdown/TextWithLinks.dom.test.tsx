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

it('preserves punctuation and balanced links and replaces links when text changes', () => {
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

  for (const url of ['https://example.com/one', 'https://example.com/two']) {
    view.rerender(
      <p>
        <TextWithLinks text={url} />
      </p>,
    );
    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual([url]);
    expect(view.container.textContent).toBe(url);
  }
});

it('keeps unsafe protocols, HTML and Markdown as literal text without executing them', () => {
  const text =
    '**Error** <img src=x onerror=alert(1)> [bad](javascript:alert%281%29) [data](data:text/html,test) [file](file:///tmp/private).';
  const view = render(<TextWithLinks text={text} />);
  expect(view.container.textContent).toBe(text);
  expect(screen.queryByRole('link')).toBeNull();
  expect(view.container.querySelector('img, strong, script')).toBeNull();
});
