import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { landingCopy } from '../../src/content/landing-copy';
import { PricingPage } from '../../src/components/pricing-page';

afterEach(cleanup);

describe('PricingPage', () => {
  it('says Crystal is free and open source and sends the reader to the source', () => {
    render(<PricingPage locale='en' />);
    const copy = landingCopy.pricing;

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      copy.heading,
    );
    expect(screen.getByText(copy.question)).toBeTruthy();
    const source = screen.getByRole('link', { name: copy.sourceAction });
    expect(source.getAttribute('href')).toBe(landingCopy.sourceHref);
    expect(source.getAttribute('target')).toBe('_blank');
    expect(
      screen
        .getByRole('link', { name: copy.downloadAction })
        .getAttribute('href'),
    ).toBe('/download');
  });
});
