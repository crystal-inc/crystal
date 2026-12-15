import { describe, expect, it } from 'vitest';
import { tabStripLayout } from '@/features/editor/templates/primary/page-tabs/tabStripLayout';

const crowded = {
  available: 1200,
  windowWidth: 1440,
  pageTabs: 10_000,
  onePage: 146,
  pageAction: { icon: 30, full: 80 },
};

describe('titlebar tab allocation', () => {
  it('keeps a full card before spending scarce room on the label', () => {
    const layout = tabStripLayout({ ...crowded, available: 200 });
    expect(layout.pageLabel).toBe(false);
    expect(layout.pages).toBe(200);
  });

  it('shows the New page label when every tab and the label fit', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 400,
      pageTabs: 292,
    });
    expect(layout.pageLabel).toBe(true);
    expect(layout.pages).toBe(372);
  });

  it('keeps the add control inside each available strip budget', () => {
    for (const available of [60, 100, 200, 300, 400, 600, 900, 1200]) {
      const layout = tabStripLayout({ ...crowded, available });
      const budget = `${available}px`;
      expect
        .soft(layout.pages, budget)
        .toBeGreaterThanOrEqual(Math.min(layout.pageButton, available));
      expect.soft(layout.pages, budget).toBeLessThanOrEqual(available);
    }
  });
});
