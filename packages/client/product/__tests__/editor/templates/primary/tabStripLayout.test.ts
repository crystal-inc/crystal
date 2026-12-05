import { describe, expect, it } from 'vitest';
import { tabStripLayout } from '@/features/editor/templates/primary/page-tabs/tabStripLayout';

const crowded = {
  available: 1200,
  windowWidth: 1440,
  pageTabs: 10_000,
  spaceTabs: 1600,
  onePage: 146,
  oneSpace: 162,
  pageAction: { icon: 30, full: 80 },
  spaceAction: { icon: 30, full: 110 },
};

describe('titlebar tab allocation', () => {

  it('keeps both full cards before spending scarce room on labels', () => {
    const layout = tabStripLayout({ ...crowded, available: 400 });
    expect(layout.pageLabel).toBe(false);
    expect(layout.spaceLabel).toBe(false);
    expect(layout.pages).toBeGreaterThanOrEqual(176);
    expect(layout.spaces).toBeGreaterThanOrEqual(192);
    expect(layout.pages + layout.spaces).toBe(400);
  });

  it('prefers Add new space when no Space is open', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 300,
      pageTabs: 146,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.pageLabel).toBe(false);
    expect(layout.spaceLabel).toBe(true);
    expect(layout.spaces).toBe(110);
    expect(layout.pages).toBe(176);
  });

  it('never shows an Add new space label that would overflow its lane', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 270,
      pageTabs: 146,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.spaceLabel).toBe(false);
    expect(layout.spaces).toBe(30);
    expect(layout.pages).toBe(176);
  });

  it('leaves only the add action in an empty Space lane', () => {
    const layout = tabStripLayout({
      ...crowded,
      windowWidth: 760,
      available: 500,
      spaceTabs: 0,
      oneSpace: 0,
    });
    expect(layout.spaces).toBe(30);
    expect(layout.pages).toBe(470);
  });

  it('keeps both add controls inside each available strip budget', () => {
    for (const available of [60, 100, 200, 300, 400, 600, 900, 1200]) {
      const layout = tabStripLayout({ ...crowded, available });
      const pageButton = layout.pageLabel ? 80 : 30;
      const spaceButton = layout.spaceLabel ? 110 : 30;
      const budget = `${available}px`;
      expect.soft(layout.pages, budget).toBeGreaterThanOrEqual(pageButton);
      expect.soft(layout.spaces, budget).toBeGreaterThanOrEqual(spaceButton);
      expect
        .soft(layout.spaceMinimum, budget)
        .toBeLessThanOrEqual(layout.spaces);
      expect
        .soft(layout.pages + layout.spaces, budget)
        .toBeLessThanOrEqual(available);
    }
  });
});
