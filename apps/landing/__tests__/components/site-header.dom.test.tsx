import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { SiteHeader } from '../../src/components/site-header';

function scrollTo(y: number) {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
  fireEvent.scroll(window);
}

afterEach(() => scrollTo(0));

it('draws its hairline only while the page is scrolled', () => {
  render(<SiteHeader>Crystal</SiteHeader>);
  const header = screen.getByRole('banner');
  expect(header.hasAttribute('data-scrolled')).toBe(false);

  scrollTo(40);
  expect(header.hasAttribute('data-scrolled')).toBe(true);

  scrollTo(0);
  expect(header.hasAttribute('data-scrolled')).toBe(false);
});
